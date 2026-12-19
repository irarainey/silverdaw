// Peaks-cache file decoding for the bridge.
//
// Parses the on-disk `.peaks` binary cache (written by the backend) and applies
// the decoded peaks to the relevant Pinia store. Split out of `bridgeService`
// so the binary-layout contract and its consumers (WAVEFORM_READY,
// SAMPLE_SAVED, CLIP_EDITOR_PEAKS_READY, SCRATCH_SOURCE_PEAKS_READY,
// RECORD_RECORDING_READY) live in one focused module.

import { log } from '@/lib/log'
import { useLibraryStore } from '@/stores/libraryStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { useProjectStore } from '@/stores/projectStore'
import { useScratchSessionStore } from '@/stores/scratchSessionStore'
import { useRecordingSessionStore } from '@/stores/recordingSessionStore'
import { refreshLibraryPeaksForPath } from '@/stores/projectSnapshotLibrary'
import { inheritSourceAnalysis } from '@/lib/library/inheritSourceAnalysis'
import { buildRigidBeatGrid } from '@/lib/library/rigidBeatGrid'
import { getProjectMedia } from '@/lib/library/projectMedia'
import { resolveLibraryItemMediaId } from '@/stores/libraryStore'
import { clipHasCompleteWaveformData } from '@/stores/project-waveform-state'
import { readSharedPeaksCacheFile } from './shared-peaks-cache-read'
import type {
  ClipEditorPeaksReadyPayload,
  RecordingReadyPayload,
  SampleSavedPayload,
  ScratchSourcePeaksReadyPayload,
  WaveformReadyPayload
} from '@shared/bridge-protocol'

/**
 * Cache-file binary layout (mirrors `backend/src/PeaksCache.cpp`):
 *
 *   bytes  0..3   u32 LE magic       — 0x53445057 ('SDPW')
 *   bytes  4..7   u32 LE version     — 2
 *   bytes  8..11  u32 LE peaksPerSec
 *   bytes 12..15  u32 LE peakCount   — (min, max) pair count PER LANE
 *   bytes 16..19  u32 LE laneCount   — 1 (summary only) or 3 (summary + L/R)
 *   bytes 20..27  f64 LE sampleRate
 *   bytes 28..    laneCount * peakCount * 2 * f32 LE peak values, laid out
 *                 channel-major: lane 0 (mono summary) in full, then lane 1
 *                 (left) and lane 2 (right) for stereo files.
 */
const PEAKS_FILE_MAGIC = 0x53445057
const PEAKS_FILE_VERSION = 2
const PEAKS_FILE_HEADER_SIZE = 28
const PEAKS_MAX_LANES = 8

export interface ParsedPeaksCache {
  /** Lane 0 — the mono summary. Existing draw/LOD code consumes this. */
  readonly summary: Float32Array
  /** Per-channel lanes for stereo (index 0 = left, 1 = right); empty for mono. */
  readonly channels: Float32Array[]
  readonly laneCount: number
}

/**
 * Parse + validate a `.peaks` cache buffer read from disk. Returns null
 * (with a warning) on any malformation so callers can simply bail. Each
 * Canonical one- and three-lane files return views into the renderer-owned IPC
 * buffer, avoiding multi-megabyte main-thread copies. Non-canonical or padded
 * files copy the used lanes so unused bytes are not retained.
 *
 * Shared by all three peaks-cache consumers (`WAVEFORM_READY`,
 * `SAMPLE_SAVED`, `CLIP_EDITOR_PEAKS_READY`) so the binary contract lives
 * in exactly one place.
 */
