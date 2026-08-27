// background.js — service worker
// Handles auto-sync triggered by content.js when a Nice schedule page loads.

// ─── Home → weekly schedule redirect ──────────────────────────────────────────
// WebStation's /home landing page has no schedule to sync. On a *cold* arrival
// (fresh login, bookmark, external link) we forward it to the agent's weekly My
// Schedule view so the schedule is always in front of them (and available for
// auto-sync). startDay encodes a date as (year-1900)*10000 + month*100 + day;
// we point it at the Monday of the current week so the view never goes stale.
//
// Escape hatch: if the agent reaches /home *from another WebStation page* (i.e.
// they clicked Home on purpose while already inside the app), we leave them
// there. We tell the two apart by remembering each tab's previous URL.

var NICE_HOST = 'toast.nicecloudsvc.com';
var HOME_PATH = '/wfm/webstation/home';
var SCHEDULE_PATH = '/wfm/webstation/my-schedule';
var WEBSTATION_PREFIX = '/wfm/webstation/';

var tabPrevUrl = {}; // tabId → last committed URL, for the escape-hatch check

function encodeStartDay(d) {
  return (d.getFullYear() - 1900) * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function mondayOfCurrentWeek() {
  var d = new Date();
  var day = d.getDay();                    // 0=Sun … 6=Sat
  var diff = (day === 0 ? -6 : 1 - day);   // shift back to Monday
  d.setDate(d.getDate() + diff);
  return d;
}

function scheduleRedirectUrl() {
  return 'https://' + NICE_HOST + SCHEDULE_PATH +
    '?startDay=' + encodeStartDay(mondayOfCurrentWeek()) + '&viewFormat=weekly';
}

// True when the URL is a WebStation page other than /home — i.e. the agent was
// already working inside the app, so a jump to /home is a deliberate click.
function isInsideWebStation(urlStr) {
  if (!urlStr) return false;
  try {
    var u = new URL(urlStr);
    return u.host === NICE_HOST &&
      u.pathname.indexOf(WEBSTATION_PREFIX) === 0 &&
      u.pathname !== HOME_PATH;
  } catch (_) { return false; }
}

chrome.tabs.onUpdated.addListener(function(tabId, changeInfo) {
  // Only act on the URL commit (fired once per navigation), not status ticks.
  if (!changeInfo.url) return;
  var current = changeInfo.url;
  var prev = tabPrevUrl[tabId];
  tabPrevUrl[tabId] = current;

  var parsed;
  try { parsed = new URL(current); } catch (_) { return; }
  if (parsed.host !== NICE_HOST || parsed.pathname !== HOME_PATH) return;

  // Escape hatch: deliberate in-app navigation to Home stays on Home.
  if (isInsideWebStation(prev)) return;

  // Cold arrival — forward to the weekly schedule. Target path differs from
  // HOME_PATH, so this can't loop. Callback + lastError check so a tab that was
  // closed or navigated again before we run doesn't surface as an uncaught
  // "No tab with id" rejection.
  chrome.tabs.update(tabId, { url: scheduleRedirectUrl() }, function() { void chrome.runtime.lastError; });
});

chrome.tabs.onRemoved.addListener(function(tabId) { delete tabPrevUrl[tabId]; });

// ─── ICS generation ───────────────────────────────────────────────────────────

var TZ_DATA = {
  'America/New_York': ['BEGIN:VTIMEZONE','TZID:America/New_York','BEGIN:DAYLIGHT','TZOFFSETFROM:-0500','TZOFFSETTO:-0400','TZNAME:EDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0400','TZOFFSETTO:-0500','TZNAME:EST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Chicago':  ['BEGIN:VTIMEZONE','TZID:America/Chicago','BEGIN:DAYLIGHT','TZOFFSETFROM:-0600','TZOFFSETTO:-0500','TZNAME:CDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0500','TZOFFSETTO:-0600','TZNAME:CST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Denver':   ['BEGIN:VTIMEZONE','TZID:America/Denver','BEGIN:DAYLIGHT','TZOFFSETFROM:-0700','TZOFFSETTO:-0600','TZNAME:MDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0600','TZOFFSETTO:-0700','TZNAME:MST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Phoenix':  ['BEGIN:VTIMEZONE','TZID:America/Phoenix','BEGIN:STANDARD','TZOFFSETFROM:-0700','TZOFFSETTO:-0700','TZNAME:MST','DTSTART:19700101T000000','END:STANDARD','END:VTIMEZONE'],
  'America/Los_Angeles': ['BEGIN:VTIMEZONE','TZID:America/Los_Angeles','BEGIN:DAYLIGHT','TZOFFSETFROM:-0800','TZOFFSETTO:-0700','TZNAME:PDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0700','TZOFFSETTO:-0800','TZNAME:PST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Anchorage':['BEGIN:VTIMEZONE','TZID:America/Anchorage','BEGIN:DAYLIGHT','TZOFFSETFROM:-0900','TZOFFSETTO:-0800','TZNAME:AKDT','DTSTART:19700308T020000','RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU','END:DAYLIGHT','BEGIN:STANDARD','TZOFFSETFROM:-0800','TZOFFSETTO:-0900','TZNAME:AKST','DTSTART:19701101T020000','RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU','END:STANDARD','END:VTIMEZONE'],
  'America/Honolulu': ['BEGIN:VTIMEZONE','TZID:America/Honolulu','BEGIN:STANDARD','TZOFFSETFROM:-1000','TZOFFSETTO:-1000','TZNAME:HST','DTSTART:19700101T000000','END:STANDARD','END:VTIMEZONE']
};

function resolveTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch (_) {}
  return 'America/New_York';
}

function generateICSWithTZ(events, agentName) {
  const timezone = resolveTimezone();
  const tzBlock = TZ_DATA[timezone] || TZ_DATA['America/New_York'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const calName = agentName ? 'Nice Schedule - ' + agentName : 'Nice Schedule';
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Nice GCal Export//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:' + calName,'X-WR-TIMEZONE:' + timezone].concat(tzBlock);
  events.forEach(function(ev) {
    lines.push('BEGIN:VEVENT','DTSTART;TZID=' + timezone + ':' + ev.start,'DTEND;TZID=' + timezone + ':' + ev.end,'DTSTAMP:' + stamp,'SUMMARY:' + ev.summary,'UID:' + ev.uid,'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

// ─── Manual ±1 hour time adjustment (reused for auto-import once confirmed) ──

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
  const d = parseICSStamp(stamp);
  d.setHours(d.getHours() + hours);
  return formatICSStamp(d);
}

function shiftEvents(events, hours) {
  if (!hours) return events;
  return events.map(function(ev) {
    return Object.assign({}, ev, { start: shiftStamp(ev.start, hours), end: shiftStamp(ev.end, hours) });
  });
}

// ─── GCal import (injected into GCal tab) ────────────────────────────────────

async function importICSIntoGCalPage(icsContent, agentName) {
  function waitFor(selector, timeoutMs) {
    return new Promise(function(resolve) {
      const end = Date.now() + (timeoutMs || 10000);
      (function check() {
        const el = document.querySelector(selector);
        if (el) return resolve(el);
        if (Date.now() > end) return resolve(null);
        setTimeout(check, 300);
      })();
    });
  }

  const fileInput = await waitFor('input[type="file"]', 12000);
  if (!fileInput) {
    const snippet = (document.body && document.body.innerText || '').slice(0, 300);
    return { success: false, error: 'Import form not found. Page: ' + snippet };
  }

  const firstName   = agentName ? agentName.trim().split(/\s+/)[0].toLowerCase() : '';
  const fullName    = agentName ? agentName.trim().toLowerCase() : '';
  const calLabel    = agentName ? ('nice schedule - ' + fullName) : '';
  const searchTerms = [calLabel, fullName, firstName].filter(Boolean);

  // Try native <select>
  const selects = Array.from(document.querySelectorAll('select'));
  let pickedCalendar = false;

  if (selects.length > 0 && agentName) {
    let targetSelect = null, targetIndex = -1;
    outer:
    for (const term of searchTerms) {
      for (const sel of selects) {
        const idx = Array.from(sel.options).findIndex(function(o) {
          return o.text.trim().toLowerCase().includes(term);
        });
        if (idx >= 0) { targetSelect = sel; targetIndex = idx; break outer; }
      }
    }
    if (!targetSelect || targetIndex < 0) {
      const available = Array.from(selects[0].options).map(function(o){ return '"' + o.text.trim() + '"'; }).join(', ');
      return { success: false, error: 'No calendar matching "' + agentName + '". Available: ' + available };
    }
    targetSelect.selectedIndex = targetIndex;
    targetSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(function(r) { setTimeout(r, 400); });
    pickedCalendar = true;
  }

  // Try ARIA custom dropdown
  if (!pickedCalendar && agentName) {
    const trigger = document.querySelector('[role="combobox"]')
      || document.querySelector('[aria-haspopup="listbox"]')
      || document.querySelector('[aria-label*="alendar" i]');
    if (trigger) {
      trigger.click();
      await new Promise(function(r) { setTimeout(r, 800); });
      const options = Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], li'));
      let matchedOption = null;
      for (const term of searchTerms) {
        matchedOption = options.find(function(o) {
          return o.textContent.trim().toLowerCase().includes(term);
        });
        if (matchedOption) break;
      }
      if (!matchedOption) {
        document.body.click();
        const available = options.map(function(o){ return '"' + o.textContent.trim().slice(0,40) + '"'; }).join(', ');
        return { success: false, error: 'No calendar matching "' + agentName + '". Available: ' + (available || '(none)') };
      }
      matchedOption.click();
      await new Promise(function(r) { setTimeout(r, 400); });
    }
  }

  // Set the file
  const file = new File([icsContent], 'nice-schedule.ics', { type: 'text/calendar' });
  const dt = new DataTransfer();
  dt.items.add(file);
  fileInput.files = dt.files;
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  fileInput.dispatchEvent(new Event('input',  { bubbles: true }));
  await new Promise(function(r) { setTimeout(r, 600); });

  // Click Import
  const allButtons = Array.from(document.querySelectorAll('button, input[type="submit"]'));
  const importBtn = allButtons.find(function(b) {
    return /^import$/i.test((b.textContent || b.value || '').trim());
  }) || allButtons.find(function(b) {
    return /import/i.test(b.textContent || b.value || '');
  });
  if (!importBtn) {
    return { success: false, error: 'Import button not found. Buttons: ' + allButtons.map(function(b){ return b.textContent.trim().slice(0,20); }).join(', ') };
  }
  importBtn.click();
  await new Promise(function(r) { setTimeout(r, 5000); });

  const bodyText = (document.body && document.body.innerText) || '';
  const imported = bodyText.match(/(\d+)\s+event/i);
  const count = imported ? parseInt(imported[1], 10) : null;
  return { success: true, message: count !== null ? 'Imported ' + count + ' events' : 'Import submitted', count: count };
}

// ─── Core sync function ───────────────────────────────────────────────────────
// Runs entirely in the service worker so it survives the popup closing —
// popup.js hands off to this via the 'performImport' message below instead of
// doing the tab-open/inject work itself.

async function runSync(events, agentName) {
  const icsContent = generateICSWithTZ(events, agentName);

  const gcalTab = await chrome.tabs.create({
    url: 'https://calendar.google.com/calendar/r/settings/export',
    active: false
  });

  // Wait for tab to finish loading
  await new Promise(function(resolve, reject) {
    const timeout = setTimeout(function() { reject(new Error('Tab load timeout')); }, 20000);
    function onUpdate(id, info) {
      if (id === gcalTab.id && info.status === 'complete') {
        clearTimeout(timeout);
        chrome.tabs.onUpdated.removeListener(onUpdate);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdate);
  });

  await new Promise(function(r) { setTimeout(r, 2000); });

  let result;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: gcalTab.id },
      func: importICSIntoGCalPage,
      args: [icsContent, agentName || '']
    });
    result = results && results[0] && results[0].result;
  } finally {
    await new Promise(function(r) { setTimeout(r, 3500); });
    // Callback form + lastError check: a plain chrome.tabs.remove() returns a
    // promise whose rejection a synchronous try/catch can't catch, so a tab
    // that's already gone would throw an uncaught "No tab with id".
    try { chrome.tabs.remove(gcalTab.id, function() { void chrome.runtime.lastError; }); } catch (_) {}
  }
  return result;
}

// ─── Notification helper ──────────────────────────────────────────────────────

function notify(title, message, isError) {
  chrome.notifications.create({
    type: 'basic',
    // Must be a raster image (PNG/JPEG) — chrome.notifications does not accept SVG data URIs,
    // which was silently failing with "Unable to download all specified images."
    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAACxElEQVR4nO2azWsTQRjGn9nsbj4bYwwYoy3YVusH1SIiNghVxEsRvBRvpSCCCKKgHut/0HrxICIqogdvihVBhZ5qFVFJD9JCGz8xTT9sSZom6WaT9RRIMllMMmt2F/Z3yzvZmeeZ9x1mdhICFULX4opamx7ERoOkWpwKGk14JZVGuNIPRhcP0Bo5tQYjU6qVqwyYhaJm7l9fNDrEjLNfiukzYBnQG8uA3lgG9IbXukORJ+jvtiPcKeJQm4CAh4PPRaAoQFpSEE8U8O1PHpGfOUzMSoj8yjGNp9lGRghw/pgLl066EfDUntgXU1lceJRoeFxNMuC2E9wd8qFvt1j3sx4HWxUzG+A54M4gLV7OA08+ZPAsksX0vIzURgE+J4ddW3mEO0QMHHagzW9jHZ7dwFDYhRN7ysUnMwoG763i4/fy+l5OFbCckvAuKuHmmxT6ux3o7RCYxmdaAyJP8OlGAH53eRlcfJzA80iWSVitMBXg0XaBEh9dkjE21RzxAKOB3nZ60Y7PSFCaeEBnWgPBTbT/6KJMxfaHeLy+ukW1n+Gna3jwNt2QBqYMeJ3042mpue9HTAaSmQIVc4lVr2/+G0wlFE/SBtoDdJdfYjK2X18AABxsFfDyip9l2DKYMvA+KlGxvq76d2MW2Ax8zWFlvTwLXUEep/bZmUTVA5OBDVnBrfF1Kj5y1ou92zQ/6FaF+X3g/kQak3PlpRTwcBi77MfwaQ96WgW0OAgEG0HIZ8NxjUtMk+O010nw8NxmHNnZ2LlGt32gSDKjYOD2CkZepbCWrW8+ZuIypufpza9WNL+Z89gJzvQ4EO4UcWCHAL+boMXBQcorSGUV/F7NY24pj88/cpiMSphdaFw8YF0t6o9lQG8sA3pjGdAb8xtQ+wXcDMRGg8T8GQDU/4dgZIqaucqAGSjVyqk1GJVKjaqCjXZKVZvcv44n3+ChzRfzAAAAAElFTkSuQmCC',
    title: title,
    message: message
  });
}

// ─── Auto-sync duplicate guard ──────────────────────────────────────────────
// content.js runs in every frame (all_frames:true) and multiple frames can each
// independently find the schedule (the top frame recurses into iframes, and the
// iframe's own content-script copy finds it directly), so a single page load can
// fire two+ autoSync messages. Fast page reloads can double-fire too. Without a
// guard the confirmed/immediate path would call runSync() more than once — two
// GCal tabs, two imports. This lock/debounce collapses those into one sync.
var autoSyncInProgress = false;
var lastAutoSyncAt = 0;
var AUTO_SYNC_DEBOUNCE_MS = 15000;

// ─── Message listener ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  // Runs the whole GCal import (open tab, inject, wait, close) in this
  // long-lived service worker so it isn't cut short if the popup closes.
  if (message.action === 'performImport') {
    runSync(message.events, message.agentName)
      .then(function(result) {
        if (!result || !result.success) {
          sendResponse({ success: false, error: (result && result.error) || 'Import error' });
        } else {
          sendResponse({ success: true, result: result });
        }
      })
      .catch(function(err) {
        sendResponse({ success: false, error: err.message });
      });
    return true; // keep the message channel open for the async response
  }

  if (message.action !== 'autoSync') return;

  // Collapse duplicate triggers from other frames / rapid reloads into one sync.
  // lastAutoSyncAt is stamped synchronously here so a near-simultaneous second
  // message (before the first even reaches the storage callback) is still caught.
  var nowTs = Date.now();
  if (autoSyncInProgress || (nowTs - lastAutoSyncAt) < AUTO_SYNC_DEBOUNCE_MS) {
    sendResponse({ success: false, duplicate: true });
    return true;
  }
  lastAutoSyncAt = nowTs;

  var events    = message.events;
  var agentName = message.agentName;
  var eventCount= message.eventCount;

  chrome.storage.local.get(['autoSyncConfirmed', 'autoSyncOffsetHours'], function(cfg) {
    if (cfg.autoSyncConfirmed) {
      // Already confirmed once before — import immediately, no popup needed,
      // reusing whichever +/-1hr offset was picked on that first confirmation.
      autoSyncInProgress = true;
      var adjusted = shiftEvents(events, cfg.autoSyncOffsetHours || 0);
      runSync(adjusted, agentName)
        .then(function(result) {
          if (result && result.success) {
            var label = result.count !== null && result.count !== undefined ? result.count + ' events' : eventCount + ' events';
            notify('Nice → GCal: Synced ✓', label + ' imported to "Nice Schedule' + (agentName ? ' - ' + agentName : '') + '"');
            sendResponse({ success: true, result: result });
          } else {
            var err = (result && result.error) || 'Unknown error';
            notify('Nice → GCal: Sync failed', err, true);
            sendResponse({ success: false, error: err });
          }
        })
        .catch(function(e) {
          notify('Nice → GCal: Error', e.message, true);
          sendResponse({ success: false, error: e.message });
        })
        .then(function() {
          // Always release the lock and restart the quiet window from completion,
          // whether the import succeeded or failed.
          autoSyncInProgress = false;
          lastAutoSyncAt = Date.now();
        });
      return;
    }

    // First time (or reset) — store as pending, popup will show confirmation when opened
    chrome.storage.local.set({
      pendingAutoSync: { events: events, agentName: agentName, eventCount: eventCount }
    }, function() {
      if (chrome.runtime.lastError) {
        sendResponse({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      notify(
        'Nice Schedule Ready to Import',
        eventCount + ' events found for ' + (agentName || 'your schedule') + '. Click the extension icon to confirm — future syncs will import automatically.'
      );
      sendResponse({ success: true, pending: true });
    });
  });

  return true;
});
