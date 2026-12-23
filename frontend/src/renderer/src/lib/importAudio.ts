// Shared audio import flow: dialog, decode, project/library update, backend load.

import { send as sendBridge, probeAudioFile } from '@/lib/bridgeService'
import {
  prepareAudioImport,
  type AudioImportFile,
  type GeneratedAudioGeometry
} from '@/lib/audioImportPreparation'
import { log } from '@/lib/log'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useLibraryStore, libraryItemDisplayName, resolveLibraryItemMediaId } from '@/stores/libraryStore'
import type { LibraryItem } from '@/stores/libraryStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { useUiStore } from '@/stores/uiStore'
import { promptSampleRateMismatch, type RateBucket } from '@/lib/sampleRatePrompt'
import { saveProjectMedia, getProjectMedia, itemGeometryOrigin } from '@/lib/library/projectMedia'
import { runInUndoGroupAsync } from '@/lib/undo/undoGroup'
import { fileAnalysisQueue, lookupImportAnalysis, trackImportAnalysis } from '@/lib/library/fileAnalysis'

async function runImportGroup<T>(signal: AbortSignal, paths: readonly string[], body: () => Promise<T>): Promise<T | null> {
  if (signal.aborted) return null
  useLibraryStore().beginImportBatch(paths.length)
  // The engine's undo group is global. Don't capture unrelated edits while waiting for detection.
  await Promise.all(paths.map((path) => fileAnalysisQueue.join(path, signal)))
  if (signal.aborted) return null
  return runInUndoGroupAsync('Import audio', body)
}

function withDetectedKey(metadata: AudioMetadata | null, detectedKey: string | undefined): AudioMetadata | null {
  if (!detectedKey) return metadata
  return { ...(metadata ?? {}), key: detectedKey }
}

function withRedetectedKey(metadata: AudioMetadata | null, detectedKey: string | undefined): AudioMetadata | null {
  if (metadata == null) return detectedKey ? { key: detectedKey } : metadata
  const next = { ...metadata }
  if (detectedKey) {
    next.key = detectedKey
  }
  return next
}

/** True when a drag event carries filesystem files rather than an in-app payload. */
export function hasDroppedFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types
  if (!types) return false
  for (let i = 0; i < types.length; i++) {
    if (types[i] === 'Files') return true
  }
  return false
}

/** Import Explorer-dropped files through the same preflight and decode path as Library import. */
export async function importDroppedAudioFiles(files: readonly File[]): Promise<LibraryItem[]> {
  const paths: string[] = []

  for (const file of files) {
    const path = window.silverdaw.getPathForFile(file)
    if (!path) {
      log.warn('import', `dropped file has no path: ${file.name}`)
      continue
    }
    paths.push(path)
  }

  return importDroppedAudioPaths(paths)
}

/** Import dropped paths and return the resulting library items so the caller can
 *  place them. Shared by the Explorer drop, which resolves paths from `File`
 *  handles, and the file-browser row drag, which already knows the path.
 *  Unlike `importAudioPathsIntoLibrary` this hands back the items, because a
 *  drop has to go on to create the clips. */
export async function importDroppedAudioPaths(paths: readonly string[]): Promise<LibraryItem[]> {
  const library = useLibraryStore()
  const { signal } = library.importController
  if (paths.length === 0) return []
  if (await preflightSampleRates(paths) === 'cancel') {
    log.info('import', 'drag/drop import cancelled at sample-rate prompt')
    return []
  }

  const imported = new Map<string, LibraryItem>()
  // One drop is one user action, however many files it carried.
  await runImportGroup(signal, paths, async () => {
    for (const path of paths) {
      if (signal.aborted) return
      const opened = await window.silverdaw.readAudioFile(path)
      if (signal.aborted) return
      if (!opened) {
        library.noteImportFinished()
        continue
      }
      const itemId = await importAudioIntoLibrary(opened)
      const item = itemId ? library.getItem(itemId) : undefined
      if (item) imported.set(item.id, item)
    }
  })

  return signal.aborted ? [] : Array.from(imported.values())
}

