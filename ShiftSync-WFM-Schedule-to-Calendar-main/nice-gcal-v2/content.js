// ─── Time / date helpers ────────────────────────────────────────────────────

function parseTimeStr(str) {
  if (!str) return null;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const ap = m[3].toUpperCase();
  if (ap === 'PM' && h !== 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  return { hours24: h, minutes: min };
}

function buildDTStamp(date, time) {
  return (
    String(date.year).padStart(4, '0') +
    String(date.month).padStart(2, '0') +
    String(date.day).padStart(2, '0') +
    'T' +
    String(time.hours24).padStart(2, '0') +
    String(time.minutes).padStart(2, '0') +
    '00'
  );
}

const SKIP_ACTIVITY_TEXT = new Set(['ACTIVITY','SCHEDULE','DAY','START','END','Add An Activity','']);
const DAY_WORD_RE   = /\b(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\w*\.?\b/i;
const DATE_VALUE_RE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
const DATE_HEADER_RE = /\b(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)\w*\.?,?\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i;
const TIME_RE       = /\b\d{1,2}:\d{2}\s*[AP]M\b/i;
const TIME_RANGE_RE = /\b\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M\b/i;

function buildDateFromMatch(match) {
  const month = parseInt(match[1], 10);
  const day   = parseInt(match[2], 10);
  let year = match[3] ? parseInt(match[3], 10) : new Date().getFullYear();
  if (year < 100) year += 2000;
  return { year, month, day };
}

function parseDateHeader(str) {
  if (!str) return null;
  const trimmed = str.trim();
  let dm = trimmed.match(DATE_HEADER_RE);
  if (dm) return buildDateFromMatch(dm);
  if (DAY_WORD_RE.test(trimmed)) {
    dm = trimmed.match(DATE_VALUE_RE);
    if (dm) return buildDateFromMatch(dm);
  }
  dm = trimmed.match(new RegExp('^' + DATE_VALUE_RE.source + '$', 'i'));
  if (dm) return buildDateFromMatch(dm);
  return null;
}

function findTimes(str) {
  const matches = [];
  const re = /\b\d{1,2}:\d{2}\s*[AP]M\b/gi;
  let m;
  while ((m = re.exec(str)) !== null) {
    const time = parseTimeStr(m[0]);
    if (time) matches.push({ raw: m[0], index: m.index, time });
  }
  return matches;
}

function parseTimeRangeStr(str) {
  const times = findTimes(str);
  if (times.length < 2) return null;
  return { startTime: times[0].time, endTime: times[1].time };
}

function isOnlyTime(str)      { return Boolean(str && str.trim().match(new RegExp('^' + TIME_RE.source + '$', 'i'))); }
function isOnlyTimeRange(str) { return Boolean(str && str.trim().match(new RegExp('^' + TIME_RANGE_RE.source, 'i'))); }

function isSkippableActivity(str) {
  const trimmed = (str || '').trim();
  if (SKIP_ACTIVITY_TEXT.has(trimmed)) return true;
  return SKIP_ACTIVITY_TEXT.has(trimmed.replace(/\s+/g, ' ').toUpperCase());
}

function cleanSummary(str) {
  return (str || '')
    .replace(DATE_HEADER_RE, ' ')
    .replace(new RegExp(TIME_RANGE_RE.source, 'gi'), ' ')
    .replace(new RegExp(TIME_RE.source, 'gi'), ' ')
    .replace(/\b(Activity|Start|End|Day|Schedule)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

function normalizeSummary(str) {
  const raw = (str || '').trim();
  let summary = raw.replace(/1x1/gi, 'One on One').trim();
  if (isSkippableActivity(summary)) return '';
  if (!summary && raw) summary = 'Work Shift';
  return summary;
}

function getSummaryFromColumns(cols, wholeLine) {
  const fixedColumn = (cols[4] || '').trim();
  if (fixedColumn && !isSkippableActivity(fixedColumn) &&
      !parseDateHeader(fixedColumn) && !isOnlyTime(fixedColumn) && !isOnlyTimeRange(fixedColumn)) {
    return normalizeSummary(fixedColumn);
  }
  const candidate = cols.map(c => c.trim()).find(c => {
    if (!c || isSkippableActivity(c)) return false;
    if (parseDateHeader(c)) return false;
    if (isOnlyTime(c) || isOnlyTimeRange(c)) return false;
    return true;
  });
  return normalizeSummary(candidate || cleanSummary(wholeLine));
}

function makeEvent(date, startTime, endTime, summaryRaw) {
  const summary = normalizeSummary(summaryRaw);
  if (!summary) return null;
  const startStamp = buildDTStamp(date, startTime);
  const endStamp   = buildDTStamp(date, endTime);
  return {
    start: startStamp, end: endStamp, summary,
    uid: startStamp + '-' + summary.replace(/[^a-z0-9]/gi, '').toLowerCase() + '@nice-gcal'
  };
}

function parseScheduleByRows(rawText) {
  const events = [];
  let currentDate = null;
  for (const line of rawText.split('\n')) {
    const cols = line.split('\t');
    const lineText = line.trim();
    const possibleDate = parseDateHeader(lineText);
    if (possibleDate) currentDate = possibleDate;
    if (!currentDate || !lineText) continue;
    const times = findTimes(lineText);
    if (times.length < 2) continue;
    const startTime = times[times.length - 2].time;
    const endTime   = times[times.length - 1].time;
    const summary   = getSummaryFromColumns(cols, lineText);
    const event     = makeEvent(currentDate, startTime, endTime, summary);
    if (event) events.push(event);
  }
  return events;
}

function parseScheduleByTokens(rawText) {
  const events = [];
  const tokens = rawText.split(/[\n\t]+/).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let currentDate = null;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1] || '', afterNext = tokens[i + 2] || '';
    let possibleDate = parseDateHeader(token);
    if (!possibleDate && DAY_WORD_RE.test(token)) {
      possibleDate = parseDateHeader(next);
      if (possibleDate) i++;
    }
    if (possibleDate) { currentDate = possibleDate; continue; }
    if (!currentDate || isSkippableActivity(token) || isOnlyTime(token) || isOnlyTimeRange(token)) continue;
    let startTime = null, endTime = null, consumed = 0;
    if (isOnlyTime(next) && isOnlyTime(afterNext)) {
      startTime = parseTimeStr(next); endTime = parseTimeStr(afterNext); consumed = 2;
    } else if (isOnlyTimeRange(next)) {
      const range = parseTimeRangeStr(next);
      startTime = range ? range.startTime : null; endTime = range ? range.endTime : null; consumed = 1;
    }
    if (!startTime || !endTime) continue;
    const event = makeEvent(currentDate, startTime, endTime, token);
    if (event) events.push(event);
    i += consumed;
  }
  return events;
}

function parseSchedule(rawText) {
  const rowEvents = parseScheduleByRows(rawText);
  return rowEvents.length > 0 ? rowEvents : parseScheduleByTokens(rawText);
}

// ─── Agent name detection ───────────────────────────────────────────────────

function detectAgentName() {
  const NAME_LAST_FIRST = /\b([A-Z]{2,}),\s+([A-Z][A-Z]+)(?:,\s+ID:\s*\d+)?/;
  const NAME_FIRST_LAST = /^[A-Z][a-z]+ [A-Z][a-z]+(\s[A-Z][a-z]+)?$/;
  const seenDocs = new Set();

  function tc(s) { return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); }

  function search(doc, depth) {
    if (!doc || seenDocs.has(doc) || depth > 5) return null;
    seenDocs.add(doc);
    const fullText = (doc.body ? doc.body.innerText : '') || '';

    // Pattern 1: "LASTNAME, FIRSTNAME[, ID: NNNN]" — manager view & WebStation
    const m1 = fullText.match(NAME_LAST_FIRST);
    if (m1) return tc(m1[2]) + ' ' + tc(m1[1]);

    // Pattern 2: Page title "Schedule for Firstname Lastname" or "Firstname Lastname - ..."
    try {
      const title = doc.title || '';
      let tm = title.match(/(?:for|:)\s+([A-Z][a-z]+ [A-Z][a-z]+)/);
      if (tm) return tm[1];
      tm = title.match(/^([A-Z][a-z]+ [A-Z][a-z]+)\s*[-|]/);
      if (tm) return tm[1];
    } catch (_) {}

    // Pattern 3: Headings and agent-named elements (agent self-service view)
    try {
      const selectors = ['h1','h2','h3','.agent-name','.selected-agent',
        '[class*="agent"]','[class*="name"]','[class*="Agent"]','[class*="Name"]'];
      for (const sel of selectors) {
        for (const el of Array.from(doc.querySelectorAll(sel))) {
          const t = (el.textContent || '').trim().replace(/\s+/g, ' ');
          if (NAME_FIRST_LAST.test(t)) return t;
        }
      }
    } catch (_) {}

    // Pattern 4: Selected option in any dropdown
    try {
      for (const sel of Array.from(doc.querySelectorAll('select'))) {
        if (sel.selectedIndex >= 0) {
          const t = (sel.options[sel.selectedIndex].text || '').trim().replace(/\s+/g, ' ');
          if (NAME_FIRST_LAST.test(t)) return t;
        }
      }
    } catch (_) {}

    // Pattern 5: Any element whose text is exactly "Firstname Lastname"
    try {
      const allEls = Array.from(doc.querySelectorAll('span,div,td,th,p,label,a'));
      for (const el of allEls) {
        if (el.children.length === 0) {
          const t = (el.textContent || '').trim();
          if (NAME_FIRST_LAST.test(t)) return t;
        }
      }
    } catch (_) {}

    // Recurse into iframes
    try {
      for (const fr of Array.from(doc.querySelectorAll('iframe'))) {
        try {
          const r = search(fr.contentDocument || (fr.contentWindow && fr.contentWindow.document), depth + 1);
          if (r) return r;
        } catch (_) {}
      }
    } catch (_) {}
    return null;
  }
  return search(document, 0);
}

// ─── Text collection ────────────────────────────────────────────────────────

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function getDocumentText(doc) { return (doc && doc.body && doc.body.innerText) || (doc && doc.documentElement && doc.documentElement.innerText) || ''; }

function scoreScheduleText(text, source) {
  let score = 0;
  if (/\t/.test(text)) score += 4;
  if (/\b\w+\s+\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(text)) score += 8;
  // Activity types found in both manager and agent (WebStation) views
  if (/\b(Prep Time|Chat|Break|Lunch|ACTIVITY|START|END|Phone|Training|Meeting|Coaching)\b/i.test(text)) score += 4;
  if (/\b(WebStation|webstation)\b/.test(text + source)) score += 3;
  if (/scheduleViewerAction|schedule/i.test(source)) score += 3;
  // Agent self-service view often has "My Schedule" heading
  if (/\bMy Schedule\b/i.test(text)) score += 5;
  return score;
}

function collectTextCandidates(rootDoc) {
  rootDoc = rootDoc || document;
  const candidates = [], seenDocs = new Set();
  function visit(doc, source, depth) {
    if (!doc || seenDocs.has(doc) || depth > 5) return;
    seenDocs.add(doc);
    const text = getDocumentText(doc).trim();
    if (text) candidates.push({ source: source, text: text, score: scoreScheduleText(text, source) });
    try {
      for (const iframe of Array.from(doc.querySelectorAll('iframe'))) {
        try { visit(iframe.contentDocument || iframe.contentWindow.document, iframe.src || 'iframe', depth + 1); } catch (_) {}
      }
    } catch (_) {}
  }
  visit(rootDoc, 'top document', 0);
  return candidates.sort(function(a, b) { return b.score - a.score; });
}

function findSchedule() {
  const candidates = collectTextCandidates();
  for (const candidate of candidates) {
    const events = parseSchedule(candidate.text);
    if (events.length > 0) return { text: candidate.text, events: events, source: candidate.source };
  }
  return { text: (candidates[0] && candidates[0].text) || '', events: [], source: (candidates[0] && candidates[0].source) || '' };
}

async function waitForSchedule(timeoutMs, intervalMs) {
  timeoutMs = timeoutMs || 8000; intervalMs = intervalMs || 250;
  const start = Date.now();
  let latest = findSchedule();
  while (latest.events.length === 0 && Date.now() - start < timeoutMs) {
    await delay(intervalMs);
    latest = findSchedule();
  }
  return latest;
}

// ─── ICS generation ─────────────────────────────────────────────────────────

function generateICS(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Nice GCal Export//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH'];
  events.forEach(function(ev) {
    lines.push('BEGIN:VEVENT','DTSTART:' + ev.start,'DTEND:' + ev.end,'DTSTAMP:' + stamp,'SUMMARY:' + ev.summary,'UID:' + ev.uid,'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ─── Message listener ───────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener(function(message, _sender, sendResponse) {
  if (message.action === 'exportSchedule' || message.action === 'getScheduleData') {
    // Runs in EVERY frame (all_frames:true). Because each frame returns true
    // below, each frame MUST eventually call sendResponse — otherwise the empty
    // frames leave a dangling channel that the popup sees as "A listener
    // indicated an asynchronous response by returning true, but the message
    // channel closed before a response was received." A frame that finds events
    // answers immediately (so it wins the race — the popup gets the first
    // response); empty frames answer failure only after a stagger, longer for
    // iframes than the top frame, so they never beat the frame that has data.
    (async function() {
      const stagger = function() {
        return new Promise(function(r) { setTimeout(r, window === window.top ? 800 : 2500); });
      };
      try {
        const schedule = await waitForSchedule(6000, 300);

        if (schedule && schedule.events.length > 0) {
          let events = schedule.events;
          const seen = new Set();
          events = events.filter(function(e) {
            const key = e.start + '|' + e.summary;
            if (seen.has(key)) return false;
            seen.add(key); return true;
          });
          const agentName = detectAgentName();
          sendResponse({ success: true, ics: generateICS(events), events: events, eventCount: events.length, agentName: agentName, source: schedule.source });
          return;
        }

        // This frame has no schedule. Still respond (so the channel closes
        // cleanly) but only after a stagger, letting any frame with data win.
        await stagger();
        sendResponse({ success: false, error: 'Could not read the schedule. Make sure the weekly schedule is visible, then try again.' });
      } catch (e) {
        await stagger();
        sendResponse({ success: false, error: e.message });
      }
    })();
    return true;
  }
});

// ─── Auto-sync on page load ──────────────────────────────────────────────────
// Triggered once per page load when auto-sync is enabled in extension storage.

(async function autoSyncOnLoad() {
  // The /home landing page never has a schedule — the background worker redirects
  // it to the weekly view. Skip the 12s schedule poll here so we don't hammer
  // layout/reflow (which re-surfaces the site's own broken-font errors) on a page
  // with nothing to sync.
  try { if (location.pathname.indexOf('/wfm/webstation/home') !== -1) return; } catch (_) {}

  // Check if auto-sync is enabled
  let settings;
  try {
    settings = await chrome.storage.local.get(['autoSync', 'debugMonday']);
  } catch (e) {
    return; // storage unavailable
  }
  if (!settings.autoSync) return;

  // Wait for the schedule to appear (up to 12 seconds for slow-loading pages)
  const schedule = await waitForSchedule(12000, 400);
  if (!schedule || schedule.events.length === 0) return; // no schedule found, abort silently

  let events = schedule.events;

  // Deduplicate
  const seen = new Set();
  events = events.filter(function(e) {
    const key = e.start + '|' + e.summary;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });

  // Debug: Monday only
  if (settings.debugMonday) {
    events = events.filter(function(ev) {
      const ds = ev.start.slice(0, 8);
      const d = new Date(parseInt(ds.slice(0,4),10), parseInt(ds.slice(4,6),10)-1, parseInt(ds.slice(6,8),10));
      return d.getDay() === 1;
    });
  }

  if (events.length === 0) return;

  // myCalendar storage setting overrides auto-detection
  let agentName = detectAgentName();
  try {
    const stored = await new Promise(function(r) { chrome.storage.local.get(['myCalendar'], r); });
    if (stored.myCalendar && stored.myCalendar.trim()) {
      agentName = stored.myCalendar.trim();
    }
  } catch (e) {}

  // Send to background service worker to handle the GCal import
  try {
    chrome.runtime.sendMessage({
      action: 'autoSync',
      events: events,
      agentName: agentName,
      eventCount: events.length
    });
  } catch (e) {
    // Background not ready yet — ignore
  }
})();
