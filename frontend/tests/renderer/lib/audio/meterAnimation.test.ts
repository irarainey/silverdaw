import { expect, it, onTestFinished, vi } from 'vitest'
import { startMeterAnimation } from '@/lib/audio/meterAnimation'

it('only samples visible track meters and ignores late visibility callbacks after teardown', () => {
  let visibility!: (entries: { isIntersecting: boolean }[]) => void
  const disconnect = vi.fn()
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  onTestFinished(() => { vi.unstubAllGlobals() })
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.set(++id, fn)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle))
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof visibility) { visibility = callback }
    observe = vi.fn()
    disconnect = disconnect
  })
  const tick = vi.fn()
  const stop = startMeterAnimation(tick, {} as Element)
  expect(frames.size).toBe(0)
  visibility([{ isIntersecting: true }])
  visibility([{ isIntersecting: true }])
  expect(frames.size).toBe(1)
  const next = frames.get(id)!
  frames.clear()
  next(12)
  expect(tick).toHaveBeenCalledExactlyOnceWith(12)
  visibility([{ isIntersecting: false }])
  expect(frames.size).toBe(0)
  visibility([{ isIntersecting: true }])
  expect(frames.size).toBe(1)
  stop()
  visibility([{ isIntersecting: true }])
  expect(disconnect).toHaveBeenCalledOnce()
  expect(frames.size).toBe(0)
})
