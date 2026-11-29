/**
 * @module telemetry/features
 * @description Client-side kinematic feature extraction and transparent
 * human-detection flags (#40), mirroring the four input modalities from
 * `sunflower_capstone/analysis/tools/features_v2.py`:
 *
 * 1. Pointer kinematics (speed, acceleration, jerk, angular turn rate,
 *    low-to-high speed FFT ratio, pause fraction < 20 px/s, teleport clicks)
 * 2. Click geometry & timing (center-click ratio, inter-click interval mean/CV,
 *    double-click rate, clicks/min)
 * 3. Keystroke dynamics (hold dwell mean/std/zero-dwell ratio, IKI mean/std/CV,
 *    coarse key category breakdown — never character values)
 * 4. Scroll, paste/copy, attention, and trust (scroll velocity/ISI, paste count
 *    and character length, blur count, hidden ms, untrusted event count)
 */

import { EVENT_TYPE, isCenterClick } from './codec.js'

function mean(arr) {
  if (arr.length === 0) return null
  let sum = 0
  for (const v of arr) sum += v
  return sum / arr.length
}

function std(arr, avg = mean(arr)) {
  if (arr.length < 2 || avg === null) return null
  let sq = 0
  for (const v of arr) {
    const d = v - avg
    sq += d * d
  }
  return Math.sqrt(sq / arr.length)
}

function percentile(arr, p) {
  if (arr.length === 0) return null
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[idx] ?? null
}

/**
 * Low-to-high frequency power ratio of a speed signal using a compact real DFT
 * (capped to 256 uniformly resampled points for O(1) browser runtime).
 * Low band: bins 1..floor(N/8); high band: bins floor(N/8)+1..floor(N/2).
 * @param {number[]} speeds - Pointer speed samples (px/s)
 * @returns {number | null} Power ratio (low / high), or null when too few samples
 */
export function computeSpeedFftRatio(speeds) {
  if (speeds.length < 8) return null
  const n = Math.min(256, speeds.length)
  const samples = new Float64Array(n)
  let avg = 0
  for (let i = 0; i < n; i += 1) {
    const val = speeds[Math.floor((i * speeds.length) / n)]
    samples[i] = val
    avg += val
  }
  avg /= n
  for (let i = 0; i < n; i += 1) samples[i] -= avg

  const half = Math.floor(n / 2)
  const split = Math.max(1, Math.floor(n / 8))
  let lowPower = 0
  let highPower = 0

  for (let k = 1; k <= half; k += 1) {
    let re = 0
    let im = 0
    const freq = (2 * Math.PI * k) / n
    for (let t = 0; t < n; t += 1) {
      const angle = freq * t
      re += samples[t] * Math.cos(angle)
      im -= samples[t] * Math.sin(angle)
    }
    const power = re * re + im * im
    if (k <= split) lowPower += power
    else highPower += power
  }

  if (highPower <= 1e-9) return lowPower > 1e-9 ? 999 : null
  return lowPower / highPower
}

/**
 * Computes transparent kinematic, click, keystroke, scroll, paste, and
 * attention metrics from one or more decoded interaction chunks.
 *
 * @param {Array<{ tStartWallMs: number, events: Array<Record<string, any>>, route?: string, visit?: number }>} chunks - Decoded chunks in chronological order
 * @returns {object} Structured feature summary
 */
