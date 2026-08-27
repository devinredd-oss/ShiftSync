// ─── Utilities ───────────────────────────────────────────────────────────────

function setStatus(msg, type) {
  var el = document.getElementById('status');
  el.textContent = msg;
  el.className = type || 'info';
}

function showAgentList(items) {
  var ul = document.getElementById('agentList');
  ul.innerHTML = '';
  if (!items || items.length === 0) { ul.style.display = 'none'; return; }
  items.forEach(function(item) {
    var li = document.createElement('li'); li.textContent = item; ul.appendChild(li);
  });
  ul.style.display = 'block';
}

function setButtons(disabled) {
  ['syncBtn','exportBtn'].forEach(function(id) {
    document.getElementById(id).disabled = disabled;
  });
}

function delay(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

// Hands the actual GCal tab-open/inject/import work off to the background
// service worker, which stays alive even if this popup closes mid-import.
function performImport(events, agentName) {
  return new Promise(function(resolve, reject) {
    chrome.runtime.sendMessage({ action: 'performImport', events: events, agentName: agentName }, function(res) {
      if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
      if (!res) { reject(new Error('No response from background import.')); return; }
      resolve(res);
    });
  });
}

// ─── Manual ±1 hour time adjustment ───────────────────────────────────────────

var _confirmOffset = 0; // hours, set by the offset buttons on the confirmation panel

function parseICSStamp(stamp) {
  return new Date(
    parseInt(stamp.slice(0, 4), 10), parseInt(stamp.slice(4, 6), 10) - 1, parseInt(stamp.slice(6, 8), 10),
    parseInt(stamp.slice(9, 11), 10), parseInt(stamp.slice(11, 13), 10), parseInt(stamp.slice(13, 15), 10)
  );
}

function formatICSStamp(d) {
  function p(n) { return String(n).padStart(2, '0'); }
  return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate()) + 'T' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function shiftStamp(stamp, hours) {
  if (!hours) return stamp;
  var d = parseICSStamp(stamp);
  d.setHours(d.getHours() + hours);
  return formatICSStamp(d);
}

// Applies the confirmed +/-1hr adjustment to every event before it's imported
function shiftEvents(events, hours) {
  if (!hours) return events;
  return events.map(function(ev) {
    return Object.assign({}, ev, { start: shiftStamp(ev.start, hours), end: shiftStamp(ev.end, hours) });
  });
}

function resetOffsetUI() {
  _confirmOffset = 0;
  ['offsetMinus', 'offsetZero', 'offsetPlus'].forEach(function(id) {
    document.getElementById(id).classList.toggle('active', id === 'offsetZero');
  });
}

function wireOffsetButtons(onChange) {
  function select(id, hours) {
    _confirmOffset = hours;
    ['offsetMinus', 'offsetZero', 'offsetPlus'].forEach(function(bid) {
      document.getElementById(bid).classList.toggle('active', bid === id);
    });
    if (onChange) onChange();
  }
  document.getElementById('offsetMinus').onclick = function() { select('offsetMinus', -1); };
  document.getElementById('offsetZero').onclick  = function() { select('offsetZero', 0); };
  document.getElementById('offsetPlus').onclick  = function() { select('offsetPlus', 1); };
}

// ─── Confirmation panel ───────────────────────────────────────────────────────

function formatFirstEvent(ev) {
  var ds = ev.start.slice(0, 8);
  var year = parseInt(ds.slice(0,4),10), month = parseInt(ds.slice(4,6),10)-1, day = parseInt(ds.slice(6,8),10);
  var d = new Date(year, month, day);
  var days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var ts = ev.start.slice(9), te = ev.end.slice(9);
  function fmt(t) {
    var h = parseInt(t.slice(0,2),10), m = t.slice(2,4);
    return (h%12||12) + ':' + m + ' ' + (h>=12?'PM':'AM');
  }
  return {
    summary: ev.summary,
    when: days[d.getDay()] + ', ' + months[month] + ' ' + (day) + ' · ' + fmt(ts) + ' – ' + fmt(te)
  };
}

// Returns a Promise<{confirmed, offsetHours}> — offsetHours reflects whichever
// ±1hr adjustment button was selected when the agent confirmed.
function showConfirmation(events, agentName) {
  return new Promise(function(resolve) {
    // Sort events to get the earliest one
    var sorted = events.slice().sort(function(a,b){ return a.start < b.start ? -1 : 1; });
    var firstEvent = sorted[0];

    function render() {
      var shifted = _confirmOffset
        ? { start: shiftStamp(firstEvent.start, _confirmOffset), end: shiftStamp(firstEvent.end, _confirmOffset), summary: firstEvent.summary }
        : firstEvent;
      var info = formatFirstEvent(shifted);
      document.getElementById('confirmSummary').textContent = info.summary;
      document.getElementById('confirmWhen').textContent = info.when + (agentName ? ' · ' + agentName : '');
    }

    resetOffsetUI();
    render();
    wireOffsetButtons(render);
    document.getElementById('confirmPanel').style.display = 'block';
    document.getElementById('mainButtons').style.display = 'none';

    function done(result, offsetHours) {
      document.getElementById('confirmPanel').style.display = 'none';
      document.getElementById('mainButtons').style.display = '';
      resolve({ confirmed: result, offsetHours: offsetHours || 0 });
    }

    document.getElementById('confirmBtn').onclick = function() { done(true, _confirmOffset); };
    document.getElementById('cancelConfirmBtn').onclick = function() {
      setStatus('Import cancelled.', 'info');
      setButtons(false);
      done(false, 0);
    };
  });
}

// ─── Inject content script if not yet present, then message ─────────────────

async function sendToNiceTab(tabId, action) {
  function tryMsg() {
    return new Promise(function(resolve) {
      chrome.tabs.sendMessage(tabId, { action: action }, function(res) {
        if (chrome.runtime.lastError) resolve({ __error: chrome.runtime.lastError.message });
        else resolve(res);
      });
    });
  }
  var res = await tryMsg();
  if (res && res.__error && res.__error.includes('Receiving end does not exist')) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });
      await delay(300);
      res = await tryMsg();
    } catch (e) { throw new Error('Could not inject into tab: ' + e.message); }
  }
  if (res && res.__error) throw new Error(res.__error);
  return res;
}

