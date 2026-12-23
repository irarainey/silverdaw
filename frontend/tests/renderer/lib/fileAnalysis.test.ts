import { afterEach, expect, it, vi } from 'vitest'
import {
  analysisRows, clearFileAnalysis, fileAnalysisQueue, finishImportAnalysis, loadAnalysisRow,
  lookupImportAnalysis, trackImportAnalysis
} from '@/lib/library/fileAnalysis'
import type { LibraryItem } from '@/stores/libraryTypes'

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn() }))
vi.mock('@/lib/log', () => ({ log: { warn: vi.fn() } }))

const path = 'track.wav'
const item: LibraryItem = {
  id: 'source', kind: 'source', filePath: path, fileName: path, playbackFilePath: path,
  durationMs: 1000, sampleRate: 44100, channelCount: 2, peaks: new Float32Array(), peaksPerSecond: 500
}
const tempo = { bpm: 120, beatAnchorSec: 0, beats: [0, 0.5], variableTempo: false }
const payload = { itemId: item.id, playbackFilePath: path, ...tempo }

afterEach(() => {
  fileAnalysisQueue.removeWhere(() => true)
  analysisRows.clear()
  vi.unstubAllGlobals()
})

it('clears queued work, folder progress and late cache replies without changing imported audio', async () => {
  let resume!: () => void
  const pending = new Promise<void>((resolve) => { resume = resolve })
  const lookupFileAnalysis = async () => { await pending; return { stamp: 's', key: 'C major', tempo } }
  const saveFileAnalysis = async () => { await pending; return true }
  vi.stubGlobal('window', { silverdaw: { lookupFileAnalysis, saveFileAnalysis } })
  const row = loadAnalysisRow('other.wav')
  trackImportAnalysis(item, { stamp: 's' }, 'C major')
  const save = finishImportAnalysis(item, payload)
  fileAnalysisQueue.enqueue(['queued.wav'], 'album')
  await clearFileAnalysis(async () => {
    expect(fileAnalysisQueue.snapshot().files).toHaveLength(0)
    expect(fileAnalysisQueue.folderProgress('album')).toBeUndefined()
  })
  resume()
  await Promise.all([row, save])
  expect(analysisRows.size).toBe(0)
})

it('keeps failures retryable across cached imports and partial results until both detectors finish', async () => {
  const lookupFileAnalysis = vi.fn().mockResolvedValue({ stamp: 's', key: 'A minor', tempo })
  const saveFileAnalysis = vi.fn().mockResolvedValue(true)
  vi.stubGlobal('window', { silverdaw: { lookupFileAnalysis, saveFileAnalysis } })
  fileAnalysisQueue.restore({
    files: [{ path, folders: ['album'], failed: true, retries: 2 }], totals: [['album', 1]]
  })
  expect(await lookupImportAnalysis(path)).toMatchObject({ key: 'A minor' })
  expect(analysisRows.get(path)?.state).toBe('failed')
  trackImportAnalysis(item, { stamp: 's' }, undefined, true)
  await finishImportAnalysis(item, payload)
  expect(fileAnalysisQueue.folderProgress('album')?.failed).toBe(1)
  expect(analysisRows.get(path)?.state).toBe('failed')
  trackImportAnalysis(item, { stamp: 's' }, undefined)
  await finishImportAnalysis(item, payload)
  expect(fileAnalysisQueue.folderProgress('album')).toBeUndefined()
  expect(analysisRows.get(path)).toMatchObject({ state: 'done', key: null, bpm: 120 })
})

it('does not report a missing key as Unknown or cache a failed engine read as zero BPM', async () => {
  const lookupFileAnalysis = vi.fn().mockResolvedValue({ stamp: 's', tempo })
  const saveFileAnalysis = vi.fn()
  vi.stubGlobal('window', { silverdaw: { lookupFileAnalysis, saveFileAnalysis } })
  await loadAnalysisRow(path)
  expect(analysisRows.get(path)?.state).toBe('failed')
  trackImportAnalysis(item, { stamp: 's' }, 'D major')
  await finishImportAnalysis(item, { ...payload, bpm: 0, beats: [], decodeFailed: true })
  expect(saveFileAnalysis).not.toHaveBeenCalled()
})
