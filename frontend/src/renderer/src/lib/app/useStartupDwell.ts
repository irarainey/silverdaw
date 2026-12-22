import { onScopeDispose, ref, type Ref } from 'vue'

const MIN_STARTUP_DWELL_MS = 500

/** Count the static splash towards the loading screen's minimum display time. */
export function useStartupDwell(): Readonly<Ref<boolean>> {
  const complete = ref(false)
  const startedAt = performance.now()
  // Chromium can report the pre-mount paint after Vue has replaced the splash.
  const observer = new PerformanceObserver((entries) => {
    const paint = entries.getEntriesByName('first-contentful-paint')[0]
    if (!paint) return
    observer.disconnect()
    if (paint.startTime >= startedAt) return
    clearTimeout(timer)
    const remainingMs = Math.ceil(paint.startTime + MIN_STARTUP_DWELL_MS - performance.now())
    if (remainingMs <= 0) finish()
    else timer = setTimeout(finish, remainingMs)
  })

  function finish(): void {
    observer.disconnect()
    complete.value = true
  }

  // Keep the original deadline if the static splash never painted.
  let timer = setTimeout(finish, MIN_STARTUP_DWELL_MS)
  observer.observe({ type: 'paint', buffered: true })
  onScopeDispose(() => {
    observer.disconnect()
    clearTimeout(timer)
  })
  return complete
}
