# Data Dashboard, Access Scoping, Console Logs, and Interaction Telemetry (#52, #45, #39, #40)

Status: Phases 1–4A done (2026-11-30); Phase 4B (wireframe canvas fallback) deferred to #86. Builds on `plans/sync_engine.md` (merged on `main`) and follows the dev tools token system in `plans/dev_tools_theming.md` (`#66`).

## Goal

Design and build four connected features so their database tables, API contracts, recording formats, and UI fit together without rework:

1. **Access scoping (`#52`)** — consistent project-level and table-level authorization across all read, export, and delete endpoints.
2. **Data dashboard (`#45`)** — a study-focused dev mode dashboard for monitoring recruitment, inspecting participants and trial data, spotting save/runtime errors, flagging likely non-human sessions, exporting `smiledata`-ready datasets, and replaying sessions.
3. **Console log capture (`#39`)** — client-side log/warning/error/exception capture (including pre-consent failures) persisted to `console_logs` and browsable in the dashboard.
4. **Interaction telemetry, human detection, and playback (`#40`)** — lightweight binary interaction streams across all post-consent views (incorporating the mouse, click, scroll, and keystroke signals from `sunflower_capstone`), plus per-route opt-in DOM recording (`rrweb`) configured through `design.js` route `meta`.

---

## What is already in place (from `plans/sync_engine.md`)

- `participants` (`src/runtime/server/database/schema.ts`) already has indexed status and diagnostic columns maintained by the server on every save: `consented`, `done`, `withdrawn`, `recruitment_service`, `started_at`, `ended_at`, `data_bytes`, `save_count`, `oversize`, `last_error`, `rev`, with `resume` stored separately from `data`, and indexes on `(project_id, updated_at)` and `(project_id, done)`.
- `console_logs` (`#39`) and `interaction_chunks` (`#40`) exist in migration `0001_sync_engine.sql` with deduplicating unique keys and `ON DELETE CASCADE`. Both are empty.
- `deleteParticipant()` in `src/runtime/server/utils/participant-save.ts` deletes a participant and all child rows in one transaction; no HTTP route calls it yet.
- `src/runtime/server/utils/read-body.ts` accepts gzipped request bodies with wire and unzipped size limits and `data.smile` refusal markers.
- `src/runtime/core/sync/loop.js` implements retry, backoff, offline recovery, keepalive close handling, and send-rate caps.
- Linked rows: when a participant's token is refused, their browser saves to a new row whose `data.previousParticipantIds` lists the earlier row ID(s).

---

## Settled Design Decisions

### 1. Project and table access scoping (`#52`)

- **Project scope:**
  - Default (`SMILE_DASHBOARD_SCOPE=repo`, or unset): scoped to the deployment's `owner` and `repo` from `getCurrentProjectScope()`. Within a deployment, `branch` and `mode` (`live` / `test`) vary, so the dashboard groups projects by `branch` under `Real` and `Testing` tabs.
  - Opt-in database-wide mode (`SMILE_DASHBOARD_SCOPE=all`, read at runtime from `process.env` like other access settings in `src/runtime/server/utils/dev-auth.ts`): lists every project in the linked Turso/SQLite database and enables owner/repo grouping alongside branch and last-updated views.
- **Per-table read policy:**
  - `projects`, `participants`, `console_logs`, `interaction_chunks`, `dom_replay_chunks`: require dev auth (`requireDevAuth`) and active project scope check.
  - `private_data` (`recruitmentInfo`, `withdrawData`, `browserFingerprint`): readable inside the dashboard UI under normal dev auth so researchers can look up a participant by recruitment ID or inspect withdraw reasons and webdriver flags. Excluded from default exports unless the user explicitly checks "Include private data".