export function computeInteractionFeatures(chunks) {
  const ordered = [...chunks].sort((a, b) => a.tStartWallMs - b.tStartWallMs)

  const speeds = []
  const accs = []
  const jerks = []
  const turnRates = []
  let moveCount = 0
  let pauseSteps = 0

  let clickCount = 0
  let centerClickCount = 0
  let dblClickCount = 0
  let teleportClickCount = 0
  const clickTimes = []

  const keyDwells = []
  const keyIkis = []
  let keyCount = 0
  let zeroDwellCount = 0
  const keyCategories = { char: 0, backspace: 0, enter: 0, nav: 0, modifier: 0, other: 0 }

  let scrollCount = 0
  const scrollVelocities = []
  const scrollIsis = []

  let pasteCount = 0
  let pasteChars = 0
  let copyCount = 0
  let copyChars = 0
  let blurCount = 0
  let focusCount = 0
  let hiddenMs = 0
  let untrustedCount = 0

  let minWall = Infinity
  let maxWall = -Infinity

  for (const chunk of ordered) {
    const baseWall = chunk.tStartWallMs || 0
    const events = chunk.events || []
    if (events.length === 0) continue

    if (baseWall < minWall) minWall = baseWall

    let prevMove = null
    let prevSpeed = null
    let prevAcc = null
    let prevAngle = null
    let movesSinceLastClick = 0
    let prevScrollT = null
    /** @type {number | null} */
    let hiddenSince = null
    let maxLocalT = 0

    for (const ev of events) {
      const localT = ev.t
      if (localT > maxLocalT) maxLocalT = localT
      const wallT = baseWall + localT
      if (wallT > maxWall) maxWall = wallT

      switch (ev.type) {
        case EVENT_TYPE.POINTER_MOVE: {
          moveCount += 1
          movesSinceLastClick += 1
          if (ev.isTrusted === false) untrustedCount += 1

          if (prevMove) {
            const dtMs = localT - prevMove.t
            // Ignore huge gaps (> 2s) or duplicate timestamps
            if (dtMs > 0 && dtMs <= 2000) {
              const dt = dtMs / 1000
              const dx = ev.x - prevMove.x
              const dy = ev.y - prevMove.y
              const dist = Math.hypot(dx, dy)
              const speed = dist / dt
              speeds.push(speed)
              if (speed < 20) pauseSteps += 1

              if (prevSpeed !== null) {
                const acc = (speed - prevSpeed) / dt
                accs.push(Math.abs(acc))
                if (prevAcc !== null) {
                  jerks.push(Math.abs((acc - prevAcc) / dt))
                }
                prevAcc = acc
              }
              prevSpeed = speed

              if (dist > 0.5) {
                const angle = Math.atan2(dy, dx)
                if (prevAngle !== null) {
                  let dAngle = Math.abs(angle - prevAngle)
                  if (dAngle > Math.PI) dAngle = 2 * Math.PI - dAngle
                  turnRates.push(dAngle / dt)
                }
                prevAngle = angle
              }
            }
            else if (dtMs > 2000) {
              prevSpeed = null
              prevAcc = null
              prevAngle = null
            }
          }
          prevMove = { t: localT, x: ev.x, y: ev.y }
          break
        }

        case EVENT_TYPE.CLICK: {
          clickCount += 1
          if (isCenterClick(ev)) centerClickCount += 1
          if (ev.clickType === 'dblclick') dblClickCount += 1
          if (ev.isTrusted === false) untrustedCount += 1
          if (movesSinceLastClick === 0) teleportClickCount += 1
          movesSinceLastClick = 0
          clickTimes.push(wallT)
          break
        }

        case EVENT_TYPE.SCROLL: {
          scrollCount += 1
          if (prevScrollT !== null) {
            const dtMs = localT - prevScrollT
            if (dtMs > 0 && dtMs <= 5000) {
              scrollIsis.push(dtMs)
              scrollVelocities.push(Math.abs(ev.deltaY) / (dtMs / 1000))
            }
          }
          prevScrollT = localT
          break
        }

        case EVENT_TYPE.KEY: {
          keyCount += 1
          if (ev.isTrusted === false) untrustedCount += 1
          const dwell = ev.dwellMs
          keyDwells.push(dwell)
          if (dwell === 0) zeroDwellCount += 1
          if (ev.ikiMs > 0) keyIkis.push(ev.ikiMs)
          keyCategories[ev.category] += 1
          break
        }

        case EVENT_TYPE.PASTE: {
          pasteCount += 1
          pasteChars += ev.charLen
          if (ev.isTrusted === false) untrustedCount += 1
          break
        }

        case EVENT_TYPE.COPY: {
          copyCount += 1
          copyChars += ev.charLen
          if (ev.isTrusted === false) untrustedCount += 1
          break
        }

        case EVENT_TYPE.FOCUS:
          focusCount += 1
          break

        case EVENT_TYPE.BLUR:
          blurCount += 1
          break

        case EVENT_TYPE.VISIBILITY:
          if (!ev.visible) {
            if (hiddenSince === null) hiddenSince = localT
          }
          else if (hiddenSince !== null) {
            hiddenMs += Math.max(0, localT - hiddenSince)
            hiddenSince = null
          }
          break
      }
    }

    if (hiddenSince !== null && maxLocalT > hiddenSince) {
      hiddenMs += maxLocalT - hiddenSince
    }
  }

  // Inter-click intervals across all chunks
  clickTimes.sort((a, b) => a - b)
  const icis = []
  for (let i = 1; i < clickTimes.length; i += 1) {
    const gap = clickTimes[i] - clickTimes[i - 1]
    if (gap > 0) icis.push(gap)
  }

  const durationMs = Number.isFinite(minWall) && Number.isFinite(maxWall) && maxWall >= minWall
    ? maxWall - minWall
    : 0
  const durationMin = durationMs / 60_000

  const speedMean = mean(speeds)
  const accMean = mean(accs)
  const jerkMean = mean(jerks)
  const turnMean = mean(turnRates)
  const iciMean = mean(icis)
  const iciStd = std(icis, iciMean)
  const dwellMean = mean(keyDwells)
  const dwellStd = std(keyDwells, dwellMean)
  const ikiMean = mean(keyIkis)
  const ikiStd = std(keyIkis, ikiMean)
  const scrollVelMean = mean(scrollVelocities)

  return {
    durationMs,
    pointer: {
      moveCount,
      speedMean,
      speedStd: std(speeds, speedMean),
      speedP95: percentile(speeds, 0.95),
      accMean,
      accStd: std(accs, accMean),
      jerkMean,
      jerkStd: std(jerks, jerkMean),
      turnRateMean: turnMean,
      turnRateStd: std(turnRates, turnMean),
      speedFftRatio: computeSpeedFftRatio(speeds),
      pauseRatio: speeds.length > 0 ? pauseSteps / speeds.length : null,
      teleportClickCount,
    },
    clicks: {
      count: clickCount,
      centerClickCount,
      centerClickRatio: clickCount > 0 ? centerClickCount / clickCount : null,
      dblClickRate: clickCount > 0 ? dblClickCount / clickCount : null,
      clicksPerMin: durationMin > 0 ? clickCount / durationMin : null,
      iciMean,
      iciCv: iciMean && iciStd !== null ? iciStd / iciMean : null,
    },
    keys: {
      count: keyCount,
      dwellMean,
      dwellStd,
      zeroDwellRatio: keyCount > 0 ? zeroDwellCount / keyCount : null,
      ikiMean,
      ikiStd,
      ikiCv: ikiMean && ikiStd !== null ? ikiStd / ikiMean : null,
      categories: keyCategories,
    },
    scroll: {
      count: scrollCount,
      velocityMean: scrollVelMean,
      velocityStd: std(scrollVelocities, scrollVelMean),
      velocityP95: percentile(scrollVelocities, 0.95),
      isiMean: mean(scrollIsis),
    },
    clipboard: {
      pasteCount,
      pasteChars,
      copyCount,
      copyChars,
    },
    attention: {
      focusCount,
      blurCount,
      hiddenMs,
      untrustedCount,
    },
  }
}

