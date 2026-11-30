---
description: "Using the built-in Data Dashboard to monitor projects, inspect participants, check data quality and human-detection signals, review telemetry and DOM session playback, debug errors, and export datasets."
---

# Data Dashboard

<SmileText/> includes a built-in **Data Dashboard** for monitoring live and
testing data directly from your study database. Open it from the database icon
in the `/dev/` navigation rail during local development, or from `/dev/` on a
deployed study after authenticating with your dev password.

By default, the dashboard lists projects belonging to the current repository's
`owner` and `repo`, split into **Real** (`live`) and **Testing** (`test`)
modes. Set `SMILE_DASHBOARD_SCOPE=all` on the server to view every project in a
shared database (see
[Downloading your data](/coding/datastorage#downloading-your-data)).

## General approach

The dashboard is organized around three principles:

1. **Transparent signals instead of opaque scores.** The dashboard does not
   collapse participant behavior into a single bot score or automatically
   exclude records. Instead, it computes explicit behavioral flags and
   distributions from interaction streams, environment metadata, and
   self-reported survey answers. You decide exclusion criteria while seeing the
   underlying counts, timings, and traces.
2. **Project distributions first, individual drill-down second.** The
   **Overview** tab summarizes timing, routes, conditions, interaction
   distributions, feedback, devices, and geography across the whole project so
   you can spot outliers or systemic issues early. From there, you can filter
   the **Participants** list and inspect any single participant's data,
   telemetry, console logs, and optional DOM replay.
3. **Heavy streams and private fields stay separate from experiment data.**
   Streaming interaction telemetry (`interaction_chunks`), opt-in DOM
   recordings (`dom_replay_chunks`), captured console logs (`console_logs`),
   and personally identifiable data (`private_data`) are stored in separate
   database tables from `participants.data`. They do not count toward the 4 MB
   per-save payload limit on `participants.data`, and `private_data` is never
   loaded or exported unless you explicitly request it.

## Dashboard views

After selecting a project in the left sidebar (searchable and groupable by last
updated, branch, repository, or owner), four workspace tabs are available:

### Overview

Aggregate project summary and distributions:

- **KPI strip:** Total and consented participant counts, completed count and
  completion rate, in-progress vs. withdrawn counts, median study duration and
  total stored data size, and a save-issues counter that opens the **Errors**
  tab.
- **Time & Duration:** Histograms of participation by day of week, hour of day,
  and total study duration (2-minute bins up to 60 minutes, 5-minute bins up to
  90+ minutes).
- **Route Durations:** Combined route selector and per-route duration histogram
  (5-second bins up to 1 minute, 1-minute bins up to 30+ minutes), summing
  repeated visits to the same route per participant.
- **Conditions & Recruitment:** Counts by recruitment service and by each
  between-subjects condition.
- **Interaction Signals & Human Detection:** Study-wide histograms of pointer
  moves, clicks, center-click percentage, keystrokes, tab blurs, and hidden
  time, alongside counts of triggered human-detection flags across tracked
  participants.
- **Participant Feedback, Quiz & Withdraw:** Distributions for built-in
  feedback ratings, quiz attempt counts, and scrollable lists of free-text
  feedback comments and reported technical issues.
- **Demographics** and **Device & Environment:** Breakdowns of demographic
  responses, device class, OS, browser, and viewport size.
- **Geographic Distribution:** World and US choropleth maps alongside country,
  city/region (from IP), timezone, and browser language breakdowns.

### Participants

A filterable, sortable list of participants paired with a six-tab inspector.

You can search by participant ID, recruitment channel, error message, or device
type, and filter by:

- **Status:** All, Completed, In progress, Withdrawn, Save/console errors, or
  Flagged (one or more human-detection flags triggered).
- **Device & environment:** Desktop, Tablet, Mobile, Non-desktop, TV/Other,
  WebDriver detected, Self-reported AI/tools, or Self-reported assistive tech.

Each row displays recruitment channel, device icon, compact progress chevrons
across timeline stages, duration, data size, and status or flag pills.
Selecting a participant opens the inspector:

- **Summary:** Completion status, start/end timestamps in both UTC and the
  participant's local timezone, route order and visit durations, assigned
  conditions and randomized branches, built-in survey answers, device and
  network metadata, shared-IP matches within the same project, linked prior
  sessions (`previousParticipantIds`), and an on-demand button to load
  `private_data` (recruitment IDs, withdraw form, browser fingerprint).
- **Data:** Per-route tables of `pageData_*` entries (trials, forms, quiz
  attempts) grouped by visit.
- **Logs:** Captured client console messages (`log`, `warn`, `error`,
  `exception`) for that participant, with severity filtering, search, and
  one-click copy of structured debugging context for coding agents.
- **Telemetry:** Full-session and per-visit kinematic breakdown of pointer
  movement, click geometry, keystroke dynamics, scrolling, copy/paste events,
  tab focus/visibility attention intervals, and triggered human-detection flags
  with exact values.
- **Playback:** Opt-in `rrweb` DOM session replay for routes recorded with
  `meta: { recordDOM: true }` (or `VITE_RECORD_DOM=true`). Supports playing a
  single visit or switching to **Full session** mode to play all recorded
  visits sequentially, speed controls (`0.5x`–`4x`), a timeline scrubber with
  markers for clicks, keypresses, pastes, step changes, blur/hidden spans, and
  console errors, a clickable event feed, and a floating keycap overlay for
  non-input task keypresses. See
  [Session DOM replay](/coding/datastorage#session-dom-replay-recorddom) for
  configuration and privacy defaults.
- **Raw JSON:** Inspect or copy the participant's raw `data` or `resume` JSON
  payload, or delete a record.

### Errors

Project-wide view of data-collection problems:

- **Save failures, oversize records, and warnings:** Participants whose saves
  failed, exceeded the per-save payload limit, or triggered `smileWarnings`
  (for example, non-JSON values such as `NaN`, `Date`, `Map`, or `Set`
  converted during serialization).
- **Console logs & exceptions:** Captured browser warnings, errors, and
  uncaught exceptions across participants and pre-consent sessions, with scope,
  level, and severity sorting plus one-click copy formatted for debugging with
  a coding agent.

### Export

Download participant records for the selected project as either:

- **JSON (`smiledata` format):** A JSON array `[{ id, ...data }]` ready for
  [`smiledata`](/analysis#python-analysis-library-smiledata).
- **CSV (summary):** A flat participant-level table.

Export options:

- **Filter:** All records, Consented and completed, or Consented.
- **Deduplicate linked rows** (enabled by default): Omits earlier rows
  superseded by `previousParticipantIds`.
- **Include interaction telemetry summaries and human-detection flags**
  (disabled by default): Adds a non-PII `telemetry` summary object (or flat
  `telemetry_*` columns in CSV) with event/pointer/click/keystroke/clipboard/
  attention totals, `hasDomReplay`, `webdriver`, and triggered flag codes,
  without including raw streams or `private_data`.
- **Include `private_data`** (disabled by default): Includes recruitment IDs,
  withdraw responses, and browser fingerprint, with a PII warning when enabled.

## Data quality checks

The dashboard supports four categories of quality checks during piloting and
active data collection.

### 1. Interaction telemetry and human-detection flags

After consent, <SmileText/> streams compressed interaction telemetry chunks to
the `interaction_chunks` table. From those streams and browser metadata, the
dashboard extracts four modalities:

- **Pointer kinematics:** Move count, speed (mean, SD, 95th percentile),
  acceleration, jerk, angular turn rate, low-to-high speed FFT power ratio,
  pause fraction (`< 20 px/s`), and teleport clicks (clicks with zero preceding
  pointer moves).
- **Click geometry and timing:** Click count, geometric center-click ratio
  (clicks within 2% of the target element's center), double-click rate, clicks
  per minute, and inter-click interval mean and coefficient of variation.
- **Keystroke dynamics:** Keystroke count, hold dwell time (mean, SD, and 0 ms
  zero-dwell fraction), inter-key interval (mean, SD, CV), and coarse key
  categories (`char`, `backspace`, `enter`, `nav`, `modifier`, `other`). Raw
  typed characters are never recorded in interaction telemetry.
- **Scroll, clipboard, attention, and trust:** Scroll velocity and inter-scroll
  interval, copy and paste event counts and character lengths, window
  focus/blur counts, total tab-hidden duration, and `event.isTrusted === false`
  counts.

From these features, the dashboard evaluates nine transparent flags:

| Flag | Default threshold | Severity | What it indicates | Caveats to check |
| --- | --- | --- | --- | --- |
| **Untrusted events** (`untrusted_events`) | `> 0` events with `event.isTrusted === false` | High | Input dispatched programmatically by a script or browser extension rather than physical user input. | Some accessibility or password-manager extensions can synthesize click or input events. |
| **Webdriver detected** (`webdriver`) | `navigator.webdriver === true` | High | Browser controlled by an automation tool (Playwright, Selenium, Puppeteer, or an automated browser agent). | Expected during your own automated Playwright test runs. |
| **Clicks without mouse movement** (`no_pointer_moves`) | `>= 3` clicks and `0` pointer moves | High | Scripted clicks jumping directly to targets without moving a cursor. | Also normal on touchscreens (mobile/tablet) or keyboard-only navigation; check device class and assistive-tech reports. |
| **Center-clicking** (`center_clicks`) | `>= 5` clicks and `>= 40%` within 2% of target centers | Medium | Automated scripts typically click exact element centers, whereas human clicks scatter across targets. | Keyboard-activated buttons or assistive technologies can also trigger exact center coordinates. |
| **Zero-dwell typing** (`zero_dwell_typing`) | `>= 10` keys and `>= 50%` with `0 ms` hold time | High | Programmatic key dispatch or form injection; physical keypresses last tens of milliseconds. | Autofill extensions or virtual keyboards on some mobile browsers can produce 0 ms dwell events. |
| **Constant key dwell** (`constant_typing_cadence`) | `>= 15` keys and hold-time SD `< 3 ms` | Medium | Unusually uniform key hold times, consistent with scripted typing. | Check alongside `zero_dwell_typing` and actual dwell mean in **Telemetry**. |
| **Pasting detected** (`heavy_paste`) | `>= 1` paste (High if `>= 2` pastes or `>= 80` chars) | Medium / High | Text pasted into the experiment, often indicating answers copied from external tools or LLMs. | Harmless if a task asks participants to paste an ID or code; check which route the paste occurred on in **Telemetry** or **Playback**. |
| **Copying detected** (`copy_detected`) | `>= 1` copy (High if `>= 2` copies or `>= 80` chars) | Medium / High | Text copied from the experiment page, often to paste prompts or questions into external tools or LLMs. | Check the route where the copy occurred (copying a completion code on the thanks page is expected). |
| **Frequent tab switches** (`frequent_tab_away`) | `>= 5` blurs or `>= 60 s` hidden | Low | Participant left the tab repeatedly or for an extended period (multitasking, interruptions, or looking up answers). | Common in longer studies; compare against the study-wide blur and hidden-time distributions on **Overview**. |

### 2. Timing, comprehension, and engagement

- **Speeding and stalling:** Check the **Duration (min)** histogram and
  per-route **Route Durations** on **Overview** to spot participants who rush
  through instructions or tasks, or stall on a specific view.
- **Comprehension loops:** Check quiz attempt counts in **Participant Feedback,
  Quiz & Withdraw** and inspect individual quiz visits in the participant
  **Data** tab.
- **Reloads and incomplete sessions:** Inspect the route timeline and visit
  breakdown in **Summary** (and [`reloads_df()`](/analysis#finding-participants-who-reloaded)
  in `smiledata`) to see where participants reloaded, dropped out, or withdrew.
- **Participant feedback and reported issues:** Read the scrollable **Feedback
  Comments** and **Issues Reported** lists on **Overview** to catch unclear
  instructions, broken media, or UI bugs early.

### 3. Device, environment, and duplicate sessions

- **Device compliance:** Filter by device class (`desktop`, `tablet`, `mobile`,
  `non_desktop`, `tv_other`) and inspect viewport sizes if your task requires a
  desktop screen or specific input hardware.
- **Self-reported tools and accessibility:** Filter by **Self-reported AI/tools**
  or **Self-reported assistive tech** collected by the built-in device survey so
  you can interpret behavioral flags accurately (for example, distinguishing an
  assistive-technology user from a scripted bot).
- **Shared IP addresses:** The participant **Summary** tab highlights when other
  participant rows in the same project share an IP address, helping detect
  duplicate submissions (while keeping in mind shared campus, office, or
  household networks).
- **Linked sessions:** Rows linked via `previousParticipantIds` are surfaced in
  **Summary** and deduplicated automatically on export when **Deduplicate linked
  rows** is checked.

### 4. Technical integrity and visual verification

- **Save errors and payload size:** Monitor **Save issues** on the KPI strip and
  the **Errors** tab for failed saves, participants approaching or exceeding the
  4 MB compressed save limit, and `smileWarnings` about non-JSON data types.
- **Client console errors:** Review project-wide and per-participant **Logs**
  for runtime exceptions or warnings participants hit in browsers you did not
  test locally.
- **Session replay:** When `recordDOM` is enabled on key routes, use **Playback**
  to verify visually how stimuli, layouts, scrolling, and task keypresses
  actually appeared to a participant — especially when investigating a bug
  report, an unusual RT pattern, or a flagged session.
