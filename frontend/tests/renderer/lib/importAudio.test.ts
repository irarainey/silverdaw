import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importAudioIntoLibrary, importAudioIntoTrack, reanalyseLibraryItem } from '@/lib/importAudio'
import { fileAnalysisQueue } from '@/lib/library/fileAnalysis'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'

const mocks = vi.hoisted(() => ({
  importController: new AbortController(),
  decodeAudioToPeaks: vi.fn(),
  detectMusicalKey: vi.fn(),
  probeAudioFile: vi.fn(),
  send: vi.fn(),
  pushError: vi.fn(),
  addItem: vi.fn(() => 'stem-item'),
  setItemAudioDetails: vi.fn(),
  setItemChannelPeaks: vi.fn(),
  setItemMetadata: vi.fn(),
  beginImport: vi.fn(() => 'import-1'),
  beginImportBatch: vi.fn(),
  getItem: vi.fn(),
  finishImport: vi.fn(),
  markImportAnalyzing: vi.fn(),
  noteImportFinished: vi.fn(),
  saveProjectMedia: vi.fn(),
  getProjectMedia: vi.fn(),
  addClipFromLibrary: vi.fn(() => 'clip-1')
}))

vi.mock('@/lib/audioDecode', () => ({
  decodeAudioToPeaks: mocks.decodeAudioToPeaks,
  detectMusicalKey: mocks.detectMusicalKey
}))
vi.mock('@/lib/bridgeService', () => ({
  send: mocks.send,
  probeAudioFile: mocks.probeAudioFile
}))
vi.mock('@/lib/log', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('@/stores/projectStore', () => ({ useProjectStore: vi.fn() }))
vi.mock('@/stores/transportStore', () => ({ useTransportStore: vi.fn() }))
vi.mock('@/stores/notificationsStore', () => ({ useNotificationsStore: () => ({ pushError: mocks.pushError }) }))
vi.mock('@/stores/uiStore', () => ({ useUiStore: vi.fn() }))
vi.mock('@/lib/sampleRatePrompt', () => ({ promptSampleRateMismatch: vi.fn() }))
vi.mock('@/lib/library/projectMedia', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/library/projectMedia')>(),
  saveProjectMedia: mocks.saveProjectMedia,
  getProjectMedia: mocks.getProjectMedia
}))
vi.mock('@/stores/libraryStore', () => ({
  useLibraryStore: () => ({
    importController: mocks.importController,
    items: [],
    imports: [],
    byId: { source: { id: 'source', mediaId: 'media-1' } },
    beginImport: mocks.beginImport,
    beginImportBatch: mocks.beginImportBatch,
    getItem: mocks.getItem,
    finishImport: mocks.finishImport,
    addItem: mocks.addItem,
    setItemAudioDetails: mocks.setItemAudioDetails,
    setItemPeaks: vi.fn(),
    setItemKey: vi.fn(),
    setItemChannelPeaks: mocks.setItemChannelPeaks,
    setItemMetadata: mocks.setItemMetadata,
    markImportAnalyzing: mocks.markImportAnalyzing,
    noteImportFinished: mocks.noteImportFinished
  }),
  libraryItemDisplayName: vi.fn(),
  resolveLibraryItemMediaId: (item: { mediaId?: string } | undefined) => item?.mediaId
}))