- **Auth consistency:**
  - Normalize `GET /api/participants/:id`: participant-cookie access continues to allow a participant to read only their own row; dev-session fallback checks project scope (and fails with 403/404 if out of scope or dev access is disabled on a deploy).
  - Every dashboard read, export, and delete endpoint goes through one shared helper (`requireProjectAccess(event, projectId)`).

### 2. Dual-layer interaction recording (`#40`)

Two independent layers serve different jobs:

| Layer | Where it runs | Stored in | Purpose |
| --- | --- | --- | --- |
| **Lightweight telemetry** | All post-consent views (configurable on/off globally or per route) | `interaction_chunks` | Human/bot detection, attention/tab-away tracking, wireframe/cursor replay, `smiledata` mouse/typing analysis |
| **Opt-in DOM replay (`rrweb`)** | Only views with `meta: { recordDOM: true }` in `design.js` | `dom_replay_chunks` | High-fidelity visual playback of specific task or instruction views |

- **Privacy and bundle isolation for `rrweb`:**
  - Off by default on every view, including all built-in views (`consent`, `demograph`, `device`, `withdraw`, `feedback`, `thanks`).
  - Defaults to `maskAllInputs: true` unless overridden explicitly per route (`meta: { recordDOM: { maskInputs: false } }`).
  - Dynamically imported only when entering a route with `meta.recordDOM` enabled (kept as an optional dependency so experiments that never enable it ship zero `rrweb` code).
  - Start recording only after the view mounts and `usePreload` completes, so the initial full DOM snapshot captures the rendered view rather than a loading state; stop and flush on route leave.
  - **WebGL / `<canvas>` limitation:** `rrweb` does not record WebGL or `<canvas>` pixels by default (and enabling canvas capture is heavy). Skip canvas recording and document clearly in `docs/` that `meta.recordDOM` is intended for DOM-based views, while lightweight telemetry still captures pointer, click, and timing data on canvas/WebGL views.

### 3. Human-detection signals (incorporating `sunflower_capstone`)

From `sunflower_capstone` (`src/core/MainApp.vue` and `analysis/tools/features_v2.py`), four input modalities distinguish human participants from scripts and computer-use agents:

1. **Pointer kinematics (`pointermove` at ~60 Hz, with `pointerType`):**
   - Sampled `(dt, x, y)` yields speed (`mean`, `std`, `p95`), acceleration (`mean`, `std`), jerk (`mean`, `std`), angular turn rate (`mean`, `std`), low-to-high speed FFT ratio (`speed_fft_ratio`), and pause fraction (`speed < 20 px/s`).
   - Also flags `moveCount === 0` prior to clicks (cursor teleporting).
2. **Click geometry and timing (`click`, `dblclick`, `contextmenu`):**
   - Automated agents frequently click the exact geometric center of target elements (`relativeX ≈ 0.5, relativeY ≈ 0.5`).
   - Record click `(x, y)`, target bounding box (`targetW`, `targetH`), normalized relative click position (`relX`, `relY` quantized 0–255), target identifier (`tag#id` or `data-testid` via chunk string table), button/type, and `event.isTrusted`.
   - Yields inter-click interval (`ici_mean`, `ici_cv`), double-click rate, clicks/min, and center-click ratio (fraction of clicks within e.g. 2% of target center).
3. **Keystroke dynamics (`keydown` + `keyup`, privacy-preserving):**
   - Pair `keydown` and `keyup` on the client to emit **inter-keystroke interval (IKI)**, **key hold duration (dwell time)**, coarse **key category** (`char`, `backspace`, `enter`, `nav`, `modifier`, `other`), modifier flags, and `isTrusted`.
   - Never record actual character values. Constant dwell/IKI or `dwell === 0` flags synthetic typing while remaining PII-free.
4. **Paste, attention, scroll, and environment:**
   - `paste` and `copy` events with character length only (no clipboard text) to catch LLM copy-paste on open-ended items.
   - `scroll` (window and scrollable containers, 30 Hz) yielding scroll rate, inter-scroll interval, and scroll velocity (`mean`, `std`, `p95`).
   - `focus` / `blur` / `visibilitychange` (count and total hidden ms), `resize`, page reloads (`visit_N > 0`), unusually short route durations, and `navigator.webdriver` (already captured in `private_data.browserFingerprint`).

