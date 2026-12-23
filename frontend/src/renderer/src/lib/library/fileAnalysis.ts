import { ref, shallowReactive } from 'vue'
import { isAiffSource, summariseFileAnalysis, type FileAnalysis, type LibraryItemAnalysisPayload } from '@shared/bridge-protocol'
import type { LibraryItem } from '@/stores/libraryTypes'
import { decodeForAnalysis } from '@/lib/audioDecode'
import { detectImportKey } from '@/lib/audioImportPreparation'
import { isBackendNativeAudioPath, writePlaybackWav } from '@/lib/audioPlaybackPath'
import { log } from '@/lib/log'
import { FileAnalysisQueue } from './fileAnalysisQueue'
import { requestFileTempo, webAudioData } from './fileTempoRequests'

export interface AnalysisRow {
  state: 'queued' | 'running' | 'done' | 'failed'
  bpm?: number
  variableTempo?: boolean
  key?: string | null
  error?: string
}

// Neither the queue nor the display summaries belong to the current project.
export const analysisRows = shallowReactive(new Map<string, AnalysisRow>())
let imports = new WeakMap<LibraryItem, FileAnalysis>()
export const clearingAnalysis = ref(false)

/** Fence replies from display reads and import saves already across IPC. */
export async function clearFileAnalysis<T>(clear: () => Promise<T>): Promise<T> {
  if (clearingAnalysis.value) throw new Error('Already clearing analysis.')
  clearingAnalysis.value = true
  imports = new WeakMap()
  fileAnalysisQueue.removeWhere(() => true)
  try {
    return await clear()
  } finally {
    analysisRows.clear()
    clearingAnalysis.value = false
  }
}

function show(path: string, result: FileAnalysis): void {
  const summary = summariseFileAnalysis(result)
  if (!summary) {
    analysisRows.set(path.toLowerCase(), { state: 'failed', error: 'Analysis did not finish. Try again.' })
    return
  }
  analysisRows.set(path.toLowerCase(), { state: 'done', ...summary })
}

export async function loadAnalysisRow(path: string): Promise<void> {
  if (clearingAnalysis.value) return
  const session = imports
  const id = path.toLowerCase()
  const previous = analysisRows.get(id)
  if (previous && previous.state !== 'done') return
  try {
    const value = await window.silverdaw.lookupFileAnalysis(path, 'display')
    if (session !== imports || analysisRows.get(id) !== previous) return
    if (value) show(path, value)
    else analysisRows.delete(id)
  } catch (err) {
    if (session === imports && analysisRows.get(id) === previous) analysisRows.delete(id)
    log.warn('fileAnalysis', `Cannot read analysis for ${path}: ${String(err)}`)
  }
}

async function read(path: string) {
  const result = await window.silverdaw.lookupFileAnalysis(path, 'detect')
  if (!result) throw new Error('File unavailable.')
  return { result, data: await webAudioData(path) }
}

async function decode(path: string, { result, data }: Awaited<ReturnType<typeof read>>) {
  const native = isBackendNativeAudioPath(path)
  const audio = await decodeForAnalysis(data, !native)
  const playable = native ? path : await writePlaybackWav(path, audio)
  if (!playable) throw new Error('Could not prepare this format.')
  result.key = await detectImportKey(audio.channels, audio.sampleRate) ?? null
  return { result, playable }
}

async function analyse(path: string, { result, playable }: Awaited<ReturnType<typeof decode>>, signal: AbortSignal) {
  const requestId = await window.silverdaw.prepareFileAnalysis(path, playable, result.stamp)
  signal.throwIfAborted()
  result.tempo = await requestFileTempo(requestId)
  signal.throwIfAborted()
  if (!await window.silverdaw.saveFileAnalysis(path, result, true)) {
    throw new Error('The file changed or is no longer available.')
  }
  if (!signal.aborted) show(path, result)
}

export const fileAnalysisQueue = new FileAnalysisQueue({
  readUsesEngine: isAiffSource,
  read, decode, analyse,
  status(path, state, error) {
    const id = path.toLowerCase()
    if (state === 'removed') {
      analysisRows.delete(id)
      return
    }
    if (error) log.warn('fileAnalysis', `${path}: ${String(error)}`)
    analysisRows.set(id, { state, error: error instanceof Error ? error.message : undefined })
  }
})

/** Read the full grid only for an explicit import, never from the display summary. */
export async function lookupImportAnalysis(path: string, force = false): Promise<FileAnalysis | null> {
  if (clearingAnalysis.value) return null
  const session = imports
  try {
    const result = await window.silverdaw.lookupFileAnalysis(path, 'import')
    if (!result || session !== imports) return null
    if (force) return { stamp: result.stamp }
    const row = analysisRows.get(path.toLowerCase())
    if (result.tempo && (!row || row.state === 'done')) show(path, result)
    return result
  } catch (err) {
    log.warn('fileAnalysis', `Cache unavailable for ${path}: ${String(err)}`)
    return null
  }
}

/** Object identity prevents a late reply for a project-local ID from being cached after New. */
export function trackImportAnalysis(
  item: LibraryItem | null,
  previous: FileAnalysis | null,
  detectedKey: string | undefined,
  keyFailed = false
): void {
  if (clearingAnalysis.value || !item || !previous || (previous.tempo && previous.key !== undefined)) return
  imports.set(item, { stamp: previous.stamp, key: keyFailed ? undefined : detectedKey ?? null })
}

export async function finishImportAnalysis(item: LibraryItem | undefined, payload: LibraryItemAnalysisPayload) {
  if (!item) return
  const result = imports.get(item)
  if (!result) return
  imports.delete(item)
  if (payload.manual || payload.inherited || payload.timedOut || payload.decodeFailed) return
  if (!payload.bpm && !payload.playbackFilePath) return
  const { bpm, beatAnchorSec, beats, variableTempo, lowConfidence } = payload
  result.tempo = { bpm, beatAnchorSec, beats, variableTempo, lowConfidence }
  const path = item.filePath
  const session = imports
  try {
    if (await window.silverdaw.saveFileAnalysis(path, result, false)) {
      if (session !== imports) return
      const row = analysisRows.get(path.toLowerCase())
      if (row?.state === 'queued' || row?.state === 'running') return
      if (result.key !== undefined) fileAnalysisQueue.acceptImportResult(path)
      show(path, result)
    } else log.warn('fileAnalysis', `Discarded outdated detection for ${path}`)
  } catch (err) {
    log.warn('fileAnalysis', `Cannot save analysis for ${path}: ${String(err)}`)
  }
}
