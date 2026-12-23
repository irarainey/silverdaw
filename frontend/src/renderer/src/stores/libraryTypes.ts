// Library domain types re-exported by `libraryStore` for stable imports.

import type { ClipWarpMode, LibraryAddPayload, LibraryItemKind, RecordingAttribution } from '@shared/bridge-protocol'

export interface LibraryClipSource {
  sourceItemId?: string
  sourceClipId?: string
  inMs: number
  /** The stored parent offset is absent or the generated file is not time-aligned. */
  unmapped?: boolean
  durationMs: number
}

/** Input to `libraryStore.addItem`; shared so domain action modules can call it via `this`. */
export interface AddLibraryItemInput {
  cachedTempo?: LibraryAddPayload['cachedTempo']
  attribution?: RecordingAttribution
  sourceTags?: LibraryAddPayload['sourceTags']
  kind?: LibraryItemKind
  name?: string
  filePath: string
  fileName: string
  durationMs: number
  sampleRate: number
  channelCount: number
  peaks: Float32Array
  peaksPerSecond?: number
  playbackFilePath?: string
  key?: string
  /** Snapshot rebuilds must not echo `LIBRARY_ADD` back to the backend. */
  fromSnapshot?: boolean
  id?: string
  derivedFrom?: LibraryClipSource
  collapsed?: boolean
  /** Saved-clip warp defaults copied onto new timeline placements. */
  warpEnabled?: boolean
  warpMode?: ClipWarpMode
  tempoRatio?: number
  semitones?: number
  cents?: number
  unresolved?: boolean
  /** Media GUID minted at first import; key into the project's central metadata/covers
   *  store. Carried over to every derived stem/sample so they share the source's cover
   *  art + tags, however many levels down. */
  mediaId?: string
  /** User flag hiding this tile's cover art without deleting the shared media image. */
  coverArtHidden?: boolean
  /** Per-item custom cover: basename of an override image in the project's covers dir. */
  coverArtOverride?: string
  /** Marks a baked-scratch sample (vinyl tile icon) linked to its notation pattern. */
  scratchOrigin?: boolean
  scratchPatternId?: string
  /** Marks a sample that came from a recording (ADR 0030). */
  recordingOrigin?: boolean
}

export interface LibraryItem {
  attribution?: RecordingAttribution
  readonly id: string
  readonly kind: LibraryItemKind
  name?: string
  /** Mutable because relinking a missing source re-points the item. */
  filePath: string
  fileName: string
  /** Mirrors the backend missing-source flag from PROJECT_STATE. */
  unresolved?: boolean
  durationMs: number
  /** May be 0 for PROJECT_STATE placeholders until WAVEFORM_DATA arrives. */
  sampleRate: number
  channelCount: number
  /** Alternating min/max float pairs; `peaksPerSecond` is the actual bucket rate. */
  peaks: Float32Array
  peaksPerSecond?: number
  /** Shared LOD pyramid for timeline rendering near one peak per pixel. */
  peaksLod?: import('@/lib/peaksLod').PeaksLodLayer[]
  bpm?: number
  /** Beat positions in source-file seconds. */
  beats?: number[]
  /** Ideal beat-grid phase in seconds; falls back to `beats[0]` for older projects. */
  beatAnchorSec?: number
  /**
   * Whole beats of music this file contains, recorded when the item was cut from a
   * gridded source on an exact beat boundary. Keeps a clip cut to a number of bars at
   * that number of bars whatever its BPM is later re-detected as; see
   * {@link musicalLengthBpm}. Absent on items saved before this existed and on any cut
   * that was not a whole number of beats.
   */
  musicalBeats?: number
  /** True when the analysed tempo varies enough that BPM is only an average. */
  variableTempo?: boolean
  /** Backend hint for defaulting non-musical sources to the simple audio type. */
  lowConfidence?: boolean
  /** User override; `undefined` means auto via `lowConfidence`. */
  audioType?: 'simple' | 'music'
  key?: string
  /** Backend load path; may point at a renderer-written WAV for renderer-only formats. */
  playbackFilePath: string
  /** Backend decoded-WAV cache path shown in info UI, not sent as `CLIP_ADD.filePath`. */
  decodedCacheFilePath?: string
  /** Tag metadata; cover-art bytes are stripped before entering reactive state. */
  metadata?: AudioMetadata | null
  /** Object URL for embedded cover art; owned and revoked by the library store. */
  coverArtUrl?: string
  derivedFrom?: LibraryClipSource
  /** Source-group disclosure state persisted with the project. */
  collapsed?: boolean
  /** Saved-clip warp defaults copied onto new timeline placements. */
  warpEnabled?: boolean
  warpMode?: ClipWarpMode
  tempoRatio?: number
  semitones?: number
  cents?: number
  /** Media GUID minted at first import; key into the project's central metadata/covers
   *  store, carried over to every derived stem/sample. */
  mediaId?: string
  /** User flag hiding this tile's cover art (tile + info dialog) without deleting the
   *  shared media-store image; persisted per-item in the project. */
  coverArtHidden?: boolean
  /** Per-item custom cover: basename of an override image copied into the project's
   *  covers dir, shown instead of the shared media-store cover. Persisted per-item. */
  coverArtOverride?: string
  /** True when this sample was baked from a recorded scratch (drives the vinyl tile icon). */
  scratchOrigin?: boolean
  /** Links a scratch-origin sample to its notation pattern for re-editing in the scratch editor. */
  scratchPatternId?: string
  /** True when this sample came from a recording (ADR 0030), kept as provenance. */
  recordingOrigin?: boolean
}

