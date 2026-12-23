import { log } from '@/lib/log'
import type { StemSeparationActiveState } from '@/lib/stemSeparationState'

const SLOW_FRAME_MS = 50
const STALL_MS = 100

type FrameState = Pick<StemSeparationActiveState, 'stage' | 'chunks' | 'provider'>

/** Compare visible progress callbacks with Chromium main-thread tasks, not GPU presentation. */
export function startStemFrameTrace(
  { jobId, startedAt }: Pick<StemSeparationActiveState, 'jobId' | 'startedAt'>,
  current: () => FrameState | null
) {
  let lastFrame = startedAt
  let lastTick = startedAt
  let ticksSinceFrame = 0
  let maxTickGapMs = 0
  let slowFrames = 0
  let maxGapMs = 0
  let longTasks = 0
  let maxTaskMs = 0

  function recordTasks(entries: PerformanceEntry[]): void {
    for (const entry of entries) {
      longTasks++
      maxTaskMs = Math.max(maxTaskMs, entry.duration)
      if (entry.duration >= STALL_MS) {
        log.info('stem-perf', `long-task job=${jobId} startMs=${Math.round(entry.startTime - startedAt)} ` +
          `durationMs=${Math.round(entry.duration)}`)
      }
    }
  }

  const observer = new PerformanceObserver((list) => recordTasks(list.getEntries()))
  observer.observe({ type: 'longtask' })
  function visibilityChanged(): void {
    lastFrame = lastTick = performance.now()
    ticksSinceFrame = 0
    log.info('stem-perf', `visibility job=${jobId} hidden=${document.hidden}`)
  }
  document.addEventListener('visibilitychange', visibilityChanged)

  function frame(timestamp: number): void {
    const active = current()
    if (!active) return
    if (!document.hidden) {
      const now = performance.now()
      const gap = now - lastFrame
      lastFrame = now
      maxGapMs = Math.max(maxGapMs, gap)
      if (gap >= SLOW_FRAME_MS) slowFrames++
      if (gap >= STALL_MS) {
        const { stage, chunks, provider } = active
        log.info('stem-perf', `frame-gap job=${jobId} stage=${stage} completed=${chunks?.completed ?? 0} ` +
          `startMs=${Math.round(now - gap - startedAt)} durationMs=${Math.round(gap)} ` +
          `timerTicks=${ticksSinceFrame} callbackLagMs=${Math.round(now - timestamp)} ` +
          `provider=${provider ?? 'pending'} focused=${document.hasFocus()}`)
      }
      ticksSinceFrame = 0
    }
    raf = requestAnimationFrame(frame)
  }
  let raf = requestAnimationFrame(frame)

  return {
    tick(now: number): void {
      if (document.hidden) return
      maxTickGapMs = Math.max(maxTickGapMs, now - lastTick)
      lastTick = now
      ticksSinceFrame++
    },
    stop(): void {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', visibilityChanged)
      recordTasks(observer.takeRecords())
      observer.disconnect()
      log.info('stem-perf', `frame-summary job=${jobId} slowFrames=${slowFrames} maxGapMs=${Math.round(maxGapMs)} ` +
        `longTasks=${longTasks} maxTaskMs=${Math.round(maxTaskMs)} maxTimerGapMs=${Math.round(maxTickGapMs)}`)
    }
  }
}