export function parsePeaksCacheBuffer(
  buffer: ArrayBuffer | null,
  expectedPeakCount: number,
  label: string
): ParsedPeaksCache | null {
  if (!buffer) {
    log.warn('bridge', `${label} no data`)
    return null
  }
  if (buffer.byteLength < PEAKS_FILE_HEADER_SIZE) {
    log.warn('bridge', `${label} short file bytes=${buffer.byteLength}`)
    return null
  }
  const view = new DataView(buffer)
  const magic = view.getUint32(0, /* littleEndian */ true)
  if (magic !== PEAKS_FILE_MAGIC) {
    log.warn('bridge', `${label} bad magic 0x${magic.toString(16)}`)
    return null
  }
  const version = view.getUint32(4, true)
  if (version !== PEAKS_FILE_VERSION) {
    log.warn('bridge', `${label} unsupported version=${version}`)
    return null
  }
  const headerPeakCount = view.getUint32(12, true)
  const laneCount = view.getUint32(16, true)
  if (laneCount < 1 || laneCount > PEAKS_MAX_LANES) {
    log.warn('bridge', `${label} bad laneCount=${laneCount}`)
    return null
  }
  // The header's per-lane peak count is authoritative for sizing; cross-check
  // it against the envelope so a stale/corrupt file is rejected rather than
  // mis-sliced. (Note: the header stores the integer peaks/sec request while
  // the envelope carries the fractional effective rate, so those two are
  // deliberately NOT compared.)
  if (headerPeakCount !== expectedPeakCount) {
    log.warn(
      'bridge',
      `${label} peakCount mismatch header=${headerPeakCount} payload=${expectedPeakCount}`
    )
    return null
  }
  const floatsPerLane = headerPeakCount * 2
  const totalFloats = floatsPerLane * laneCount
  const expectedBytes = PEAKS_FILE_HEADER_SIZE + totalFloats * Float32Array.BYTES_PER_ELEMENT
  if (buffer.byteLength < expectedBytes) {
    log.warn('bridge', `${label} size mismatch got=${buffer.byteLength} expected>=${expectedBytes}`)
    return null
  }
  const all = new Float32Array(buffer, PEAKS_FILE_HEADER_SIZE, totalFloats)
  const canRetainBuffer =
    buffer.byteLength === expectedBytes && (laneCount === 1 || laneCount === 3)
  const summaryView = all.subarray(0, floatsPerLane)
  const summary = canRetainBuffer ? summaryView : new Float32Array(summaryView)
  const channels: Float32Array[] = []
  // Only 3-lane (summary + L + R) files carry separable stereo channels.
  if (laneCount === 3) {
    const left = all.subarray(floatsPerLane, floatsPerLane * 2)
    const right = all.subarray(floatsPerLane * 2, floatsPerLane * 3)
    channels.push(canRetainBuffer ? left : new Float32Array(left))
    channels.push(canRetainBuffer ? right : new Float32Array(right))
  }
  return { summary, channels, laneCount }
}

function alreadyHasWaveformData(payload: WaveformReadyPayload): boolean {
  const project = useProjectStore()
  const clip = project.clips[payload.clipId]
  if (!clip) return true
  return clipHasCompleteWaveformData(clip, useLibraryStore(), payload)
}

export async function loadPeaksFromCache(payload: WaveformReadyPayload): Promise<void> {
  const { clipId, cachePath, peakCount, sampleRate, peaksPerSecond } = payload
  if (alreadyHasWaveformData(payload)) {
    log.debug('bridge', `WAVEFORM_READY reused existing peaks clipId=${clipId}`)
    return
  }
  let buffer: ArrayBuffer | null
  try {
    buffer = await readSharedPeaksCacheFile(cachePath)
  } catch (err) {
    log.warn('bridge', `WAVEFORM_READY read failed clipId=${clipId}: ${String(err)}`)
    const clip = useProjectStore().clips[clipId]
    if (clip) refreshLibraryPeaksForPath(clip.filePath)
    return
  }
  const parsed = parsePeaksCacheBuffer(buffer, peakCount, `WAVEFORM_READY clipId=${clipId}`)
  if (!parsed) {
    const clip = useProjectStore().clips[clipId]
    if (clip) refreshLibraryPeaksForPath(clip.filePath)
    return
  }
  useProjectStore().setClipPeaks(
    clipId,
    parsed.summary,
    sampleRate,
    peaksPerSecond,
    parsed.channels
  )
  log.info(
    'bridge',
    `WAVEFORM_READY clipId=${clipId} peaks=${peakCount} lanes=${parsed.laneCount} ppS=${peaksPerSecond}`
  )
}