describe('importAudioIntoLibrary generated audio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.decodeAudioToPeaks.mockResolvedValue({
      durationMs: 100,
      sampleRate: 48000,
      channelCount: 1,
      peaks: new Float32Array([0, 1]),
      channelPeaks: [new Float32Array([0, 1])],
      peaksPerSecond: 100,
      channels: [new Float32Array([0, 1])]
    })
    vi.stubGlobal('window', {
      silverdaw: {
        readAudioMetadata: vi.fn(),
        writeTempWav: vi.fn()
      }
    })
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'new-media') })
  })

  it('imports cached stem peaks without decoding or copying the entire WAV', async () => {
    const geometry = { sampleRate: 44100, durationMs: 2000, channelCount: 2 }
    const peaks = new Float32Array([-0.5, 0.5])
    const channelPeaks = [peaks, peaks]
    const waveform = { ...geometry, peaks, channelPeaks, peaksPerSecond: 44100 / 88 }
    await importAudioIntoLibrary(
      { filePath: 'C:\\stems\\vocals.wav', fileName: 'vocals.wav', waveform },
      { kind: 'stem', generatedAudio: geometry, inheritedMediaId: 'media-1', inheritedMetadata: null }
    )
    expect(mocks.decodeAudioToPeaks).not.toHaveBeenCalled()
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({ ...geometry, peaks }))
    expect(mocks.setItemChannelPeaks).toHaveBeenCalledWith('stem-item', channelPeaks, waveform.peaksPerSecond)
  })

  it('uses authoritative geometry and skips redundant generated-WAV analysis', async () => {
    const inheritedMetadata = { artist: 'Artist', key: 'A min' }
    const attribution = { recordingId: 'media-1', fileName: 'song.mp3', ratio: 1, startMs: 0, endMs: 50000 }
    const result = await importAudioIntoLibrary(
      {
        filePath: 'C:\\stems\\vocals.wav',
        fileName: 'vocals.wav',
        data: new ArrayBuffer(0)
      },
      {
        kind: 'stem',
        attribution,
        derivedFrom: { sourceItemId: 'source', inMs: 0, durationMs: 0 },
        generatedAudio: { sampleRate: 44100, durationMs: 50000, channelCount: 2 },
        inheritedMetadata
      }
    )

    expect(result).toBe('stem-item')
    expect(window.silverdaw.readAudioMetadata).not.toHaveBeenCalled()
    expect(mocks.probeAudioFile).not.toHaveBeenCalled()
    expect(mocks.detectMusicalKey).not.toHaveBeenCalled()
    expect(window.silverdaw.writeTempWav).not.toHaveBeenCalled()
    expect(mocks.getProjectMedia).not.toHaveBeenCalled()
    expect(mocks.addItem).toHaveBeenCalledWith(
      expect.objectContaining({
        durationMs: 50000,
        sampleRate: 44100,
        channelCount: 2,
        playbackFilePath: 'C:\\stems\\vocals.wav',
        attribution,
        sourceTags: { artist: 'Artist' },
        mediaId: 'media-1'
      })
    )
    expect(mocks.setItemMetadata).toHaveBeenCalledWith('stem-item', inheritedMetadata)
  })

  it('drains a cancelled stem import without adding it to the library after decode', async () => {
    const controller = new AbortController()
    const pending = importAudioIntoLibrary(
      { filePath: 'C:\\stems\\bass.wav', fileName: 'bass.wav', data: new ArrayBuffer(0) },
      {
        kind: 'stem',
        signal: controller.signal,
        generatedAudio: { sampleRate: 44100, durationMs: 2000, channelCount: 2 }
      }
    )
    controller.abort()

    await expect(pending).resolves.toBeNull()
    expect(mocks.saveProjectMedia).not.toHaveBeenCalled()
    expect(mocks.addItem).not.toHaveBeenCalled()
    expect(mocks.finishImport).toHaveBeenCalledWith('import-1', 'cancelled')
    expect(mocks.noteImportFinished).toHaveBeenCalledOnce()
  })

  it('marks a generated WAV as output even when no source media ID survives', async () => {
    const opened = { filePath: 'C:\\channels\\left.wav', fileName: 'left.wav', data: new ArrayBuffer(0) }
    await importAudioIntoLibrary(opened, {
      kind: 'stem', inheritedMediaId: undefined,
      generatedAudio: { sampleRate: 44100, durationMs: 2000, channelCount: 1 }
    })
    expect(mocks.saveProjectMedia).toHaveBeenCalledWith('new-media', opened.filePath, 'output')
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({ durationMs: 2000 }))
  })
})

