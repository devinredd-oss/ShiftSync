# Security Overview — ShiftSync

This document is written for security review. It describes what the extension
does, its data flows, an honest assessment of the risk considerations a reviewer
(or Google's automated tooling) will raise, and the mitigations available.

## Summary

ShiftSync is a Manifest V3 Chrome extension with a single purpose: copy the
schedule a user is viewing in NICE WFM (WebStation) into that user's Google
Calendar via a standard ICS import. All processing happens locally in the
browser. The extension has **no backend server** and makes **no programmatic
network requests**.

## Verified properties (audit these in-repo)

- **No network APIs.** No `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, or
  `EventSource` anywhere in the code.
- **No remote code.** No `eval`, `new Function`, `importScripts`, or
  `document.write`. All executed code ships inside the package.
- **One external URL** in the entire codebase:
  `https://calendar.google.com/calendar/r/settings/export` (Google Calendar's
  import page). The NICE schedule URL is constructed for a same-domain redirect.
- **No telemetry / analytics / ads / third-party services.**

## Data flows

| Data | Source | Destination | Transport |
|------|--------|-------------|-----------|
| Parsed schedule (activity labels + start/end times) | NICE WebStation page (DOM text) | User's Google Calendar | Google Calendar's own ICS import UI, using the user's existing signed-in session |
| Agent name (and, in manager views, name + employee ID on screen) | NICE WebStation page | Used locally to name/select the target calendar; included in the imported calendar's name | — |
| Preferences (auto-sync flag, calendar-name override, confirmation flag) | User input in popup | `chrome.storage.local` (on device) | Never transmitted |

The **only** data that leaves the device is the user's own schedule being
imported into the user's own Google Calendar — mechanically identical to a user
manually importing an ICS file.

## What the extension accesses

- **NICE WebStation** (`*.nicecloudsvc.com`, `toast.nicecloudsvc.com`): reads the
  visible text of the schedule page to locate and parse the weekly schedule.
- **Google Calendar** (`calendar.google.com`): drives the built-in import screen
  to create events. Uses the user's existing session; does not access Google
  credentials.
- **Local storage**: preferences and, transiently during a sync, the parsed
  events.

It does **not** read credentials, cookies, other NICE screens, browsing history,
or anything outside the two permitted domains.

## Permissions requested

`activeTab`, `scripting`, `tabs`, `storage`, `notifications`; host access to
`*.nicecloudsvc.com`, `toast.nicecloudsvc.com`, and `calendar.google.com`. Each
is justified in the [README](./README.md#permissions).

## Risk considerations (honest assessment)

A reviewer will reasonably flag the following. None reflect observed malicious
behavior, but each is a legitimate consideration:

1. **Powerful capability surface.** `scripting` + host access to the NICE and
   Calendar domains + `tabs` together allow reading page content and automating
   tabs. Google's heuristics flag this capability regardless of intent — it is the
   most likely reason for the "high-risk" classification.
2. **Content-script injection into an internal system.** The extension reads DOM
   text from NICE WebStation, an internal workforce-management system.
3. **Session-driven Calendar import.** The import is performed by automating the
   user's signed-in Google Calendar UI rather than through a consented OAuth API
   scope.
4. **Manager-view PII.** In a manager view, the on-screen schedule can include
   another agent's name and employee ID; the parser reads whatever schedule is
   displayed.
5. **Distribution.** Public Chrome Web Store distribution implies future
   auto-updates that are outside IT's control unless the extension is managed.

## Mitigations / hardening options

- **Managed deployment.** Distribute as a force-installed / allowlisted extension
  via Google Workspace admin rather than the public Web Store, so IT pins the
  version and controls updates.
- **Scope to the user's own schedule.** Restrict to the self-service view and
  remove the manager-view path so other agents' name/ID are never read.
- **Keep data in-tenant.** Sync to a Toast-managed Google Workspace calendar
  rather than a personal Google account.
- **Prefer the Calendar API.** Replace the UI automation with the Google Calendar
  API using a least-scope, revocable OAuth token, removing the session-driven
  automation concern.
- **Narrow host permissions** to the exact schedule paths if feasible.

## Reporting

Security questions or findings: **devinredd1@gmail.com**. The full source is in
this repository for audit; reviewers are welcome to request a code walkthrough.