/** Probe true sample rates before batched import; prompt only when buckets mismatch. */
export async function preflightSampleRates(filePaths: readonly string[]): Promise<'proceed' | 'cancel'> {
  if (filePaths.length === 0) return 'proceed'
  const { signal } = useLibraryStore().importController
  const project = useProjectStore()
  const ui = useUiStore()
  const effectiveProjectRate = project.targetSampleRate ?? ui.defaultProjectSampleRate
  log.info(
    'import',
    `preflightSampleRates files=${filePaths.length} effectiveProjectRate=${effectiveProjectRate}Hz (project=${project.targetSampleRate ?? 'null'} default=${ui.defaultProjectSampleRate})`
  )

  // Failed probes don't contribute to the mismatch summary.
  const probes = await Promise.all(filePaths.map((p) => probeAudioFile(p)))
  if (signal.aborted) return 'cancel'
  const byRate = new Map<number, number>()
  for (const p of probes) {
    if (!p.ok) continue
    if (p.sampleRate === effectiveProjectRate) continue
    byRate.set(p.sampleRate, (byRate.get(p.sampleRate) ?? 0) + 1)
  }
  if (byRate.size === 0) {
    log.info('import', 'preflightSampleRates: all probed files match project rate, no prompt')
    return 'proceed'
  }
  const summary = Array.from(byRate.entries())
    .map(([rate, count]) => `${count}@${rate}Hz`)
    .join(', ')
  log.info('import', `preflightSampleRates: mismatch buckets=${summary}, prompting`)

  const buckets: RateBucket[] = Array.from(byRate.entries()).map(
    ([sampleRate, fileCount]) => ({ sampleRate, fileCount })
  )
  try {
    const choice = await promptSampleRateMismatch(buckets, effectiveProjectRate)
    if (signal.aborted || choice === 'cancel') return 'cancel'
    if (choice === 'switch-project') {
      // Pin to a supported project rate, capped at 48 kHz.
      const MAX_SUPPORTED = 48000
      const rates = Array.from(byRate.keys())
      let target = Math.max(...rates)
      if (target > MAX_SUPPORTED) target = MAX_SUPPORTED
      if (target === 44100 || target === 48000) {
        project.setTargetSampleRate(target)
      }
    }
    return 'proceed'
  } catch (err) {
    log.warn('import', `sample-rate prompt failed: ${String(err)}`)
    return 'proceed'
  }
}

/** Open the audio-file picker and import the chosen files into the library as one batch:
 *  sample-rate preflight (which can cancel), then per-file import with status-bar progress.
 *  Shared by the Library panel's Import button and the File ▸ Import to Library menu / Ctrl+I. */
export async function openAndImportAudioFilesIntoLibrary(): Promise<void> {
  const { signal } = useLibraryStore().importController
  const opened = await window.silverdaw.openAudioFiles().catch((err) => {
    log.error('library', `openAudioFiles failed: ${String(err)}`)
    return [] as Awaited<ReturnType<typeof window.silverdaw.openAudioFiles>>
  })
  if (signal.aborted || opened.length === 0) {
    log.info('library', 'import dialog cancelled')
    return
  }
  await importOpenedFiles(signal, opened)
}

async function importOpenedFiles(signal: AbortSignal, opened: readonly AudioImportFile[]): Promise<void> {
  const paths = opened.map((file) => file.filePath)
  if (await preflightSampleRates(paths) === 'cancel') {
    log.info('library', 'import cancelled at sample-rate prompt')
    return
  }
  await runImportGroup(signal, paths, async () => {
    for (const file of opened) {
      if (signal.aborted) return
      await importAudioIntoLibrary(file)
    }
  })
}

/** Import already-known audio paths (e.g. rows picked in the library file browser)
 *  as one batch, reusing the same sample-rate preflight, progress reporting and
 *  single undo step as the file-picker import. */
export async function importAudioPathsIntoLibrary(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return
  const { signal } = useLibraryStore().importController
  const opened: { filePath: string; fileName: string; data: ArrayBuffer }[] = []
  for (const filePath of paths) {
    const file = await window.silverdaw.readAudioFile(filePath).catch((err) => {
      log.error('library', `readAudioFile failed for ${filePath}: ${String(err)}`)
      return null
    })
    if (signal.aborted) return
    if (file) opened.push(file)
    else log.warn('library', `skipping unreadable file: ${filePath}`)
  }
  if (opened.length) await importOpenedFiles(signal, opened)
}

/** Map a library item to the placement payload `addClipFromLibrary` expects, so
 *  warp, library-clip, and tempo handling stay aligned across every caller. */
export function libraryItemToClipPlacement(audio: LibraryItem): {
  id: string
  filePath: string
  fileName: string
  durationMs: number
  sampleRate: number
  channelCount: number
  peaks: Float32Array
  peaksPerSecond?: number
  playbackFilePath?: string
  kind?: LibraryItem['kind']
  name?: string
  derivedFrom?: LibraryItem['derivedFrom']
  bpm?: number
  variableTempo?: boolean
  warpEnabled?: boolean
  warpMode?: LibraryItem['warpMode']
  tempoRatio?: number
  semitones?: number
  cents?: number
  audioType?: 'simple' | 'music'
} {
  return {
    id: audio.id,
    filePath: audio.filePath,
    fileName: libraryItemDisplayName(audio),
    durationMs: audio.durationMs,
    sampleRate: audio.sampleRate,
    channelCount: audio.channelCount,
    peaks: audio.peaks,
    peaksPerSecond: audio.peaksPerSecond,
    playbackFilePath: audio.playbackFilePath,
    kind: audio.kind,
    name: audio.name,
    derivedFrom: audio.derivedFrom,
    bpm: audio.bpm,
    variableTempo: audio.variableTempo,
    warpEnabled: audio.warpEnabled,
    warpMode: audio.warpMode,
    tempoRatio: audio.tempoRatio,
    semitones: audio.semitones,
    cents: audio.cents,
    audioType: audio.audioType
  }
}