export async function loadScratchSourcePeaksFromCache(
  payload: ScratchSourcePeaksReadyPayload
): Promise<void> {
  const buffer = await window.silverdaw.readPeaksCacheFile(payload.cachePath).catch(() => null)
  const parsed = parsePeaksCacheBuffer(
    buffer,
    payload.peakCount,
    `SCRATCH_SOURCE_PEAKS_READY sessionId=${payload.sessionId}`
  )
  if (!parsed) return
  useScratchSessionStore().setSourcePeaks({
    sessionId: payload.sessionId,
    peaks: parsed.summary,
    channels: parsed.channels,
    peaksPerSecond: payload.peaksPerSecond,
    sampleRate: payload.sampleRate
  })
  log.info(
    'bridge',
    `SCRATCH_SOURCE_PEAKS_READY sessionId=${payload.sessionId} peaks=${payload.peakCount} lanes=${parsed.laneCount}`
  )
}

/** Review waveform for a finished recording (ADR 0030). Same cache-file path as
 *  every other peaks payload; the recording's audio never crosses the bridge. */
export async function loadRecordingPeaksFromCache(payload: RecordingReadyPayload): Promise<void> {
  const buffer = await window.silverdaw.readPeaksCacheFile(payload.cachePath).catch(() => null)
  const parsed = parsePeaksCacheBuffer(
    buffer,
    payload.peakCount,
    `RECORD_RECORDING_READY recordingId=${payload.recordingId}`
  )
  if (!parsed) return
  useRecordingSessionStore().setReadyPeaks({
    recordingId: payload.recordingId,
    peaks: parsed.summary,
    channels: parsed.channels,
    peaksPerSecond: payload.peaksPerSecond,
    sampleRate: payload.sampleRate
  })
  log.info(
    'bridge',
    `RECORD_RECORDING_READY recordingId=${payload.recordingId} peaks=${payload.peakCount} lanes=${parsed.laneCount}`
  )
}