export const FLAG_DEFINITIONS = {
  untrusted_events: {
    code: 'untrusted_events',
    label: 'Untrusted events',
    shortLabel: 'Untrusted',
    severity: 'high',
    description: 'Browser reported event.isTrusted === false, indicating input was dispatched by a script or browser extension rather than physical user input.',
  },
  webdriver: {
    code: 'webdriver',
    label: 'Webdriver detected',
    shortLabel: 'Webdriver',
    severity: 'high',
    description: 'Browser reported navigator.webdriver === true, which is set by browser automation tools (such as Playwright, Selenium, or Puppeteer) and automated agents.',
  },
  center_clicks: {
    code: 'center_clicks',
    label: 'Center-clicking',
    shortLabel: 'Center clicks',
    severity: 'medium',
    description: 'At least 40% of clicks landed within 2% of target element centers. Automated scripts typically click exact element centers, whereas human clicks scatter across targets.',
  },
  no_pointer_moves: {
    code: 'no_pointer_moves',
    label: 'Clicks without mouse movement',
    shortLabel: 'No pointer moves',
    severity: 'high',
    description: 'Three or more clicks occurred with zero pointer movement. Scripted clicks often jump directly to targets without moving a cursor (touchscreens or keyboard-only navigation can also cause this).',
  },
  zero_dwell_typing: {
    code: 'zero_dwell_typing',
    label: 'Zero-dwell typing',
    shortLabel: '0ms typing',
    severity: 'high',
    description: 'At least half of keystrokes had 0 ms between keydown and keyup. Physical key presses last tens of milliseconds; 0 ms holds indicate programmatic key dispatch or form injection.',
  },
  constant_typing_cadence: {
    code: 'constant_typing_cadence',
    label: 'Constant key dwell',
    shortLabel: 'Flat typing',
    severity: 'medium',
    description: 'Key hold durations had unusually low variance (< 3 ms SD). Human typing naturally varies in hold time across keys; near-constant durations suggest scripted typing.',
  },
  heavy_paste: {
    code: 'heavy_paste',
    label: 'Pasting detected',
    shortLabel: 'Paste',
    severity: 'medium',
    description: 'Participant pasted text into the experiment. Pasting in surveys or cognitive tasks frequently indicates copying responses from external tools, scripts, or LLMs (repeated or long pastes are marked high severity).',
  },
  copy_detected: {
    code: 'copy_detected',
    label: 'Copying detected',
    shortLabel: 'Copy',
    severity: 'medium',
    description: 'Participant copied text from the experiment page. Copying prompts, instructions, or questions is commonly used to paste them into external tools or LLMs (repeated or long copies are marked high severity).',
  },
  frequent_tab_away: {
    code: 'frequent_tab_away',
    label: 'Frequent tab switches',
    shortLabel: 'Tab away',
    severity: 'low',
    description: 'Participant switched away from the tab 5+ times or stayed hidden for over 60 seconds, which can indicate looking up answers, multitasking, or switching to external tools.',
  },
}

