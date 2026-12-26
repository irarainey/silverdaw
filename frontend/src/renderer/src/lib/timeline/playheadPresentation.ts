import type { useTransportStore } from '@/stores/transportStore'

const ENGINE_TICK_MS = 1000 / 60
const DISCONTINUITY_MS = 100

/** Advance at playback speed using only time the engine has already confirmed. */
export function createPlayheadPresentation(
  transport: Pick<ReturnType<typeof useTransportStore>, 'positionMs' | 'isPlaying' | 'isPlaybackHeld' | 'seekRevision'>,
  dragging: () => boolean
) {
  let displayMs = transport.positionMs
  let previousMs = displayMs
  let previousFrame: number | undefined
  let revision = transport.seekRevision

  function running(): boolean {
    return transport.isPlaying && !transport.isPlaybackHeld && !dragging()
  }

  function discontinuity(): boolean {
    const delta = transport.positionMs - previousMs
    return revision !== transport.seekRevision || delta < 0 || delta > DISCONTINUITY_MS
  }

  function positionMs(): number {
    return running() && !discontinuity() && previousFrame !== undefined ? displayMs : transport.positionMs
  }

  function advance(now: number): void {
    const target = transport.positionMs
    const elapsed = previousFrame === undefined ? 0 : now - previousFrame
    const playing = running()
    if (!playing || previousFrame === undefined || discontinuity() || elapsed > DISCONTINUITY_MS) {
      displayMs = target
    } else {
      // Bound lag when the bridge delivers several audio blocks at once.
      displayMs = Math.min(target, Math.max(target - ENGINE_TICK_MS, displayMs + Math.max(0, elapsed)))
    }
    revision = transport.seekRevision
    previousMs = target
    previousFrame = playing ? now : undefined
  }

  return { advance, positionMs }
}
