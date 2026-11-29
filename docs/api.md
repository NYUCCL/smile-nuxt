---
description: "Reference for the SMILE API from useViewAPI() and useAPI(): navigation, recording data, steps, keyboard and mouse events, timing, randomization, asset URLs and dev-mode helpers."
---

# Smile API

Smile provides a common API which is accessed in user [Views](/coding/views) and
[Components](/coding/components). This API provides a set of methods and
properties which enable things like navigation, state management, data access,
and more.

## Usage

The Smile API is typically accessed through the `useViewAPI` composable, which
extends the base `useAPI` with additional functionality for interacting with the
stepper and handling user input events:

```js
// In a View (a page in your timeline): the full API (recommended)
const api = useViewAPI()

// In any other component: the base API
const api = useAPI()
```

Both are auto-imported in your project's `.vue` and `.js` files, so no
`import` line is needed. (Components are different: in a `.js` file such as
`design.js`, import them explicitly.)

The `useViewAPI` composable provides all the functionality of `useAPI` plus
additional methods for:

- Stepper control and data management
- Keyboard event handling
- Mouse event handling
- Step data recording
- Timing utilities
- State visualization

::: danger When to use `useViewAPI` versus `useAPI`?

There are two ways to invoke the Smile API (`useViewAPI` or `useAPI`). You
should only use `useViewAPI` with [Views](/coding/views) which are top level
components you register in `design.js` timeline. This is because `useViewAPI` is
specifically designed to provide View-level API features like the
[steps](/coding/steps) functionality. In other components if you need access to
API features like configuration settings, or the global store use `useAPI`.

:::

## Stepper Functions

The following functions are available when using `useViewAPI`:

### Navigation

- `goNextStep(resetScroll = true)`: Advances to the next step in the stepper.
  The `resetScroll` parameter controls whether to automatically scroll to the
  top of the page after navigation.
- `goPrevStep(resetScroll = true)`: Returns to the previous step in the stepper.
  The `resetScroll` parameter controls whether to automatically scroll to the
  top of the page after navigation.
- `goToStep(path, resetScroll = true)`: Navigates to a specific step by path.
  The `resetScroll` parameter controls whether to automatically scroll to the
  top of the page after navigation.
- `goFirstStep(resetScroll = true)`: Resets the stepper to its first step. The
  `resetScroll` parameter controls whether to automatically scroll to the top of
  the page after navigation.
- `hasNextStep()`: Checks if there's a next step available.
- `hasPrevStep()`: Checks if there's a previous step available.
- `hasSteps()`: Checks if the stepper has any steps.

### Data Access

- `stepData`: Getter/setter for the current step's data. This is a proxy that
  allows you to get and set values on the current step's data. Changes are
  automatically saved to the stepper state.
- `stepDataLeaf`: Getter/setter for the current leaf node's data only. Similar
  to `stepData` but only includes data from the current leaf node, not the
  entire path. This is useful when you want to work with just the current step's
  data without including parent block data.
