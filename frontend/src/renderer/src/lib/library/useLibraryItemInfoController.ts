import { computed, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import { useProjectStore, type Clip } from '@/stores/projectStore'
import { libraryItemDisplayName, libraryItemIsSimple, libraryItemIsSample, stemPartLabel, useLibraryStore, type LibraryItem } from '@/stores/libraryStore'
import { useTransportStore } from '@/stores/transportStore'
import { keyBadgeClass } from '@/lib/keyBadge'
import { LIBRARY_BPM_PILL_CLASS, LIBRARY_BPM_VARIABLE_PILL_CLASS } from '@/lib/library/libraryPillClasses'
import { formatTrackTime, formatTrackTimestamp as formatTime } from '@/lib/library/trackTime'
import { libraryItemAnalysisSource, libraryItemSourceBpm, resolveCorrectableTempoOwner } from '@/stores/libraryItemHelpers'
import { shiftedKey } from '@/lib/pitchKey'
import { effectiveTempoRatio } from '@/lib/warp'

export type LibraryItemInfoProps = {
  open: boolean
  item: LibraryItem | null
  clipId?: string | null
}

export type LibraryItemInfoEmit = {
  (e: 'close'): void
  (e: 'edit-bpm'): void
}

export function useLibraryItemInfoController(
  props: Readonly<LibraryItemInfoProps>,
  emit: LibraryItemInfoEmit,
  dialogEl: Ref<HTMLDivElement | null>
) {
  const project = useProjectStore()
  const library = useLibraryStore()
  const transport = useTransportStore()
  const clip = computed(() => props.clipId ? project.clips[props.clipId] ?? null : null)
  const sourceItem = computed(() => {
    const item = props.item
    if (!item?.derivedFrom?.sourceItemId) return null
    return library.byId[item.derivedFrom?.sourceItemId] ?? null
  })
  const displayTitle = computed(() => {
    const item = props.item
    if (!item) return ''
    if (clip.value?.name?.trim()) return clip.value.name.trim()
    return libraryItemDisplayName(item)
  })
  const infoSettings = computed(() => clip.value ?? props.item)

  /** A stem owns its audio but inherits identity from its source. */
  const isStem = computed(() => props.item?.kind === 'stem')

  /**
   * Plain-language origin line for a stem, e.g. "Drums stem of Long Train".
   * The part label is parsed back out of the composite stem name.
   */
  const stemSummary = computed(() => {
    if (!isStem.value) return ''
    const part = props.item ? stemPartLabel(props.item) : 'Stem'
    const origin = sourceItem.value ? libraryItemDisplayName(sourceItem.value) : 'the original source'
    return `${part} stem of ${origin}`
  })

  /**
   * The origin a sample was cut from. Samples carry no `derivedFrom` link, but they
   * share the source's media GUID, so the origin is the plain imported audio file that
   * minted that GUID. Null for a source file itself (its only same-GUID peers are its
   * own derived stems/samples), so the "sample of …" banner never shows on an origin.
   */
  const sampleSource = computed(() => {
    const item = props.item
    if (!item?.mediaId) return null
    return (
      library.items.find(
        (i) => i.mediaId === item.mediaId && i.id !== item.id && !i.derivedFrom
      ) ?? null
    )
  })

  /** Plain-language origin line for a saved sample, e.g. "Sample of Funky President". */
  const sampleSummary = computed(() => {
    if (!sampleSource.value) return ''
    return `Sample of ${libraryItemDisplayName(sampleSource.value)}`
  })

  /** Human-readable item kind for the "Type" row. They are all audio files under the
   *  hood; this surfaces provenance (stem / sample / saved clip / plain audio file). */
  const typeLabel = computed(() => {
    switch (props.item?.kind) {
      case 'stem':
        return 'Stem'
      case 'clip':
        return 'Saved clip'
      default:
        return isSampleAsset.value ? 'Sample' : 'Audio file'
    }
  })

  /**
   * The item whose tag metadata / cover art should be shown. Stems carry no
   * embedded tags of their own, so they borrow the original source's identity
   * (artwork, artist, album, …) — the same source they inherit tempo/key from.
   */
  const metadataItem = computed(() => (isStem.value ? sourceItem.value ?? props.item : props.item))

  /** Cover art for the header/thumbnail, falling back to the source's art. Suppressed
   *  when the user has hidden this item's image (the file is kept, just not shown). */
  const coverArtUrl = computed(() =>
    props.item?.coverArtHidden ? undefined : props.item?.coverArtUrl ?? sourceItem.value?.coverArtUrl
  )

  /** Header subtitle (artist), inherited from the source for stems. */
  const headerArtist = computed(() => metadataItem.value?.metadata?.artist)

  /**
   * Whether this library item is currently treated as a non-musical sample.
   * Used to (a) gate BPM/key/beats rows in the analysis section, and
   * (b) preselect the right radio in the classification control.
   */
  const isSample = computed(() => {
    const item = props.item
    if (!item) return false
    return libraryItemIsSimple(item, library.byId)
  })

  /**
   * Whether this is a saved sample (music OR simple). Drives the cover-art
   * type badge and the "Sample" type label — both flavours read as a sample;
   * `isSample` (above) stays the narrower non-musical flag that hides the grid.
   */
  const isSampleAsset = computed(() => {
    const item = props.item
    if (!item) return false
    return libraryItemIsSample(item)
  })

  /** Current classification mode for the radio control: 'auto' when no
   *  override is set, otherwise the explicit choice. */
  const classificationMode = computed<'auto' | 'simple' | 'music'>(() => {
    const item = props.item
    if (!item) return 'auto'
    return item.audioType ?? 'auto'
  })

  function setClassification(audioType: 'auto' | 'simple' | 'music'): void {
    const item = props.item
    if (!item || (item.kind !== 'source' && item.kind !== 'sample' && item.kind !== 'stem')) return
    library.setItemAudioType(item.id, audioType)
  }
  const instanceRows = computed(() => {
    const c = clip.value
    if (!c) return []
    const track = project.tracks.find((candidate) => candidate.id === c.trackId)
    return [
      ['Track', track?.name],
      ['Start', formatTime(c.startMs)],
      ['Source window', `${formatTime(c.inMs)} - ${formatTime(c.inMs + c.durationMs)}`],
      ['Clip duration', formatPreciseDuration(c.durationMs)]
    ].filter((row): row is [string, string] => typeof row[1] === 'string' && row[1].length > 0)
  })

  const usages = computed(() => {
    const item = props.item
    if (!item) return []
    // Truth lives in the project file: each timeline clip records the
    // `libraryItemId` of its parent library entry. Match on that.
    //
    // Source/sample files additionally count timeline clips whose
    // libraryItemId references any saved clip derived FROM this
    // source — that's a structural relationship recorded by
    // `derivedFrom.sourceItemId` on the saved clip, not a heuristic.
    // Stems are also derived items, but they are independent library
    // entries with their own usage count, so exclude them here.
    const derivedLibraryClipIds =
      item.kind === 'source' || item.kind === 'sample'
        ? new Set(
            library.items
              .filter((i) => i.kind === 'clip' && i.derivedFrom?.sourceItemId === item.id)
              .map((i) => i.id)
          )
        : null
    const rows: { trackId: string; trackName: string; clipCount: number; starts: string[] }[] = []
    for (const track of project.tracks) {
      const matching = track.clipIds
        .map((clipId) => project.clips[clipId])
        .filter((clip): clip is Clip => {
          if (!clip) return false
          if (clip.libraryItemId === item.id) return true
          if (derivedLibraryClipIds?.has(clip.libraryItemId)) return true
          return false
        })
      if (matching.length === 0) continue
      rows.push({
        trackId: track.id,
        trackName: track.name,
        clipCount: matching.length,
        starts: matching.map((clip) => formatTime(clip.startMs))
      })
    }
    return rows
  })

  const pitchShifted = computed(() => {
    const current = infoSettings.value
    return !!current && ((current.semitones ?? 0) !== 0 || (current.cents ?? 0) !== 0)
  })
  const displayKey = computed(() => {
    const item = props.item
    if (!item) return undefined
    const current = infoSettings.value
    if (pitchShifted.value) {
      return shiftedKey(
        sourceItem.value?.key ?? sourceItem.value?.metadata?.key ?? item.key ?? item.metadata?.key,
        current?.semitones,
        current?.cents
      )
    }
    return item.key ?? item.metadata?.key
  })
  const originalBpm = computed(() => props.item && libraryItemSourceBpm(props.item, library.byId))
  const analysisItem = computed(() => props.item && libraryItemAnalysisSource(props.item, library.byId))
  const warpedBpm = computed(() => {
    const item = props.item
    const current = infoSettings.value
    if (!item || !current || current.warpEnabled !== true) return undefined
    const sourceBpm = originalBpm.value
    if (typeof sourceBpm !== 'number' || sourceBpm <= 0) return undefined
    // The "warped BPM" for an auto-warped clip follows the project tempo
    // (effective ratio = projectBpm / sourceBpm); for a pinned-ratio
    // clip it is sourceBpm × tempoRatio. Passing `sourceBpm` as the
    // projectBpm — which the previous code did — degenerated the ratio
    // to 1 and made the display always equal the source BPM. Use the
    // real project BPM instead.
    const ratio = effectiveTempoRatio({
      tempoRatio: current.tempoRatio,
      sourceBpm,
      projectBpm: transport.bpm
    })
    return sourceBpm * ratio
  })
  /**
   * The row label. "Detected" is only true until someone corrects it: the number can
   * itself be a correction, so calling it detected would describe neither where it came
   * from nor what the Edit button does.
   */
  const bpmLabel = computed(() => (warpedBpm.value ? 'Warped BPM' : 'BPM'))

  /**
   * Whether to offer the Edit button beside the BPM. Only while the row shows the item's
   * OWN tempo: a warped value is a product of the project tempo and the clip's ratio
   * rather than a fact about the file, so editing it would have no single meaning.
   *
   * Answered with the shared predicate rather than by constructing the correction
   * composable: this dialog is read-only, and building an editing session — with its
   * input ref and its two watchers — to read one boolean gave the composable a second
   * lifetime to reason about for no benefit. The Edit BPM dialog owns the real one.
   */
  const canEditBpm = computed(
    () => warpedBpm.value === undefined && resolveCorrectableTempoOwner(props.item, library.byId) !== null
  )
  /** Whether the BPM shown is a rough average of a varying tempo (only for the
   *  source's own detected tempo, not a precise warped value). */
  const bpmIsVariable = computed(() => !warpedBpm.value && analysisItem.value?.variableTempo === true)
  /** Pill styling for the BPM value, matching the library tile (amber when the
   *  source tempo varies, neutral otherwise). */
  const bpmPillClass = computed(() =>
    bpmIsVariable.value ? LIBRARY_BPM_VARIABLE_PILL_CLASS : LIBRARY_BPM_PILL_CLASS
  )
  const keyLabel = computed(() => pitchShifted.value ? 'Shifted key' : 'Detected key')
  const displayDecodedCachePath = computed(() => {
    const item = props.item
    if (!item) return 'Not available yet'
    // Saved-clip items don't carry their own decoded-WAV cache —
    // they play through their source's cache. Inherit the source's
    // value (library-clips only) so the info dialog shows the same path
    // that's actually serving audio for this clip. Stems carry their
    // own cache, so they must NOT inherit the original source's path.
    return (
      item.decodedCacheFilePath ??
      (item.kind === 'clip' ? sourceItem.value?.decodedCacheFilePath : undefined) ??
      'Not available yet'
    )
  })

  /**
   * Whether the playback file is a distinct path from the source file. A sample
   * (and any file that plays directly without a transcode) IS its own playback
   * file, so the two paths coincide — the dialog then shows a single "File path"
   * row instead of redundant "Source file" + "Playback cache" rows.
   */
  const playbackPathDistinct = computed(() => {
    const item = props.item
    if (!item) return false
    const cache = displayDecodedCachePath.value
    return cache !== 'Not available yet' && cache !== item.filePath
  })

  const metadataRows = computed(() => {
    const item = metadataItem.value
    if (!item) return []
    const m = item.metadata
    return [
      ['Title', m?.title],
      ['Artist', m?.artist],
      ['Album artist', m?.albumArtist],
      ['Album', m?.album],
      ['Year', formatNumber(m?.year)],
      ['Track', formatPartTotal(m?.trackNumber, m?.trackTotal)],
      ['Disc', formatPartTotal(m?.discNumber, m?.discTotal)],
      ['Genre', m?.genre?.join(', ')],
      ['Composer', m?.composer],
      ['BPM tag', formatNumber(m?.bpm)],
      ['Comment', m?.comment],
      ['Codec', m?.codec],
      ['Container', m?.container],
      ['Bitrate', typeof m?.bitrate === 'number' ? `${Math.round(m.bitrate / 1000)} kbps` : undefined],
      ['Encoding', typeof m?.lossless === 'boolean' ? (m.lossless ? 'Lossless' : 'Lossy') : undefined],
      ['Tag types', m?.tagTypes?.join(', ')]
    ].filter((row): row is [string, string] => typeof row[1] === 'string' && row[1].length > 0)
  })

  function onKeyDown(e: KeyboardEvent): void {
    if (!props.open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      emit('close')
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeyDown)
  })

  watch(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return
      requestAnimationFrame(() => {
        dialogEl.value?.focus()
      })
    }
  )

  return {
    clip,
    sourceItem,
    displayTitle,
    isStem,
    stemSummary,
    sampleSummary,
    typeLabel,
    coverArtUrl,
    headerArtist,
    isSample,
    isSampleAsset,
    classificationMode,
    setClassification,
    instanceRows,
    usages,
    displayKey,
    warpedBpm,
    bpmLabel,
    bpmIsVariable,
    originalBpm,
    analysisItem,
    bpmPillClass,
    canEditBpm,
    keyLabel,
    displayDecodedCachePath,
    playbackPathDistinct,
    metadataRows,
    libraryItemDisplayName,
    keyBadgeClass,
    formatDuration,
    formatPreciseDuration,
    formatTime,
    channelLabel
  }
}

function formatNumber(value: number | undefined): string | undefined {
  return typeof value === 'number' ? String(value) : undefined
}

function formatPartTotal(value: number | undefined, total: number | undefined): string | undefined {
  if (typeof value !== 'number') return undefined
  return typeof total === 'number' ? `${value} of ${total}` : String(value)
}

function formatDuration(ms: number): string {
  return formatTrackTime(ms)
}

function formatPreciseDuration(ms: number): string {
  const safe = Math.max(0, ms)
  if (safe < 1000) return `${Math.round(safe)} ms`
  if (safe < 60_000) return `${(safe / 1000).toFixed(safe < 10_000 ? 3 : 2)} s`
  return formatDuration(safe)
}

function channelLabel(count: number): string {
  if (count === 1) return 'Mono'
  if (count === 2) return 'Stereo'
  return `${count} channels`
}