export const DEFAULT_FLAG_THRESHOLDS = {
  minClicksForCenter: 5,
  centerClickRatio: 0.4,
  minClicksForNoMoves: 3,
  minKeysForZeroDwell: 10,
  zeroDwellRatio: 0.5,
  minKeysForFlatDwell: 15,
  flatDwellStdMs: 3,
  pasteCount: 1,
  highPasteCount: 2,
  highPasteChars: 80,
  copyCount: 1,
  highCopyCount: 2,
  highCopyChars: 80,
  blurCount: 5,
  hiddenMs: 60_000,
}

/**
 * Evaluates transparent human-detection flags from either fast SQL-aggregated
 * participant counters OR full decoded kinematic features.
 *
 * @param {object} input - Counters and/or decoded feature metrics
 * @param {number} [input.moveCount] - Pointer move count
 * @param {number} [input.clickCount] - Click count
 * @param {number} [input.centerClickCount] - Geometric center click count
 * @param {number} [input.keyCount] - Keystroke count
 * @param {number} [input.pasteCount] - Paste count
 * @param {number} [input.untrustedCount] - Untrusted event count
 * @param {number} [input.blurCount] - Blur event count
 * @param {number} [input.hiddenMs] - Total hidden duration in ms
 * @param {boolean} [input.webdriver] - navigator.webdriver flag
 * @param {number | null} [input.zeroDwellRatio] - Decoded keystroke zero-dwell ratio
 * @param {number | null} [input.dwellStd] - Decoded keystroke dwell SD in ms
 * @param {Partial<typeof DEFAULT_FLAG_THRESHOLDS>} [thresholds] - Optional threshold overrides
 * @returns {Array<{ code: string, label: string, shortLabel: string, severity: string, detail: string }>} Triggered flags
 */