- `queryStepData`, `queryStepDataLeaf`: See
  [Data Query Methods](#data-query-methods).
- `dataAlongPath`: Getter for the raw data array of all steps in the current
  path. This is useful when you need to access the raw data structure of the
  path.
- `stepIndex`: Returns the current step index among leaf nodes.
- `blockIndex`: Returns the current block index.
- `pathString`: Returns the current path as a string.
- `path`: Returns the current path array.
- `length`: Returns the number of steps.
- `nSteps`: Alias for `length`.
- `blockLength`: Returns the number of steps in the current block.
- `stepLength`: Returns the total number of leaf nodes.
- `isLastStep()`: Returns true if the current step is the last step in the
  sequence.
- `isLastBlockStep()`: Returns true if the current step is the last step in the
  current block.
- `steps`: Provides direct access to the underlying Stepper state machine
  instance.

### Timing

- `startTimer(name = 'default')`: Starts a timer with the given name.
- `isTimerStarted(name = 'default')`: Checks if a timer has been started.
- `elapsedTime(name = 'default')`: Returns elapsed time in milliseconds.
- `elapsedTimeInSeconds(name = 'default')`: Returns elapsed time in seconds.
- `elapsedTimeInMinutes(name = 'default')`: Returns elapsed time in minutes.

### Global Variables

- `persist`: Access and modify view-specific persisted variables (gvars).
- `clearPersist()`: Clears all view-specific persisted variables.

### State Management

- `clear()`: Clears the stepper state.
- `clearCurrentStepData()`: Clears the data for the current step in the stepper.
- `updateStepper()`: Updates the internal stepper state.
- `recordStep()`: Records the current step data to the experiment data store.

### Event Handling

- `onKeyDown`: Handler for key down events.
- `onKeyPressed`: Handler for key press events.
- `onKeyUp`: Handler for key up events.
- `useMouse`: Hook for tracking mouse position and state.
- `useMousePressed`: Hook for tracking mouse button press state.

## Base API Functions

The following functions are available in both `useAPI` and `useViewAPI`:

## Navigation

- `goNextView(resetScroll = true)`: Advances to the next View in the timeline.
  The `resetScroll` parameter controls whether to automatically scroll to the
  top of the page after navigation.
- `goPrevView(resetScroll = true)`: Returns to the previous View in the
  timeline. The `resetScroll` parameter controls whether to automatically scroll
  to the top of the page after navigation.
- `goToView(view, force = true, resetScroll = true)`: Navigates to a specific
  View (by name). The `force` parameter temporarily disables navigation guards.
  The `resetScroll` parameter controls whether to automatically scroll to the
  top of the page after navigation.
- `hasNextView()`: Checks if there's a next View available.
- `hasPrevView()`: Checks if there's a previous View available.
- `nextView()`: Returns the next view object in the navigation sequence.
- `prevView()`: Returns the previous view object in the navigation sequence.

`goNextView()`, `goPrevView()` and `goToView()` each start a save of whatever
is unsent, but don't wait for the server's answer. Use `await api.sync()` where
the experiment needs to know the data has arrived.

### Scroll Behavior

All navigation methods in both the base API and view API include an optional
`resetScroll` parameter that controls automatic scrolling behavior:

- **`resetScroll = true` (default)**: Automatically scrolls the main content
  container to the top after navigation. This ensures users start at the top of
  new views/steps.
- **`resetScroll = false`**: Preserves the current scroll position after
  navigation. Useful when you want to maintain the user's scroll position.

The scroll behavior targets the `.device-container` element, which is the main
content wrapper in SMILE applications.

**Example usage:**

```javascript
// Navigate to next view and scroll to top (default behavior)
api.goNextView()

// Navigate to next view but preserve scroll position
api.goNextView(false)

// Navigate to specific step and scroll to top
api.goToStep('trial/block1/step2')

// Navigate to specific step but preserve scroll position
api.goToStep('trial/block1/step2', false)
```

## State Management

- `resetLocalState()`: Clears all locally stored data, and redirects to the
  landing page.
- `resetApp()`: Sets a flag that asks for a reset. Nothing is cleared when it
  is called: the next navigation's guard sees the flag and calls
  `resetLocalState()`.
- `isResetApp()`: Checks if the app has been reset.
- `resetStore()`: Resets the store state, and also clears the <SmileText/>
  cookies and the browser's copy of the participant's data in local storage.
- `setKnown()`: Marks the user as known (has begun the experiment).
- `setDone()`: Marks the experiment as done.
- `setConsented()`: Marks that the user has consented.
- `setWithdrawn(forminfo)`: Marks that the user has withdrawn and saves
  information from withdrawal form.
- `verifyVisibility(value)`: Marks that the user can/can't see the whole
  experiment page.
- `getVerifiedVisibility()`: Retrieves the verified visibility state (true or
  false).
- `setCompletionCode(code)`: Sets the completion code for the experiment to
  `code`.
- `connectDB()`: For a new participant, creates their record and marks them
  as known and consented. For a known participant whose data isn't loaded yet
  (after a page load), loads their existing record again. Returns a promise.
- `completeConsent()`: Completes the consent process by setting consented status
  and known user if needed.
- `reloadBrowser()`: Reloads the current browser window/page.

## Component and Configuration Management

- `setAppComponent(key, value)`: Sets a global component configuration.
- `getAppComponent(key)`: Retrieves a global component configuration.
- `setRuntimeConfig(key, value)`: Sets a runtime configuration option.
- `getConfig(key)`: Retrieves a configuration option (first searches config then
  runtime).
- `getConditionByName(name)`: Retrieves a condition by its name.

## Data and Configuration Access

- `store`: Accesses the Smile store instance containing:
  - `store.browserPersisted`: Browser persisted state
  - `store.browserEphemeral`: Browser ephemeral state
  - `store.data`: Main data store
  - `store.private`: Private data store
  - `store.config`: Configuration settings
- `data`: Direct access to the data store (alias for `store.data`)
- `private`: Direct access to private data store (alias for `store.private`)
- `config`: Direct access to configuration (alias for `store.config`)
- `all_data`: Accesses combined private and data stores
- `all_config`: An object with four keys: `browserPersisted`, `dev`, `code`
  (the git information) and `config`
- `urls`: Accesses URL configurations
- `logStore`: Accesses the logging store
- `route`: Accesses the current route
- `router`: Accesses the router object
- `timeline`: Accesses the timeline instance

## Utility Functions

- `isBrowserTooSmall(width, height)`: Checks if the space available to the
  experiment (`width` and `height`, in pixels) is smaller than the configured
  window size.
- `setAutofill(autofill)`: Sets up view autofill (development mode only).
- `removeAutofill()`: Removes view autofill (development mode only).
- `getRecruitmentService()`: Retrieves the recruitment service information.
- `hasAutofill()`: Checks if autofill is available.
- `autofill()`: Performs autofill.
- `currentRouteName()`: Returns the current route name.
- `currentViewName()`: Returns the current view name.
- `getBrowserFingerprint()`: Retrieves the browser fingerprint.
- `preload(files)`: Loads files into memory so they show without a network
  request: paths in `public/`, patterns (`'stimuli/*.png'`) and full URLs.
  Returns a promise of `{ ok, total, ready, failed, bytes, ms }`. A view's
  files are usually listed under `preload` in `design.js` instead (see
  [Preloading](/styling/imagesvideo#preloading)).
- `asset(path)`: The URL to give a `<video>`, `<audio>` or `fetch()` for a
  preloaded file. Images don't need it.
- `preloadProgress(files)`: `{ total, ready, failed, fraction }` for a list of
  paths, for your own progress display.
- `preloadAllImages()`: Preloads the images listed in the `smile.preloadImages`
  option in `nuxt.config.ts`.
- `preloadAllVideos()`: Preloads the videos listed in `smile.preloadVideos`.
- `getPublicUrl(path)`: Returns the URL of a file in your project's `public/`
  folder, with the deploy base path added.
- `getStaticUrl(path)`: Same as `getPublicUrl`, kept for older code.
- `getCoreStaticUrl(path)`: Returns the URL of a file that ships with
  <SmileText/> itself (served under `/_smile/`).
- `scrollToTop()`: Scrolls the main content container to the top.
- `currentRouteInfo()`: Returns the current route info object.

## Randomization Functions

- `randomSeed(seed = uuidv4())`: Sets a new global random seed that will remain
  in use until the next route.
- `randomAssignCondition(conditionObject)`: Randomly assigns a condition based
  on the provided condition object. Supports weighted randomization.
- `randomInt(min, max)`: Generate a random integer between min and max
  (inclusive).
- `shuffle(array)`: Randomly reorder elements in an array using Fisher-Yates
  algorithm.
- `sampleWithReplacement(array, n, weights)`: Sample elements from an array with
  replacement.
- `sampleWithoutReplacement(array, n)`: Sample elements from an array without
  replacement.
- `faker`: Collection of faker distributions for generating random data.

## Logging and Debugging

- `log.debug(...message)`: Logs a debug message.
- `log.log(...message)`: Logs a standard message.
- `log.warn(...message)`: Logs a warning message.
- `log.error(...message)`: Logs an error message.
- `log.success(...message)`: Logs a success message.
- `log.clearPageHistory()`: Clears the page history log.
- `log.addToHistory(...args)`: Adds an entry to the page history log.

## Data Recording and Saving

The following methods are used to record and save data in the experiment.
Any value can be recorded: objects, arrays (including arrays of arrays), and
keys with any characters. What's stored is plain JSON, so values JSON can't
hold are converted when they're recorded, never refused:

- `NaN` and `Infinity` become `null`; a `BigInt` becomes its digits as a string
- Dates become ISO strings; a `Map` becomes an object and a `Set` an array
- Functions, symbols and `undefined` are left out
- A circular reference becomes `"[Circular]"`; a DOM element or Vue component
  becomes a short description such as `"[Unserializable: HTMLDivElement]"`

Each conversion that loses or changes data is listed in the participant's
record under `smileWarnings` (where, what, and how many times) and in the
browser console, so you can see it in the data and fix the experiment.

- `recordPageData(data, routeNameOrOptions?)`: **Recommended** - Records data organized
  by route/page name and visit number. Data is stored in `pageData_<routeName>`
  with separate `visit_N` objects for each time the route is visited (e.g.,
  `visit_0`, `visit_1`, etc.). Each visit contains `timestamps` and `data`
  arrays that grow with each call during that visit.
  - Passing a string as the second argument overrides the route name (otherwise
    the current route name is used).
  - Passing an options object `{ routeName?, survey?, title?, schema?, source? }`
    records survey metadata under `data.pageMeta[routeName]` when `survey` or
    `schema` is set (`survey: true` or `survey: 'Strategy Survey'`). If the
    current route in `design.js` sets `meta: { survey: true | 'Title' }`,
    `recordPageData(data)` writes `data.pageMeta[routeName]` automatically.
  - `data` can be any value (it is usually an object) and is converted to plain
    JSON as described above. Returns `true` when the data was recorded, and
    `false` only when there is no route name to record it under.

  Example stored structure:

  ```javascript
  pageData_trial: {
    visit_0: {  // First visit to this route
      timestamps: [
        1702300000000,  // [0] first recordPageData() call
        1702300001000   // [1] second recordPageData() call
      ],
      data: [
        { response: 'A', rt: 450 },  // [0] first recordPageData() call
        { response: 'B', rt: 520 }   // [1] second recordPageData() call
      ]
    },
    visit_1: {  // Second visit to this route (e.g., participant returned)
      timestamps: [1702300100000],
      data: [
        { response: 'C', rt: 380 }
      ]
    }
  }
  ```

  Within each visit, `timestamps[i]` corresponds to `data[i]`. Each call to
  `recordPageData()` appends one timestamp and one data object to the current
  visit.

  A page reload also starts a new visit: data recorded after a participant
  reloads mid-view goes into the next `visit_N`, even though the stepper resumes
  where they left off. See
  [Understanding the Visit Structure](/analysis#understanding-the-visit-structure).

- `recordProperty(name, data)`: Saves `data` (following the rules above) at
  the top level of the data object. Like every change to the data, it is sent
  to the database by itself about a second later.
- `recordStep()`: Records the current step data using `recordPageData()`. It
  is sent to the database by itself about a second later.
- `recordWindowEvent(type, event_data = null)`: Records a window event. The
  event_data must follow the rules above if provided.
- `sync()`: Sends everything recorded so far to the database now and waits for
  the answer. Returns a promise of `{ ok, rev, error }` and never throws; `ok`
  is true when the database has everything. Saving happens by itself (about a
  second after each change, with retries), so this is only for a point where
  the experiment needs to know the data has arrived, such as before sending
  the participant back to the recruitment site. See
  [When data is saved](/coding/datastorage#when-data-is-saved).
- `syncStatus`: Reactive `{ status, error, retryAt }`. `status` is `saved`,
  `pending`, `saving`, `offline` or `error`; `error.kind` is `retrying`,
  `refused`, `oversize`, `limit` or `conflict`.
- `saveData()`: The older name for `sync()`. It takes no arguments; an
  argument passed by older code is ignored.
- `computeCompletionCode()`: Generates a unique completion code by hashing all
  `pageData_*` fields (falls back to `studyData` for backward compatibility).

**Deprecated methods** (still functional but will log warnings):

- `recordForm(name, data)`: Use `recordPageData(data)` instead.
- `recordData(data)`: Use `recordPageData(data)` instead.

### Data Query Methods

These methods provide functionality for querying data across multiple steps in
the experiment.

- `queryStepData(pathFilter = null)`: Gets data for all leaf nodes in the
  stepper, optionally filtered by path pattern. Returns each leaf node's own
  data, with any `gvars` key removed. Parent block data is not merged in.

```javascript
// Get data for all leaf nodes
const allLeafData = api.queryStepData()

// Get data for nodes matching a pattern
const trialData = api.queryStepData('trial/block*')
```

- `queryStepDataLeaf(pathFilter = null)`: The same, but each leaf node's data
  is returned as stored, without removing `gvars`.

```javascript
// Get data for all leaf nodes
const allLeafData = api.queryStepDataLeaf()

// Get data for nodes matching a pattern
const trialData = api.queryStepDataLeaf('trial/block*')
```

Neither method merges parent block data into a leaf's data. Given a structure:

- block (blockType: 'practice')
  - trial1 (response: 'A')
  - trial2 (response: 'B')

both return `[{ response: 'A' }, { response: 'B' }]`.
