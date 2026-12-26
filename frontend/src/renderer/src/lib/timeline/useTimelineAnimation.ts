import { watch, type Ref } from 'vue'
import type { Application } from 'pixi.js'

type Scene = Pick<Application, 'render'> & { ticker: Pick<Application['ticker'], 'start' | 'stop' | 'started'> }

/** Pause both frame loops together, without restarting a lost or replaced WebGL context. */
export function useTimelineAnimation(scene: () => Scene | null, paused: Readonly<Ref<boolean>>, tick: FrameRequestCallback): void {
  let suspended: Scene | null = null
  watch([scene, paused], ([app, pause], _, onCleanup) => {
    if (!app) {
      suspended = null
      return
    }
    if (pause) {
      if (app.ticker.started) {
        app.ticker.stop()
        suspended = app
        app.render()
      }
      return
    }
    if (app === suspended) app.ticker.start()
    suspended = null
    const animate = (now: number): void => {
      frame = requestAnimationFrame(animate)
      tick(now)
    }
    let frame = requestAnimationFrame(animate)
    onCleanup(() => cancelAnimationFrame(frame))
  }, { immediate: true })
}
