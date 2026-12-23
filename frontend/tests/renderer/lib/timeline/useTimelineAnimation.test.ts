import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { useTimelineAnimation } from '@/lib/timeline/useTimelineAnimation'

it('suspends both animation loops and resumes only the current timeline after a context loss', async () => {
  const scope = effectScope()
  const scene = () => ({ ticker: { started: true, start: vi.fn(), stop: vi.fn() }, render: vi.fn() })
  const first = scene()
  const app = shallowRef<ReturnType<typeof scene> | null>(first)
  const paused = ref(false)
  let frame: FrameRequestCallback | undefined
  const tick = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined })
  try {
    scope.run(() => useTimelineAnimation(() => app.value, paused, tick))
    frame?.(10)
    expect(tick).toHaveBeenCalledOnce()
    paused.value = true
    await nextTick()
    expect(frame).toBeUndefined()
    expect(first.ticker.stop).toHaveBeenCalledOnce()
    app.value = null
    await nextTick()
    const rebuilt = scene()
    app.value = rebuilt
    await nextTick()
    expect(rebuilt.ticker.stop).toHaveBeenCalledOnce()
    expect(rebuilt.render).toHaveBeenCalledOnce()
    paused.value = false
    await nextTick()
    expect(first.ticker.start).not.toHaveBeenCalled()
    expect(rebuilt.ticker.start).toHaveBeenCalledOnce()
    expect(frame).toBeDefined()
    scope.stop()
    expect(frame).toBeUndefined()
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
