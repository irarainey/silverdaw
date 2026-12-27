/** Keep the level source live, but only sample it for frames the user can see. */
export function startMeterAnimation(tick: FrameRequestCallback, target?: Element): () => void {
  let frame: number | undefined
  let disposed = false
  function animate(now: number): void {
    frame = requestAnimationFrame(animate)
    tick(now)
  }
  function setVisible(visible: boolean): void {
    if (visible && !disposed) {
      frame ??= requestAnimationFrame(animate)
    } else if (frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
  }
  let observer: IntersectionObserver | undefined
  if (target) {
    observer = new IntersectionObserver((entries) => {
      setVisible(entries.at(-1)?.isIntersecting === true)
    })
    observer.observe(target)
  } else {
    setVisible(true)
  }
  return () => {
    disposed = true
    observer?.disconnect()
    setVisible(false)
  }
}
