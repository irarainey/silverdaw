// Library store for reusable audio files and saved clips.
// Renderer owns decoded peaks/metadata; backend owns durable catalogue state.
// Items are decoded once and reused by every placed clip.
//
// Domain actions live in sibling modules spread into `actions` below:
//   libraryClipActions — create/trim/edit/warp saved clips
//   libraryImportActions     — import + analysis-progress lifecycle
//   libraryPeaksActions      — waveform / peaks caching
// This module keeps state, getters, and the catalogue/metadata core.

import { defineStore } from 'pinia'
import { useProjectStore } from '@/stores/projectStore'
import { useUiStore } from '@/stores/uiStore'
import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { MAX_BPM, MIN_BPM } from '@/lib/musicTime'
import { runInUndoGroup } from '@/lib/undo/undoGroup'
import type {
  AddLibraryItemInput,
  LibraryItem,
  LibraryItemGridSnapshot,
  LibraryState
} from './libraryTypes'
import { revokeItemCoverArt, libraryItemIsSample, resolveLibraryItemMediaId } from './libraryItemHelpers'
import { cleanupRemovedItemFiles, removedItemFileInfo, type RemovedItemFile } from '@/lib/library/projectFileCleanup'
import { itemGeometryOrigin, updateItemCover, withoutAudioGeometry } from '@/lib/library/projectMedia'

// Stable facade for existing `@/stores/libraryStore` imports.
export type {
  EditorHiResPeaks,
  ImportEntry,
  ImportStage,
  ItemChannelPeaks,
  LibraryItem,
  LibraryItemGridSnapshot,
  LibraryClipSource
} from './libraryTypes'
export { libraryItemDisplayName, libraryItemIsSimple, libraryItemIsSample, libraryItemShowsLinkBadge, libraryItemTempoUnverified, libraryItemSourceBpm, libraryItemWarpSourceBpm, resolveTempoOwner, resolveLibraryItemMediaId, stemPartLabel, STEM_NAME_SEPARATOR } from './libraryItemHelpers'
export type { TempoOwner, TempoResolutionReason } from './libraryItemHelpers'

import { libraryClipActions } from './libraryClipActions'
import { importActions } from './libraryImportActions'
import { peaksActions } from './libraryPeaksActions'
import { softReplaceActions } from './librarySoftReplaceActions'

// Grid state as it stood before an in-flight tempo correction's optimistic write.
//
// Keyed by the item object rather than its id so the rollback point cannot outlive what
// it describes: closing a project or removing the item drops the entry with it, where an
// id-keyed map would keep a snapshot of a vanished library and hand it to whatever item
// next held that id. Deliberately outside store state — nothing renders it, and making it
// reactive would invite a component to draw a half-applied correction.
const pendingTempoCorrectionSnapshots = new WeakMap<LibraryItem, LibraryItemGridSnapshot>()

function touchTimelineClipsForLibraryItem(itemId: string): number {
  const project = useProjectStore()
  let count = 0
  for (const clip of Object.values(project.clips)) {
    if (clip?.libraryItemId === itemId) count++
  }
  if (count > 0) project.timelineRevision++
  return count
}