export interface AudioImportOptions {
  signal?: AbortSignal
  attribution?: LibraryItem['attribution']
  kind?: LibraryItem['kind']
  name?: string
  derivedFrom?: LibraryItem['derivedFrom']
  generatedAudio?: GeneratedAudioGeometry
  inheritedMetadata?: AudioMetadata | null
  inheritedMediaId?: string
}

/** Open one file and add it to the library, then place it on `trackId`. */
export async function importAudioIntoTrack(
  trackId: string,
  startMs?: number
): Promise<string | null> {
  const project = useProjectStore()
  const transport = useTransportStore()
  const library = useLibraryStore()
  const { signal } = library.importController

  log.info('import', `importAudioIntoTrack trackId=${trackId} startMs=${startMs ?? 'playhead'}`)
  const opened = await window.silverdaw.openAudioFile().catch((err) => {
    log.error('import', `dialog failed: ${String(err)}`)
    return null
  })
  if (!opened) {
    log.info('import', 'dialog cancelled')
    return null
  }

  // Default to the current playhead position.
  const resolvedStartMs = typeof startMs === 'number' ? startMs : transport.positionMs

  // Adding the library item and placing its clip are two undoable sends, but one
  // user action, so they fold into a single transaction. The group opens only
  // once the file dialog has closed — never around the dialog itself.
  return runImportGroup(signal, [opened.filePath], async () => {
    // Reuse the library import path so decode, peaks, metadata, temp WAV, and warp stay aligned.
    const itemId = await importAudioIntoLibrary(opened)
    if (!itemId || signal.aborted) return null
    const audio = library.getItem(itemId)
    if (!audio) return null

    // Reuse drag/drop placement so warp, collision, and library-clip handling match.
    log.info(
      'import',
      `importAudioIntoTrack → addClipFromLibrary itemId=${audio.id} bpm=${audio.bpm ?? 'undef'} ` +
        `variableTempo=${audio.variableTempo ?? false} kind=${audio.kind ?? 'audio'}`
    )
    return project.addClipFromLibrary(trackId, libraryItemToClipPlacement(audio), resolvedStartMs)
  })
}

/** Add an opened file to the library, de-duping by path and always draining import progress. */
export async function importAudioIntoLibrary(
  opened: AudioImportFile,
  options?: AudioImportOptions
): Promise<string | null> {
  const library = useLibraryStore()
  const { signal: projectSignal } = library.importController
  const importEntryId = library.beginImport(opened.fileName)

  try {
    const existing = library.items.find((i) => i.filePath === opened.filePath)
    if (existing) {
      library.finishImport(importEntryId, 'done')
      return existing.id
    }

    const generatedAudio = options?.generatedAudio
    const cached = !generatedAudio && !options?.derivedFrom && !('waveform' in opened)
      && (options?.kind ?? 'source') === 'source' ? await lookupImportAnalysis(opened.filePath) : null
    projectSignal.throwIfAborted()
    const { decoded, metadata, detectedKey, keyFailed, trueSampleRate, playbackFilePath } =
      await prepareAudioImport(opened, generatedAudio, cached?.key)
    projectSignal.throwIfAborted()
    options?.signal?.throwIfAborted()
    const enrichedMetadata = withDetectedKey(metadata, detectedKey)
    // Media GUID: a root import mints a new one and saves the file's tags + cover into
    // the project media store; a derived item (a stem) carries over its source's GUID,
    // whose media was already saved at the source's import — so cover art + tags are
    // shared from one entry and survive the origin being removed.
    const sourceMediaId =
      options && 'inheritedMediaId' in options
        ? options.inheritedMediaId
        : options?.derivedFrom?.sourceItemId
          ? resolveLibraryItemMediaId(library.byId[options.derivedFrom.sourceItemId], library.byId)
          : undefined
    const mediaId = sourceMediaId ?? crypto.randomUUID()
    const origin = generatedAudio ? 'output' : itemGeometryOrigin(options)
    const stored = sourceMediaId ? null : await saveProjectMedia(mediaId, opened.filePath, origin)
    const media = sourceMediaId
      ? options && 'inheritedMetadata' in options ? options.inheritedMetadata : await getProjectMedia(mediaId)
      : stored ? { ...enrichedMetadata, ...stored } : enrichedMetadata
    projectSignal.throwIfAborted()
    options?.signal?.throwIfAborted()
    const tags = stored ?? media
    const sourceTags = tags
      ? { title: tags.title, artist: tags.artist, album: tags.album, isrc: tags.isrc,
          composer: tags.composer, label: tags.label, copyright: tags.copyright }
      : undefined
    const itemId = library.addItem({
      cachedTempo: cached?.tempo,
      attribution: options?.attribution,
      sourceTags,
      filePath: opened.filePath,
      fileName: opened.fileName,
      durationMs: generatedAudio?.durationMs ?? decoded.durationMs,
      sampleRate: trueSampleRate,
      channelCount: generatedAudio?.channelCount ?? decoded.channelCount,
      peaks: decoded.peaks,
      peaksPerSecond: decoded.peaksPerSecond,
      playbackFilePath,
      key: enrichedMetadata?.key,
      kind: options?.kind,
      name: options?.name,
      derivedFrom: options?.derivedFrom,
      mediaId
    })
    if (cached) trackImportAnalysis(library.getItem(itemId), cached, detectedKey, keyFailed)
    if (decoded.channelPeaks.length > 0) {
      library.setItemChannelPeaks(itemId, decoded.channelPeaks, decoded.peaksPerSecond)
    }
    library.setItemMetadata(itemId, media ?? enrichedMetadata)
    library.markImportAnalyzing(importEntryId, itemId)
    return itemId
  } catch (err) {
    if (projectSignal.aborted) return null
    if (options?.signal?.aborted) {
      library.finishImport(importEntryId, 'cancelled')
      return null
    }
    log.error('import', `library decode failed: ${String(err)}`)
    library.finishImport(importEntryId, 'failed')
    return null
  } finally {
    if (!projectSignal.aborted) library.noteImportFinished()
  }
}