// ─── Timezone data & ICS generation ──────────────────────────────────────────

var TZ_DATA = {
  'America/New_York':    ['BEGIN:VTIMEZONE','TZID:America/New_York','BEGIN:DAYLIGHT','TZOFFSETFROM:-0500','TZOFFSETTO:-0400','TZNAME:EDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0400','TZOFFSETTO:-0500','TZNAME:EST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Chicago':     ['BEGIN:VTIMEZONE','TZID:America/Chicago','BEGIN:DAYLIGHT','TZOFFSETFROM:-0600','TZOFFSETTO:-0500','TZNAME:CDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0500','TZOFFSETTO:-0600','TZNAME:CST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Denver':      ['BEGIN:VTIMEZONE','TZID:America/Denver','BEGIN:DAYLIGHT','TZOFFSETFROM:-0700','TZOFFSETTO:-0600','TZNAME:MDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0600','TZOFFSETTO:-0700','TZNAME:MST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Phoenix':     ['BEGIN:VTIMEZONE','TZID:America/Phoenix','BEGIN:STANDARD','TZOFFSETFROM:-0700','TZOFFSETTO:-0700','TZNAME:MST','DTSTART:19700101T000000','END:STANDARD','END:VTIMEZONE'],
  'America/Los_Angeles': ['BEGIN:VTIMEZONE','TZID:America/Los_Angeles','BEGIN:DAYLIGHT','TZOFFSETFROM:-0800','TZOFFSETTO:-0700','TZNAME:PDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0700','TZOFFSETTO:-0800','TZNAME:PST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Anchorage':   ['BEGIN:VTIMEZONE','TZID:America/Anchorage','BEGIN:DAYLIGHT','TZOFFSETFROM:-0900','TZOFFSETTO:-0800','TZNAME:AKDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0800','TZOFFSETTO:-0900','TZNAME:AKST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Honolulu':    ['BEGIN:VTIMEZONE','TZID:America/Honolulu','BEGIN:STANDARD','TZOFFSETFROM:-1000','TZOFFSETTO:-1000','TZNAME:HST','DTSTART:19700101T000000','END:STANDARD','END:VTIMEZONE']
};

function resolveTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch(_) {}
  return 'America/New_York';
}

function generateICSWithTZ(events, agentName) {
  var timezone = resolveTimezone();
  var tzBlock = TZ_DATA[timezone] || TZ_DATA['America/New_York'];
  var stamp = new Date().toISOString().replace(/[-:]/g,'').split('.')[0] + 'Z';
  var calName = agentName ? 'Nice Schedule - ' + agentName : 'Nice Schedule';
  var lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Nice GCal Export//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:' + calName,'X-WR-TIMEZONE:' + timezone].concat(tzBlock);
  events.forEach(function(ev) {
    lines.push('BEGIN:VEVENT','DTSTART;TZID=' + timezone + ':' + ev.start,'DTEND;TZID=' + timezone + ':' + ev.end,'DTSTAMP:' + stamp,'SUMMARY:' + ev.summary,'UID:' + ev.uid,'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ─── Debug filter ─────────────────────────────────────────────────────────────

function filterMondayOnly(events) {
  return events.filter(function(ev) {
    var ds = ev.start.slice(0,8);
    var d = new Date(parseInt(ds.slice(0,4),10), parseInt(ds.slice(4,6),10)-1, parseInt(ds.slice(6,8),10));
    return d.getDay() === 1;
  });
}

function applyDebugFilter(events) {
  var cb = document.getElementById('debugMonday');
  return (cb && cb.checked) ? filterMondayOnly(events) : events;
}

// ─── Core sync: reads Nice tab → confirms → imports to GCal ──────────────────
// The actual tab-open/inject/import work happens in background.js via
// performImport() so it isn't interrupted if this popup loses focus and closes.

async function syncAgentToGCal(tabId) {
  var response = await sendToNiceTab(tabId, 'getScheduleData');
  if (!response || !response.success) throw new Error((response && response.error) || 'Failed to read schedule.');

  var stored = await new Promise(function(r){ chrome.storage.local.get(['myCalendar'], r); });
  var agentName = (stored.myCalendar && stored.myCalendar.trim()) || response.agentName;
  var events = applyDebugFilter(response.events);

  var confirmResult = await showConfirmation(events, agentName);
  if (!confirmResult.confirmed) return null;
  setStatus('Opening Google Calendar…', 'info');

  var adjustedEvents = shiftEvents(events, confirmResult.offsetHours);
  var res = await performImport(adjustedEvents, agentName);
  if (!res.success) throw new Error(res.error || 'Import error');

  return { agentName: agentName || 'Unknown', eventCount: adjustedEvents.length, calendarName: 'Nice Schedule' + (agentName ? ' - ' + agentName : ''), result: res.result };
}

// ─── Pending auto-sync confirmation (from background) ────────────────────────

async function checkPendingAutoSync() {
  var data = await new Promise(function(r){ chrome.storage.local.get(['pendingAutoSync'], r); });
  if (!data.pendingAutoSync) return;
  var pending = data.pendingAutoSync;
  await new Promise(function(r){ chrome.storage.local.remove(['pendingAutoSync'], r); });

  setButtons(true);
  setStatus('Auto-sync found ' + pending.eventCount + ' events. Please confirm before importing.', 'info');
  var confirmResult = await showConfirmation(pending.events, pending.agentName);
  if (!confirmResult.confirmed) { setButtons(false); return; }

  setStatus('Importing…', 'info');
  try {
    var adjustedPendingEvents = shiftEvents(pending.events, confirmResult.offsetHours);
    var res = await performImport(adjustedPendingEvents, pending.agentName);
    if (!res.success) throw new Error(res.error || 'Import error');

    // Remember that this first auto-sync was confirmed (and the chosen offset) —
    // future auto-syncs will import immediately without asking again.
    await new Promise(function(r) {
      chrome.storage.local.set({ autoSyncConfirmed: true, autoSyncOffsetHours: confirmResult.offsetHours || 0 }, r);
    });

    var result = res.result;
    var label = result && result.count !== null && result.count !== undefined ? result.count + ' events' : pending.eventCount + ' events';
    setStatus('✓ ' + label + ' imported to "Nice Schedule' + (pending.agentName ? ' - ' + pending.agentName : '') + '". Future syncs will import automatically.', 'success');
  } catch(err) {
    setStatus('Error: ' + err.message, 'error');
  } finally {
    setButtons(false);
  }
}

// ─── Button handlers ──────────────────────────────────────────────────────────

document.getElementById('syncBtn').addEventListener('click', async function() {
  setButtons(true); showAgentList([]); setStatus('Reading schedule…', 'info');
  try {
    var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    var tab = tabs[0];
    if (!tab || !tab.url || !tab.url.includes('nicecloudsvc.com')) {
      setStatus('Please open a Nice WFM schedule tab first.', 'warning'); setButtons(false); return;
    }
    var res = await syncAgentToGCal(tab.id);
    if (res) {
      var label = res.result && res.result.message ? res.result.message : res.eventCount + ' events';
      setStatus('✓ ' + label + ' → "' + res.calendarName + '"' + (res.agentName && res.agentName !== 'Unknown' ? ' for ' + res.agentName : '') + '.', 'success');
    }
  } catch(err) { setStatus('Error: ' + err.message, 'error'); }
  finally { setButtons(false); }
});

document.getElementById('exportBtn').addEventListener('click', async function() {
  setButtons(true); showAgentList([]); setStatus('Exporting…','info');
  try {
    var tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    var tab = tabs[0];
    if (!tab || !tab.url || !tab.url.includes('nicecloudsvc.com')) {
      setStatus('Please open a Nice WFM schedule tab first.','warning'); setButtons(false); return;
    }
    var response = await sendToNiceTab(tab.id, 'exportSchedule');
    if (!response || !response.success) throw new Error((response&&response.error)||'Export failed');
    var ics = generateICSWithTZ(applyDebugFilter(response.events), response.agentName);
    var fname = response.agentName ? 'nice-schedule-'+response.agentName.replace(/\s+/g,'-').toLowerCase()+'.ics' : 'nice-schedule.ics';
    var blob = new Blob([ics],{type:'text/calendar'});
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href=url; a.download=fname; a.click();
    URL.revokeObjectURL(url);
    setStatus('✓ Downloaded '+response.eventCount+' events as '+fname,'success');
  } catch(err) { setStatus('Error: '+err.message,'error'); }
  finally { setButtons(false); }
});

// ─── Settings persistence ─────────────────────────────────────────────────────

(function initSettings() {
  var autoBox  = document.getElementById('autoSync');
  var debugBox = document.getElementById('debugMonday');
  var calInput = document.getElementById('myCalendar');

  chrome.storage.local.get(['autoSync','debugMonday','myCalendar'], function(vals) {
    if (autoBox)  autoBox.checked  = !!vals.autoSync;
    if (debugBox) debugBox.checked = !!vals.debugMonday;
    if (calInput && vals.myCalendar) calInput.value = vals.myCalendar;
  });

  if (autoBox)  autoBox.addEventListener('change',  function(){
    var updates = { autoSync: autoBox.checked };
    // Re-enabling auto-sync always asks you to confirm the next import once
    // more before going fully automatic again.
    if (autoBox.checked) updates.autoSyncConfirmed = false;
    chrome.storage.local.set(updates);
  });
  if (debugBox) debugBox.addEventListener('change',  function(){ chrome.storage.local.set({debugMonday: debugBox.checked}); });
  if (calInput) calInput.addEventListener('input',   function(){
    // Changing which calendar you're targeting should require re-confirming once.
    chrome.storage.local.set({ myCalendar: calInput.value.trim(), autoSyncConfirmed: false });
  });

  // Check for pending auto-sync waiting for confirmation
  checkPendingAutoSync();
})();