export const useLibraryStore = defineStore('library', {
  state: (): LibraryState => ({
    items: [],
    nextItemIndex: 1,
    importTotal: 0,
    importDone: 0,
    imports: [],
    currentDragItemId: null,
    editorHiResPeaks: null,
    editorPeaksRequest: null,
    channelPeaksByItemId: {}
  }),

  getters: {
    byId(state): Record<string, LibraryItem> {
      const map: Record<string, LibraryItem> = {}
      for (const item of state.items) map[item.id] = item
      return map
    },

    /** True while decoding or backend analysis is in flight. */
    isImporting(state): boolean {
      if (state.importTotal > 0) return true
      // `imports` outlives the batch counter while backend analysis runs.
      for (const entry of state.imports) {
        if (
          entry.stage === 'decoding' ||
          entry.stage === 'detectingTempo' ||
          entry.stage === 'detectingBeats'
        ) {
          return true
        }
      }
      return false
    },

    importFraction(state): number {
      if (state.importTotal <= 0) return 0
      return Math.min(1, state.importDone / state.importTotal)
    }
  },

  actions: {
    ...libraryClipActions,
    ...importActions,
    ...peaksActions,
    ...softReplaceActions,
    /** Clears state before a reset PROJECT_STATE rebuilds the catalogue. */
    clear(): void {
      // Revoke cover-art URLs so Blobs can be collected.
      for (const item of this.items) {
        if (item.coverArtUrl) {
          try {
            URL.revokeObjectURL(item.coverArtUrl)
          } catch {
            /* ignore */
          }
        }
      }
      this.items = []
      this.imports = []
      this.channelPeaksByItemId = {}
      this.setEditorHiResPeaks(null)
      log.info('library', 'cleared')
    },

    /** Reuses source/sample items by `filePath`; saved clips are distinct by trim window. */
    addItem(audio: AddLibraryItemInput): string {
      const kind = audio.kind ?? 'source'
      if (kind === 'clip' && !audio.derivedFrom) {
        log.warn('library', `addItem refused saved clip without source window file=${audio.filePath}`)
        return ''
      }
      if (kind === 'stem' && !audio.derivedFrom?.sourceItemId) {
        log.warn('library', `addItem refused stem without source item file=${audio.filePath}`)
        return ''
      }
      const existing =
        kind === 'source' || kind === 'sample'
          ? this.items.find((i) => (i.kind === 'source' || i.kind === 'sample') && i.filePath === audio.filePath)
          : kind === 'stem'
            ? this.items.find((i) => i.kind === 'stem' && i.filePath === audio.filePath)
            : this.items.find(
                (i) =>
                  i.kind === 'clip' &&
                  i.filePath === audio.filePath &&
                  i.derivedFrom?.sourceItemId === audio.derivedFrom?.sourceItemId &&
                  i.derivedFrom?.inMs === audio.derivedFrom?.inMs &&
                  i.derivedFrom?.durationMs === audio.derivedFrom?.durationMs
              )
      if (existing) {
        if (audio.attribution) existing.attribution = audio.attribution
        this.setItemAudioDetails(existing.id, audio.durationMs, audio.sampleRate, audio.channelCount)
        if (audio.key && !existing.key) existing.key = audio.key
        return existing.id
      }

      // Adopt snapshot ids and advance the auto-mint counter past them.
      let id: string
      if (typeof audio.id === 'string' && audio.id.length > 0) {
        id = audio.id
        const m = /^l(\d+)$/.exec(id)
        if (m) {
          const n = Number(m[1])
          if (Number.isFinite(n) && n >= this.nextItemIndex) {
            this.nextItemIndex = n + 1
          }
        }
      } else {
        id = `l${this.nextItemIndex++}`
      }
      this.items.push({
        attribution: audio.attribution,
        id,
        kind,
        name: audio.name,
        filePath: audio.filePath,
        fileName: audio.fileName,
        durationMs: audio.durationMs,
        sampleRate: audio.sampleRate,
        channelCount: audio.channelCount,
        peaks: audio.peaks,
        peaksPerSecond: audio.peaksPerSecond,
        playbackFilePath: audio.playbackFilePath ?? audio.filePath,
        key: audio.key,
        derivedFrom: audio.derivedFrom,
        collapsed: audio.collapsed,
        warpEnabled: kind === 'clip' ? audio.warpEnabled : undefined,
        warpMode: kind === 'clip' ? audio.warpMode : undefined,
        tempoRatio: kind === 'clip' ? audio.tempoRatio : undefined,
        semitones: kind === 'clip' ? audio.semitones : undefined,
        cents: kind === 'clip' ? audio.cents : undefined,
        unresolved: audio.unresolved === true ? true : undefined,
        mediaId: audio.mediaId,
        coverArtHidden: audio.coverArtHidden === true ? true : undefined,
        coverArtOverride: audio.coverArtOverride,
        scratchOrigin: audio.scratchOrigin === true ? true : undefined,
        scratchPatternId: audio.scratchPatternId,
        recordingOrigin: audio.recordingOrigin === true ? true : undefined
      })
      log.info(
        'library',
        `addItem id=${id} file=${audio.fileName} sr=${audio.sampleRate} ch=${audio.channelCount} ms=${audio.durationMs}`
      )
      // Snapshot-driven adds already mirror backend truth, so they do not echo.
      if (audio.fromSnapshot !== true) {
        sendBridge('LIBRARY_ADD', {
          sourceTags: audio.sourceTags,
          attribution: audio.attribution,
          itemId: id,
          filePath: audio.filePath,
          kind,
          name: audio.name,
          fileName: audio.fileName,
          durationMs: audio.durationMs,
          sampleRate: audio.sampleRate,
          channelCount: audio.channelCount,
          playbackFilePath: audio.playbackFilePath,
          key: audio.key,
          sourceItemId: audio.derivedFrom?.sourceItemId,
          sourceClipId: audio.derivedFrom?.sourceClipId,
          sourceInMs: audio.derivedFrom?.inMs,
          sourceDurationMs: audio.derivedFrom?.durationMs,
          mediaId: audio.mediaId,
          collapsed: audio.collapsed,
          warpEnabled: kind === 'clip' ? audio.warpEnabled : undefined,
          warpMode: kind === 'clip' ? audio.warpMode : undefined,
          tempoRatio: kind === 'clip' ? audio.tempoRatio : undefined,
          semitones: kind === 'clip' ? audio.semitones : undefined,
          cents: kind === 'clip' ? audio.cents : undefined
        })
      }
      return id
    },

    /** Backfills decoded details for items reconstructed from saved project state. */
    setItemAudioDetails(
      itemId: string,
      durationMs: number,
      sampleRate: number,
      channelCount: number
    ): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      if (durationMs > 0) item.durationMs = durationMs
      if (sampleRate > 0) item.sampleRate = sampleRate
      if (channelCount > 0) item.channelCount = channelCount
    },

    setItemKey(itemId: string, key: string | undefined): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      item.key = key
      if (item.metadata) {
        if (key) {
          item.metadata = { ...item.metadata, key }
        } else {
          const { key: _key, ...rest } = item.metadata
          void _key
          item.metadata = rest
        }
      }
    },

    /** Overrides simple/music classification; `auto` falls back to `lowConfidence`. */
    setItemAudioType(itemId: string, audioType: 'simple' | 'music' | 'auto' | null): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      const normalised: 'simple' | 'music' | 'auto' =
        audioType === 'simple' || audioType === 'music' ? audioType : 'auto'
      const nextStored: 'simple' | 'music' | undefined =
        normalised === 'auto' ? undefined : normalised
      if (item.audioType === nextStored) return
      item.audioType = nextStored
      // A one-shot has no pulse, so it may not keep a tempo grid — mirrors the
      // backend, which strips the same fields and refuses later tempo writes.
      // Key/pitch is deliberately left alone: a one-shot can be in a key.
      if (nextStored === 'simple') {
        item.bpm = undefined
        item.beats = undefined
        item.beatAnchorSec = undefined
        item.musicalBeats = undefined
        item.variableTempo = undefined
        item.lowConfidence = undefined
      }
      useProjectStore().timelineRevision++
      sendBridge('LIBRARY_ITEM_SET_AUDIO_TYPE', {
        itemId,
        audioType: normalised
      })
    },

    /** Hide or restore a library tile's cover art (a per-item display flag persisted in
     *  the project) without deleting the shared media-store image. Applied optimistically. */
    setItemCoverArtHidden(itemId: string, hidden: boolean): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      const next = hidden ? true : undefined
      if ((item.coverArtHidden ?? false) === (next ?? false)) return
      item.coverArtHidden = next
      sendBridge('LIBRARY_ITEM_SET_COVER_HIDDEN', { itemId, hidden })
      log.info('library', `setItemCoverArtHidden id=${itemId} hidden=${hidden}`)
    },

    /** Prompt for an image file and set it as this item's per-item cover override,
     *  copied into the project's covers dir. Only the clicked tile changes (the shared
     *  media-store cover is untouched). Clears any "remove image" hide so the new cover
     *  shows. No-op if the picker is cancelled. */
    async updateItemCoverArt(itemId: string): Promise<void> {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      const picked = await updateItemCover(itemId, item.coverArtOverride)
      if (!picked) return
      // Swap the displayed cover Blob to the new image.
      revokeItemCoverArt(item)
      item.coverArtUrl = URL.createObjectURL(new Blob([picked.data], { type: picked.mimeType }))
      // Persist the override reference on the item.
      item.coverArtOverride = picked.coverFile
      sendBridge('LIBRARY_ITEM_SET_COVER_OVERRIDE', { itemId, coverFile: picked.coverFile })
      // A freshly-chosen image should be visible even if the tile was hidden before.
      if (item.coverArtHidden) {
        item.coverArtHidden = undefined
        sendBridge('LIBRARY_ITEM_SET_COVER_HIDDEN', { itemId, hidden: false })
      }
      log.info('library', `updateItemCoverArt id=${itemId} file=${picked.coverFile}`)
    },

    /**
     * Manual tempo override for a source item: pins a confident BPM + grid
     * phase anchor (seconds) and clears the variable / low-confidence flags so
     * the item is treated as music with a visible, warpable grid. Applied
     * optimistically; the backend echoes a full `LIBRARY_ITEM_ANALYSIS` grid.
     * `bpm` outside 20–300 is ignored. Used by the clip-editor manual-tempo
     * fallback (set BPM + slide the grid to align it to the waveform).
     */
    setItemManualTempo(itemId: string, bpm: number, beatAnchorSec: number): void {
      if (!this.setItemManualTempoLocal(itemId, bpm, beatAnchorSec)) return
      // Persist only — an undoable, coalesced backend edit. Any grid re-alignment
      // of placed clips happens on Clip Editor Save (see useClipEditorSave), not on
      // every grid tweak, so the timeline never reflows while the user is dragging.
      sendBridge('LIBRARY_ITEM_SET_MANUAL_TEMPO', { itemId, bpm, beatAnchorSec })
    },

    /**
     * Corrects a mis-detected tempo (ADR 0027). Distinct from `setItemManualTempo`:
     * that says "this is the tempo I want to play at" and lets the arrangement follow,
     * while this says "the detector read the wrong number" and must leave every
     * persisted position — clip starts, markers, automation, the playhead — exactly
     * where it is. The backend resolves the tempo owner, writes the source tempo in one
     * undoable step and replies with `TEMPO_CORRECTION_APPLIED`.
     *
     * The project tempo is untouched. It is seeded from the first musical clip as a
     * one-time convenience, so it is the user's number rather than the file's, and a
     * correction to a file says nothing about it.
     *
     * The new number is shown immediately, because leaving the old one on screen for a
     * round-trip reads as the correction having been ignored. That optimistic write is
     * this action's own responsibility, not the caller's: the pre-correction grid is
     * captured first and `TEMPO_CORRECTION_APPLIED` either commits it (success) or hands
     * it to `rollbackTempoCorrection` (failure), so a rejected correction can never leave
     * the item showing a tempo the backend refused. Only the displayed grid is optimistic
     * — no clip, marker or automation position moves until the backend echo arrives.
     *
     * Returns false without sending or mutating anything when the item is unknown or
     * `bpm` is outside 20–300, so a caller can validate by calling and checking.
     */
    correctItemTempo(itemId: string, bpm: number, beatAnchorSec: number): boolean {
      if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) return false
      if (!Number.isFinite(beatAnchorSec)) return false
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false
      // Capture before the optimistic write, and only once per item: a second correction
      // sent while the first is still in flight must still be able to roll back to the
      // last state the backend actually confirmed.
      if (!pendingTempoCorrectionSnapshots.has(item)) {
        const snapshot = this.snapshotItemGrid(itemId)
        if (snapshot) pendingTempoCorrectionSnapshots.set(item, snapshot)
      }
      this.setItemManualTempoLocal(itemId, bpm, beatAnchorSec)
      sendBridge('LIBRARY_ITEM_CORRECT_TEMPO', { itemId, bpm, beatAnchorSec })
      log.info('library', `correctItemTempo id=${itemId} bpm=${bpm}`)
      return true
    },

    /**
     * Put an item's grid back to how it looked before a correction that the backend then
     * rejected. No-op when nothing is pending for `itemId`, so it is safe to call from
     * the failure arm unconditionally.
     */
    rollbackTempoCorrection(itemId: string): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      const snapshot = pendingTempoCorrectionSnapshots.get(item)
      if (!snapshot) return
      pendingTempoCorrectionSnapshots.delete(item)
      this.restoreItemGridLocal(itemId, snapshot)
      log.info('library', `rollbackTempoCorrection id=${itemId}`)
    },

    /** Drop a correction's rollback point once the backend has confirmed it. */
    commitTempoCorrection(itemId: string): void {
      const item = this.items.find((i) => i.id === itemId)
      if (item) pendingTempoCorrectionSnapshots.delete(item)
    },

    /**
     * Local-only manual-tempo draft (no bridge round-trip). The Clip Editor edits
     * the source grid locally during a session — markers redraw and the preview
     * metronome grid re-pushes off (bpm, anchor) — then commits the final position
     * once on Save via `setItemManualTempo`. Returns false when the item is missing
     * or a value is out of range; `bpm` outside 20–300 is ignored.
     */
    setItemManualTempoLocal(itemId: string, bpm: number, beatAnchorSec: number): boolean {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false
      if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) return false
      if (!Number.isFinite(beatAnchorSec)) return false
      item.bpm = bpm
      item.beatAnchorSec = beatAnchorSec
      // The renderer derives marker positions from (bpm, anchor); a single
      // presence beat is enough locally. The backend echo replaces it with the
      // full rigid grid.
      item.beats = [beatAnchorSec]
      item.variableTempo = undefined
      item.lowConfidence = undefined
      // A hand-set tempo outranks a recorded musical length and so drops it, mirroring
      // the backend's setLibraryItemManualTempo. Keeping it would silently ignore the
      // number the user just typed, because the length wins when resolving source BPM.
      item.musicalBeats = undefined
      useProjectStore().timelineRevision++
      return true
    },

    /**
     * Capture a source item's beat-grid fields so a Clip Editor session can roll
     * back an uncommitted draft (Cancel / close without Save) to exactly how the
     * grid looked on open. Returns null when the item is missing.
     */
    snapshotItemGrid(itemId: string): LibraryItemGridSnapshot | null {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return null
      return {
        bpm: item.bpm,
        beats: item.beats ? [...item.beats] : undefined,
        beatAnchorSec: item.beatAnchorSec,
        musicalBeats: item.musicalBeats,
        variableTempo: item.variableTempo,
        lowConfidence: item.lowConfidence
      }
    },

    /** Restore a grid snapshot locally (no bridge). Pairs with `snapshotItemGrid`
     *  to discard an uncommitted Clip Editor grid draft. */
    restoreItemGridLocal(itemId: string, snap: LibraryItemGridSnapshot): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      item.bpm = snap.bpm
      item.beats = snap.beats ? [...snap.beats] : undefined
      item.beatAnchorSec = snap.beatAnchorSec
      item.musicalBeats = snap.musicalBeats
      item.variableTempo = snap.variableTempo
      item.lowConfidence = snap.lowConfidence
      useProjectStore().timelineRevision++
    },

    /**
     * Live, local-only beat-grid anchor update (no bridge round-trip). Used
     * while dragging the grid to slide it over the waveform; the final position
     * is persisted via `setItemManualTempo` on pointer release. No-op unless the
     * item already has a BPM (the grid only renders with a tempo).
     */
    setItemBeatAnchorLocal(itemId: string, beatAnchorSec: number): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item || !item.bpm || item.bpm <= 0) return
      if (!Number.isFinite(beatAnchorSec)) return
      item.beatAnchorSec = beatAnchorSec
      item.beats = [beatAnchorSec]
      useProjectStore().timelineRevision++
    },

    /** Blank names clear the override; `LIBRARY_ADD` persists the upsert. */
    renameItem(itemId: string, name: string): boolean {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false
      const trimmed = name.trim()
      const nextName = trimmed.length > 0 ? trimmed : undefined
      if (item.name === nextName) return false
      const previousName = item.name
      item.name = nextName
      // Propagate the rename to linked clips and persist the upsert as ONE undo step.
      runInUndoGroup('Rename', () => {
        if (item.kind === 'clip') {
          const project = useProjectStore()
          let propagated = 0
          for (const clipId in project.clips) {
            const clip = project.clips[clipId]
            if (!clip || clip.libraryItemId !== itemId) continue
            if (clip.name === previousName) {
              clip.name = nextName
              sendBridge('CLIP_RENAME', { clipId, name: nextName ?? '' })
              propagated++
            }
          }
          const touched = touchTimelineClipsForLibraryItem(itemId)
          log.debug('library', `renameItem linked redraw id=${itemId} touched=${touched} propagated=${propagated}`)
        }
        // Omit `playbackFilePath` so backend decoded-cache paths stay intact.
        sendBridge('LIBRARY_ADD', {
          itemId: item.id,
          filePath: item.filePath,
          kind: item.kind,
          name: nextName,
          fileName: item.fileName,
          durationMs: item.durationMs,
          sampleRate: item.sampleRate,
          channelCount: item.channelCount,
          key: item.key,
          sourceItemId: item.derivedFrom?.sourceItemId,
          sourceClipId: item.derivedFrom?.sourceClipId,
          sourceInMs: item.derivedFrom?.inMs,
          sourceDurationMs: item.derivedFrom?.durationMs,
          collapsed: item.collapsed
        })
      })
      log.info('library', `renameItem id=${itemId} name=${nextName ?? '<cleared>'}`)
      return true
    },

    /** Persists source-group disclosure state. */
    setItemCollapsed(itemId: string, collapsed: boolean): boolean {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false
      const next = collapsed ? true : undefined
      if ((item.collapsed ?? false) === (next ?? false)) return false
      item.collapsed = next
      // Omit `playbackFilePath` so backend decoded-cache paths stay intact.
      sendBridge('LIBRARY_ADD', {
        itemId: item.id,
        filePath: item.filePath,
        kind: item.kind,
        name: item.name,
        fileName: item.fileName,
        durationMs: item.durationMs,
        sampleRate: item.sampleRate,
        channelCount: item.channelCount,
        key: item.key,
        sourceItemId: item.derivedFrom?.sourceItemId,
        sourceClipId: item.derivedFrom?.sourceClipId,
        sourceInMs: item.derivedFrom?.inMs,
        sourceDurationMs: item.derivedFrom?.durationMs,
        collapsed
      })
      log.info('library', `setItemCollapsed id=${itemId} collapsed=${collapsed}`)
      return true
    },

    /** Clear stale tempo/beat metadata while a forced reanalysis is running.
     *  `musicalBeats` deliberately survives: a clip cut to a number of bars stays that
     *  number of bars whatever the reanalysis detects (see libraryItemSourceBpm). */
    clearItemAnalysis(itemId: string): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return
      item.bpm = undefined
      item.beatAnchorSec = undefined
      item.beats = undefined
      item.variableTempo = undefined
      item.lowConfidence = undefined
      useProjectStore().timelineRevision++
    },

    /** Removes unused items; source/sample files cascade-delete unused saved clips. */
    removeItem(itemId: string): boolean {
      const idx = this.items.findIndex((i) => i.id === itemId)
      if (idx < 0) return false
      const item = this.items[idx]
      if (!item) return false

      // Source audio, samples and stems stay blocked while timeline clips depend on them.
      if ((item.kind === 'source' || item.kind === 'sample' || item.kind === 'stem') && this.isItemInUse(itemId)) {
        log.warn('library', `removeItem refused (${item.kind} in use) id=${itemId}`)
        return false
      }

      // Capture deletable-file info for every item this call removes (the target plus
      // any cascaded saved clips) BEFORE the splices, while the source chain is intact.
      // Only acted on later when the "clean up project files" preference is on.
      const cleanupFiles = useUiStore().cleanupProjectFiles
      // Deleting a stem's / sample's generated file from disk is irreversible, so that
      // removal is NOT undoable and must not mark the project dirty (it can't be put back).
      // Removing a saved clip never deletes a file, so it stays a normal undoable edit.
      const nonUndoable = cleanupFiles && (item.kind === 'stem' || item.kind === 'sample')
      const removedForCleanup: RemovedItemFile[] = []
      const captureForCleanup = (removed: LibraryItem): void => {
        if (!cleanupFiles) return
        removedForCleanup.push(
          removedItemFileInfo(
            removed,
            libraryItemIsSample(removed),
            resolveLibraryItemMediaId(removed, this.byId)
          )
        )
      }

      if (item.kind === 'clip') {
        const project = useProjectStore()
        const linkedClipIds: string[] = []
        for (const clipId in project.clips) {
          if (project.clips[clipId]?.libraryItemId === itemId) linkedClipIds.push(clipId)
        }
        // Unlink every dependent clip and cascade-remove child saved clips as ONE undo step.
        return runInUndoGroup('Remove from library', () => {
          for (const clipId of linkedClipIds) {
            project.unlinkClipFromLibrary(clipId)
          }
          return this.finaliseRemoveItem(itemId, cleanupFiles, removedForCleanup, captureForCleanup, false)
        })
      }

      // A file-deleting stem/sample removal bypasses the undo group entirely (nothing to
      // undo — the file is gone); every other removal is a single undoable step.
      if (nonUndoable) {
        return this.finaliseRemoveItem(itemId, cleanupFiles, removedForCleanup, captureForCleanup, true)
      }
      return runInUndoGroup('Remove from library', () =>
        this.finaliseRemoveItem(itemId, cleanupFiles, removedForCleanup, captureForCleanup, false)
      )
    },

    /** Promote stem identity, cascade-remove child clips, then remove the target item.
     *  Must run inside a `runInUndoGroup` so the LIBRARY_REMOVE cascade is one undo step,
     *  unless `nonUndoable` (a file-deleting cleanup removal) is set — then each
     *  LIBRARY_REMOVE is sent as a non-dirty, non-undoable removal. */
    finaliseRemoveItem(
      itemId: string,
      cleanupFiles: boolean,
      removedForCleanup: RemovedItemFile[],
      captureForCleanup: (removed: LibraryItem) => void,
      nonUndoable: boolean
    ): boolean {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false

      // A source/sample lends inherited identity to its stems; promote it
      // before it disappears so each stem keeps reading standalone.
      if (item.kind === 'source' || item.kind === 'sample') {
        // Stems own their audio but inherit identity (tags, cover art, BPM, key,
        // beats, audio-type classification) from the source via live lookups.
        let coverHandedOff = false
        for (const child of this.items) {
          if (child.kind !== 'stem' || child.derivedFrom?.sourceItemId !== itemId) continue
          if (!child.metadata && item.metadata) child.metadata = item.metadata
          if ((child.bpm == null || child.bpm <= 0) && typeof item.bpm === 'number') {
            child.bpm = item.bpm
          }
          if (child.beats == null && item.beats) child.beats = item.beats
          if (child.beatAnchorSec == null && typeof item.beatAnchorSec === 'number') {
            child.beatAnchorSec = item.beatAnchorSec
          }
          if (child.variableTempo == null && item.variableTempo != null) {
            child.variableTempo = item.variableTempo
          }
          if (child.audioType == null && item.audioType) child.audioType = item.audioType
          if (child.lowConfidence == null && item.lowConfidence != null) {
            child.lowConfidence = item.lowConfidence
          }
          if (!child.key && item.key) child.key = item.key
          if (!child.coverArtUrl && item.coverArtUrl) {
            child.coverArtUrl = item.coverArtUrl
            coverHandedOff = true
          }
        }
        // The cover Blob is now shared by the surviving stems; drop the source's
        // claim so the revoke below can't free an object URL still in use.
        if (coverHandedOff) item.coverArtUrl = undefined
      }

      // Saved clips replay their source's file (a source, sample OR a stem), so
      // they cannot outlive it. Walk back-to-front so splices stay valid.
      if (item.kind === 'source' || item.kind === 'sample' || item.kind === 'stem') {
        for (let i = this.items.length - 1; i >= 0; i--) {
          const child = this.items[i]
          if (!child || child.kind !== 'clip' || child.derivedFrom?.sourceItemId !== itemId) {
            continue
          }
          revokeItemCoverArt(child)
          captureForCleanup(child)
          this.items.splice(i, 1)
          delete this.channelPeaksByItemId[child.id]
          sendBridge('LIBRARY_REMOVE', nonUndoable ? { itemId: child.id, cleanup: true } : { itemId: child.id })
          log.info('library', `removeItem id=${child.id} (cascade)`)
        }
      }
      // Re-locate the source row after cascade splices.
      const finalIdx = this.items.findIndex((i) => i.id === itemId)
      if (finalIdx < 0) {
        if (cleanupFiles) cleanupRemovedItemFiles(removedForCleanup, this.items, this.byId)
        return true
      }
      const removed = this.items[finalIdx]
      if (removed) captureForCleanup(removed)
      this.items.splice(finalIdx, 1)
      // Revoke cover art only when no surviving item (e.g. a stem we just handed
      // ownership to) still references the same Blob URL.
      if (removed?.coverArtUrl && !this.items.some((i) => i.coverArtUrl === removed.coverArtUrl)) {
        revokeItemCoverArt(removed)
      }
      delete this.channelPeaksByItemId[itemId]
      sendBridge('LIBRARY_REMOVE', nonUndoable ? { itemId, cleanup: true } : { itemId })
      log.info('library', `removeItem id=${itemId}`)
      // After all splices the remaining items are the orphan-reference baseline.
      if (cleanupFiles) cleanupRemovedItemFiles(removedForCleanup, this.items, this.byId)
      return true
    },

    /** True when removal would leave a timeline reference dangling. */
    isItemInUse(itemId: string): boolean {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return false
      const project = useProjectStore()
      for (const id in project.clips) {
        if (project.clips[id]?.libraryItemId === itemId) return true
      }
      // Only active library-clip descendants block removal. Stems are standalone
      // WAV files that merely inherit identity (name/tags/art) from the source,
      // so a stem on the timeline does NOT keep the source in use. But a stem,
      // like a source, can itself back saved clips that replay its file.
      if (item.kind === 'source' || item.kind === 'sample' || item.kind === 'stem') {
        for (const child of this.items) {
          if (child.kind !== 'clip' || child.derivedFrom?.sourceItemId !== itemId) continue
          for (const id in project.clips) {
            if (project.clips[id]?.libraryItemId === child.id) return true
          }
        }
      }
      return false
    },

    /** Number of timeline clips that directly reference this library item. */
    itemUseCount(itemId: string): number {
      const project = useProjectStore()
      let count = 0
      for (const id in project.clips) {
        if (project.clips[id]?.libraryItemId === itemId) count++
      }
      return count
    },

    getItem(itemId: string): LibraryItem | null {
      return this.items.find((i) => i.id === itemId) ?? null
    },

    /** Stores parsed tags; cover-art bytes become a revocable object URL. */
    setItemMetadata(itemId: string, metadata: AudioMetadata | null): void {
      const item = this.items.find((i) => i.id === itemId)
      if (!item) return

      revokeItemCoverArt(item)
      item.coverArtUrl = undefined

      if (metadata == null) {
        item.metadata = metadata
        return
      }

      // Keep cover bytes out of Vue reactivity; expose only the Blob URL.
      const { coverArt, ...rest } = metadata
      if (item.key && !rest.key) rest.key = item.key
      if (!item.key && rest.key) item.key = rest.key
      // A direct file read (including reopen without a media GUID) describes this item's
      // playback file. A generated file's length is not evidence about the recording.
      const hasFileGeometry = rest.durationMs !== undefined || rest.sampleRate !== undefined || rest.channelCount !== undefined
      item.metadata = hasFileGeometry && (rest.geometryOrigin === 'output' || itemGeometryOrigin(item) === 'output')
        ? withoutAudioGeometry({ ...rest, geometryOrigin: 'output' }) : rest
      this.setItemAudioDetails(
        itemId,
        rest.durationMs ?? 0,
        rest.sampleRate ?? 0,
        rest.channelCount ?? 0
      )
      if (coverArt && coverArt.data && (coverArt.data as ArrayBuffer).byteLength > 0) {
        const blob = new Blob([coverArt.data], { type: coverArt.mimeType })
        item.coverArtUrl = URL.createObjectURL(blob)
      }

      // Promote only untouched auto-named single-clip tracks to the parsed title.
      const title = rest.title?.trim()
      if (title && title.length > 0) {
        const project = useProjectStore()
        const fileBase = item.fileName.replace(/\.[^.]+$/, '')
        for (const track of project.tracks) {
          if (track.clipIds.length !== 1) continue
          const clip = project.clips[track.clipIds[0]!]
          if (!clip || clip.filePath !== item.filePath) continue
          if (track.name === fileBase || track.name === item.fileName) {
            track.name = title
          }
        }
      }
    },

    /** Mirrors the dragged item id because `dragover` cannot read dataTransfer. */
    setDragItem(itemId: string | null): void {
      this.currentDragItemId = itemId
    }
  }
})