export async function applySampleSaved(payload: SampleSavedPayload): Promise<void> {
  const notifications = useNotificationsStore()
  if (!payload.ok) {
    // A baked-scratch save routes its outcome to the Scratch Editor's own progress
    // popover; suppress the generic export toast in that case to avoid double errors.
    const scratch = useScratchSessionStore()
    const wasScratchBake = scratch.bakePendingItemId === payload.itemId
    scratch.resolveScratchBake(payload.itemId, false, payload.error ?? null)
    // A recording commit answers here too, and the Record Audio dialog shows its
    // own message, so it suppresses the generic toast for the same reason.
    const recording = useRecordingSessionStore()
    const wasRecordingCommit = recording.commitPendingItemId === payload.itemId
    recording.resolveCommit(payload.itemId, false, payload.error ?? null)
    if (!wasScratchBake && !wasRecordingCommit) {
      notifications.pushError(`Sample export failed: ${payload.error ?? 'unknown error'}`)
    }
    log.warn(
      'bridge',
      `SAMPLE_SAVED failed source=${payload.clipId ?? payload.libraryItemId ?? '?'} error=${payload.error ?? 'unknown'}`
    )
    return
  }

  const buffer = await window.silverdaw.readPeaksCacheFile(payload.cachePath).catch(() => null)
  const parsed = parsePeaksCacheBuffer(
    buffer,
    payload.peakCount,
    `SAMPLE_SAVED itemId=${payload.itemId}`
  )
  const peaks = parsed?.summary ?? new Float32Array()

  const library = useLibraryStore()
  // The sample shares its source's media GUID, so its cover art + tags resolve from
  // the one project media-store entry the source already wrote at import. The source
  // may be a derived item (e.g. a library-clip region), so walk its chain to the origin.
  const mediaSource = payload.sourceItemId ? (library.byId[payload.sourceItemId] ?? null) : null
  const sampleMediaId = resolveLibraryItemMediaId(mediaSource, library.byId)
  // Re-save of an existing scratch re-baked in place under the same id: update
  // the row rather than add a duplicate, since `addItem` dedups by file path and a
  // re-save writes a NEW revision file. Placed clips key on the item id, so they
  // pick up the new audio + peaks. Scoped to scratch-origin items so ordinary
  // sample saves (fresh ids, cover-art inheritance) are unaffected.
  const existingItem = library.byId[payload.itemId]
  if (existingItem && payload.scratchOrigin === true) {
    existingItem.attribution = payload.attribution
    existingItem.filePath = payload.filePath
    existingItem.fileName = payload.fileName
    existingItem.playbackFilePath = payload.filePath
    existingItem.durationMs = payload.durationMs
    if (payload.scratchOrigin === true) existingItem.scratchOrigin = true
    if (payload.scratchPatternId) existingItem.scratchPatternId = payload.scratchPatternId
    // Refresh the source window so a re-opened scratch keeps displaying its original
    // source aligned to the playhead (the baked duration differs from the window).
    if (payload.sourceItemId) {
      existingItem.derivedFrom = {
        sourceItemId: payload.sourceItemId,
        inMs: payload.sourceInMs ?? existingItem.derivedFrom?.inMs ?? 0,
        unmapped: payload.scratchOrigin === true || payload.audioType !== 'music' || payload.sourceInMs == null,
        durationMs:
          payload.sourceDurationMs ?? existingItem.derivedFrom?.durationMs ?? payload.durationMs
      }
    }
    library.setItemAudioDetails(
      existingItem.id,
      payload.durationMs,
      payload.sampleRate,
      payload.channelCount
    )
    library.setItemPeaks(existingItem.id, peaks, payload.sampleRate, payload.peaksPerSecond)
    if (parsed && parsed.channels.length > 0) {
      library.setItemChannelPeaks(payload.itemId, parsed.channels, payload.peaksPerSecond)
    }
    if (payload.audioType) {
      const item = library.byId[payload.itemId]
      if (item) item.audioType = payload.audioType
    }
    log.info('bridge', `SAMPLE_SAVED updated existing item id=${payload.itemId}`)
    useScratchSessionStore().resolveScratchBake(payload.itemId, true, null)
    return
  }
  library.addItem({
    attribution: payload.attribution,
    id: payload.itemId,
    kind: 'sample',
    name: payload.name,
    filePath: payload.filePath,
    fileName: payload.fileName,
    durationMs: payload.durationMs,
    sampleRate: payload.sampleRate,
    channelCount: payload.channelCount,
    peaks,
    peaksPerSecond: payload.peaksPerSecond,
    playbackFilePath: payload.filePath,
    mediaId: sampleMediaId,
    // Record the source link as provenance so this sample reads as saved from a
    // clip (not an ordinary import) immediately — and on reload via the
    // backend-persisted sourceItemId. The backend mirrors this in the project file.
    derivedFrom: payload.sourceItemId
      ? {
          sourceItemId: payload.sourceItemId,
          inMs: payload.sourceInMs ?? 0,
          unmapped: payload.scratchOrigin === true || payload.audioType !== 'music' || payload.sourceInMs == null,
          durationMs: payload.sourceDurationMs ?? payload.durationMs
        }
      : undefined,
    scratchOrigin: payload.scratchOrigin === true ? true : undefined,
    scratchPatternId: payload.scratchPatternId,
    recordingOrigin: payload.recordingOrigin === true ? true : undefined,
    fromSnapshot: true
  })
  // The backend measured the saved window against its source's grid; carry the count
  // straight over so the sample resolves its source BPM from its true musical length
  // from the moment it appears, not only after a reload (see libraryItemSourceBpm).
  if (typeof payload.musicalBeats === 'number' && payload.musicalBeats >= 1) {
    const item = library.byId[payload.itemId]
    if (item) item.musicalBeats = payload.musicalBeats
  }
  if (parsed && parsed.channels.length > 0) {
    library.setItemChannelPeaks(payload.itemId, parsed.channels, payload.peaksPerSecond)
  }
  // Classify the new sample. Only a MUSIC sample additionally inherits the musical grid
  // (tempo / key / beats) so it shows its grid and warps on drop — the lack of pitch +
  // BPM is the ONLY thing that distinguishes a simple sample. The backend persists the
  // same grid (and may re-broadcast it via LIBRARY_ITEM_ANALYSIS); applying it here too
  // keeps the renderer correct regardless of message ordering.
  if (payload.audioType) {
    const item = library.byId[payload.itemId]
    if (item) item.audioType = payload.audioType
    if (payload.audioType === 'music' && mediaSource) {
      inheritSourceAnalysis(library, payload.itemId, mediaSource, (payload.sourceInMs ?? 0) / 1000)
    } else if (payload.audioType === 'music' && typeof payload.bpm === 'number' && payload.bpm > 0) {
      // A recording has no source item to inherit from: its grid is the project's
      // own, sent with this message. The matching LIBRARY_ITEM_ANALYSIS was
      // broadcast before the item existed here, so this is the only chance to
      // apply it short of a reload (ADR 0030).
      const anchorSec = payload.beatAnchorSec ?? 0
      library.setItemAnalysis(
        payload.itemId,
        payload.bpm,
        anchorSec,
        buildRigidBeatGrid(payload.bpm, anchorSec, payload.durationMs / 1000),
        false,
        undefined,
        false
      )
    }
    // Resolve the shared cover art + tags from the project media store by the GUID the
    // sample carries over from its source — works for both music and simple samples,
    // and regardless of whether the in-memory source still holds its own cover.
    const media = await getProjectMedia(item?.mediaId)
    if (item && media) library.setItemMetadata(payload.itemId, media)
    useProjectStore().timelineRevision++
  }
  // A batch slice-to-samples run shows ONE summary toast on the final item
  // instead of N per-sample toasts.
  const scratch = useScratchSessionStore()
  const wasScratchBake = scratch.bakePendingItemId === payload.itemId
  scratch.resolveScratchBake(payload.itemId, true, null)
  // A committed recording closes its own dialog and needs no sample toast.
  const recording = useRecordingSessionStore()
  const wasRecordingCommit = recording.commitPendingItemId === payload.itemId
  recording.resolveCommit(payload.itemId, true, null)
  if (wasScratchBake) {
    // The Scratch Editor surfaces its own save feedback and closes on success;
    // skip the generic sample toast to avoid duplicate notifications.
  } else if (wasRecordingCommit) {
    // Same for the Record Audio dialog.
  } else if (payload.batchTotal && payload.batchTotal > 1) {
    if ((payload.batchIndex ?? 0) >= payload.batchTotal - 1) {
      notifications.pushInfo(`Saved ${payload.batchTotal} samples.`)
    }
  } else {
    notifications.pushInfo(`Saved sample "${payload.name}".`)
  }
  log.info('bridge', `SAMPLE_SAVED itemId=${payload.itemId} file=${payload.fileName}`)
}

