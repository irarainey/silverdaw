import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useStartupDwell } from '@/lib/app/useStartupDwell'

describe('startup loading screen', () => {
  let scope: ReturnType<typeof effectScope>
  let reportPaint: (startTime: number) => void

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    scope = effectScope()
    vi.stubGlobal('PerformanceObserver', class {
      constructor(callback: (entries: { getEntriesByName(name: string): { startTime: number }[] }) => void) {
        reportPaint = (startTime) => callback({
          getEntriesByName: (name) => name === 'first-contentful-paint' ? [{ startTime }] : []
        })
      }
      observe(): void {}
      disconnect(): void {}
    })
  })

  afterEach(() => {
    scope.stop()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('credits only visible splash time, even when paint reporting is delayed', () => {
    vi.advanceTimersByTime(300)
    const complete = scope.run(useStartupDwell)!
    vi.advanceTimersByTime(50)
    reportPaint(100)
    vi.advanceTimersByTime(249)
    expect(complete.value).toBe(false)
    vi.advanceTimersByTime(1)
    expect(complete.value).toBe(true)
  })

  it('does not restart a dwell already covered by the splash', () => {
    vi.advanceTimersByTime(800)
    const complete = scope.run(useStartupDwell)!
    reportPaint(100)
    expect(complete.value).toBe(true)
  })

  it('keeps the original deadline when Vue renders before the first paint', () => {
    const complete = scope.run(useStartupDwell)!
    vi.advanceTimersByTime(100)
    reportPaint(80)
    vi.advanceTimersByTime(399)
    expect(complete.value).toBe(false)
    vi.advanceTimersByTime(1)
    expect(complete.value).toBe(true)
  })
})