Dashboard presentation: show transparent, inspectable metrics and configurable flags (not an opaque single "bot score").

### 4. Dashboard visual patterns and theming (`#45` + `#66`)

- Reuse the compact visualization patterns from the lab's `intake` dashboard:
  - `MiniBarChart`: horizontal mode as pure CSS bars with right-aligned labels, counts, and optional footer rows; vertical mode rebuilt as a zero-dependency SVG histogram/bar chart (avoiding `@unovis/vue` in `@nyuccl/smile-nuxt`'s runtime dependencies) with hover tooltips, `tickInterval`, and `fullWidth`.
  - `RouteDurationCharts`: route pill selector paired with a duration histogram.
  - `RouteOrder`: vertical subway-line sequence of visited routes with per-route `timeDelta`.
  - `DataExport`: record-count download cards for All / Completed / Consented exports.
- Style all new dashboard components with `--sd-*` semantic dev tokens inside `.sd-root` (`plans/dev_tools_theming.md`), with no hard-coded Tailwind palette colors.

---

## Schema and Binary Stream Specification

### Migration `0002_dashboard_telemetry.sql`

Keeps `0001_sync_engine.sql` intact and adds only what is needed for fast list queries (without decompressing BLOBs) and opt-in DOM replay:

1. **`console_logs` additions:**
   - `error_count INTEGER NOT NULL DEFAULT 0` (counts `error` + `exception` entries in the batch)
   - `warn_count INTEGER NOT NULL DEFAULT 0`
2. **`interaction_chunks` additions (retry-idempotent per-chunk aggregates):**
   - `move_count INTEGER NOT NULL DEFAULT 0`
   - `click_count INTEGER NOT NULL DEFAULT 0`
   - `center_click_count INTEGER NOT NULL DEFAULT 0` (clicks within central 2% of target element with `w >= 16, h >= 16`)
   - `key_count INTEGER NOT NULL DEFAULT 0`
   - `paste_count INTEGER NOT NULL DEFAULT 0`
   - `untrusted_count INTEGER NOT NULL DEFAULT 0`
   - `blur_count INTEGER NOT NULL DEFAULT 0`
   - `hidden_ms INTEGER NOT NULL DEFAULT 0`
   - Because each chunk insert uses `ON CONFLICT DO NOTHING` on `(participant_id, route, visit, seq)`, SQL `SUM(...)` over these columns is exact even when a chunk is retried after a lost response.
3. **New table `dom_replay_chunks`:**
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE`
   - `route TEXT NOT NULL`
   - `visit INTEGER NOT NULL`
   - `seq INTEGER NOT NULL`
   - `stream BLOB NOT NULL` (gzipped JSON array of `rrweb` events for this flush)
   - `event_count INTEGER NOT NULL DEFAULT 0`
   - `t_start INTEGER`, `t_end INTEGER` (ms since epoch)
   - `created_at INTEGER NOT NULL`
   - Unique index on `(participant_id, route, visit, seq)`.
   - Also deleted inside `deleteParticipant()`.

### Lightweight binary stream v1 (`interaction_chunks.stream`, gzipped)

Chunk header:
- `version` (uint8 = 1), `flags` (uint8)
- `tStartWallMs` (float64 — wall-clock anchor so chunks align with `Date.now()` trial timestamps)
- `viewportW` (uint16), `viewportH` (uint16)
- `stringTableCount` (uint16), followed by `stringTableCount` length-prefixed UTF-8 strings (`uint16 byteLen` + bytes) holding target identifiers (`button#next`, `[data-testid=...]`) and stepper paths.

Repeated events (each begins with `deltaMs: uint16` from a monotonic clock + `type: uint8`):

| Type | Name | Payload |
| --- | --- | --- |
| `0` | `pointermove` | `x(u16)`, `y(u16)`, `meta(u8: pointerType + isTrusted)` |
| `1` | `click` | `x(u16)`, `y(u16)`, `relX(u8)`, `relY(u8)`, `targetW(u16)`, `targetH(u16)`, `targetStrIdx(u16)`, `meta(u8: button + clickType + isTrusted)` |
| `2` | `scroll` | `scrollX(u16)`, `scrollY(u16)`, `deltaY(i16)`, `targetStrIdx(u16, 0=window)` |
| `3` | `key` | `ikiMs(u16)`, `dwellMs(u16)`, `category(u8)`, `meta(u8: modifiers + isTrusted)` |
| `4` | `paste` | `charLen(u16)`, `targetStrIdx(u16)`, `meta(u8: isTrusted)` |
| `5` | `copy` | `charLen(u16)`, `meta(u8: isTrusted)` |
| `6` | `focus` | — |
| `7` | `blur` | — |
| `8` | `visibility` | `state(u8: 0=hidden, 1=visible)` |
| `9` | `resize` | `w(u16)`, `h(u16)` |
| `10` | `step` | `stepPathStrIdx(u16)`, `stepIndex(u16)` |
| `11` | `sync` | `deltaMs(u32)` (emitted when monotonic gap exceeds 65,535 ms) |
| `12` | `layout` | `count(u8)` + `count × [x(u16), y(u16), w(u16), h(u16), role(u8), strIdx(u16)]` (interactive/marked element wireframes on route/step entry and resize, capped at 64 elements, no text content) |

---

## API Surface

All dashboard routes enforce `requireDevAuth` + `requireProjectAccess` (`#52`):

| Method & Path | Purpose | Phase |
| --- | --- | --- |
| `GET /api/projects` | Scoped project list (`repo` or `all`) with participant counts (total, consented, done, withdrawn, errors) and `lastUpdated` | 1 |
| `GET /api/projects/:id/stats` | Aggregated study overview stats for `MiniBarChart` and `RouteDurationCharts` (timing, duration, conditions, demographics, device/webdriver, route durations, save/telemetry health) | 1 |
| `GET /api/projects/:id/participants` | Participant list from indexed status columns + SQL-aggregated log/telemetry counts (no JSON/BLOB parsing), supporting filter/sort params | 1 (extended in 2–3) |
| `GET /api/projects/:id/participants/:participantId` | Single participant record (`data`, status/save columns, `resume` summary, linked `previousParticipantIds` rows) | 1 |
| `GET /api/projects/:id/participants/:participantId/private` | Participant's `private_data` row (dev auth + scope checked; fetched on demand in dashboard UI) | 1 |
| `DELETE /api/projects/:id/participants/:participantId` | Deletes participant and all linked rows via `deleteParticipant()` | 1 |
| `GET /api/projects/:id/export` | Streams JSON (`[{ id, ...data }]`, `smiledata`-compatible) or CSV; query params `filter=all\|completed\|consented`, `format=json\|csv`, `includePrivate=0\|1` (default `0`), `joinLinked=1\|0` | 1 |
| `POST /api/console-logs` | Pre-consent console log ingest (page-issued token, body cap, session row cap, valid `projectId`) | 2 |
| `GET /api/projects/:id/console-logs` | Project-wide and pre-consent (`participant_id IS NULL`) console log viewer | 2 |
| `GET /api/projects/:id/participants/:participantId/console-logs` | Per-participant console logs ordered by `(created_at, seq)` | 2 |
| `POST /api/participants/:id/telemetry` | Participant-auth unified append endpoint (accepts gzipped console logs, lightweight binary chunks, and/or `rrweb` chunks) | 2–4 |
| `GET /api/projects/:id/participants/:participantId/interactions` | Route+visit manifest (`eventCount`, `tStart`, `tEnd`, `hasDomReplay`, per-visit aggregates) and binary chunk retrieval | 3 |
| `GET /api/projects/:id/participants/:participantId/dom-replay` | Retrieves `dom_replay_chunks` for a specific `route` + `visit` | 4 |

---

## Dashboard Information Architecture (`#45`)

Layout inside `SmileDevDashboardView.vue` (wrapped in `.sd-root` tokens):

- **Left project rail (collapsible):**
  - `Real` / `Testing` mode tabs with counts.
  - Search input + grouping toggle (grouped by `branch` / sorted by `lastUpdated` in default `repo` scope; adds `owner` / `repo` grouping when `SMILE_DASHBOARD_SCOPE=all`).
  - Active deployment badge showing current `owner/repo:branch` and database type (`Local SQLite` vs `Turso`).
- **Main workspace (4 project tabs):**
  1. **Overview:**
     - KPI summary cards (total, consented, completed, withdrawn, save/runtime problems, median duration).
     - `MiniBarChart` grids (day of week, hour of day, completion duration, condition balance, recruitment services, demographics, device/OS/browser/webdriver/AI-self-report, and human-detection flag counts once Phase 3 lands).
     - `RouteDurationCharts` (per-route duration histograms).
  2. **Participants:**
     - Filterable, sortable table: ID (short + copy), status (`done` / `in progress` / `withdrawn` / `not consented`), recruitment service, conditions, duration, saves & size, health/error badge (`oversize`, `last_error`, `consoleErrors`), human-detection flag badge (Phase 3), linked-row indicator, created/updated time.
     - Selecting a row opens the **Participant Inspector** (split pane) with 5 tabs aligned on one session clock:
       - **Summary:** status, conditions, `RouteOrder` subway timeline, save health & `smileWarnings`, linked `previousParticipantIds` chain, human-detection summary metrics (Phase 3), and an expandable Private Data section (fetched on demand).
       - **Data / Trials:** structured view of `pageData_*` grouped by route and visit (renders arrays of uniform trial objects as compact tables).
       - **Console Logs (`#39`):** filterable log/warn/error/exception timeline (empty-state placeholder in Phase 1).
       - **Activity & Playback (`#40`):** shared session timeline (routes, trials, focus/blur/hidden bands, pastes, console errors) + per-route player (`rrweb-player` when DOM replay was recorded for that route, viewport/wireframe canvas otherwise; empty-state placeholder in Phase 1).
       - **Raw JSON:** searchable, copyable JSON viewer (`data` and optional `resume` toggle) + Delete participant button with confirmation.
  3. **Errors & Logs:**
     - Project-level debugging view: lists participants with `oversize`, `last_error`, or `smileWarnings` immediately in Phase 1, plus pre-consent (`participant_id IS NULL`) and post-consent console errors once Phase 2 lands.
  4. **Export:**
     - Counts and download controls for All / Completed / Consented records in `smiledata`-compatible JSON or flattened CSV, with an explicit opt-in checkbox (off by default) to include `private_data`.

---

## Phased Implementation Plan

### Phase 1 — Access Scoping (`#52`) + Dashboard v1 (`#45` core)
Works completely on data that already exists today, while establishing every slot `#39` and `#40` will plug into.

1. Add `getDashboardScope()` (`repo` vs `all`) and shared `requireProjectAccess()` helper in `src/runtime/server/utils/project.ts`; normalize `GET /api/participants/:id` dev-session scope check.
2. Update `GET /api/projects` and `GET /api/projects/:id/participants` to return indexed status/diagnostic columns and summary counts; add `GET /api/projects/:id/stats`, `GET /api/projects/:id/participants/:participantId/private`, `DELETE /api/projects/:id/participants/:participantId`, and `GET /api/projects/:id/export` (JSON + CSV, linked-row handling, `private_data` opt-in).
3. Build zero-dependency `MiniBarChart.vue`, `RouteDurationCharts.vue`, `RouteOrder.vue`, and modular dashboard components under `src/runtime/components/dev/dashboard/` using `--sd-*` tokens.
4. Wire Overview, Participants (table + 5-tab Inspector with stubbed Console Logs and Playback tabs), Errors & Logs (showing save errors/`oversize`/`smileWarnings`), and Export tabs.
5. Add unit/API/component tests maintaining the >= 93% coverage floor and update docs (`docs/coding/datastorage.md`, `docs/analysis.md`).

### Phase 2 — Append Channel + Console Log Capture (`#39`)
1. Add migration `0002_dashboard_telemetry.sql` (`console_logs` error/warn counts, `interaction_chunks` aggregate columns, `dom_replay_chunks` table, plus updating `deleteParticipant()`).
2. Add the append channel to `src/runtime/core/sync/loop.js` (numbered `seq` chunks, capped localStorage queue dropping oldest telemetry chunks first, separate send budget from `VITE_MAX_WRITES`, stops on tab takeover/409).
3. Implement `POST /api/console-logs` (pre-consent, page-issued token + caps), initial `POST /api/participants/:id/telemetry` (console logs slice + session backfill of `participant_id`), and `GET` log read endpoints.
4. Build `console-capture.client.js` plugin (level filtering, message truncation, `maxEntries` runaway protection, env + runtime config).
5. Wire live data into the dashboard's Participant **Console Logs** tab, project **Errors & Logs** tab (including pre-consent errors), and participant table error badges.

### Phase 3 — Lightweight Interaction Telemetry & Human Detection (`#40`)
1. Implement binary stream v1 encoder/decoder (`src/runtime/core/telemetry/codec.js`) + per-chunk aggregate counter calculation.
2. Build `useInteractionTracker` composable (pointermove 60 Hz, click + target geometry/center offset, keydown/keyup dwell + IKI + category without key values, paste/copy lengths, scroll 30 Hz window + elements, focus/blur/visibility, resize, `useStepper` step markers, wireframe layout snapshots on route/step entry and resize).
3. Extend `POST /api/participants/:id/telemetry` to accept gzipped binary interaction chunks and write `interaction_chunks` + aggregate columns; add `GET /api/projects/:id/participants/:participantId/interactions`.
4. Implement client-side kinematic feature computation (`speed`, `acc`, `jerk`, `turn_rate`, `speed_fft_ratio`, `pause_ratio`, click center offset & ICI, keystroke dwell/IKI, scroll velocity) mirroring `sunflower_capstone/analysis/tools/features_v2.py`.
5. Wire human-detection badges/filters into the dashboard participant table, summary charts into Overview, and the metrics + synced timeline into the Participant Inspector.

### Phase 4 — Opt-in DOM Replay (`rrweb`) + Playback Viewer (`#40` + `#45`)
1. Add route `meta.recordDOM` support in `Timeline` and a lazy-loaded `rrweb` recorder that attaches after mount/preload on opted-in views (`maskAllInputs: true` default) and flushes chunks through the append channel to `dom_replay_chunks`.
2. Add `GET /api/projects/:id/participants/:participantId/dom-replay`.
3. Build the unified **Playback** player in the Participant Inspector:
   - Per-route+visit selector aligned with `RouteOrder`.
   - Renders `rrweb-player` when `hasDomReplay` is true for that route visit, or the viewport/wireframe canvas player (cursor trail, click pulses with target boxes/labels, scroll position, dimmed hidden/blur overlays) otherwise.
   - Shared playback controls (play/pause, 1x/2x/4x, timeline scrubber) synchronized with trial data, focus/blur bands, pastes, and console errors.
4. Document `meta.recordDOM`, privacy defaults, and the WebGL/`<canvas>` skip caveat in `docs/coding/timeline.md` and `docs/coding/datastorage.md`.
