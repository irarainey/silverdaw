import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTracksFromStems,
  createTrackFromStem,
  finishPublishedStems,
  forgetStemJob,
  registerStemJob
} from '@/lib/stems/createStemTracks'
import {
  beginStemSeparation,
  clearStemSeparationState,
  snapshotStemSeparationState,
  type StemSeparationTarget
} from '@/lib/stemSeparationState'
import { trackClipBridgeHandlers } from '@/lib/bridge/handlers/trackClipHandlers'
import { log } from '@/lib/log'
import { reconcileStemPlacements } from '@/lib/stems/stemClipPlacement'
import type { StemPartialPayload, StemReadyPayload } from '@shared/bridge-protocol'

const importAudioIntoLibrary = vi.fn()
vi.mock('@/lib/importAudio', () => ({
  importAudioIntoLibrary: (...args: unknown[]) => importAudioIntoLibrary(...args),
  libraryItemToClipPlacement: (item: { id: string }) => ({ id: item.id })
}))
vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }))
// Undo grouping is exercised in undoGroup.test.ts; here it must just run the body so the
// placement store calls are observable without a live bridge.
vi.mock('@/lib/undo/undoGroup', () => ({
  runInUndoGroup: (_label: string, body: () => unknown) => body()
}))

const addTrack = vi.fn(() => 'track-new')
const setTrackName = vi.fn()
const addClipFromLibrary = vi.fn()
const removeTrack = vi.fn()
const confirmClipAdd = vi.fn()
const setClipWarp = vi.fn()
const setClipReversed = vi.fn()
const setClipBeatOffset = vi.fn()
vi.mock('@/stores/projectStore', () => ({
  useProjectStore: () => ({
    clips: {
      optimistic: { libraryItemId: 'item-1' },
      src: {
        startMs: 4000, libraryItemId: 'src-item', durationMs: 50000, inMs: 0,
        warpEnabled: true, warpMode: 'rhythmic', effectiveTempoRatio: 1.2
      }
    },
    tracks: [{ id: 'track-new', clipIds: [] }],
    confirmClipAdd,
    addTrack,
    removeTrack,
    setClipWarp,
    setClipReversed,
    setClipBeatOffset,
    setTrackName,
    addClipFromLibrary
  })
}))

const beginImportBatch = vi.fn()
const noteImportFinished = vi.fn()
const setItemAnalysis = vi.fn()
const setItemKey = vi.fn()
const sourceLibraryItem = {
  id: 'src-item',
  kind: 'source',
  filePath: 'C:\\music\\Song.mp3',
  mediaId: 'media-1'
}
const byId: Record<string, typeof sourceLibraryItem> = {
  'src-item': sourceLibraryItem
}
const getItem = vi.fn((id: string) =>
  id === 'src-item' ? byId['src-item'] : { id }
)
vi.mock('@/stores/libraryStore', () => ({
  useLibraryStore: () => ({
    beginImportBatch,
    noteImportFinished,
    getItem,
    setItemAnalysis,
    setItemKey,
    byId
  }),
  resolveLibraryItemMediaId: (item: { mediaId?: string } | undefined) => item?.mediaId
}))

const { getProjectMedia } = vi.hoisted(() => ({
  getProjectMedia: vi.fn(async () => ({ artist: 'Artist' }))
}))
vi.mock('@/lib/library/projectMedia', () => ({ getProjectMedia }))

const pushInfo = vi.fn()
const pushError = vi.fn()
vi.mock('@/stores/notificationsStore', () => ({
  useNotificationsStore: () => ({ pushInfo, pushError })
}))

const readAudioFile = vi.fn()

const timelineTarget: StemSeparationTarget = {
  sourceItemId: 'src-item',
  sourceName: 'Song',
  clipId: 'src',
  startMs: 427.045
}

const libraryTarget: StemSeparationTarget = {
  sourceItemId: 'src-item',
  sourceName: 'Song'
}

function payload(): StemReadyPayload {
  return {
    jobId: 'job-1',
    clipId: 'src',
    sourceName: 'Song',
    stems: [
      {
        stem: 'vocals',
        attribution: { recordingId: 'record', fileName: 'original.mp3', stemRole: 'vocals' },
        filePath: 'C:\\stems\\vocals.wav',
        sampleRate: 44100,
        durationMs: 50000,
        channelCount: 2
      },
      {
        stem: 'drums',
        filePath: 'C:\\stems\\drums.wav',
        sampleRate: 44100,
        durationMs: 50000,
        channelCount: 2
      }
    ]
  }
}

