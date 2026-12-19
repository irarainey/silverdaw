// Library hydration for PROJECT_STATE snapshots: rebuild library rows, restore
// persisted analysis, and backfill cover art / peaks for standalone sources.

import { decodeAudioToPeaks } from '@/lib/audioDecode'
import { log } from '@/lib/log'
import { useLibraryStore } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'
import { getProjectMedia, getItemCover } from '@/lib/library/projectMedia'
import type { ProjectStatePayload } from '@shared/bridge-protocol'
import type { AudioMetadata } from '@shared/types'
import { filePathKey, filePathToBasename } from './projectHelpers'
import type { SnapshotTarget } from './projectSnapshotTypes'

export interface LibraryMediaRefresh {
  itemId: string
  filePath: string
  mediaId?: string
}

export async function refreshLibraryItemMedia(
  itemId: string,
  filePath: string,
  mediaId?: string,
  peakSource: 'standalone' | 'backend' | 'fallback' = 'standalone'
): Promise<void> {
  const library = useLibraryStore()
  try {
    // Cover art + tags come from the project media store, keyed by the item's media
    // GUID — shared by the imported source and every stem/sample derived from it,
    // surviving reload and removal of the origin. `getProjectMedia` already strips the
    // source's geometry, so the item keeps its own (decoded below). Items without a
    // GUID (older projects) fall back to the file's own embedded tags.
    let metadata: AudioMetadata | null = mediaId ? await getProjectMedia(mediaId) : null
    if (!metadata) metadata = await window.silverdaw.readAudioMetadata(filePath)
    // A per-item custom cover overrides the shared media-store cover for this tile only.
    const overrideFile = library.getItem(itemId)?.coverArtOverride
    if (overrideFile) {
      const override = await getItemCover(overrideFile)
      if (override) {
        metadata = { ...(metadata ?? {}), coverArt: override } as AudioMetadata
      }
    }
    library.setItemMetadata(itemId, metadata)
  } catch (err) {
    log.warn('library', `media refresh failed for ${filePath}: ${String(err)}`)
  }

  const item = library.getItem(itemId)
  if (!item) return
  // A saved sample (and any library audio file) is a standalone source: its peaks
  // must come from decoding its OWN file, not from a timeline clip that happens to
  // share the path. So decode whenever the item is missing its audio geometry OR
  // its peaks — otherwise a sample that was never placed on the timeline would have
  // no waveform in the library or clip editor after a project reload.
  const needsDetails = item.durationMs <= 0
  const needsPeaks = item.peaks.length === 0
  if (!needsDetails && (!needsPeaks || peakSource === 'backend')) return

  try {
    const opened = await window.silverdaw.readAudioFile(filePath)
    if (!opened) return
    // Peaks + geometry only: this path never reads `decoded.channels`, and the
    // PCM copy would duplicate the whole decoded file for nothing.
    const decoded = await decodeAudioToPeaks(opened.data, { includeChannels: false })
    if (needsDetails) {
      library.setItemAudioDetails(itemId, decoded.durationMs, decoded.sampleRate, decoded.channelCount)
    }
    // Re-check inside the async gap: a concurrent WAVEFORM_READY route may have
    // filled the peaks while we were decoding, so don't clobber them.
    if (library.getItem(itemId) === item && item.peaks.length === 0) {
      library.setItemPeaks(itemId, decoded.peaks, decoded.sampleRate, decoded.peaksPerSecond)
      // Populate the stereo display map from the renderer-side decode so the
      // L/R lanes are available without waiting for a backend WAVEFORM_READY.
      // Non-stereo decodes pass an empty array, which clears any prior entry.
      if (decoded.peaksPerSecond > 0) {
        library.setItemChannelPeaks(itemId, decoded.channelPeaks ?? [], decoded.peaksPerSecond)
      }
      if (peakSource !== 'standalone') useProjectStore().timelineRevision++
    }
  } catch (err) {
    log.warn('library', `readAudioFile/decode failed for ${filePath}: ${String(err)}`)
  }
}

