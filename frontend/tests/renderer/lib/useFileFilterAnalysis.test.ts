import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FILE_ANALYSIS_BATCH_SIZE, type FileAnalysisBatch } from '@shared/bridge-protocol'
import { analysisRows, clearFileAnalysis } from '@/lib/library/fileAnalysis'
import { useFileFilterAnalysis } from '@/lib/library/useFileFilterAnalysis'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn() }))
vi.mock('@/lib/log', () => ({ log: { warn: vi.fn() } }))

const root = 'C:\\Music'
const album = `${root}\\Album`
const track = `${album}\\Track.wav`
const id = track.toLowerCase()
const summary = { bpm: 110, variableTempo: false, key: 'C major' }
const saved = { summaries: { [track]: summary }, incomplete: false }
const read = vi.fn<(paths: string[]) => Promise<FileAnalysisBatch>>()
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  setActivePinia(createPinia())
  scope = effectScope()
  read.mockReset().mockResolvedValue(saved)
  vi.stubGlobal('window', { silverdaw: { fileAnalysisSummaries: read } })
  const browser = useFileBrowserStore()
  browser.roots = [root]
  browser.children[root] = [{ kind: 'directory', path: album, name: 'Album' }]
  browser.children[album] = [{ kind: 'file', path: track, name: 'Track' }]
})

afterEach(() => {
  scope.stop()
  analysisRows.clear()
  vi.unstubAllGlobals()
})

it('loads collapsed matches in bounded batches only when needed, then follows live results', async () => {
  const browser = useFileBrowserStore()
  browser.children[root]!.push(...Array.from({ length: FILE_ANALYSIS_BATCH_SIZE }, (_, i) =>
    ({ kind: 'file' as const, path: `${root}\\${i}.wav`, name: String(i) })))
  browser.setFilterTags([{ field: 'title', op: 'contains', value: 'track' }])
  const { status } = scope.run(useFileFilterAnalysis)!
  expect(read).not.toHaveBeenCalled()
  browser.indexing[root] = { listed: false, fileCount: 0, taggedCount: 0 }
  browser.setFilterTags([{ field: 'bpm', op: 'lt', value: 120 }])
  await nextTick()
  expect(status.value).toBe('loading')
  expect(read).not.toHaveBeenCalled()
  delete browser.indexing[root]
  await nextTick()
  await vi.waitFor(() => expect(status.value).toBe('idle'))
  expect(read.mock.calls.map(([paths]) => paths.length)).toEqual([FILE_ANALYSIS_BATCH_SIZE, 1])
  expect(browser.rows.map((row) => row.path)).toEqual([root, album, track])
  browser.setFilterTags([...browser.filterTags, { field: 'key', op: 'minor' }])
  await nextTick()
  expect(read).toHaveBeenCalledTimes(2)
  expect(browser.filterHidesEverything).toBe(true)
  analysisRows.set(id, { state: 'done', ...summary, key: 'D minor' })
  expect(browser.rows.map((row) => row.path)).toEqual([root, album, track])
  browser.setFilterTags([])
  expect(browser.rows.map((row) => row.path)).toEqual([root])
})

it('does not overwrite a newer analysis or publish a cancelled lookup', async () => {
  const browser = useFileBrowserStore()
  browser.setFilterTags([{ field: 'key', op: 'major' }])
  const { status, retry } = scope.run(useFileFilterAnalysis)!
  analysisRows.set(id, { state: 'running' })
  await vi.waitFor(() => expect(status.value).toBe('idle'))
  expect(analysisRows.get(id)?.state).toBe('running')
  analysisRows.delete(id)
  let finish!: (result: FileAnalysisBatch) => void
  read.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  retry()
  await nextTick()
  browser.setFilterTags([])
  await nextTick()
  finish(saved)
  await nextTick()
  expect(analysisRows.has(id)).toBe(false)
})

it('keeps partial results visible, supports retry and removes stale summaries', async () => {
  const browser = useFileBrowserStore()
  browser.setFilterTags([{ field: 'key', op: 'major' }])
  read.mockResolvedValueOnce({ ...saved, incomplete: true })
  const { status, retry } = scope.run(useFileFilterAnalysis)!
  await vi.waitFor(() => expect(status.value).toBe('failed'))
  expect(browser.rows.at(-1)?.path).toBe(track)
  read.mockResolvedValueOnce({ summaries: {}, incomplete: false })
  retry()
  await vi.waitFor(() => expect(status.value).toBe('idle'))
  expect(browser.filterHidesEverything).toBe(true)
  expect(analysisRows.has(id)).toBe(false)
})

it('discards a delayed musical filter lookup across cache cleanup', async () => {
  const browser = useFileBrowserStore()
  browser.setFilterTags([{ field: 'key', op: 'major' }])
  let finish!: (result: FileAnalysisBatch) => void
  read.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  scope.run(useFileFilterAnalysis)
  await clearFileAnalysis(async () => {
    await nextTick()
    browser.invalidateIndexes()
  })
  finish(saved)
  await nextTick()
  expect(analysisRows.size).toBe(0)
  expect(browser.roots).toEqual([root])
  expect(browser.children).toEqual({})
})
