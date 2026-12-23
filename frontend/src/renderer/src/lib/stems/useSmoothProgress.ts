// Interpolate within a load or chunk. The engine owns all milestones and completion.

import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { StemSeparationActiveState } from '@/lib/stemSeparationState'
import { startStemFrameTrace } from './stemFrameTrace'

// Limit the lead until the first chunk gives us a measured pace.
const DEFAULT_TRICKLE_PER_SEC = 0.4
const DEFAULT_TRICKLE_HEADROOM = 4
const COLD_CPU_CHUNK_SECONDS = 15
const MODEL_LOAD_SECONDS = 8
const TRICKLE_MAX = 98
// Ease through the last quarter instead of hitting a hard stop on a slow chunk.
const EASE_FRACTION = 0.25
const CATCHUP_PER_SEC = 8
const DONE_PER_SEC = 8
// CSS interpolates between updates without laying out the dialog on every frame.
const DISPLAY_INTERVAL_MS = 100

/** Per-step creep tuning derived from the observed milestone pace (omitted during cold start). */
export interface SmoothStepConfig {
  /** Creep rate toward the projected next milestone (percent per second). */
  tricklePerSec: number
  /** Upper bound the creep may approach before the next real milestone arrives. */
  cap: number
}

/** Pure per-frame step: advance `current` toward `target` given `done`, elapsed `dt` seconds, and
 * optional pace `config`. Without `config` it uses the gentle cold-start defaults. */
export function nextSmoothProgress(
  current: number,
  target: number,
  done: boolean,
  dt: number,
  config?: SmoothStepConfig
): number {
  const clampedTarget = Math.min(100, Math.max(0, target))
  const step = Math.max(0, dt)
  let v = Math.max(0, current)

  if (done) {
    v += (100 - v) * Math.min(1, step * DONE_PER_SEC)
    return v > 99.6 ? 100 : v
  }
  if (clampedTarget > v) {
    // Snap up to a freshly-delivered real milestone (fast), never overshooting it.
    v += Math.max(step * 2, (clampedTarget - v) * Math.min(1, step * CATCHUP_PER_SEC))
    return Math.min(clampedTarget, v)
  }
  const trickle = Math.max(0, config?.tricklePerSec ?? DEFAULT_TRICKLE_PER_SEC)
  const cap = config
    ? Math.min(99, config.cap)
    : Math.min(TRICKLE_MAX, clampedTarget + DEFAULT_TRICKLE_HEADROOM)
  if (v < cap) {
    const remaining = cap - v
    const easeSpan = (cap - clampedTarget) * EASE_FRACTION
    const advance = step * trickle
    v += Math.min(advance, remaining * (1 - Math.exp(-advance / easeSpan)))
  }
  return v
}

/** A fixed four-point head start can skip several chunks on a long recording. */
export function initialChunkPace(target: number, total?: number, cpu = false): SmoothStepConfig | undefined {
  if (!total) return undefined
  const headroom = Math.min(DEFAULT_TRICKLE_HEADROOM, 100 / total)
  const seconds = cpu ? COLD_CPU_CHUNK_SECONDS : DEFAULT_TRICKLE_HEADROOM / DEFAULT_TRICKLE_PER_SEC
  return { tricklePerSec: headroom / seconds, cap: target + headroom }
}

type Progress = Pick<StemSeparationActiveState,
  'jobId' | 'startedAt' | 'stage' | 'detail' | 'percent' | 'chunks' | 'cancelling' | 'provider'>

// Share the first chunk's headroom with loading, not an additional chunk.
function loadingPace(percent: number, total?: number): SmoothStepConfig {
  const chunk = initialChunkPace(percent, total)
  const headroom = chunk ? (chunk.cap - percent) / 2 : 0.9
  return { tricklePerSec: headroom / MODEL_LOAD_SECONDS, cap: percent + headroom }
}

/** Measure consecutive separation intervals, not model loads or overlapping cleanup ticks. */
export function createChunkPace() {
  let start: { ms: number; completed: number; percent: number } | undefined
  let model: string | undefined
  let chunkMs = 0
  let span = 0

  return ({ stage, detail, percent, chunks, provider }: Progress, nowMs: number): SmoothStepConfig | undefined => {
    // The next model can have a very different duration and share of the bar per chunk.
    if (stage === 'prepare' || detail !== model || (stage === 'load-model' && detail)) {
      start = undefined
      chunkMs = 0
      span = 0
      model = detail
    }
    if (stage !== 'separate' || !chunks) {
      start = undefined
      return stage === 'load-model' ? loadingPace(percent, chunks?.total) : undefined
    }
    const { completed, total } = chunks
    if (start && completed > start.completed) {
      const count = completed - start.completed
      const measuredMs = (nowMs - start.ms) / count
      if (measuredMs > 0 && percent > start.percent) {
        chunkMs = chunkMs ? (chunkMs + measuredMs) / 2 : measuredMs
        span = (percent - start.percent) / count
      }
    }
    if (start?.completed !== completed) start = { ms: nowMs, completed, percent }
    if (completed >= total) return { tricklePerSec: 0, cap: percent }
    if (!chunkMs) return initialChunkPace(percent, total, provider === 'cpu')
    return { tricklePerSec: span * 1000 / chunkMs, cap: percent + span }
  }
}

/** Animated, continuously-moving progress percent for the stem-separation dialog. */
export function useSmoothProgress(state: Readonly<Ref<Progress | null>>, traceFrames = false) {
  const displayPercent = ref(0)
  const elapsedSeconds = ref(0)
  let timer: ReturnType<typeof setInterval> | undefined
  let lastTs = 0
  let trace: ReturnType<typeof startStemFrameTrace> | undefined
  let measure = createChunkPace()
  let config: SmoothStepConfig | undefined

  const update = (): void => {
    const active = state.value
    if (!active) return
    const ts = performance.now()
    trace?.tick(ts)
    elapsedSeconds.value = Math.max(0, Math.floor((ts - active.startedAt) / 1000))
    const dt = Math.min(DISPLAY_INTERVAL_MS, ts - lastTs) / 1000
    lastTs = ts
    const done = active.stage === 'write'
    const current = displayPercent.value
    const interpolating = active.stage === 'separate' || active.stage === 'load-model'
    if (!active.cancelling && (done || interpolating || active.percent > current)) {
      displayPercent.value = nextSmoothProgress(current, active.percent, done, dt, config)
    }
  }

  const stop = (): void => {
    clearInterval(timer)
    timer = undefined
    trace?.stop()
    trace = undefined
  }

  watch(
    state,
    (active, previous) => {
      if (active?.jobId !== previous?.jobId) {
        stop()
        displayPercent.value = 0
        elapsedSeconds.value = 0
        measure = createChunkPace()
        if (active) {
          lastTs = performance.now()
          if (traceFrames) trace = startStemFrameTrace(active, () => state.value)
          // Bridge messages and timers can still run when Chromium stops issuing frames.
          timer = setInterval(update, DISPLAY_INTERVAL_MS)
        }
      }
      if (!active) return
      config = measure(active, performance.now())
    },
    { immediate: true, flush: 'sync' }
  )

  if (getCurrentScope()) onScopeDispose(stop)
  return { displayPercent, elapsedSeconds }
}