function partial(stem: 'vocals' | 'drums'): StemPartialPayload {
  return {
    jobId: 'job-1',
    clipId: 'src',
    sourceName: 'Song',
    stem,
    filePath: `C:\\stems\\${stem}.wav`,
    sampleRate: 44100,
    durationMs: 50000,
    channelCount: 2
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  byId['src-item'] = sourceLibraryItem
  vi.stubGlobal('window', { silverdaw: { readAudioFile } })
  readAudioFile.mockResolvedValue({ filePath: 'x', fileName: 'x.wav', data: new ArrayBuffer(0) })
  importAudioIntoLibrary.mockResolvedValue('item-1')
  addClipFromLibrary.mockImplementation(() => {
    queueMicrotask(() => trackClipBridgeHandlers.CLIP_ADDED({
      trackId: 'track-new', clipId: 'clip-new', libraryItemId: 'item-1', ok: true
    }))
    return 'clip-new'
  })
})

describe('createTracksFromStems (timeline target)', () => {
  beforeEach(() => registerStemJob('job-1', timelineTarget, ['vocals', 'drums']))

  it('falls back to the checked WAV import if the waveform was evicted', async () => {
    const vocal = partial('vocals')
    const waveform = { cachePath: 'C:\\cache\\vocals.peaks', peakCount: 500, peaksPerSecond: 500 }
    const readPeaksCacheFile = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('window', { silverdaw: { readPeaksCacheFile, readAudioFile } })
    await createTrackFromStem({ ...vocal, waveform })
    expect(readPeaksCacheFile).toHaveBeenCalledWith(waveform.cachePath, vocal.filePath)
    expect(readAudioFile).toHaveBeenCalledWith(vocal.filePath)
    expect(addClipFromLibrary).toHaveBeenCalledTimes(1)
  })

  it('creates one named track per stem aligned to the source start', async () => {
    await createTracksFromStems(payload())

    expect(beginImportBatch).toHaveBeenCalledWith(2)
    expect(addTrack).toHaveBeenCalledTimes(2)
    expect(setTrackName).toHaveBeenNthCalledWith(1, 'track-new', 'Vocals — Song')
    expect(setTrackName).toHaveBeenNthCalledWith(2, 'track-new', 'Drums — Song')
    expect(addClipFromLibrary).toHaveBeenCalledWith('track-new', { id: 'item-1' }, 427.045, 'exact')
    expect(pushInfo).toHaveBeenCalledWith('Added 2 stem tracks from Song')
  })

  it('reads partials concurrently but appends tracks in selection order', async () => {
    let finish!: () => void
    readAudioFile.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ filePath: 'v.wav', fileName: 'v.wav', data: new ArrayBuffer(0) })
    }))
    addClipFromLibrary.mockImplementationOnce(() => {
      queueMicrotask(() => trackClipBridgeHandlers.CLIP_ADDED({
        trackId: 'track-new', clipId: 'first', libraryItemId: 'item-1', ok: true
      }))
      return 'first'
    })

    const vocals = createTrackFromStem(partial('vocals'))
    await createTrackFromStem(partial('drums'))
    expect(readAudioFile).toHaveBeenCalledTimes(2)
    expect(addTrack).not.toHaveBeenCalled()
    finish()
    await Promise.all([vocals, createTracksFromStems(payload())])
    expect(setTrackName.mock.calls.map((call) => call[1])).toEqual(['Vocals — Song', 'Drums — Song'])
  })

  it('finishes a published WAV still being read on cancel without reporting unpublished stems as missing', async () => {
    let finish!: () => void
    readAudioFile.mockReturnValueOnce(new Promise((resolve) => {
      finish = () => resolve({ filePath: 'v.wav', fileName: 'v.wav', data: new ArrayBuffer(0) })
    }))
    const partialImport = createTrackFromStem(partial('vocals'))
    const cancelled = finishPublishedStems('job-1')
    expect(importAudioIntoLibrary).not.toHaveBeenCalled()
    finish()
    await Promise.all([partialImport, cancelled])
    expect(importAudioIntoLibrary).toHaveBeenCalledOnce()
    expect(addTrack).toHaveBeenCalledOnce()
    expect(pushError).not.toHaveBeenCalled()
    await createTrackFromStem(partial('drums'))
    expect(readAudioFile).toHaveBeenCalledOnce()
  })

  it('imports each stem as a nested stem item derived from the source', async () => {
    await createTracksFromStems(payload())

    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        kind: 'stem',
        name: 'Vocals — Song',
        attribution: { recordingId: 'record', fileName: 'original.mp3', stemRole: 'vocals' },
        derivedFrom: { sourceItemId: 'src-item', sourceClipId: 'src', inMs: 0, durationMs: 0 },
        generatedAudio: { sampleRate: 44100, durationMs: 50000, channelCount: 2 },
        inheritedMetadata: { artist: 'Artist' }
      })
    )
    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        kind: 'stem',
        name: 'Drums — Song',
        derivedFrom: { sourceItemId: 'src-item', sourceClipId: 'src', inMs: 0, durationMs: 0 },
        generatedAudio: { sampleRate: 44100, durationMs: 50000, channelCount: 2 },
        inheritedMetadata: { artist: 'Artist' }
      })
    )
    expect(getProjectMedia).toHaveBeenCalledTimes(1)
  })

  it('keeps the source media identity if the source is removed before later stems arrive', async () => {
    delete byId['src-item']

    await createTracksFromStems(payload())

    expect(importAudioIntoLibrary).toHaveBeenCalledTimes(2)
    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ inheritedMediaId: 'media-1' })
    )
    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ inheritedMediaId: 'media-1' })
    )
  })

  it('skips a stem whose file cannot be read but still places the others', async () => {
    readAudioFile.mockResolvedValueOnce(null)

    await createTracksFromStems(payload())

    expect(addTrack).toHaveBeenCalledTimes(1)
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).toHaveBeenCalledWith('Added 1 stem track from Song. Could not import: Vocals')
  })

  it('keeps the source clip duration, pinned warp, pitch, reverse and beat phase', async () => {
    const warp = {
      warpEnabled: true, warpMode: 'rhythmic' as const, tempoRatio: 1.25, semitones: -2, cents: 15,
      effectiveDurationMs: 40000, effectiveTempoRatio: 1.25, effectiveWarpActive: true
    }
    registerStemJob('job-1', {
      ...timelineTarget,
      playback: { ...warp, durationMs: 50000, reversed: true, beatOffsetMs: -15.5 }
    }, ['vocals', 'drums'])
    await createTracksFromStems(payload())
    expect(addClipFromLibrary).toHaveBeenCalledWith(
      'track-new', { id: 'item-1', durationMs: 50000 }, 427.045, 'exact'
    )
    expect(setClipWarp).toHaveBeenCalledWith('clip-new', warp)
    expect(setClipReversed).toHaveBeenCalledWith('clip-new', true)
    expect(setClipBeatOffset).toHaveBeenCalledWith('clip-new', -15.5)
  })

  it('cleans up a rejected placement without reimporting the partial', async () => {
    addClipFromLibrary.mockReturnValueOnce(null)
    await createTrackFromStem(partial('vocals'))
    await createTracksFromStems(payload())
    expect(removeTrack).toHaveBeenCalledExactlyOnceWith('track-new')
    expect(importAudioIntoLibrary).toHaveBeenCalledTimes(2)
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).toHaveBeenCalledWith(
      'Added 1 stem track from Song. In the library but not placed on tracks: Vocals'
    )
  })

  it('uses the resolved warp and start when source analysis finishes during separation', async () => {
    registerStemJob('job-1', {
      ...timelineTarget, sourceInMs: 0, playback: { durationMs: 50000, pendingAutoWarp: true }
    }, ['vocals', 'drums'])
    await createTracksFromStems(payload())
    expect(addClipFromLibrary).toHaveBeenCalledWith(
      'track-new', { id: 'item-1', durationMs: 50000 }, 4000, 'exact'
    )
    expect(setClipWarp).toHaveBeenCalledWith('clip-new', expect.objectContaining({
      warpEnabled: true, warpMode: 'rhythmic', effectiveTempoRatio: 1.2
    }))
  })

  it.each([true, false])('reconciles a late placement reply (accepted: %s) without retrying', async (ok) => {
    vi.useFakeTimers()
    try {
      registerStemJob('job-1', timelineTarget, ['vocals'])
      addClipFromLibrary.mockReturnValueOnce('late')
      const ready = createTracksFromStems({ ...payload(), stems: payload().stems.slice(0, 1) })
      await vi.advanceTimersByTimeAsync(15_000)
      await ready
      expect(pushError).not.toHaveBeenCalled()
      expect(pushInfo).toHaveBeenCalledWith(expect.stringContaining('Waiting for the audio engine'))
      expect(removeTrack).not.toHaveBeenCalled()
      const reply = { trackId: 'track-new', clipId: 'late', libraryItemId: 'item-1', ok }
      if (ok) trackClipBridgeHandlers.CLIP_ADDED(reply)
      else trackClipBridgeHandlers.CLIP_ADD_FAILED(reply)
      expect(removeTrack).toHaveBeenCalledTimes(ok ? 0 : 1)
      expect(addTrack).toHaveBeenCalledOnce()
      if (ok) expect(pushInfo).toHaveBeenCalledWith('Added stem track: Vocals — Song')
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for engine acceptance and reports a rejected clip instead of counting it', async () => {
    addClipFromLibrary.mockReturnValueOnce('pending')
    const ready = createTracksFromStems(payload())
    await vi.waitFor(() => expect(addClipFromLibrary).toHaveBeenCalledOnce())
    expect(pushInfo).not.toHaveBeenCalled()
    trackClipBridgeHandlers.CLIP_ADD_FAILED({
      trackId: 'track-new', clipId: 'pending', libraryItemId: 'item-1', ok: false
    })
    await ready
    expect(removeTrack).toHaveBeenCalledExactlyOnceWith('track-new')
    expect(pushError).toHaveBeenCalledWith(expect.stringContaining('not placed on tracks: Vocals'))
  })

  it('does not count a failed track creation or remove an unrelated track', async () => {
    addTrack.mockReturnValueOnce('')
    await createTracksFromStems(payload())
    expect(addClipFromLibrary).toHaveBeenCalledOnce()
    expect(removeTrack).not.toHaveBeenCalled()
    expect(pushError).toHaveBeenCalledWith(expect.stringContaining('not placed on tracks: Vocals'))
  })

  it('reconciles a lost reply against the snapshot rather than the optimistic local clip', async () => {
    vi.useFakeTimers()
    beginStemSeparation('job-1', timelineTarget, ['vocals', 'drums'])
    try {
      addClipFromLibrary.mockReturnValueOnce('optimistic')
      const partialImport = createTrackFromStem(partial('vocals'))
      await vi.advanceTimersByTimeAsync(15_000)
      await partialImport
      expect(snapshotStemSeparationState()?.status.vocals).toBe('unconfirmed')
      reconcileStemPlacements({ filePath: null, name: 'Song', tracks: [] })
      expect(snapshotStemSeparationState()?.status.vocals).toBe('library')
      clearStemSeparationState()
      expect(confirmClipAdd).toHaveBeenCalledWith('track-new', 'optimistic', false, expect.any(String))
      expect(removeTrack).toHaveBeenCalledExactlyOnceWith('track-new')
      await createTracksFromStems(payload())
      expect(pushError).toHaveBeenCalledWith(expect.stringContaining('not placed on tracks: Vocals'))
      expect(importAudioIntoLibrary).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('abandons a pending confirmation without waiting for a disconnected engine', async () => {
    addClipFromLibrary.mockReturnValueOnce('pending')
    const ready = createTracksFromStems(payload())
    await vi.waitFor(() => expect(addClipFromLibrary).toHaveBeenCalledOnce())
    forgetStemJob('job-1')
    await ready
    expect(removeTrack).not.toHaveBeenCalled()
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
  })

  it('reports an error when no stem could be placed', async () => {
    importAudioIntoLibrary.mockResolvedValue(null)

    await createTracksFromStems(payload())

    expect(addTrack).not.toHaveBeenCalled()
    expect(pushError).toHaveBeenCalledWith('Could not create stems from Song. Could not import: Vocals, Drums')
  })

  it('places a stem incrementally and does not duplicate it on STEM_READY', async () => {
    beginStemSeparation('job-1', timelineTarget, ['vocals', 'drums'])
    const importing = createTrackFromStem(partial('vocals'))
    expect(snapshotStemSeparationState()?.status).toEqual({ vocals: 'adding' })
    await importing
    expect(snapshotStemSeparationState()?.status).toEqual({ vocals: 'placed' })
    clearStemSeparationState()

    expect(addTrack).toHaveBeenCalledTimes(1)
    expect(setTrackName).toHaveBeenNthCalledWith(1, 'track-new', 'Vocals — Song')

    await createTracksFromStems(payload())

    // Vocals is not re-created; only the remaining drums stem is added.
    const imports = vi.mocked(log.info).mock.calls.map(([, line]) => line).filter((line) => line.startsWith('import job='))
    expect(imports).toEqual([
      expect.stringMatching(/stem=vocals source=partial .*placement=placed .*count=1 durationMs=/),
      expect.stringMatching(/stem=drums source=ready .*placement=placed .*count=2 durationMs=/)
    ])
    expect(addTrack).toHaveBeenCalledTimes(2)
    expect(setTrackName).toHaveBeenNthCalledWith(2, 'track-new', 'Drums — Song')
    expect(pushInfo).toHaveBeenCalledWith('Added 2 stem tracks from Song')
  })

  it('discards pending reads and drains the entire batch when abandoned', async () => {
    let finishRead: (() => void) | undefined
    readAudioFile.mockReturnValueOnce(new Promise((resolve) => {
      finishRead = () => resolve({ filePath: 'x', fileName: 'x.wav', data: new ArrayBuffer(0) })
    }))
    const ready = createTracksFromStems(payload())
    await vi.waitFor(() => expect(readAudioFile).toHaveBeenCalledTimes(1))
    forgetStemJob('job-1')
    finishRead?.()
    await ready

    expect(readAudioFile).toHaveBeenCalledTimes(1)
    expect(importAudioIntoLibrary).not.toHaveBeenCalled()
    expect(noteImportFinished).toHaveBeenCalledTimes(2)
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
  })

  it('does not place, retry or report an abandoned partial when its import resolves', async () => {
    let finish: ((id: string) => void) | undefined
    importAudioIntoLibrary.mockReturnValueOnce(new Promise<string>((resolve) => { finish = resolve }))
    const first = createTrackFromStem(partial('vocals'))
    await vi.waitFor(() => expect(importAudioIntoLibrary).toHaveBeenCalledOnce())
    const ready = createTracksFromStems(payload())
    forgetStemJob('job-1')
    registerStemJob('job-1', timelineTarget, ['vocals', 'drums'])
    finish?.('stale-item')
    await Promise.all([first, ready])

    expect(importAudioIntoLibrary.mock.calls[0]?.[1].signal.aborted).toBe(true)
    expect(importAudioIntoLibrary).toHaveBeenCalledOnce()
    expect(addTrack).not.toHaveBeenCalled()
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
    await createTrackFromStem(partial('drums'))
    expect(addTrack).not.toHaveBeenCalled()
    await createTracksFromStems({ ...payload(), stems: [payload().stems[1]!] })
    expect(addTrack).toHaveBeenCalledOnce()
    expect(setTrackName).toHaveBeenCalledWith('track-new', 'Drums — Song')
  })

  it('awaits an in-flight partial import before reporting completion', async () => {
    registerStemJob('job-1', timelineTarget, ['vocals'])
    let resolveImport: ((itemId: string) => void) | undefined
    importAudioIntoLibrary.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveImport = resolve
      })
    )
    const vocalsOnly = { ...payload(), stems: [payload().stems[0]!] }

    const partialImport = createTrackFromStem(partial('vocals'))
    await vi.waitFor(() => expect(importAudioIntoLibrary).toHaveBeenCalledTimes(1))
    const readyImport = createTracksFromStems(vocalsOnly)
    await Promise.resolve()

    expect(pushInfo).not.toHaveBeenCalled()
    resolveImport?.('item-1')
    await partialImport
    await readyImport

    expect(importAudioIntoLibrary).toHaveBeenCalledTimes(1)
    expect(pushInfo).toHaveBeenCalledWith('Added 1 stem track from Song')
  })

  it('awaits partial imports before starting missing ready imports', async () => {
    let resolveVocals: ((itemId: string) => void) | undefined
    importAudioIntoLibrary
      .mockReturnValueOnce(
        new Promise<string>((resolve) => {
          resolveVocals = resolve
        })
      )
      .mockResolvedValueOnce('item-2')

    const partialImport = createTrackFromStem(partial('vocals'))
    await vi.waitFor(() => expect(importAudioIntoLibrary).toHaveBeenCalledTimes(1))
    const readyImport = createTracksFromStems(payload())
    await Promise.resolve()

    expect(readAudioFile).toHaveBeenCalledTimes(1)
    resolveVocals?.('item-1')
    await partialImport
    await readyImport

    expect(readAudioFile).toHaveBeenCalledTimes(2)
    expect(importAudioIntoLibrary).toHaveBeenCalledTimes(2)
    expect(pushInfo).toHaveBeenCalledWith('Added 2 stem tracks from Song')
  })

  it('inherits the source beat grid and key onto each stem instead of re-analysing', async () => {
    getItem.mockImplementation((id: string) =>
      id === 'src-item'
        ? {
            id,
            kind: 'source',
            filePath: 'C:\\music\\Song.mp3',
            bpm: 120,
            beats: [0.5, 1.0, 1.5],
            beatAnchorSec: 0.5,
            variableTempo: false,
            lowConfidence: false,
            key: 'A min'
          }
        : { id }
    )

    await createTracksFromStems(payload())

    expect(setItemAnalysis).toHaveBeenNthCalledWith(
      1,
      'item-1',
      120,
      0.5,
      [0.5, 1.0, 1.5],
      false,
      undefined,
      false,
      false
    )
    expect(setItemKey).toHaveBeenCalledWith('item-1', 'A min')
    expect(setItemAnalysis).toHaveBeenCalledTimes(2)
  })

  it('shifts the inherited grid by the source clip trim and records the offset', async () => {
    registerStemJob('job-1', { ...timelineTarget, sourceInMs: 200 }, ['vocals', 'drums'])
    getItem.mockImplementation((id: string) =>
      id === 'src-item'
        ? {
            id,
            kind: 'source',
            filePath: 'C:\\music\\Song.mp3',
            bpm: 120,
            beats: [0.1, 0.5, 1.0, 1.5],
            beatAnchorSec: 0.5,
            variableTempo: false,
            key: 'A min'
          }
        : { id }
    )

    await createTracksFromStems(payload())

    // The stem WAV starts 200 ms into the source, so the grid shifts back by 0.2 s
    // and any beat that lands before the stem's start is dropped (0.1 → -0.1).
    expect(setItemAnalysis).toHaveBeenNthCalledWith(
      1,
      'item-1',
      120,
      0.3,
      [0.3, 0.8, 1.3],
      false,
      undefined,
      false,
      false
    )
    // The window start is recorded on the stem's provenance so the backend can
    // apply the same shift authoritatively.
    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        kind: 'stem',
        name: 'Vocals \u2014 Song',
        derivedFrom: { sourceItemId: 'src-item', sourceClipId: 'src', inMs: 200, durationMs: 0 }
      })
    )
  })

  it('never copies a low-confidence source flag onto the stem (defers to the source)', async () => {
    getItem.mockImplementation((id: string) =>
      id === 'src-item'
        ? {
            id,
            kind: 'source',
            filePath: 'C:\\music\\Song.mp3',
            bpm: 120,
            beats: [0.5, 1.0, 1.5],
            beatAnchorSec: 0.5,
            variableTempo: false,
            lowConfidence: true,
            key: 'A min'
          }
        : { id }
    )

    await createTracksFromStems(payload())

    // A stem has no independent confidence measurement; its lowConfidence stays
    // unset (false) so `libraryItemIsSample` defers to the source via derivedFrom.
    expect(setItemAnalysis).toHaveBeenNthCalledWith(
      1,
      'item-1',
      120,
      0.5,
      [0.5, 1.0, 1.5],
      false,
      undefined,
      false,
      false
    )
  })
})

