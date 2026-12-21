import { libraryItemToClipPlacement } from '@/lib/importAudio'
import { log } from '@/lib/log'
import type { StemSeparationTarget } from '@/lib/stemSeparationState'
import { runInUndoGroup } from '@/lib/undo/undoGroup'
import type { LibraryItem } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'

const CLIP_ACK_TIMEOUT_MS = 15_000
const pending = new Map<string, (ok: boolean) => void>()

export function confirmStemClipPlacement(clipId: string, ok: boolean): void {
  pending.get(clipId)?.(ok)
}

function waitForClipAdd(clipId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    function finish(ok: boolean): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      pending.delete(clipId)
      resolve(ok)
    }
    const abort = (): void => finish(false)
    const timer = setTimeout(() => {
      log.error('stems', `No clip add confirmation for ${clipId}`)
      finish(false)
    }, CLIP_ACK_TIMEOUT_MS)
    pending.set(clipId, finish)
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** Replay edits on the extracted window, without baking them into the WAV. */
export async function placeStemClip(
  target: StemSeparationTarget,
  audio: LibraryItem,
  label: string,
  name: string,
  signal: AbortSignal
): Promise<boolean> {
  const project = useProjectStore()
  const placement = libraryItemToClipPlacement(audio)
  if (target.playback) placement.durationMs = target.playback.durationMs
  const added = runInUndoGroup(`Add ${label} stem`, () => {
    const trackId = project.addTrack()
    if (!trackId) return null
    let complete = false
    try {
      project.setTrackName(trackId, name)
      const clipId = project.addClipFromLibrary(trackId, placement, target.startMs ?? 0, 'exact')
      if (!clipId) return null
      if (target.playback) {
        const { reversed, beatOffsetMs, durationMs: _durationMs, ...warp } = target.playback
        if (warp.pendingAutoWarp) project.setClipWarp(clipId, { pendingAutoWarp: true })
        else if (warp.warpEnabled || warp.warpMode || warp.tempoRatio || warp.semitones || warp.cents) {
          project.setClipWarp(clipId, warp)
        }
        if (reversed) project.setClipReversed(clipId, true)
        if (beatOffsetMs) project.setClipBeatOffset(clipId, beatOffsetMs)
      }
      complete = true
      return { trackId, clipId }
    } finally {
      if (!complete) project.removeTrack(trackId)
    }
  })
  if (!added || signal.aborted) return false

  // CLIP_ADD is optimistic. Wait outside the undo group for the engine's decision.
  const ok = await waitForClipAdd(added.clipId, signal)
  if (!ok && !signal.aborted) {
    const track = project.tracks.find((t) => t.id === added.trackId)
    if (track?.clipIds.length === 0) project.removeTrack(added.trackId)
  }
  return ok
}