export async function loadEditorPeaksFromCache(payload: ClipEditorPeaksReadyPayload): Promise<void> {
  const { libraryItemId, cachePath, peakCount, peaksPerSecond, sampleRate } = payload
  const library = useLibraryStore()
  const request = library.editorPeaksRequest
  if (!request || request.libraryItemId !== libraryItemId) return
  let buffer: ArrayBuffer | null
  try {
    buffer = await window.silverdaw.readPeaksCacheFile(cachePath)
  } catch (err) {
    if (library.editorPeaksRequest === request) library.editorPeaksRequest = null
    log.warn('bridge', `CLIP_EDITOR_PEAKS_READY read failed libId=${libraryItemId}: ${String(err)}`)
    return
  }
  if (library.editorPeaksRequest !== request) return
  library.editorPeaksRequest = null
  const parsed = parsePeaksCacheBuffer(
    buffer,
    peakCount,
    `CLIP_EDITOR_PEAKS_READY libId=${libraryItemId}`
  )
  if (!parsed) return
  library.setEditorHiResPeaks({
    libraryItemId,
    peaksPerSecond,
    sampleRate,
    peaks: parsed.summary,
    channels: parsed.channels
  })
  log.info(
    'bridge',
    `CLIP_EDITOR_PEAKS_READY libId=${libraryItemId} peaks=${peakCount} lanes=${parsed.laneCount} ppS=${peaksPerSecond}`
  )
}