/** Hydrate library rows from the snapshot and suppress echoing them back. */
export function applyProjectLibrary(
  _target: SnapshotTarget,
  snapshot: ProjectStatePayload
): LibraryMediaRefresh[] {
  const library = useLibraryStore()
  const mediaRefreshes: LibraryMediaRefresh[] = []
  // Hydrate library first and suppress echoing snapshot items back to the backend.
  if (snapshot.library) {
    for (const item of snapshot.library) {
      const already = library.byId[item.id]
      if (already) {
        already.attribution = item.attribution
        // Existing items still need relinked path/unresolved fields refreshed.
        already.filePath = item.filePath
        already.fileName = item.fileName?.trim()
          ? item.fileName
          : filePathToBasename(item.filePath)
        already.playbackFilePath = item.filePath
        already.unresolved = item.unresolved === true ? true : undefined
        continue
      }
      const libId = library.addItem({
        attribution: item.attribution,
        id: item.id,
        kind: item.kind ?? 'source',
        name: item.name,
        filePath: item.filePath,
        fileName: item.fileName?.trim() ? item.fileName : filePathToBasename(item.filePath),
        durationMs: Math.max(0, item.durationMs ?? 0),
        sampleRate: Math.max(0, item.sampleRate ?? 0),
        channelCount: Math.max(0, item.channelCount ?? 0),
        peaks: new Float32Array(0),
        key: item.key,
        unresolved: item.unresolved === true,
        // Keep CLIP_ADD keyed by source path; cached WAV paths are backend-internal.
        playbackFilePath: item.filePath,
        // Restore the source link for any derived item: saved clips, stems, AND
        // saved samples (a sample persisted with a sourceItemId). The sample's
        // link records its provenance; its `sample` kind marks it as a sample.
        derivedFrom: item.sourceItemId
          ? {
              sourceItemId: item.sourceItemId,
              sourceClipId: item.sourceClipId,
              inMs: Math.max(0, item.sourceInMs ?? 0),
              unmapped: item.sourceInMs == null || item.sourceInMs < 0 || item.scratchOrigin === true ||
                (item.kind === 'sample' && item.audioType !== 'music'),
              durationMs: Math.max(0, item.sourceDurationMs ?? item.durationMs ?? 0)
            }
          : undefined,
        collapsed: item.collapsed === true ? true : undefined,
        warpEnabled: item.kind === 'clip' && typeof item.warpEnabled === 'boolean'
          ? item.warpEnabled
          : undefined,
        warpMode: item.kind === 'clip' ? item.warpMode : undefined,
        tempoRatio: item.kind === 'clip' && typeof item.tempoRatio === 'number'
          ? item.tempoRatio
          : undefined,
        semitones: item.kind === 'clip' && typeof item.semitones === 'number'
          ? item.semitones
          : undefined,
        cents: item.kind === 'clip' && typeof item.cents === 'number'
          ? item.cents
          : undefined,
        mediaId: item.mediaId,
        coverArtHidden: item.coverArtHidden === true ? true : undefined,
        coverArtOverride: item.coverArtOverride,
        scratchOrigin: item.scratchOrigin === true ? true : undefined,
        scratchPatternId: item.scratchPatternId,
        recordingOrigin: item.recordingOrigin === true ? true : undefined,
        fromSnapshot: true
      })
      // Classify first: a one-shot may not hold a tempo, so the analysis block below
      // must know what this item is before it tries to hydrate a grid onto it. This
      // also cleans up projects saved before one-shots were barred from having a BPM.
      if (item.audioType === 'simple' || item.audioType === 'music') {
        const target = library.items.find((i) => i.id === libId)
        if (target) target.audioType = item.audioType
      }
      // A recorded musical length must be hydrated before anything reads the item's
      // source BPM, since it refines it (see libraryItemSourceBpm). It is persisted
      // per item and never re-derived here — the backend measured it against the grid
      // of the item this one was cut from, which may no longer be in the project.
      if (typeof item.musicalBeats === 'number' && item.musicalBeats >= 1) {
        const target = library.items.find((i) => i.id === libId)
        if (target) target.musicalBeats = item.musicalBeats
      }
      // Persisted analysis hydrates immediately; new imports use LIBRARY_ITEM_ANALYSIS.
      if (typeof item.bpm === 'number' && item.bpm > 0) {
        const persistedBeats = Array.isArray(item.beats) ? item.beats : []
        const anchor =
          typeof item.beatAnchorSec === 'number'
            ? item.beatAnchorSec
            : (persistedBeats[0] ?? 0)
        library.setItemAnalysis(
          libId,
          item.bpm,
          anchor,
          persistedBeats,
          item.variableTempo === true,
          item.playbackFilePath,
          item.lowConfidence === true,
          /*align=*/ false
        )
      }
      // Resolve cover art + tags from the project media store by the item's media GUID
      // (shared by the imported source and every stem/sample derived from it). Items
      // without a GUID — older projects, or a plain audio file — fall back to the file's
      // own embedded tags inside refreshLibraryItemMedia.
      const reloadKind = item.kind ?? 'source'
      if (reloadKind === 'source' || reloadKind === 'sample' || reloadKind === 'stem') {
        mediaRefreshes.push({ itemId: libId, filePath: item.filePath, mediaId: item.mediaId })
      }
    }
    for (const item of library.items) {
      if (item.kind !== 'clip' || item.bpm !== undefined) continue
      const sourceId = item.derivedFrom?.sourceItemId
      if (!sourceId) continue
      const source = library.byId[sourceId]
      if (!source || typeof source.bpm !== 'number' || source.bpm <= 0) continue
      library.setItemAnalysis(
        item.id,
        source.bpm,
        source.beatAnchorSec ?? source.beats?.[0] ?? 0,
        source.beats ?? [],
        source.variableTempo === true,
        source.decodedCacheFilePath,
        source.lowConfidence === true
      )
    }
  }
  return mediaRefreshes
}

export function refreshProjectLibraryMedia(
  mediaRefreshes: readonly LibraryMediaRefresh[],
  backendPeakFilePaths: ReadonlySet<string>
): void {
  for (const refresh of mediaRefreshes) {
    void refreshLibraryItemMedia(
      refresh.itemId,
      refresh.filePath,
      refresh.mediaId,
      backendPeakFilePaths.has(filePathKey(refresh.filePath)) ? 'backend' : 'standalone'
    )
  }
}

export function refreshLibraryPeaksForPath(filePath: string): void {
  const library = useLibraryStore()
  const pathKey = filePathKey(filePath)
  for (const item of library.items) {
    if (item.kind === 'clip' || item.peaks.length > 0 || filePathKey(item.filePath) !== pathKey) continue
    void refreshLibraryItemMedia(item.id, item.filePath, item.mediaId, 'fallback')
  }
}