/** Refresh derived analysis while preserving the source file identity. */
export async function reanalyseLibraryItem(itemId: string): Promise<void> {
  const library = useLibraryStore()
  const { signal } = library.importController
  const notifications = useNotificationsStore()
  const item = library.getItem(itemId)
  if (!item) return
  if (library.imports.some((entry) => entry.libraryItemId === item.id)) return

  library.beginImportBatch(1)
  const importEntryId = library.beginImport(item.fileName, item.id)

  try {
    const opened = await window.silverdaw.readAudioFile(item.filePath)
    if (signal.aborted) return
    if (!opened) {
      library.finishImport(importEntryId, 'failed')
      notifications.pushError(`Can't reanalyse "${item.fileName}" — source file could not be opened.`)
      return
    }

    const source = itemGeometryOrigin(item) !== 'output' && !item.derivedFrom
    if (source) await fileAnalysisQueue.join(item.filePath, signal)
    if (signal.aborted) return
    const fresh = source ? await lookupImportAnalysis(item.filePath, true) : null
    const { decoded, metadata, detectedKey, keyFailed, trueSampleRate, playbackFilePath } =
      await prepareAudioImport(opened)
    const identity = itemGeometryOrigin(item) === 'output'
      ? await getProjectMedia(item.mediaId) ?? item.metadata
      : null
    const enrichedMetadata = withRedetectedKey(identity ? { ...metadata, ...identity } : metadata, detectedKey)

    if (signal.aborted) return
    const sent = sendBridge('LIBRARY_REANALYSE', {
      itemId: item.id,
      filePath: item.filePath,
      fileName: item.fileName,
      durationMs: decoded.durationMs,
      sampleRate: trueSampleRate,
      channelCount: decoded.channelCount,
      playbackFilePath,
      key: enrichedMetadata?.key ?? ''
    })
    if (!sent) throw new Error('The audio engine did not accept the reanalysis request.')
    trackImportAnalysis(item, fresh, detectedKey, keyFailed)

    library.markImportAnalyzing(importEntryId, item.id)
    library.setItemAudioDetails(item.id, decoded.durationMs, trueSampleRate, decoded.channelCount)
    library.setItemPeaks(item.id, decoded.peaks, trueSampleRate, decoded.peaksPerSecond)
    library.setItemChannelPeaks(item.id, decoded.channelPeaks, decoded.peaksPerSecond)
    library.setItemKey(item.id, enrichedMetadata?.key)
    library.setItemMetadata(item.id, enrichedMetadata)
  } catch (err) {
    if (signal.aborted) return
    log.error('import', `reanalyse failed for ${item.filePath}: ${String(err)}`)
    library.finishImport(importEntryId, 'failed')
    notifications.pushError(`Reanalysis failed for "${item.fileName}".`)
  } finally {
    if (!signal.aborted) library.noteImportFinished()
  }
}