describe('createTracksFromStems (library target)', () => {
  beforeEach(() => registerStemJob('job-1', libraryTarget, ['vocals', 'drums']))

  it('reports a missing requested file even if ready omits it', async () => {
    await createTracksFromStems({ ...payload(), stems: [payload().stems[0]!] })
    expect(pushInfo).not.toHaveBeenCalled()
    expect(pushError).toHaveBeenCalledWith('Extracted 1 stem from Song to the library. Could not import: Drums')
  })

  it('imports stems to the library without creating timeline tracks', async () => {
    await createTracksFromStems(payload())

    expect(importAudioIntoLibrary).toHaveBeenCalledTimes(2)
    expect(addTrack).not.toHaveBeenCalled()
    expect(addClipFromLibrary).not.toHaveBeenCalled()
    expect(pushInfo).toHaveBeenCalledWith('Extracted 2 stems from Song to the library')
  })

  it('imports each stem without a source clip id', async () => {
    await createTracksFromStems(payload())

    expect(importAudioIntoLibrary).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        kind: 'stem',
        name: 'Vocals — Song',
        derivedFrom: {
          sourceItemId: 'src-item',
          sourceClipId: undefined,
          inMs: 0,
          durationMs: 0
        }
      })
    )
  })
})

describe('unregistered jobs', () => {
  it('ignores results for an unknown job', async () => {
    await createTracksFromStems(payload())
    await createTrackFromStem(partial('vocals'))

    expect(importAudioIntoLibrary).not.toHaveBeenCalled()
    expect(addTrack).not.toHaveBeenCalled()
  })
})