export function evaluateHumanFlags(input, thresholds = {}) {
  if (!input || typeof input !== 'object') return []
  const t = { ...DEFAULT_FLAG_THRESHOLDS, ...thresholds }
  const flags = []

  const push = (code, detail, severityOverride) => {
    const def = FLAG_DEFINITIONS[code]
    if (def) flags.push({ ...def, ...(severityOverride ? { severity: severityOverride } : {}), detail })
  }

  const untrustedCount = Number(input.untrustedCount) || 0
  if (untrustedCount > 0) {
    push('untrusted_events', `${untrustedCount} untrusted ${untrustedCount === 1 ? 'event' : 'events'}`)
  }

  if (input.webdriver === true) {
    push('webdriver', 'navigator.webdriver is true')
  }

  const clickCount = Number(input.clickCount) || 0
  const moveCount = Number(input.moveCount) || 0
  const centerClickCount = Number(input.centerClickCount) || 0
  if (clickCount >= t.minClicksForNoMoves && moveCount === 0) {
    push('no_pointer_moves', `${clickCount} clicks with 0 pointer moves`)
  }
  if (clickCount >= t.minClicksForCenter && centerClickCount / clickCount >= t.centerClickRatio) {
    const pct = Math.round((centerClickCount / clickCount) * 100)
    push('center_clicks', `${centerClickCount}/${clickCount} clicks (${pct}%) at target center`)
  }

  const keyCount = Number(input.keyCount) || 0
  if (keyCount >= t.minKeysForZeroDwell && typeof input.zeroDwellRatio === 'number' && input.zeroDwellRatio >= t.zeroDwellRatio) {
    const pct = Math.round(input.zeroDwellRatio * 100)
    push('zero_dwell_typing', `${pct}% of ${keyCount} keys had 0 ms hold time`)
  }
  if (keyCount >= t.minKeysForFlatDwell && typeof input.dwellStd === 'number' && input.dwellStd < t.flatDwellStdMs) {
    push('constant_typing_cadence', `Key hold SD ${input.dwellStd.toFixed(1)} ms across ${keyCount} keys`)
  }

  const pasteCount = Number(input.pasteCount) || 0
  const pasteChars = Number(input.pasteChars) || 0
  if (pasteCount >= t.pasteCount) {
    const sev = pasteCount >= t.highPasteCount || pasteChars >= t.highPasteChars ? 'high' : 'medium'
    const charsNote = pasteChars > 0 ? ` (${pasteChars} chars)` : ''
    push('heavy_paste', `${pasteCount} paste ${pasteCount === 1 ? 'event' : 'events'}${charsNote}`, sev)
  }

  const copyCount = Number(input.copyCount) || 0
  const copyChars = Number(input.copyChars) || 0
  if (copyCount >= t.copyCount) {
    const sev = copyCount >= t.highCopyCount || copyChars >= t.highCopyChars ? 'high' : 'medium'
    const charsNote = copyChars > 0 ? ` (${copyChars} chars)` : ''
    push('copy_detected', `${copyCount} copy ${copyCount === 1 ? 'event' : 'events'}${charsNote}`, sev)
  }

  const blurCount = Number(input.blurCount) || 0
  const hiddenMs = Number(input.hiddenMs) || 0
  if (blurCount >= t.blurCount || hiddenMs >= t.hiddenMs) {
    const parts = []
    if (blurCount > 0) parts.push(`${blurCount} blurs`)
    if (hiddenMs > 0) parts.push(`${Math.round(hiddenMs / 1000)}s hidden`)
    push('frequent_tab_away', parts.join(', '))
  }

  return flags
}