describe('source audio import and reanalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.importController = new AbortController()
    mocks.decodeAudioToPeaks.mockResolvedValue({
      durationMs: 100,
      sampleRate: 48000,
      channelCount: 1,
      peaks: new Float32Array([0, 1]),
      channelPeaks: [],
      peaksPerSecond: 100,
      channels: [new Float32Array([0, 1])]
    })
    mocks.getItem.mockReturnValue({ id: 'stem-item', filePath: 'C:\\a.wav', fileName: 'a.wav', durationMs: 100 })
    mocks.probeAudioFile.mockResolvedValue({ ok: false })
    vi.mocked(useProjectStore).mockReturnValue({
      addClipFromLibrary: mocks.addClipFromLibrary
    } as unknown as ReturnType<typeof useProjectStore>)
    vi.mocked(useTransportStore).mockReturnValue({ positionMs: 0 } as unknown as ReturnType<
      typeof useTransportStore
    >)
    vi.stubGlobal('window', {
      silverdaw: {
        readAudioFile: vi.fn(async () => ({ filePath: 'C:\\a.wav', data: new ArrayBuffer(8) })),
        openAudioFile: vi.fn(async () => ({
          filePath: 'C:\\a.wav',
          fileName: 'a.wav',
          data: new ArrayBuffer(8)
        })),
        readAudioMetadata: vi.fn(async () => null),
        lookupFileAnalysis: vi.fn(async () => null),
        writeTempWav: vi.fn()
      }
    })
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'new-media') })
  })

  it('uses the playable MP3 duration rather than Web Audio padding on import and reanalysis', async () => {
    const opened = { filePath: 'C:\\song.mp3', fileName: 'song.mp3', data: new ArrayBuffer(8) }
    const durationMs = 3881 / 44100 * 1000
    mocks.probeAudioFile.mockResolvedValue({ ok: true, sampleRate: 44100, channelCount: 1, durationMs })
    await importAudioIntoLibrary(opened)
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({ durationMs, sampleRate: 44100 }))

    mocks.getItem.mockReturnValue({ id: 'source', filePath: opened.filePath, fileName: opened.fileName })
    vi.mocked(window.silverdaw.readAudioFile).mockResolvedValue(opened)
    mocks.send.mockReturnValueOnce(true)
    await reanalyseLibraryItem('source')
    expect(mocks.send).toHaveBeenCalledWith('LIBRARY_REANALYSE', expect.objectContaining({ durationMs }))
    expect(mocks.setItemAudioDetails).toHaveBeenCalledWith('source', durationMs, 44100, 1)
    expect(mocks.pushError).not.toHaveBeenCalled()
  })

  it('keeps the Web Audio duration for a transcoded playback WAV', async () => {
    mocks.probeAudioFile.mockResolvedValue({ ok: true, sampleRate: 44100, channelCount: 1, durationMs: 88 })
    vi.mocked(window.silverdaw.writeTempWav).mockResolvedValue('C:\\playback.wav')
    await importAudioIntoLibrary({ filePath: 'C:\\song.m4a', fileName: 'song.m4a', data: new ArrayBuffer(8) })
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({
      durationMs: 100, playbackFilePath: 'C:\\playback.wav'
    }))
  })

  it('waits for background detection before opening the global undo group', async () => {
    let release!: () => void
    const join = vi.spyOn(fileAnalysisQueue, 'join').mockImplementationOnce(() =>
      new Promise<void>((resolve) => { release = resolve }))
    try {
      const importing = importAudioIntoTrack('track-1')
      await vi.waitFor(() => expect(join).toHaveBeenCalledWith('C:\\a.wav', mocks.importController.signal))
      expect(mocks.send).not.toHaveBeenCalled()
      release()
      await importing
      expect(mocks.send).toHaveBeenCalledWith('EDIT_GROUP_BEGIN', { label: 'Import audio' })
    } finally {
      join.mockRestore()
    }
  })

  it('cancels a waiting import without stopping the folder when the project changes', async () => {
    const path = 'C:\\a.wav'
    fileAnalysisQueue.enqueue([path], 'folder')
    try {
      const importing = importAudioIntoTrack('track-1')
      await vi.waitFor(() => expect(mocks.beginImportBatch).toHaveBeenCalledWith(1))
      mocks.importController.abort()
      await expect(importing).resolves.toBeNull()
      expect(mocks.send).not.toHaveBeenCalled()
      expect(mocks.addItem).not.toHaveBeenCalled()
      expect(fileAnalysisQueue.folderProgress('folder')?.pending).toBe(1)
    } finally {
      fileAnalysisQueue.removeWhere((file) => file === path)
    }
  })

  it('uses the cached key and full grid but still builds playback waveforms', async () => {
    const tempo = { bpm: 121.12345, beatAnchorSec: -0.02, beats: [0.48, 0.98], variableTempo: true }
    vi.mocked(window.silverdaw.lookupFileAnalysis).mockResolvedValue({ stamp: 'x', key: 'C major', tempo })
    const worker = vi.fn()
    vi.stubGlobal('Worker', worker)
    await importAudioIntoTrack('track-1')
    expect(worker).not.toHaveBeenCalled()
    expect(mocks.decodeAudioToPeaks).toHaveBeenCalledWith(expect.any(ArrayBuffer), { includeChannels: false })
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({
      cachedTempo: tempo, key: 'C major', durationMs: 100
    }))
  })

  it('ends reanalysis without changing the item when the bridge is unavailable', async () => {
    mocks.send.mockReturnValueOnce(false)
    await reanalyseLibraryItem('stem-item')
    expect(mocks.send).toHaveBeenCalledWith('LIBRARY_REANALYSE', expect.objectContaining({ itemId: 'stem-item' }))
    expect(mocks.setItemMetadata).not.toHaveBeenCalled()
    expect(mocks.finishImport).toHaveBeenCalledWith('import-1', 'failed')
    expect(mocks.pushError).toHaveBeenCalledOnce()
  })

  // Importing onto a track is one user action but several undoable sends (the
  // library item, then the clip). Without an explicit bracket the backend records
  // one transaction per send, so the user's first Ctrl+Z appears to do nothing.
  it('brackets the whole import in a single undo group', async () => {
    mocks.saveProjectMedia.mockResolvedValueOnce({ title: 'Sidecar title', album: 'Album', genre: ['Soul'] })
    await importAudioIntoTrack('track-1')
    expect(mocks.saveProjectMedia).toHaveBeenCalledWith(expect.any(String), 'C:\\a.wav', 'recording')
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({
      sourceTags: { title: 'Sidecar title', album: 'Album' }
    }))

    const types = mocks.send.mock.calls.map(([type]) => type as string)
    expect(types.at(0)).toBe('EDIT_GROUP_BEGIN')
    expect(types.at(-1)).toBe('EDIT_GROUP_END')
    // Exactly one bracket: a second would be a second undo step.
    expect(types.filter((t) => t === 'EDIT_GROUP_BEGIN')).toHaveLength(1)
    expect(types.filter((t) => t === 'EDIT_GROUP_END')).toHaveLength(1)

    expect(mocks.send).toHaveBeenNthCalledWith(1, 'EDIT_GROUP_BEGIN', { label: 'Import audio' })
    // The clip is placed inside the bracket, not after it closes.
    expect(mocks.addClipFromLibrary).toHaveBeenCalledTimes(1)
  })

  // The group must not be open while a modal file dialog is up, or anything the
  // user does before choosing a file would be folded into this transaction.
  it('opens the group only after the file dialog resolves', async () => {
    await importAudioIntoTrack('track-1')

    expect(window.silverdaw.openAudioFile).toHaveBeenCalledTimes(1)
    const dialogOrder = vi.mocked(window.silverdaw.openAudioFile).mock.invocationCallOrder[0] ?? 0
    const groupOrder = mocks.send.mock.invocationCallOrder[0] ?? 0
    expect(dialogOrder).toBeGreaterThan(0)
    expect(groupOrder).toBeGreaterThan(dialogOrder)
  })

  it('sends no group at all when the dialog is cancelled', async () => {
    vi.mocked(window.silverdaw.openAudioFile).mockResolvedValue(
      null as unknown as Awaited<ReturnType<typeof window.silverdaw.openAudioFile>>
    )

    await importAudioIntoTrack('track-1')

    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.addClipFromLibrary).not.toHaveBeenCalled()
  })
})


