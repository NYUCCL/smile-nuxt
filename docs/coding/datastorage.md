---
description: "Where participant data is saved (SQLite locally, Turso when deployed), how to record data with recordPageData, how saving works (by itself, about a second after each change), how to look at and download the data, and what's in the SMILE store."
---

# Data Storage

Data recording and storage are critical functions of an experiment that enable
[analysis](/analysis). When a person takes part in your experiment, you want
their data saved in one place, securely and without losing anything if their
browser crashes or they reload the page.

Some designs need custom storage code (for example, real-time multiplayer
games). But for most experiments on individuals, <SmileText/> handles storage
with little or no configuration. Dealing with data is so important,
[it isn't something you should even have to think about](/philosophy.html#no-code-is-the-best-code)!

This page covers where data is saved, how to record your own data, when saves
happen, how to look at and download the data, and how the store behind it is
organized.

## Where data is saved

There's nothing to set up. A new project already saves each participant's data
as they move through your experiment:

- **During development** (`pnpm dev`), data goes to a SQLite file in your
  project, `.data/experiment.db`. It's created, and kept up to date with the
  current tables, when the dev server starts.
- **When deployed**, data goes to a [Turso](https://turso.tech) database (a
  hosted version of SQLite), set by `TURSO_DATABASE_URL` and
  `TURSO_AUTH_TOKEN`. See [Cloud Hosting](/recruit/deploying) and
  [Configuration](/coding/configuration).

Both use the same tables, so code and queries that work locally work on the
deployed database too.

### The tables

| Table | One row per | What's in it |
|---|---|---|
| `projects` | version of your experiment | `id` is `owner:repo:branch:mode`. `mode` is `test` for data from `pnpm dev` and `live` for data from a deployed build. |
| `participants` | participant | `data`: the participant's whole `data` object as JSON (everything you record). `project_id` says which project it belongs to. `resume`: where the participant is, as JSON (the current View, the state of that View's steps, conditions), which a reload uses when the browser's copy is missing; it is kept apart from `data` so exports of `data` don't include it. Also a few columns about the row itself, for looking through a study without reading every `data` object: `consented`, `done`, `withdrawn`, `recruitment_service`, `started_at`, `ended_at`, `rev` and `save_count` (how many changes and saves), `data_bytes`, `oversize` and `last_error` (see [When a save fails](#when-a-save-fails)). |
| `private_data` | participant | `data`: the participant's `private` object (for example recruitment IDs), kept apart so it can be left out of shared datasets. |
| `console_logs` | flush batch | Browser console warnings, errors, and uncaught exceptions captured when `VITE_CAPTURE_CONSOLE_LOGS` is enabled (including pre-consent batches, backfilled with `participant_id` once the participant consents). |

The project id comes from your git repository and branch (see
[Branch = experiment](/recruit/deploying#branch-experiment)),
so each branch's data, and test data versus real data, stay separate
automatically.

## Recording data

A new project already records a lot without any code from you: whether the
participant consented, the order of pages they visited, their conditions, the
configuration and code version they ran, browser events, and start and end
times. You add your own task data with the [SMILE API](/api).

### Recording page data (recommended)

`api.recordPageData()` saves data under the name of the current page, so it's
easy to tell which part of the experiment it came from. `useViewAPI()` and
`useAPI()` are auto-imported in `.vue` files, so no import is needed:

```vue
<script setup>
const api = useViewAPI()

// Recorded to pageData_<current page name>
api.recordPageData({
  trialNum: 1,
  response: 'correct',
  rt: 543,
})

// Or name the page yourself
api.recordPageData({ data: 'value' }, 'custom_page')
</script>
```

The data is usually an object, but any value works. Values plain JSON can't
hold (a `BigInt`, a circular reference, a DOM element) are converted when
they're recorded and noted in the participant's `smileWarnings`; recording
never fails because of what's passed in. See
[Data Recording and Saving](/api#data-recording-and-saving) for the details.

Data is grouped by visit. If a participant comes back to the same page (or
reloads it), each visit is kept separately:

```javascript
// In the participant's data
{
  pageData_consent: {
    visit_0: {
      timestamps: [1701619200000, 1701619205000], // timestamps[i] goes with data[i]
      data: [{ agreed: true }, { additionalInfo: '...' }],
    },
  },
  pageData_experiment: {
    visit_0: {
      timestamps: [1701619210000, 1701619215000, 1701619220000],
      data: [{ trial: 1, rt: 500 }, { trial: 2, rt: 450 }, { trial: 3, rt: 480 }],
    },
  },
}
```

For tasks with many trials, `api.recordStep()` records the current trial's
`api.stepData`. See [Steps](/coding/steps).

### Recording surveys and `pageMeta`

SMILE stores survey metadata separately from visit rows under `data.pageMeta[routeName]`
so `pageData_<routeName>` always contains only `visit_N` entries:

```javascript
{
  pageMeta: {
    demograph: {
      kind: 'survey',
      source: 'builtin',
      schema: 'smile:demographics@1',
      title: 'Demographic Survey',
    },
    strategy: {
      kind: 'survey',
      source: 'custom',
      title: 'Strategy Survey',
    },
  },
  pageData_demograph: { visit_0: { timestamps: [...], data: [{ ... }] } },
  pageData_strategy: { visit_0: { timestamps: [...], data: [{ ... }] } },
}
```

- **Built-in surveys** (`DemographicSurveyView`, `DeviceSurveyView`, and
  `TaskFeedbackSurveyView`) stamp their canonical schema ID automatically
  (`smile:demographics@1`, `smile:device@1`, `smile:feedback@1`). Overview charts
  and device/AI screening match built-in surveys strictly by `pageMeta[route].schema`,
  so renaming a built-in route in `design.js` continues to work, skipping a
  built-in survey produces no false flags, and a custom form named `device` is
  not mistaken for the built-in device survey.
- **Modified built-in surveys** (where fields are added or omitted relative to
  the built-in schema) are tagged as `Modified` in the dashboard with the added
  and omitted keys listed.
- **Custom surveys** appear automatically in each participant's tabbed
  **Surveys** panel when marked in either of two ways:
  - In `design.js` route metadata: `meta: { survey: 'Strategy Survey' }` (or
    `meta: { survey: true, surveyTitle: 'Strategy Survey' }`).
  - Inline in `recordPageData`: `api.recordPageData(formData, { survey: true, title: 'Strategy Survey' })`.

### Deprecated methods

::: warning Deprecated
`api.recordData(data)` and `api.recordForm(name, data)` still work, but log a
warning and will be removed in a future version. They now also record to
`pageData_*`. Use `recordPageData()` instead.
:::

### Completion codes

`api.computeCompletionCode()` makes a code from a hash of all the `pageData_*`
fields, with a suffix for how the participant finished:

- `oo`: completed the study
- `xx`: withdrew

The built-in `ThanksView` already computes and shows it. To use it somewhere
else:

```vue
<script setup>
const api = useAPI()

const completionCode = api.computeCompletionCode()
api.setCompletionCode(completionCode)
</script>
```

### Automatically recorded browser data

<SmileText/> records window resizes and focus changes (blur when the
participant switches to another window, focus when they come back) in
`data.browserData`. These can help spot odd behavior, such as searching for
answers in another window or doing two things at once.

## When data is saved

You don't save data yourself. <SmileText/> sends the participant's data to the
database about **one second after each change** to it: a call to
`recordPageData()` or `recordStep()`, a change of page, a browser event. While
changes keep coming (a task that records constantly), a save goes out at least
every 5 seconds. Each save sends the participant's whole `data` object,
compressed (gzip) in browsers that can, which is every current one.

Three more things keep data from being lost:

- **A copy in the browser.** Every change is also written, a few milliseconds
  later, to the browser's local storage, together with the participant's
  position in the experiment. If the page reloads or the browser crashes
  before a save arrives, the copy is read back and sent.
- **Retries.** A save that fails because of the network or the server (no
  answer, a timeout, a 5xx error) is tried again after about 1 second, then
  about 2, 4 and so on up to once a minute, until it arrives. When the browser reports it is
  back online, a save is tried at once.
- **Leaving the page.** When the participant switches tabs, closes the tab or
  navigates away, whatever hasn't been sent is sent at once, private data
  included, in one request. A closing page
  can only send about 60 KB, so the save is compressed first; a record that
  is still larger than that (roughly 300 KB of data or more) may not get out
  of a closing tab. It stays in the browser's copy and is sent when the
  participant comes back, so end your experiment with a page that waits for
  `await api.sync()`, as the built-in Thanks page does.

### Checking that the data has arrived

`await api.sync()` sends everything recorded so far and waits for the server's
answer. Use it where your experiment needs to know the data is in the database
before going on, for example before sending the participant back to the
recruitment site:

```js
const result = await api.sync()
if (!result.ok) {
  // not saved yet; result.error says why. It is still in the browser and
  // will be tried again.
}
```

It resolves to `{ ok, rev, error }` and never throws. Page changes made with
the API (`api.goNextView()`, `api.goPrevView()` and `api.goToView()`) start a
save of whatever is unsent, but they don't wait for the server's answer. Where
the experiment needs to wait, call `await api.sync()` yourself.

`api.syncStatus` is a reactive object you can show to the participant or
watch: `{ status, error, retryAt }`, where `status` is one of

| `status`  | Meaning                                                                    |
| --------- | -------------------------------------------------------------------------- |
| `saved`   | The database has everything recorded so far.                               |
| `pending` | A change is waiting to be sent (within the next second or so).             |
| `saving`  | A save is on its way.                                                      |
| `offline` | The browser is offline; the save will be tried when it is back.            |
| `error`   | The last save failed. `error.kind` says how (below); `retryAt` is the time of the next try, when there is one. |

### What the participant sees

The [status bar](/coding/builtin-views#status-bar) has a small cloud icon, to
the left of its buttons, that follows this status. It is muted and has no
text, so it doesn't compete with the task; the words are in its tooltip.

| Icon                 | When                                                                  |
| -------------------- | --------------------------------------------------------------------- |
| none                 | Before the participant has a record (before consent).                 |
| cloud with an arrow  | A change is waiting or a save is on its way (shown for about a second). |
| cloud with a check   | Everything is saved.                                                  |
| cloud crossed out    | Offline, or the last save failed and will be tried again.             |
| cloud with a warning | Saving has stopped (see [When a save fails](#when-a-save-fails)).     |

The icon is the `SyncIndicator` component. A project with its own `StatusBar`
can place `<SyncIndicator />` in it, or leave it out.

### What the dev tools show

The same status appears in three places, with the same colors (sky: saved;
amber: a change waiting or on its way; red: the data isn't reaching the
server):

- the sync icon on the nav bar's database button, which turns while a save is
  on its way; its tooltip has the error's message;
- the third stage of the side bar's progress (known user, record created,
  saved);
- the side bar's Database table: the status in words, the seconds until the
  next try, the saves confirmed and sent against the limit, and a "Browser
  copy" row when the copy in the browser couldn't be written.

::: info `api.saveData()`
`api.saveData()` still works: it is another name for `api.sync()`. Older
experiments called it to save in the middle of a long task. That is no longer
needed. It takes no arguments; an argument passed by older code is ignored.
:::

### When a save fails

Recording never fails, and a failed save never stops the experiment: the
participant goes on, and the data stays in the browser's copy.

| `error.kind` | What happened | What <SmileText/> does |
| --- | --- | --- |
| `retrying` | No answer, a timeout, a server error, or an answer that isn't the save route's own (a wifi sign-in page, a firewall's 403). | Tries again (about 1 second, doubling to 60). |
| `refused`  | The server rejected that save (a 400 or 413). | Doesn't send the same content again. The next change is sent as a new save. |
| `oversize` | The save is over 4 MB compressed, or the data over 20 MB (see [How much data a participant can have](#how-much-data-a-participant-can-have)). | Doesn't send it; keeps it in the browser; marks the participant's row (`oversize`, `last_error`). |
| `limit`    | The browser reached `VITE_MAX_WRITES` saves (below). | Stops saving by itself; marks the row's `last_error`. |
| `conflict` | Another tab of the same browser saved something newer. | Stops saving from this tab and shows a notice (see [Two tabs](#two-tabs)). |

The `oversize` and `last_error` marks on a participant's row are cleared by
the next save the server accepts.

Two answers from the server mean the participant's row can't be saved to any
more, and each is handled without losing what the browser holds unless you
removed the row yourself:

- **The row is gone** (you deleted the participant, or the site now points at
  another database). The browser starts over as a new participant.
- **The participant's token is refused.** The server gives each browser a
  signed token for its own row. It lasts 30 days from the participant's last
  visit, and it stops working if the signing secret changes
  (`SMILE_AUTH_SECRET`, or the Turso token when that isn't set). The record
  in the browser is kept and saved as a **new row**, whose
  `data.previousParticipantIds` lists the old row's id so you can match them.
  Set `SMILE_AUTH_SECRET` so that rotating the Turso token during data
  collection doesn't do this to every participant.

### The limit on saves

`VITE_MAX_WRITES` (in `.env`, default `10000`) is the most saves one
participant's browser will send. It exists so a bug in an experiment, or a tab
left open for days, can't send requests forever.

By itself a page sends at most 30 saves a minute. A task with a change every
two seconds reaches that rate, and 10000 saves is then about five and a half
hours; a page that changes constantly sends one save every 5 seconds, which
is about 14 hours. Ordinary experiments use a few hundred at most. At the limit, nothing more is sent by itself. The data stays in the
browser's copy, and `api.sync()` (so also page changes made with the API)
still sends, up to twice the limit, so the end of a long study is still saved.

The config check and the dev console warn about a value under 2000. Projects
made from older templates have `VITE_MAX_WRITES = 1000` in `.env`; with
automatic saving a task can reach that in as little as 33 minutes. Raise it or
remove the line.

The 30 a minute applies to the saves the page makes by itself. `api.sync()`
(and so a page change made with the API) always sends, and counts toward
`VITE_MAX_WRITES`.

::: warning Settings that no longer do anything
`VITE_AUTO_SAVE_DATA` and `VITE_MIN_WRITE_INTERVAL` are accepted and ignored
(with a warning in the dev console and the config check). Saving can't be
turned off, and its timing isn't configurable. Remove them from `.env`.
:::

### Two tabs

If a participant opens the experiment in a second tab of the same browser, the
tab opened last is theirs. The other tab stops saving and shows a notice
("this study is open in another tab") with a **Continue here** button, which
reloads that tab from the newest data and makes it the participant's tab
again. This keeps two tabs from overwriting each other's data.

In a browser where tabs can't tell each other they exist, the older tab finds
out when the server refuses its save as out of date. It then shows "Your
progress was saved somewhere else" with a **Continue** button that loads the
newest data. What that tab had not saved is not merged in; it is set aside in
the browser's local storage, and the participant's `smileWarnings` gets an
entry saying a copy was set aside and at which save.

### When the record can't be loaded

When a returning participant's page can't reach the server and the browser has
no copy of their data (it was cleared, or the browser blocks local storage),
the page shows a "Reconnecting" screen in place of the experiment. It tries
again every few seconds and continues from where the participant left off as
soon as the data loads. Nothing can be recorded in that state, so nothing is
lost.

### How much data a participant can have

The database itself has no practical size limit for one participant. The limit
that matters is your host's maximum request size, because every save sends the
whole `data` object. On Vercel, the default deploy target, a request body can
be at most 4.5 MB, so <SmileText/> doesn't send a save over **4 MB as it goes
over the network**. Saves are compressed, and a record usually shrinks about
five times, so in practice a participant's data can reach roughly 15 to
20 MB of JSON before a save no longer fits. Two other limits apply:

- **20 MB of JSON** is the most the server accepts once a save is unpacked.
- **About 5 MB** is what a browser's local storage holds. Past that, the
  browser's copy keeps the participant's position but not the data, so a
  reload relies on what the server has.
- A browser that can't compress (rare, old ones) sends plain text and stops at
  4 MB of JSON.

When a save doesn't fit, the data stays in the page, the participant's row is
marked `oversize`, and `api.syncStatus` reports it; nothing recorded after
that point reaches the database unless the data gets smaller.

The dev tools show the participant's data size as JSON and what the last save
weighed on the network against the 4 MB limit: in the database button's
tooltip and progress ring, and in the sidebar's Database panel. It's there so
you notice a task that records far more than you expected (for example, every
mouse movement) before you run it.

## Looking at your data

While you develop, the [dev tools](/coding/developing) show the current
participant's data as it's recorded: open the console (`Ctrl` + `` ` ``) and
choose the **Data Explorer** tab. The sidebar's Database panel shows whether the
participant is connected to the database, how many saves they've made, and how
big their data is.

## Downloading your data

You can browse and download data directly from the **Data Dashboard** in dev mode
(the database icon in the left rail of `/dev/`, or `:dashboard` in the command palette):

- **Overview:** counts of total, consented, completed, withdrawn, and error records, plus
  compact charts for timing, completion duration, conditions, demographics, devices,
  geographic distribution (IP geolocation with timezone fallback), feedback/quiz/withdraw
  summaries, per-route durations, and human-detection flags.
- **Participants:** filterable participant list (by status, device class, `Webdriver`,
  `AI / Tools`, and `Assistive tech`) and inspector showing an Intake-style overview
  (IP hash matches, browser/OS + browser-inferred device class, geolocation, timing,
  browser events), a tabbed **Surveys** card (`Built-in` / `Modified` / `Custom`),
  route order, trial tables (`pageData_*`), captured console logs, **Telemetry & Signals**
  (pointer/click/keystroke/clipboard/attention metrics and flags), save diagnostics,
  linked rows (`previousParticipantIds`), and on-demand `private_data`.
- **Errors & Logs:** lists participants with save errors, `oversize`, or `smileWarnings`, plus captured browser console warnings, errors, and uncaught exceptions (including pre-consent errors).
- **Export:** download all, completed, or consented records as `smiledata`-compatible JSON
  (`[{ id, ...data }]`) or flat CSV. `private_data` is excluded by default and requires an
  explicit opt-in checkbox.

By default, the dashboard shows only projects belonging to the current repository's
`owner` and `repo` (across branches and `live`/`test` modes). Set `SMILE_DASHBOARD_SCOPE=all`
on the server to view every project in a shared database. See
[Data Dashboard](/dashboard) for a full walkthrough of dashboard views and data
quality checks.

### Capturing browser console logs

Browser console output (`log`, `info`, `debug`, `warn`, `error`) and uncaught exceptions
are captured and sent to the database by default (`VITE_CAPTURE_CONSOLE_LOGS=true`). To
disable capture, set `VITE_CAPTURE_CONSOLE_LOGS=false` in `.env` or call
`api.setRuntimeConfig('captureConsoleLogs', false)` in `design.js`.

Optional settings:

- `VITE_CONSOLE_LOG_LEVELS` (default `log,warn,error,exception`): comma-separated subset of `log`, `warn`, `error`, `exception`.
- `VITE_CONSOLE_LOG_FLUSH_INTERVAL` (default `5000`): milliseconds between flushes.
- `VITE_CONSOLE_LOG_MAX_ENTRIES` (default `1000`): maximum captured entries per browser session before detaching automatically.

Pre-consent batches are posted to `/api/console-logs` and linked to the participant's row
once they consent. Captured logs are visible in the Data Dashboard under **Errors & Logs**
and in each participant's **Logs** tab.

You can also read or dump the database directly with `sqlite3` or the Turso CLI:

The [analysis library](/analysis) reads a JSON file holding a list of
participants' `data` objects, each with its `id`. The `sqlite3` command (built
into macOS, and available for Windows and Linux) can write that file straight
from the database.

First save this query as `analysis/export.sql`:

```sql
-- One JSON list of participants' data, each with its id.
-- branch: the git branch; mode: 'test' (pnpm dev) or 'live' (deployed).
SELECT json_group_array(json_set(p.data, '$.id', p.id))
FROM participants p JOIN projects pr ON pr.id = p.project_id
WHERE pr.branch = 'main' AND pr.mode = 'test';
```

Change `pr.branch` to the branch you want, and `pr.mode` to `'live'` for data
from a deployed build. To keep only participants who finished, add
`AND json_extract(p.data, '$.done') = 1` to the last line, before the `;`.

**From your local database** (data from `pnpm dev`):

```sh
sqlite3 -readonly .data/experiment.db ".read analysis/export.sql" > analysis/data/my-experiment-test.json
```

To see which projects are in the database, run
`sqlite3 -readonly .data/experiment.db "SELECT id FROM projects;"`.

**From your deployed Turso database:** download a copy with the
[Turso CLI](https://docs.turso.tech/cli/introduction), load it into a local
file, and run the same query on it (with `pr.mode = 'live'`):

```sh
turso db shell <your-database-name> .dump > backup.sql
sqlite3 backup.db ".read backup.sql"
sqlite3 -readonly backup.db ".read analysis/export.sql" > analysis/data/my-experiment-live.json
```

The copy includes `private_data` (for example recruitment IDs). Treat
`backup.sql` and `backup.db` as private: keep them out of git, and delete them
when you're done.

## How state works in SMILE

A <SmileText/> experiment is made of [components](/coding/components). Each one
can have **local state**: values only it needs, such as which page of the
instructions is showing, what's typed in a form, or where the mouse is. Local
state lives in memory and is gone when the page reloads, which is fine for
values like these.

Data from the participant usually comes from many components over the whole
experiment, so it goes in **global state** that every component can read and
write. In <SmileText/> that's a [Pinia](https://pinia.vuejs.org) **store**, the
SMILE store.

Parts of the store are **persisted**, so they survive a reload or a browser
crash:

- The participant's `data` and `private` objects are saved to the database (see
  [When data is saved](#when-data-is-saved)).
- A copy of both, together with the participant's position (the current View,
  each View's stepper place and its `persist` values, conditions), is
  kept as one value in the browser's
  [local storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage).
  The database also gets the position with each save, but with the stepper of
  the current View only. On a reload, <SmileText/> reads both copies and uses
  the newer one, so a participant whose local storage was cleared still comes
  back to the same trial of the View they were on. The timeline itself isn't
  saved anywhere; it is built again from `design.js` on each load.
- A few small values that recognize a returning participant, such as the
  participant id and whether they consented, are kept in cookies. The app is
  rendered in the browser, and only the browser reads these cookies. The
  server reads one cookie of its own, `smile_participant`, which holds the
  participant's signed token and which page code can't read (it is httpOnly).

::: warning The browser's copy includes private data
The copy in local storage holds the participant's `private` object too
(recruitment IDs, the browser fingerprint, the withdraw form), so it survives
a reload. It is on the participant's own computer only, and it stays there
after they finish, until the state is reset or the browser's site data is
cleared.
:::

![Components keep local state and read and write the SMILE store. The store's data and private parts are saved to the database and copied to the browser's local storage; cookieState is kept in cookies and localState in local storage, both in the browser, and the position in localState is also sent to the database; browserEphemeral is in memory only.](/images/storage-statediagram.svg)

## The SMILE store

Most code should use the [API](/api) rather than the store. The API is the
stable interface; the store's layout can change between versions. For
debugging, or for something the API doesn't cover, the store is available as
`api.store`, or directly with the auto-imported `useSmileStore()`:

```vue
<script setup>
const smilestore = useSmileStore()

// Sets 'something' in the participant's data (saved to the database)
smilestore.data.something = true
</script>
```

The store's source is in your project at
`node_modules/@nyuccl/smile-nuxt/dist/runtime/stores/smilestore.js`. It can't be
edited from your project; to change behavior, use the API or
[override a component](/coding/overrides).

### What's in it

| Part | Kept in | What it holds |
|---|---|---|
| `data` | database (`participants`) | The participant's data: everything you record, plus `consented`, `done`, `withdrawn`, `starttime`/`endtime` (and local-time versions and time zone), `recruitmentService`, `routeOrder`, `conditions`, `randomizedRoutes`, `browserData`, `smileConfig`, `seedID`. |
| `private` | database (`private_data`) | `recruitmentInfo` (for example Prolific IDs), `withdrawData`, `browserFingerprint`. |
| `cookieState` | cookies | What's needed to recognize a returning participant: `participantId`, `knownUser`, `consented`, `withdrawn`, `done`, `lastRoute`, `completionCode`, `seedID`, `seedSet`. |
| `localState` | local storage (in the one saved copy, with `data` and `private`); the position parts also go to the database (`participants.resume`) | `conditions`, `randomizedRoutes`, `viewSteppers`, `totalWrites`, `totalSends`, `lastWrite`, `approxDataSize`, and similar bookkeeping. Also `seqtimeline` and `routes`, which are not saved anywhere and are built again on each load. |
| `browserEphemeral` | memory only | Resets on reload: whether data has loaded, the save status (`sync`), whether another tab has taken over (`otherTab`), window-too-small, steppers. |
| `dev` | cookie, dev tools only | The dev tools' own settings (open panels, sizes, filters, device preview). |
| `config` | none | The app's configuration, from the `VITE_*` settings in `.env` (see [Configuration](/coding/configuration)). |

`browserPersisted` is a read-only view that merges `cookieState` and
`localState`, kept for older code.

### Getters and actions

Commonly used getters: `isKnownUser`, `isConsented`, `isWithdrawn`, `isDone`,
`isDataLoaded`, `lastRoute`, `recruitmentService`, `getConditions`,
`getRandomizedRoutes`, `getShortId`.

Commonly used actions (most have an API equivalent you should prefer):

- Saving and loading: `sync()`, `loadData()`, `setKnown()`
- Participant status: `setConsented()`, `setWithdrawn(formInfo)`, `setDone()`,
  `setCompletionCode(code)`, `verifyVisibility(value)`, `resetApp()`
- Conditions and routes: `setCondition(name, cond)`,
  `getConditionByName(name)`, `setRandomizedRoute(name, route)`,
  `getRandomizedRouteByName(name)`
- Recording: `recordWindowEvent(type, data)`, `recordProperty(name, data)`,
  `recordRoute(route)`
- Steppers: `registerStepper(view, stepper)`, `getStepper(view)`,
  `resetStepper(view)`

### Good to know

1. **Size:** each save sends the whole `data` object, compressed, and a save
   over 4 MB on the network isn't sent (Vercel's own request limit is 4.5 MB).
   See
   [How much data a participant can have](#how-much-data-a-participant-can-have).
2. **Saving is automatic:** about a second after each change, with retries.
   `await api.sync()` waits for the server's answer when you need to be sure.
   `VITE_MAX_WRITES` caps the saves one browser sends.
3. **Private data:** `private` is saved to the separate `private_data` table,
   not with the participant's `data`, so it can be kept out of shared datasets.
4. **Reactivity:** the store is reactive, so changes to it update every
   component that uses it.

## Session DOM replay (`recordDOM`)

SMILE supports opt-in post-consent DOM session replay powered by `rrweb`, stored
in the separate `dom_replay_chunks` table (not inside the participant's `data`
JSON) and played back in the [Data Dashboard's](/dashboard#participants) **Playback** tab alongside
interaction markers (clicks, pastes, steps, blur/hidden bands, and console
errors).

- **Opt-in only:** disabled by default. Enable per route with
  `meta: { recordDOM: true }` (or `{ maskInputs?: boolean, recordCanvas?: boolean }`)
  in `design.js`, or globally with `VITE_RECORD_DOM=true` (and opt out per route
  with `meta: { recordDOM: false }`). The `rrweb` library is loaded dynamically
  only when a consented participant enters a route with DOM recording enabled.
- **Privacy defaults:** `maskAllInputs` is enabled by default so typed text is
  masked in the recording, and keydown events inside text inputs (`<input>`,
  `<textarea>`, `contenteditable`) are not recorded unless `maskInputs: false`
  is set. Non-input keypresses (such as task response keys like `R`, `B`, `G`,
  or `Space`) are recorded as custom replay events and shown as a floating
  keycap overlay during playback. Add class `smile-no-record` to any element to
  exclude it from snapshots, or `smile-ignore-record` to ignore input events on
  an element. Dev tools chrome (`.sd-root`) is excluded automatically.
- **Known limitation (`<canvas>` / WebGL / custom games):** `rrweb` records DOM
  snapshots and DOM mutations. It works for standard HTML, surveys, instructions,
  and Vue-rendered trials, but does not faithfully capture high-frame-rate
  `<canvas>`, WebGL, or interactive physics/game loops. Deterministic state
  recording and replay for interactive games is outside the scope of DOM
  snapshots and is better handled by a task-specific or add-on recording layer.
