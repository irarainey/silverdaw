import { describe, expect, it, vi } from 'vitest'
import { effectScope, readonly, ref } from 'vue'
import type { StemProgressPayload } from '@shared/bridge-protocol'
import { log } from '@/lib/log'
import { createChunkPace, initialChunkPace, nextSmoothProgress, useSmoothProgress } from '@/lib/stems/useSmoothProgress'

describe('chunk timing', () => {
  const tick = (completed: number, percent: number) => ({
    jobId: 'job', startedAt: 400, stage: 'separate' as const, chunks: { completed, total: 3 }, percent
  })

  it('keeps the timer and progress moving without frames and excludes hidden time from the trace', () => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] })
    vi.advanceTimersByTime(400)
    const scope = effectScope()
    const state = ref<ReturnType<typeof tick> | null>(tick(0, 1))
    const page = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true })
    const info = vi.spyOn(log, 'info')
    const disconnect = vi.fn()
    let frame: FrameRequestCallback | undefined
    vi.stubGlobal('document', page)
    vi.stubGlobal('PerformanceObserver', class {
      observe = vi.fn()
      takeRecords = () => [{ startTime: 460, duration: 120 }]
      disconnect = disconnect
    })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frame = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined })
    try {
      const { displayPercent, elapsedSeconds } = scope.run(() => useSmoothProgress(readonly(state), true))!
      vi.advanceTimersByTime(16)
      frame?.(416)
      vi.advanceTimersByTime(2000)
      expect(displayPercent.value).toBeGreaterThan(1)
      expect(elapsedSeconds.value).toBe(2)
      frame?.(2410)
      page.hidden = true
      page.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(5000)
      page.hidden = false
      page.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(16)
      frame?.(7432)
      state.value = null
      expect(vi.getTimerCount()).toBe(0)
      expect(frame).toBeUndefined()
      expect(disconnect).toHaveBeenCalledOnce()
      expect(info).toHaveBeenCalledWith('stem-perf', expect.stringContaining(
        'frame-gap job=job stage=separate completed=0 startMs=16 durationMs=2000 timerTicks=20 callbackLagMs=6'
      ))
      expect(info).toHaveBeenCalledWith('stem-perf', expect.stringContaining('long-task job=job startMs=60 durationMs=120'))
      expect(info).toHaveBeenCalledWith('stem-perf', expect.stringContaining(
        'slowFrames=1 maxGapMs=2000 longTasks=1 maxTaskMs=120 maxTimerGapMs=100'
      ))
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
      vi.useRealTimers()
      info.mockRestore()
    }
  })

  it('keeps advancing through the last rhythm chunk and stops on completion', () => {
    const scope = effectScope()
    const state = ref<(StemProgressPayload & { startedAt: number }) | null>(null)
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] })
    const advanceTo = (ms: number) => vi.advanceTimersByTime(ms - performance.now())
    try {
      const { displayPercent: display, elapsedSeconds } = scope.run(() => useSmoothProgress(readonly(state)))!
      state.value = { ...tick(0, 1), stage: 'load-model' }
      advanceTo(2808)
      expect(elapsedSeconds.value).toBe(2)
      state.value = tick(0, 1)
      advanceTo(22_209)
      state.value = tick(1, 33.5)
      state.value = { ...tick(1, 33.5), stage: 'cleanup' }
      state.value = { ...tick(1, 33.5), stage: 'load-model' }
      advanceTo(23_819)
      state.value = tick(1, 33.5)
      advanceTo(29_800)
      state.value = { ...tick(1, 33.5), vocalCleanupPercent: 100 }
      advanceTo(45_098)
      state.value = tick(2, 66.1)
      advanceTo(55_000)
      const midway = display.value
      expect(midway).toBeGreaterThan(79)
      advanceTo(62_837)
      expect(display.value).toBeGreaterThan(midway)
      expect(display.value).toBeLessThan(98.6)
      state.value = tick(3, 98.6)
      advanceTo(63_819)
      expect(display.value).toBe(98.6)
      state.value = { ...tick(3, 100), stage: 'write' }
      advanceTo(64_300)
      expect(display.value).toBe(100)
      expect(elapsedSeconds.value).toBe(63)
      state.value = null
      expect(elapsedSeconds.value).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(display.value).toBe(0)
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })

  it('moves during preload and model loading without consuming the first chunk or moving on cancel', () => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] })
    const scope = effectScope()
    const state = ref<(StemProgressPayload & { startedAt: number; cancelling?: boolean }) | null>(null)
    try {
      const { displayPercent } = scope.run(() => useSmoothProgress(readonly(state)))!
      state.value = { ...tick(0, 0), stage: 'load-model', detail: 'preload', chunks: undefined }
      vi.advanceTimersByTime(6000)
      expect(displayPercent.value).toBeGreaterThan(0)
      expect(displayPercent.value).toBeLessThan(1)
      state.value = { ...tick(28, 40), chunks: { completed: 28, total: 66 }, stage: 'load-model', detail: 'drums+bass' }
      vi.advanceTimersByTime(3000)
      const duringLoad = displayPercent.value
      expect(duringLoad).toBeGreaterThan(40)
      vi.advanceTimersByTime(4000)
      expect(displayPercent.value).toBeGreaterThan(duringLoad)
      expect(displayPercent.value).toBeLessThan(41)
      expect(state.value.chunks?.completed).toBe(28)
      state.value = { ...state.value, cancelling: true }
      const stopped = displayPercent.value
      vi.advanceTimersByTime(3000)
      expect(displayPercent.value).toBe(stopped)
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })

  it('paces a cold CPU chunk over a long inference and leaves completion to the engine', () => {
    const pace = createChunkPace()
    const first = pace({ ...tick(0, 1), provider: 'cpu', chunks: { completed: 0, total: 64 } }, 0)
    const midway = nextSmoothProgress(1, 1, false, 10, first)
    expect(midway).toBeLessThan(2.2)
    expect(nextSmoothProgress(midway, 1, false, 5, first)).toBeGreaterThan(midway + 0.2)
    const last = { tricklePerSec: 0.1, cap: 98.6 }
    expect(nextSmoothProgress(98, 97.1, false, 2, last)).toBeGreaterThan(98)
    expect(nextSmoothProgress(98, 97.1, false, 60, last)).toBeLessThanOrEqual(98.6)
  })

  it('learns actual chunk times without counting model loading or overlapping cleanup', () => {
    const pace = createChunkPace()
    pace(tick(0, 1), 0)
    pace({ ...tick(0, 1), stage: 'load-model' }, 100)
    pace(tick(0, 1), 3000)
    pace(tick(1, 33), 23_000)
    pace({ ...tick(1, 33), stage: 'load-model' }, 23_100)
    const second = pace(tick(1, 33), 25_000)
    expect(second).toEqual({ tricklePerSec: 1.6, cap: 65 })
    pace(tick(1, 33), 32_000)
    const third = pace(tick(2, 65), 49_000)
    expect(third?.tricklePerSec).toBeCloseTo(32 / 22)
    expect(third?.cap).toBe(97)
    expect(nextSmoothProgress(97, 97, false, 1, pace(tick(3, 97), 67_000))).toBe(97)
  })

  it('does not project the larger vocal share into the first rhythm chunk', () => {
    const pace = createChunkPace()
    pace({ ...tick(0, 1), detail: 'vocals' }, 0)
    pace({ ...tick(1, 61), detail: 'vocals' }, 18_000)
    const rhythm = pace({ ...tick(1, 61), detail: 'drums+bass' }, 18_100)
    expect(rhythm).toEqual(initialChunkPace(61, 3))
    expect(pace({ ...tick(2, 79), detail: 'drums+bass' }, 24_100)).toEqual({ tricklePerSec: 3, cap: 97 })
  })

  it('projects only one chunk after batched updates and resets for a CPU retry', () => {
    const pace = createChunkPace()
    pace(tick(0, 1), 0)
    expect(pace(tick(2, 65), 40_000)).toEqual({ tricklePerSec: 1.6, cap: 97 })
    pace({ ...tick(2, 65), stage: 'load-model', detail: 'gpu-fallback' }, 41_000)
    expect(pace(tick(2, 65), 42_000)).toEqual(initialChunkPace(65, 3))
  })

  it('keeps moving when a chunk takes longer than predicted without crossing its milestone', () => {
    const config = { tricklePerSec: 1.6, cap: 65 }
    let value = 33
    for (let frame = 0; frame < 200; frame++) value = nextSmoothProgress(value, 33, false, 0.1, config)
    const later = nextSmoothProgress(value, 33, false, 1, config)
    expect(later).toBeGreaterThan(value)
    expect(later).toBeLessThan(65)
  })
})