/** The beat-grid fields the Clip Editor edits as a draft, captured on open so an
 *  uncommitted session (Cancel / close without Save) can restore the grid exactly. */
export interface LibraryItemGridSnapshot {
  bpm?: number
  beats?: number[]
  beatAnchorSec?: number
  musicalBeats?: number
  variableTempo?: boolean
  lowConfidence?: boolean
}

/** Per-file import progress shown while decoding, analysing, or warping. */
export type ImportStage =
  | 'decoding'
  | 'detectingTempo'
  | 'detectingBeats'
  | 'warping'
  | 'done'
  | 'failed'
export interface ImportEntry {
  /** Local-only id; the library item id is unknown until decoding finishes. */
  id: string
  fileName: string
  stage: ImportStage
  /** Filled once the analysis event can match by item id. */
  libraryItemId?: string
}

/** Session-scoped high-resolution peaks for the Clip Editor; one multi-MB entry at a time. */
export interface EditorHiResPeaks {
  libraryItemId: string
  peaksPerSecond: number
  sampleRate: number
  peaks: Float32Array
  /** Per-channel high-res peaks `[left, right]`; empty for mono. */
  channels: Float32Array[]
}

/** Per-library-item stereo peaks plus per-channel LOD pyramids. */
export interface ItemChannelPeaks {
  channels: Float32Array[]
  lod: import('@/lib/peaksLod').PeaksLodLayer[][]
  peaksPerSecond: number
}

/** Library store state. Lives here (neutral module) so domain action modules can
 *  type their `this` against it without importing the store value. */
export interface LibraryState {
  items: LibraryItem[]
  nextItemIndex: number
  importTotal: number
  importController: AbortController
  importDone: number
  imports: ImportEntry[]
  /** HTML5 dragover cannot read non-text `dataTransfer`; store the id here. */
  currentDragItemId: string | null
  /** One multi-MB high-resolution peaks payload for the Clip Editor. */
  editorHiResPeaks: EditorHiResPeaks | null
  editorPeaksRequest: import('@shared/bridge-protocol').ClipEditorPeaksRequestPayload | null
  /** Stereo peak data kept outside `LibraryItem` so summary paths stay untouched. */
  channelPeaksByItemId: Record<string, ItemChannelPeaks>
}
