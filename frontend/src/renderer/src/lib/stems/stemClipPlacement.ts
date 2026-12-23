import { libraryItemToClipPlacement } from '@/lib/importAudio'
import { log } from '@/lib/log'
import { stemClipTiming, type StemSeparationTarget } from '@/lib/stemSeparationState'
import { runInUndoGroup } from '@/lib/undo/undoGroup'
import type { LibraryItem } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import type { ProjectStatePayload } from '@shared/bridge-protocol'

const CLIP_ACK_TIMEOUT_MS = 15_000
const pending = new Map<string, (ok: boolean) => void>()
export interface StemPlacement {
  status: 'placed' | 'failed' | 'unconfirmed'
  onConfirmed?: (placed: boolean) => void
}
const unconfirmed = new Map<string, { trackId: string; name: string; placement: StemPlacement }>()

function removeEmptyTrack(trackId: string): void {
  const project = useProjectStore()
  const track = project.tracks.find((t) => t.id === trackId)
  if (track?.clipIds.length === 0) project.removeTrack(trackId)
}

export function confirmStemClipPlacement(clipId: string, ok: boolean): void {
  pending.get(clipId)?.(ok)
  const late = unconfirmed.get(clipId)
  if (!late) return
  unconfirmed.delete(clipId)
  late.placement.status = ok ? 'placed' : 'failed'
  late.placement.onConfirmed?.(ok)
  if (ok) useNotificationsStore().pushInfo(`Added stem track: ${late.name}`)
  else removeEmptyTrack(late.trackId)
}

/** A snapshot can settle an unanswered add, but never across project replacement. */
export function reconcileStemPlacements(snapshot: ProjectStatePayload): void {
  if (snapshot.reset) {
    unconfirmed.clear()
    return
  }
  for (const [clipId, { trackId, name }] of unconfirmed) {
    // Incremental hydration retains optimistic clips, so check the engine payload itself.
    const ok = snapshot.tracks.some((track) => track.clips.some((clip) => clip.id === clipId))
    if (!ok) {
      const project = useProjectStore()
      if (project.clips[clipId]) {
        project.confirmClipAdd(trackId, clipId, false, `${name} is missing from the project.`)
      } else {
        useNotificationsStore().pushError(`Could not add stem track: ${name}`)
      }
    }
    confirmStemClipPlacement(clipId, ok)
  }
}

function waitForClipAdd(clipId: string, trackId: string, name: string, signal: AbortSignal): Promise<StemPlacement> {
  return new Promise((resolve) => {
    function finish(placement: StemPlacement): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      pending.delete(clipId)
      resolve(placement)
    }
    const abort = (): void => finish({ status: 'failed' })
    const timer = setTimeout(() => {
      log.warn('stems', `Still awaiting clip add confirmation for ${clipId}`)
      const placement: StemPlacement = { status: 'unconfirmed' }
      unconfirmed.set(clipId, { trackId, name, placement })
      useNotificationsStore().pushInfo(`Waiting for the audio engine to confirm the stem track: ${name}`)
      finish(placement)
    }, CLIP_ACK_TIMEOUT_MS)
    pending.set(clipId, (ok) => finish({ status: ok ? 'placed' : 'failed' }))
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
): Promise<StemPlacement> {
  const project = useProjectStore()
  const source = target.clipId ? project.clips[target.clipId] : undefined
  // Follow late analysis, but never apply a different trim to the already extracted WAV.
  const timing = source && target.playback && source.libraryItemId === target.sourceItemId &&
    source.inMs === target.sourceInMs && source.durationMs === target.playback.durationMs
    ? stemClipTiming(source)
    : target
  const placement = libraryItemToClipPlacement(audio)
  if (timing.playback) placement.durationMs = timing.playback.durationMs
  const added = runInUndoGroup(`Add ${label} stem`, () => {
    const trackId = project.addTrack()
    if (!trackId) return null
    let complete = false
    try {
      project.setTrackName(trackId, name)
      const clipId = project.addClipFromLibrary(trackId, placement, timing.startMs ?? 0, 'exact')
      if (!clipId) return null
      if (timing.playback) {
        const { reversed, beatOffsetMs, durationMs: _durationMs, ...warp } = timing.playback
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
  if (!added || signal.aborted) return { status: 'failed' }

  // CLIP_ADD is optimistic. Wait outside the undo group for the engine's decision.
  const result = await waitForClipAdd(added.clipId, added.trackId, name, signal)
  if (result.status === 'failed' && !signal.aborted) removeEmptyTrack(added.trackId)
  return result
}