describe('nextSmoothProgress', () => {
  it('does not creep several chunks ahead on a long recording before learning its pace', () => {
    expect(nextSmoothProgress(1, 1, false, 60, initialChunkPace(1, 100))).toBeCloseTo(2)
    expect(nextSmoothProgress(1, 1, false, 60, initialChunkPace(1, 2))).toBeCloseTo(5)
  })

  it('snaps up toward a freshly-delivered real milestone without overshooting it', () => {
    const next = nextSmoothProgress(10, 26, false, 0.5)
    expect(next).toBeGreaterThan(10)
    expect(next).toBeLessThanOrEqual(26)
  })

  it('reaches the milestone quickly when catching up from below', () => {
    let v = 10
    for (let i = 0; i < 5; i++) v = nextSmoothProgress(v, 26, false, 0.1)
    expect(v).toBeGreaterThanOrEqual(26)
  })

  it('keeps creeping forward between milestones so the bar never freezes', () => {
    const next = nextSmoothProgress(26, 26, false, 1)
    expect(next).toBeGreaterThan(26)
  })

  it('caps the cold-start creep so it cannot run far ahead of the last real value', () => {
    let v = 26
    for (let i = 0; i < 1000; i++) v = nextSmoothProgress(v, 26, false, 0.1)
    // Before any pace is known, capped at target + the small cold-start headroom (4).
    expect(v).toBeLessThanOrEqual(30)
    expect(v).toBeGreaterThan(29)
  })

  it('never trickles past the ceiling even for a high target', () => {
    let v = 90
    for (let i = 0; i < 1000; i++) v = nextSmoothProgress(v, 90, false, 0.1)
    expect(v).toBeLessThanOrEqual(98)
  })

  it('drives to 100 once the job is done', () => {
    let v = 40
    for (let i = 0; i < 200; i++) v = nextSmoothProgress(v, 94, true, 0.1)
    expect(v).toBe(100)
  })

  it('creeps at the supplied observed pace toward the projected cap', () => {
    // With a measured pace of 4%/s and a projected cap of 40, one 0.5 s step advances ~2%.
    const next = nextSmoothProgress(30, 30, false, 0.5, { tricklePerSec: 4, cap: 40 })
    expect(next).toBeCloseTo(32, 5)
  })

  it('never creeps past the supplied projected cap', () => {
    let v = 30
    for (let i = 0; i < 1000; i++) {
      v = nextSmoothProgress(v, 30, false, 0.1, { tricklePerSec: 4, cap: 40 })
    }
    expect(v).toBeLessThanOrEqual(40)
    expect(v).toBeGreaterThan(39)
  })

  it('is monotonic across a realistic bursty milestone sequence', () => {
    // Real targets arrive in bursts: 2 (prepare), long wait at 26, then a jump to 94.
    const targets = [2, 2, 2, 26, 26, 26, 94, 94]
    let v = 0
    for (const target of targets) {
      for (let i = 0; i < 30; i++) {
        const nextV = nextSmoothProgress(v, target, false, 0.1)
        expect(nextV).toBeGreaterThanOrEqual(v)
        v = nextV
      }
    }
    expect(v).toBeGreaterThanOrEqual(94)
  })
})
