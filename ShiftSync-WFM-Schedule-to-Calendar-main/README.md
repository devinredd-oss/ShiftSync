# ShiftSync — WFM Schedule to Calendar

A Manifest V3 Chrome extension that copies the work schedule an agent is already
viewing in **NICE WFM (WebStation)** into that agent's **Google Calendar**, by
generating a standard ICS file and importing it through Google Calendar's own
import screen.

> **Single purpose:** read the schedule the user is viewing in NICE WebStation →
> generate an ICS file → import it into the user's Google Calendar. Nothing else.

This README is written for reviewers (including security review). For the data
policy see [PRIVACY_POLICY](./PRIVACY_POLICY.md); for the security posture and
risk analysis see [SECURITY.md](./SECURITY.md).

---

## What it does

- Reads the weekly schedule displayed on a NICE WebStation page.
- Converts it, **locally in the browser**, into a standard `.ics` calendar file.
- Imports that file into a dedicated Google Calendar ("Nice Schedule – [Name]")
  using Google Calendar's built-in import screen.
- Optional: auto-sync on page load (confirm once, then automatic), manual sync
  button, and an ICS download option.

## How it works (data flow)

```
NICE WebStation page                Chrome extension (local)              Google
────────────────────                ────────────────────────              ──────
weekly schedule (DOM text) ──read──► parse schedule → build ICS ──import──► user's
                                     (all in-browser, no network)          Google
                                                                           Calendar
```

1. `content.js` reads the visible schedule text from the WebStation page.
2. `background.js` builds an ICS string in memory (no network calls).
3. `background.js` opens Google Calendar's import page in a background tab,
   attaches the ICS to the page's file input, selects the target calendar, and
   clicks **Import**, then closes the tab.

There is **no developer backend**. The only place schedule data goes is the
user's own Google Calendar, via Google's own import UI.

## Architecture / files

| File | Role |
|------|------|
| `nice-gcal-v2/manifest.json` | MV3 manifest — permissions, host permissions, content-script registration |
| `nice-gcal-v2/content.js` | Injected into NICE pages; parses the schedule and detects the agent name |
| `nice-gcal-v2/background.js` | Service worker; ICS generation, the Google Calendar import routine, and a home→schedule redirect |
| `nice-gcal-v2/popup.js` / `popup.html` | Toolbar popup UI (manual sync, ICS download, settings) |
| `nice-gcal-v2/icons/` | Toolbar/store icons |

## Permissions

| Permission | Why it is needed |
|------------|------------------|
| `activeTab` | Access the active NICE tab when the user clicks "Sync This Agent" |
| `scripting` | Run the schedule reader on the NICE page and the import routine on the Calendar page (no remote code) |
| `tabs` | Open/await/close the Calendar import tab; identify the active NICE tab; redirect the WebStation home page to the weekly view |
| `storage` | Save local preferences (auto-sync flag, calendar-name override, confirmation flag) |
| `notifications` | Report the result of an automatic sync |
| host: `*.nicecloudsvc.com`, `toast.nicecloudsvc.com` | Read the schedule the user is viewing |
| host: `calendar.google.com` | Import the schedule into the user's Google Calendar |

## What it does NOT do

- No `fetch` / `XMLHttpRequest` / `WebSocket` / `sendBeacon` — **no programmatic
  network requests to any server.**
- No `eval` / `new Function` / remote code — all logic ships in the package.
- No analytics, telemetry, ads, or third-party services.
- No access to credentials, cookies, browsing history, or any page outside the
  two permitted domains.
- Does not modify NICE WFM data (read-only on WebStation).

## Loading it for review (unpacked)

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → select the `nice-gcal-v2/` folder.
3. Open a NICE WebStation weekly schedule and use the toolbar popup.

## Disclaimer

ShiftSync is an independent tool and is not affiliated with, endorsed by, or
sponsored by NICE Ltd. or Google LLC. "NICE," "WebStation," and "Google Calendar"
are trademarks of their respective owners.
