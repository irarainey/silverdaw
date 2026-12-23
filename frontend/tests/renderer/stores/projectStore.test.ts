import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLibraryStore } from '@/stores/libraryStore'
import { DEFAULT_PROJECT_NAME, DEFAULT_TRACK_LENGTH_MS, useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import { resolveSourceBeatGrid } from '@/lib/clip/sourceBeatGrid'
import { libraryBridgeHandlers } from '@/lib/bridge/handlers/libraryHandlers'
import { inheritSourceAnalysis } from '@/lib/library/inheritSourceAnalysis'

const sendMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/bridgeService', () => ({
  send: sendMock
}))

vi.mock('@/lib/log', () => ({
  log: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn()
  }
}))

vi.mock('@/lib/audioDecode', () => ({
  PEAKS_PER_SECOND: 200,
  decodeAudioToPeaks: vi.fn()
}))

let uuidCounter = 0

function stubGlobals(): void {
  uuidCounter = 0
  vi.stubGlobal('crypto', {
    randomUUID: vi.fn(() => `uuid-${++uuidCounter}`)
  })
  vi.stubGlobal('window', {
    silverdaw: {
      readAudioMetadata: vi.fn().mockResolvedValue(null),
      readAudioFile: vi.fn().mockResolvedValue(null)
    }
  })
}

describe('projectStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    sendMock.mockClear()
    stubGlobals()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('includes the live zoom in save and view-state payloads', () => {
    const project = useProjectStore()
    project.currentFilePath = 'C:\\projects\\mix.silverdaw'
    project.viewScrollX = 320
    project.viewPxPerSecond = 250
    sendMock.mockReturnValue(true)

    project.requestSave()
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SAVE', {
      filePath: 'C:\\projects\\mix.silverdaw',
      viewScrollX: 320,
      viewPxPerSecond: 250
    })

    sendMock.mockClear()
    void project.saveViewStateAndWait()
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SAVE_VIEW_STATE', {
      filePath: 'C:\\projects\\mix.silverdaw',
      viewScrollX: 320,
      viewPxPerSecond: 250
    })
  })

  it('releases preference saves when the bridge is disconnected or drops the acknowledgement', async () => {
    const project = useProjectStore()
    project.currentFilePath = 'C:\\projects\\mix.silverdaw'
    sendMock.mockReturnValue(false)
    await expect(project.saveViewStateAndWait()).resolves.toMatchObject({ ok: false, error: expect.stringContaining('connected') })

    sendMock.mockReturnValue(true)
    const missingAck = project.saveViewStateAndWait()
    await vi.runAllTimersAsync()
    await expect(missingAck).resolves.toMatchObject({ ok: false, error: expect.stringContaining('Timed out') })
    const retry = project.saveViewStateAndWait()
    project.notifyViewStateSaveAck(true)
    await expect(retry).resolves.toEqual({ ok: true })
  })

  it('correlates concurrent saves with their own acknowledgements', async () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    const first = project.saveAndWait('C:\\projects\\first.silverdaw', false)
    const firstRequestId = sendMock.mock.calls[0]![1].requestId as string
    const second = project.saveAndWait('C:\\projects\\second.silverdaw', true)
    const secondRequestId = sendMock.mock.calls[1]![1].requestId as string
    const firstResolved = vi.fn()
    const secondResolved = vi.fn()
    void first.then(firstResolved)
    void second.then(secondResolved)

    project.notifySaveAck(firstRequestId, true)
    await expect(first).resolves.toEqual({ ok: true })
    await Promise.resolve()
    expect(firstResolved).toHaveBeenCalledWith({ ok: true })
    expect(secondResolved).not.toHaveBeenCalled()

    project.notifySaveAck(firstRequestId, false, 'stale acknowledgement')
    expect(secondResolved).not.toHaveBeenCalled()
    project.notifySaveAck(secondRequestId, false, 'disk full')
    await expect(second).resolves.toEqual({ ok: false, error: 'disk full' })
  })

  it('matches overlapping autosaves to the same bucket by request, not path', async () => {
    const project = useProjectStore()
    project.projectSessionId = 'open-project'
    sendMock.mockReturnValue(true)
    const path = 'C:\\autosave\\mix.silverdaw'
    const first = project.autosaveAndWait(path)
    const second = project.autosaveAndWait(path)
    const firstId = sendMock.mock.calls[0]![1].requestId
    const secondId = sendMock.mock.calls[1]![1].requestId
    expect(sendMock).toHaveBeenCalledWith('PROJECT_AUTOSAVE', expect.objectContaining({
      projectSessionId: 'open-project', filePath: path, requestId: expect.any(String)
    }))
    expect(secondId).not.toBe(firstId)
    project.notifySaveAck(firstId, true)
    project.notifySaveAck(secondId, false, 'disk full')
    await expect(first).resolves.toEqual({ ok: true })
    await expect(second).resolves.toEqual({ ok: false, error: 'disk full' })
  })

  it('starts from a clean untitled project', () => {
    const project = useProjectStore()

    expect(project.tracks).toEqual([])
    expect(project.clips).toEqual({})
    expect(project.projectName).toBe(DEFAULT_PROJECT_NAME)
    expect(project.isDirty).toBe(false)
    expect(project.durationMs).toBe(0)
    expect(project.barCounterStart).toBe(1)
    expect(project.mixdownStartBar).toBe(1)
  })

  it('sets the bar counter start and notifies the bridge', () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    project.setBarCounterStart(-1)
    expect(project.barCounterStart).toBe(-1)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_BAR_COUNTER_START', { barCounterStart: -1 })

    // Clamps to the [-64, 1] range and rounds.
    sendMock.mockClear()
    project.setBarCounterStart(5)
    expect(project.barCounterStart).toBe(1)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_BAR_COUNTER_START', { barCounterStart: 1 })

    // No-op when unchanged.
    sendMock.mockClear()
    project.setBarCounterStart(1)
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('sets the mixdown start bar independently and notifies the bridge', () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    project.setMixdownStartBar(4)
    expect(project.mixdownStartBar).toBe(4)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_MIXDOWN_START_BAR', { mixdownStartBar: 4 })

    // Changing the bar counter start does not touch the mixdown start bar.
    project.setBarCounterStart(-1)
    expect(project.mixdownStartBar).toBe(4)
  })

  it('defaults the metronome off', () => {
    const project = useProjectStore()
    expect(project.metronomeEnabled).toBe(false)
  })

  it('sets Glue Compressor amount and notifies the bridge', () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    project.setProjectMixGlueAmount(0.65, { gestureId: 'mix-glue-1', gestureEnd: true })
    expect(project.mixGlueAmount).toBe(0.65)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_MIX_GLUE', {
      amount: 0.65,
      gestureId: 'mix-glue-1',
      gestureEnd: true
    })

    project.setProjectMixGlueAmount(4, { localOnly: true })
    expect(project.mixGlueAmount).toBe(1)
  })

  it('toggles the metronome and notifies the bridge, no-op when unchanged', () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    project.setMetronomeEnabled(true)
    expect(project.metronomeEnabled).toBe(true)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_METRONOME', { enabled: true })

    // No-op when the value is unchanged (avoids redundant bridge traffic).
    sendMock.mockClear()
    project.setMetronomeEnabled(true)
    expect(sendMock).not.toHaveBeenCalled()

    project.setMetronomeEnabled(false)
    expect(project.metronomeEnabled).toBe(false)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_METRONOME', { enabled: false })
  })

  it('toggles the clip-editor metronome independently, sending the clip beat grid', () => {
    const project = useProjectStore()
    sendMock.mockReturnValue(true)

    project.setClipEditorMetronomeEnabled(true, 120, 0.25)
    expect(project.clipEditorMetronomeEnabled).toBe(true)
    // Independent of the main metronome.
    expect(project.metronomeEnabled).toBe(false)
    expect(sendMock).toHaveBeenCalledWith('PREVIEW_SET_METRONOME', {
      enabled: true,
      bpm: 120,
      beatAnchorSec: 0.25
    })

    // Re-sending the grid keeps the current enabled state and does not touch the main metronome.
    sendMock.mockClear()
    project.pushClipEditorMetronomeGrid(140, 0.5)
    expect(sendMock).toHaveBeenCalledWith('PREVIEW_SET_METRONOME', {
      enabled: true,
      bpm: 140,
      beatAnchorSec: 0.5
    })
  })

  it('selects the newly added track', () => {
    const project = useProjectStore()

    const trackId = project.addTrack()

    expect(project.selectedTrackId).toBe(trackId)
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_VIEW', { selectedTrackId: trackId })
  })

  it('adds tracks and local clips while notifying the bridge about tracks', () => {
    const project = useProjectStore()

    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-drums',
        filePath: 'C:\\audio\\drums.wav',
        fileName: 'drums.wav',
        durationMs: 2_000,
        sampleRate: 48_000,
        channelCount: 2,
        peaks: new Float32Array([0, 1])
      },
      500
    )

    expect(trackId).toBe('uuid-1')
    expect(clipId).toBe('uuid-2')
    expect(project.tracks).toHaveLength(1)
    expect(project.tracks[0]?.name).toBe('drums')
    expect(project.tracks[0]?.lengthMs).toBe(DEFAULT_TRACK_LENGTH_MS)
    expect(project.clips[clipId ?? '']?.startMs).toBe(500)
    expect(project.durationMs).toBe(DEFAULT_TRACK_LENGTH_MS)
    expect(sendMock).toHaveBeenCalledWith('TRACK_ADD', { trackId, name: 'Track 1', colorIndex: 0 })
  })

  it('extends the project duration to fit a clip longer than the default track length', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()

    // A clip whose end runs past the 5-minute default should grow the track (and
    // therefore the project duration) to the clip's full end.
    const longClipMs = DEFAULT_TRACK_LENGTH_MS + 120_000
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-long',
        filePath: 'C:\\audio\\long.wav',
        fileName: 'long.wav',
        durationMs: longClipMs,
        sampleRate: 48_000,
        channelCount: 2,
        peaks: new Float32Array([0, 1])
      },
      0
    )

    expect(clipId).toBeTruthy()
    expect(project.tracks[0]?.lengthMs).toBe(longClipMs)
    expect(project.durationMs).toBe(longClipMs)
  })

  it('auto-warps variable-tempo music by default and honours the disabled preference', () => {
    const project = useProjectStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    transport.bpm = 120
    // The project tempo is established; auto-warp keys off this, not clip count.
    transport.bpmSeeded = true
    const trackId = project.addTrack()
    const makeClip = (libraryItemId: string, startMs: number): string =>
      project.addClipToTrack(
        trackId,
        {
          libraryItemId,
          filePath: `C:\\audio\\${libraryItemId}.wav`,
          fileName: `${libraryItemId}.wav`,
          durationMs: 4_000,
          sampleRate: 48_000,
          channelCount: 2,
          peaks: new Float32Array()
        },
        startMs
      )!

    makeClip('existing', 0)
    const enabledClipId = makeClip('variable-enabled', 5_000)
    sendMock.mockClear()

    project.applyDropTimeWarp(enabledClipId, {
      kind: 'source',
      bpm: 100,
      variableTempo: true,
      audioType: 'music'
    })

    expect(project.clips[enabledClipId]?.warpEnabled).toBe(true)
    expect(sendMock).toHaveBeenCalledWith(
      'CLIP_SET_WARP',
      expect.objectContaining({ clipId: enabledClipId, warpEnabled: true })
    )

    ui.matchProjectTempoOnDrop = false
    const disabledClipId = makeClip('variable-disabled', 10_000)
    sendMock.mockClear()
    project.applyDropTimeWarp(disabledClipId, {
      kind: 'source',
      bpm: 100,
      variableTempo: true,
      audioType: 'music'
    })

    expect(project.clips[disabledClipId]?.warpEnabled).toBeUndefined()
    expect(sendMock).not.toHaveBeenCalledWith(
      'CLIP_SET_WARP',
      expect.objectContaining({ clipId: disabledClipId, warpEnabled: true })
    )
  })

  it('auto-warps the first clip dropped into a project whose tempo is already settled', () => {
    // Reported: project at 95 BPM reopened with an empty timeline, drum sample at
    // 100.77 dropped on a track, no auto-warp. The gate asked "is another clip on
    // the timeline?" as a stand-in for "is the tempo established?" — a proxy the
    // backend already answers properly with bpmSeeded.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 95
    transport.bpmSeeded = true
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'drum-sample',
        filePath: 'C:\\audio\\drum-sample.wav',
        fileName: 'drum-sample.wav',
        durationMs: 4_536,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )!
    sendMock.mockClear()

    project.applyDropTimeWarp(clipId, {
      kind: 'sample',
      bpm: 100.77,
      audioType: 'music'
    })

    expect(project.clips[clipId]?.warpEnabled).toBe(true)
    expect(sendMock).toHaveBeenCalledWith(
      'CLIP_SET_WARP',
      expect.objectContaining({ clipId, warpEnabled: true })
    )
  })

  it('auto-warps a stem whose reanalysed tempo only just misses the project tempo', () => {
    // Reported: a drum stem reanalysed from 94.05 to 94.0446 BPM was dropped on a
    // new track and left unwarped. The skip was a flat |ratio - 1| < 1e-3 band,
    // which is blind to length — across this three-minute stem that hidden mismatch
    // drifts about 10 ms off the grid.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 94.05
    transport.bpmSeeded = true
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'drum-stem',
        filePath: 'C:\\audio\\drum-stem.wav',
        fileName: 'drum-stem.wav',
        durationMs: 177_397,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )!
    sendMock.mockClear()

    project.applyDropTimeWarp(clipId, {
      kind: 'stem',
      bpm: 94.04458826555116,
      audioType: 'music'
    })

    expect(project.clips[clipId]?.warpEnabled).toBe(true)
  })

  it('leaves a clip unwarped when its tempo already matches the project', () => {
    // The flip side: warp exists to move something. A stem at exactly the project
    // tempo gets no warp — a later tempo change picks it up instead.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 94.05
    transport.bpmSeeded = true
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'matching-stem',
        filePath: 'C:\\audio\\matching-stem.wav',
        fileName: 'matching-stem.wav',
        durationMs: 177_397,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )!
    sendMock.mockClear()

    project.applyDropTimeWarp(clipId, { kind: 'stem', bpm: 94.05, audioType: 'music' })

    expect(project.clips[clipId]?.warpEnabled).toBeUndefined()
  })

  it('still refuses to auto-warp before the project tempo is seeded', () => {
    // The original reason for the gate stands: the first musical clip establishes
    // the tempo, so warping it would target the transient default.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 120
    transport.bpmSeeded = false
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'seeder',
        filePath: 'C:\\audio\\seeder.wav',
        fileName: 'seeder.wav',
        durationMs: 4_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )!
    sendMock.mockClear()

    project.applyDropTimeWarp(clipId, { kind: 'source', bpm: 100, audioType: 'music' })

    expect(project.clips[clipId]?.warpEnabled).toBeUndefined()
  })

  it('retimes an active timeline selection with the clips when the tempo changes', () => {
    // Reported: a range was selected, the project tempo was changed, and the range
    // stayed where it was in milliseconds while the arrangement moved under it. A
    // selection covers bars, not seconds, so halving the tempo doubles both ends.
    const project = useProjectStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    transport.bpm = 120
    ui.setTimelineSelection({ startMs: 4_000, endMs: 8_000 })
    ui.setLoopTimelineSelection(true)
    sendMock.mockClear()

    project.applyProjectBpm(60)

    expect(ui.timelineSelection).toEqual({ startMs: 8_000, endMs: 16_000 })
    // Loop Selection is the user's, not a side effect of retiming.
    expect(ui.loopTimelineSelection).toBe(true)
    // Persisted after the tempo, so the stored view keeps the retimed range.
    const viewCall = sendMock.mock.calls.find(([type]) => type === 'PROJECT_SET_VIEW')
    expect(viewCall?.[1]).toMatchObject({
      timelineSelection: { startMs: 8_000, endMs: 16_000 },
      loopTimelineSelection: true
    })
    expect(sendMock.mock.calls.findIndex(([type]) => type === 'PROJECT_SET_BPM')).toBeLessThan(
      sendMock.mock.calls.findIndex(([type]) => type === 'PROJECT_SET_VIEW')
    )
  })

  it('clears a looping timeline selection when a new project resets the snapshot', () => {
    // Reported: a loop range armed in one project kept wrapping playback after
    // starting a new project, with nothing drawn on the ruler to explain it. The
    // engine owns the wrap, so the two halves have to clear together: this pins
    // the renderer half, and the backend half is covered by the AudioEngine test
    // "A new project disarms the previous project's timeline loop".
    const project = useProjectStore()
    const ui = useUiStore()
    ui.setTimelineSelection({ startMs: 2_448, endMs: 12_244 })
    ui.setLoopTimelineSelection(true)

    // The shape PROJECT_NEW sends: a reset with no selection fields at all.
    project.applyProjectStateSnapshot({
      filePath: null,
      name: 'Untitled',
      reset: true,
      tracks: []
    })

    expect(ui.timelineSelection).toBeNull()
    expect(ui.loopTimelineSelection).toBe(false)
  })

  it('clears markers and the timeline selection when the last track goes', async () => {
    // Reported: markers and an area selection survived removing the last track, and
    // could then be neither seen nor removed — with no tracks the ruler draws no time
    // and the drag handlers stand down — yet they persisted in the file and came back
    // the moment a track was added.
    const { useUiStore } = await import('@/stores/uiStore')
    const project = useProjectStore()
    const ui = useUiStore()

    const first = project.addTrack()
    const second = project.addTrack()
    project.markers = [
      { id: 'm1', positionMs: 1_000 },
      { id: 'm2', positionMs: 2_000 }
    ]
    ui.setTimelineSelection({ startMs: 2_000, endMs: 6_000 })

    // A track remains, so the timeline is still a place a marker can name.
    project.removeTrack(first)
    expect(project.markers).toHaveLength(2)
    expect(ui.timelineSelection).not.toBeNull()

    project.removeTrack(second)
    expect(project.tracks).toHaveLength(0)
    expect(project.markers).toEqual([])
    expect(ui.timelineSelection).toBeNull()
  })

  it('retimes markers and the playhead with the clips when the tempo changes', () => {
    // Reported: markers and the playhead were pinned to their millisecond positions,
    // so a tempo change slid them off the material they marked while everything else
    // moved. Both name a musical place, so halving the tempo doubles them.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 120
    transport.setPosition(4_000)
    project.markers = [
      { id: 'm0', positionMs: 0 },
      { id: 'm1', positionMs: 2_000 },
      { id: 'm2', positionMs: 6_000 }
    ]
    sendMock.mockClear()

    project.applyProjectBpm(60)

    expect(project.markers.map((marker) => marker.positionMs)).toEqual([0, 4_000, 12_000])
    expect(transport.positionMs).toBe(8_000)
    // The backend retimes its own copy on PROJECT_SET_BPM; sending moves would double it.
    expect(sendMock.mock.calls.some(([type]) => type === 'PROJECT_MARKER_MOVE')).toBe(false)
  })

  it('retimes track automation with the clips when the tempo changes', () => {
    // Reported: a tempo change moved the clips but left track automation at its
    // millisecond positions, so a curve written for the drop ended up shaping
    // whatever now sits at that instant.
    const project = useProjectStore()
    const transport = useTransportStore()
    transport.bpm = 120
    const trackId = project.addTrack()
    project.setTrackAutomation(trackId, 'filter', [
      { timeMs: 0, value: 0.2 },
      { timeMs: 2_000, value: 0.6 },
      { timeMs: 6_000, value: 1 }
    ])
    sendMock.mockClear()

    project.applyProjectBpm(60)

    const lane = project.tracks.find((t) => t.id === trackId)?.automation?.filter
    expect(lane?.map((p) => p.timeMs)).toEqual([0, 4_000, 12_000])
    // The shape is a function of the musical position, not of the tempo.
    expect(lane?.map((p) => p.value)).toEqual([0.2, 0.6, 1])
    // The backend retimes its own copy on PROJECT_SET_BPM; sending would double it.
    expect(sendMock.mock.calls.some(([type]) => type === 'TRACK_SET_AUTOMATION')).toBe(false)
  })

  it('retimes a clip volume shape onto the clip footprint the tempo change gives it', () => {
    // Reported: a clip's volume shape did not keep its relative position across a
    // tempo change, so it changed the volume at the wrong point in the clip. The
    // scale is the clip's own footprint change, not the global tempo scale — a
    // pinned ratio and an unwarped clip do not re-stretch at all.
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    transport.bpm = 120
    ui.matchProjectTempoOnDrop = false

    const itemId = library.addItem({
      filePath: 'C:\\loop.wav',
      fileName: 'loop.wav',
      durationMs: 8_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    library.byId[itemId]!.bpm = 120

    const trackId = project.addTrack()
    const add = (startMs: number): string =>
      project.addClipToTrack(
        trackId,
        {
          libraryItemId: itemId,
          filePath: 'C:\\loop.wav',
          fileName: 'loop.wav',
          durationMs: 8_000,
          sampleRate: 44_100,
          channelCount: 2,
          peaks: new Float32Array()
        },
        startMs
      ) ?? ''

    // A fade written across the second half of each clip.
    const shape = [
      { timeMs: 0, gain: 1 },
      { timeMs: 4_000, gain: 1 },
      { timeMs: 8_000, gain: 0 }
    ]
    const following = add(0)
    const pinned = add(20_000)
    const dry = add(40_000)
    project.setClipWarp(following, { warpEnabled: true })
    project.setClipWarp(pinned, { warpEnabled: true, tempoRatio: 1.5 })
    for (const id of [following, pinned, dry]) project.setClipEnvelope(id, shape)
    sendMock.mockClear()

    project.applyProjectBpm(60)

    // Halving the tempo doubles a following clip's footprint, so the fade still
    // starts at its midpoint and still ends at the end of the clip.
    expect(project.clips[following]?.envelopePoints?.map((p) => p.timeMs)).toEqual([
      0, 8_000, 16_000
    ])
    expect(project.clips[following]?.envelopePoints?.map((p) => p.gain)).toEqual([1, 1, 0])
    // Neither of these changed length, so their shapes must not move.
    expect(project.clips[pinned]?.envelopePoints?.map((p) => p.timeMs)).toEqual([0, 4_000, 8_000])
    expect(project.clips[dry]?.envelopePoints?.map((p) => p.timeMs)).toEqual([0, 4_000, 8_000])
    // The backend retimes its own copy on PROJECT_SET_BPM; sending would double it.
    expect(sendMock.mock.calls.some(([type]) => type === 'CLIP_SET_ENVELOPE')).toBe(false)
  })

  it('leaves the timeline selection alone when the tempo is unchanged', () => {    const project = useProjectStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    transport.bpm = 120
    ui.setTimelineSelection({ startMs: 4_000, endMs: 8_000 })
    sendMock.mockClear()

    project.applyProjectBpm(120)

    expect(ui.timelineSelection).toEqual({ startMs: 4_000, endMs: 8_000 })
    expect(sendMock.mock.calls.some(([type]) => type === 'PROJECT_SET_VIEW')).toBe(false)
  })

  it('changes tempo without a selection persisting an empty view', () => {
    const project = useProjectStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    transport.bpm = 120
    sendMock.mockClear()

    project.applyProjectBpm(90)

    expect(ui.timelineSelection).toBeNull()
    expect(sendMock.mock.calls.some(([type]) => type === 'PROJECT_SET_VIEW')).toBe(false)
  })

  it('alignClipToBarGrid moves a matching-tempo clip the least distance so its beat grid lands on a beat line', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    transport.bpm = 120 // matches the clip; 500 ms/beat (4/4)

    const itemId = library.addItem({
      filePath: 'C:\\align.wav',
      fileName: 'align.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    // Grid: anchor 125 ms → first in-window beat at 125 ms, spaced 500 ms.
    const item = library.byId[itemId]!
    item.bpm = 120
    item.beatAnchorSec = 0.125
    item.beats = [0.125, 0.625, 1.125, 1.625]

    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\align.wav',
        fileName: 'align.wav',
        durationMs: 10_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )

    // First grid beat at 125 ms; nearest beat line is 0 but that needs start −125,
    // so it bumps one beat → beat on the 500 ms line, clip start 375 ms (a far smaller
    // move than snapping to the 2000 ms bar).
    project.alignClipToBarGrid(clipId ?? '')
    expect(project.clips[clipId ?? '']?.startMs).toBe(375)
  })

  it('alignClipToBarGrid leaves a clip put and reports blocked when the beat target overlaps a neighbour', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 120 // 500 ms/beat (4/4)

    const itemId = library.addItem({
      filePath: 'C:\\align2.wav',
      fileName: 'align2.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const item = library.byId[itemId]!
    item.bpm = 120
    item.beatAnchorSec = 0.125
    item.beats = [0.125, 0.625, 1.125, 1.625]

    const trackId = project.addTrack()
    // Main clip at 0, 1000 ms long — its beat target is 375 ms (375–1375 ms).
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\align2.wav',
        fileName: 'align2.wav',
        durationMs: 1000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )
    // Neighbour occupying 1100–1400 ms, inside the 375–1375 ms target footprint.
    project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\align2.wav',
        fileName: 'align2.wav',
        durationMs: 300,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      1100
    )

    expect(project.alignClipToBarGrid(clipId ?? '')).toBe('blocked')
    expect(project.clips[clipId ?? '']?.startMs).toBe(0) // left where it was
  })

  /** Build a clip on a fresh track over a source with a 120 BPM grid (500 ms beats)
   *  anchored 125 ms in, and return its id. */
  function addGriddedClip(
    fileName: string,
    sourceDurationMs: number,
    startMs: number,
    anchorSec = 0.125
  ): string {
    const project = useProjectStore()
    const library = useLibraryStore()
    const filePath = `C:\\${fileName}`
    const itemId = library.addItem({
      filePath,
      fileName,
      durationMs: sourceDurationMs,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const item = library.byId[itemId]!
    item.bpm = 120
    item.beatAnchorSec = anchorSec
    item.beats = [anchorSec, anchorSec + 0.5]
    const trackId = project.addTrack()
    return (
      project.addClipToTrack(
        trackId,
        {
          libraryItemId: itemId,
          filePath,
          fileName,
          durationMs: sourceDurationMs,
          sampleRate: 44_100,
          channelCount: 2,
          peaks: new Float32Array()
        },
        startMs
      ) ?? ''
    )
  }

  it('slideClipAudioWithGrid moves the audio by the grid shift and holds the clip still', () => {
    const project = useProjectStore()
    useTransportStore().bpm = 120

    const clipId = addGriddedClip('slide1.wav', 10_000, 0)

    // The user dragged the markers 15 ms later in the audio, so the audio is cut in
    // 15 ms later to meet them: every marker keeps the timeline position it had.
    expect(project.slideClipAudioWithGrid(clipId, 15)).toBe('moved')
    expect(project.clips[clipId]?.inMs).toBeCloseTo(15, 6)
    expect(project.clips[clipId]?.startMs).toBe(0)
    expect(project.clips[clipId]?.durationMs).toBe(10_000)
  })

  it('slideClipAudioWithGrid leaves a clip placed off the beat exactly where it is', () => {
    const project = useProjectStore()
    useTransportStore().bpm = 120

    // Deliberately placed an eighth of a beat off the bar line — an offbeat hit the user
    // arranged by hand, and the whole point of the sub-beat snap grid.
    const clipId = addGriddedClip('slide2.wav', 10_000, 187.5)

    expect(project.slideClipAudioWithGrid(clipId, 15)).toBe('moved')
    // Only the 15 ms it was asked for. Rounding the clip's first beat to the nearest
    // PROJECT beat, as this used to, would have dragged the audio 187.5 ms to the bar
    // line and thrown away the placement the user built.
    expect(project.clips[clipId]?.inMs).toBeCloseTo(15, 6)
    expect(project.clips[clipId]?.startMs).toBe(187.5)
  })

  it('slideClipAudioWithGrid ignores a whole-beat regrid', () => {
    const project = useProjectStore()
    useTransportStore().bpm = 120

    const clipId = addGriddedClip('slide3.wav', 10_000, 0)

    // A half-beat flip applied twice, an octave fix, or any move that lands the grid back
    // on its own lines: the markers are already where they were, so nothing should move.
    expect(project.slideClipAudioWithGrid(clipId, 500)).toBe('skip')
    expect(project.clips[clipId]?.inMs).toBe(0)
  })

  it('slideClipAudioWithGrid cuts in before the file when the grid moved backwards', () => {
    const project = useProjectStore()
    useTransportStore().bpm = 120

    const clipId = addGriddedClip('slide4.wav', 10_000, 0)

    expect(project.slideClipAudioWithGrid(clipId, -15)).toBe('moved')
    // A negative in-point: the clip holds its place and its first 15 ms is silence.
    expect(project.clips[clipId]?.inMs).toBeCloseTo(-15, 6)
    expect(project.clips[clipId]?.startMs).toBe(0)
    expect(project.clips[clipId]?.durationMs).toBe(10_000)
  })

  it('slideClipAudioWithGrid overhangs the end of the source rather than refusing', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 120

    // The back half of the file, ending exactly on its last sample — a very common cut,
    // so any later cut-in overhangs the tail.
    const clipId = addGriddedClip('slide5.wav', 1_000, 0)
    project.trimClip(clipId, 0, 500, 500)

    expect(project.slideClipAudioWithGrid(clipId, 15)).toBe('moved')
    expect(project.clips[clipId]?.inMs).toBeCloseTo(515, 6)
    expect(project.clips[clipId]?.startMs).toBe(0)
    expect(project.clips[clipId]?.durationMs).toBe(500)
    const item = library.items.find((i) => i.fileName === 'slide5.wav')!
    expect(
      (project.clips[clipId]?.inMs ?? 0) + (project.clips[clipId]?.durationMs ?? 0)
    ).toBeGreaterThan(item.durationMs)
  })

  it('pasteClipAtPlayhead anchors the clip beat at the playhead, so a paste then a drag agree', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    transport.bpm = 120

    const itemId = library.addItem({
      filePath: 'C:\\pasteanchor.wav',
      fileName: 'pasteanchor.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const item = library.byId[itemId]!
    item.bpm = 120
    item.beatAnchorSec = 0.125
    item.beats = [0.125, 0.625, 1.125, 1.625]

    const trackId = project.addTrack()
    const clipId =
      project.addClipToTrack(
        trackId,
        {
          libraryItemId: itemId,
          filePath: 'C:\\pasteanchor.wav',
          fileName: 'pasteanchor.wav',
          durationMs: 1_000,
          sampleRate: 44_100,
          channelCount: 2,
          peaks: new Float32Array()
        },
        0
      ) ?? ''
    project.selectClip(clipId)
    expect(project.copySelectedClip()).toBe(true)

    // The clip's first beat sits 125 ms in, so pasting at 4000 ms must start the clip at
    // 3875 ms to put that beat ON the playhead — which is where dragging it would land it.
    project.selectedTrackId = trackId
    const pastedId = project.pasteClipAtPlayhead(4_000) ?? ''
    expect(project.clips[pastedId]?.startMs).toBeCloseTo(3_875, 6)
  })

  it('alignClipToBarGrid does nothing when the clip tempo differs from the project tempo', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 100 // clip is 120 → beats spaced differently from grid

    const itemId = library.addItem({
      filePath: 'C:\\mismatch.wav',
      fileName: 'mismatch.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const item = library.byId[itemId]!
    item.bpm = 120
    item.beatAnchorSec = 0.125
    item.beats = [0.125, 0.625, 1.125]

    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\mismatch.wav',
        fileName: 'mismatch.wav',
        durationMs: 10_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      333
    )

    project.alignClipToBarGrid(clipId ?? '')
    expect(project.clips[clipId ?? '']?.startMs).toBe(333)
  })

  it('alignClipToBarGrid leaves a clip without a beat grid (simple sample) untouched', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 120

    const itemId = library.addItem({
      filePath: 'C:\\sample.wav',
      fileName: 'sample.wav',
      durationMs: 4_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    // No bpm/beats set → no beat grid.
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\sample.wav',
        fileName: 'sample.wav',
        durationMs: 4_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      137
    )

    project.alignClipToBarGrid(clipId ?? '')
    expect(project.clips[clipId ?? '']?.startMs).toBe(137)
  })

  it('aligns a clip once the project tempo is seeded to match (deferred to PROJECT_BPM_APPLIED)', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    transport.bpm = 100 // stale pre-seed tempo; the clip is 120

    const itemId = library.addItem({
      filePath: 'C:\\seed.wav',
      fileName: 'seed.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: itemId,
        filePath: 'C:\\seed.wav',
        fileName: 'seed.wav',
        durationMs: 10_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )

    // Analysis arrives while the project is still at the stale 100 bpm: the clip's
    // 120-bpm beats don't match the grid, so the immediate align is a no-op.
    library.setItemAnalysis(itemId, 120, 0.125, [0.125, 0.625, 1.125, 1.625], false)
    expect(project.clips[clipId ?? '']?.startMs).toBe(0)

    // The first-clip seed sets the project tempo to the clip's; the bpm handler
    // then flushes the pending alignment and the clip snaps to the nearest beat.
    transport.setBpm(120)
    library.flushGridAlignAfterBpm()
    expect(project.clips[clipId ?? '']?.startMs).toBe(375)
  })

  it('leaves a clip already at the new tempo unwarped when the project tempo changes', async () => {
    // Reported: editing the project BPM turned warp on for a clip whose own tempo
    // already matched it. Auto-warp asked "does this clip have a tempo?" rather than
    // "would warping it change anything?", so a matching clip got the WARP badge and a
    // stretch ratio for a warp that does nothing.
    const { useUiStore } = await import('@/stores/uiStore')
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    const ui = useUiStore()
    ui.matchProjectTempoOnDrop = true
    transport.bpm = 98.8

    const matchingId = library.addItem({
      filePath: 'C:\\matching.wav',
      fileName: 'matching.wav',
      durationMs: 30_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    const differingId = library.addItem({
      filePath: 'C:\\differing.wav',
      fileName: 'differing.wav',
      durationMs: 30_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array()
    })
    library.setItemAnalysis(matchingId, 102.76, 0, [], false)
    library.setItemAnalysis(differingId, 120, 0, [], false)

    const trackId = project.addTrack()
    const addClip = (libraryItemId: string, startMs: number): string =>
      project.addClipToTrack(
        trackId,
        {
          libraryItemId,
          filePath: `C:\\${libraryItemId}.wav`,
          fileName: `${libraryItemId}.wav`,
          durationMs: 30_000,
          sampleRate: 44_100,
          channelCount: 2,
          peaks: new Float32Array()
        },
        startMs
      )!

    const matchingClipId = addClip(matchingId, 0)
    const differingClipId = addClip(differingId, 60_000)
    project.clips[matchingClipId]!.warpEnabled = false
    project.clips[differingClipId]!.warpEnabled = false

    // The project moves onto the matching clip's own tempo.
    project.applyProjectBpm(102.76)

    expect(project.clips[matchingClipId]?.warpEnabled).toBe(false)
    // A clip that genuinely differs still gets warped onto the new tempo.
    expect(project.clips[differingClipId]?.warpEnabled).toBe(true)
  })

  it('requests the timeline reveal the newly added track', async () => {
    const { useUiStore } = await import('@/stores/uiStore')
    const project = useProjectStore()
    const ui = useUiStore()

    expect(ui.timelineRevealTrackRequest).toBeNull()
    const trackId = project.addTrack()
    expect(ui.timelineRevealTrackRequest).toEqual({
      trackId,
      align: 'nearest',
      id: expect.any(Number)
    })

    // A second add issues a fresh one-shot request (new id) for the new row.
    const firstId = ui.timelineRevealTrackRequest!.id
    const secondTrackId = project.addTrack()
    expect(ui.timelineRevealTrackRequest!.trackId).toBe(secondTrackId)
    expect(ui.timelineRevealTrackRequest!.id).not.toBe(firstId)
  })

  it('clamps same-track clip moves to the nearest non-overlapping slot', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    const firstClipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-a',
        filePath: 'C:\\audio\\a.wav',
        fileName: 'a.wav',
        durationMs: 1_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )
    const secondClipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-b',
        filePath: 'C:\\audio\\b.wav',
        fileName: 'b.wav',
        durationMs: 500,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      2_000
    )
    sendMock.mockClear()

    project.moveClip(secondClipId ?? '', 250)

    expect(project.clips[firstClipId ?? '']?.startMs).toBe(0)
    expect(project.clips[secondClipId ?? '']?.startMs).toBe(1_000)
    expect(sendMock).toHaveBeenCalledWith('CLIP_MOVE', {
      clipId: secondClipId,
      positionMs: 1_000
    })
  })

  it('keeps a trimmed project length when a track is added afterwards', () => {
    const project = useProjectStore()
    project.addTrack()
    project.setProjectLengthMs(268_000)
    expect(project.durationMs).toBe(268_000)

    // Regression: a new track used to be created at the 5-minute default, which
    // stretched a trimmed project back out (Add Track, stem separation, split).
    project.addTrack()

    expect(project.tracks[1]?.lengthMs).toBe(268_000)
    expect(project.durationMs).toBe(268_000)
  })

  it('still extends a trimmed project to fit a longer clip', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    project.setProjectLengthMs(268_000)

    const longClipMs = 290_000
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-longer',
        filePath: 'C:\\audio\\longer.wav',
        fileName: 'longer.wav',
        durationMs: longClipMs,
        sampleRate: 48_000,
        channelCount: 2,
        peaks: new Float32Array([0, 1])
      },
      0
    )

    expect(clipId).toBeTruthy()
    expect(project.durationMs).toBe(longClipMs)
    // And a track added after that inherits the grown length, not the 5-min default.
    project.addTrack()
    expect(project.durationMs).toBe(longClipMs)
  })

  it('does not shorten project length below the longest clip end', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'lib-long',
        filePath: 'C:\\audio\\long.wav',
        fileName: 'long.wav',
        durationMs: 2_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      8_000
    )

    expect(clipId).toBeTruthy()
    expect(project.longestClipEndMs).toBe(10_000)

    project.setProjectLengthMs(5_000)

    expect(project.durationMs).toBe(10_000)
    expect(project.tracks[0]?.lengthMs).toBe(10_000)
  })

  it('pastes to the selected track at the playhead even when copied from another track', () => {
    const project = useProjectStore()
    const sourceTrackId = project.addTrack()
    const targetTrackId = project.addTrack()
    const sourceClipId = project.addClipToTrack(
      sourceTrackId,
      {
        libraryItemId: 'lib-copy',
        filePath: 'C:\\audio\\copy.wav',
        fileName: 'copy.wav',
        durationMs: 1_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )
    const blockerId = project.addClipToTrack(
      sourceTrackId,
      {
        libraryItemId: 'lib-blocker',
        filePath: 'C:\\audio\\blocker.wav',
        fileName: 'blocker.wav',
        durationMs: 2_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      1_000
    )
    expect(sourceClipId).toBeTruthy()
    expect(blockerId).toBeTruthy()
    project.selectClip(sourceClipId)
    project.selectTrack(sourceTrackId)
    expect(project.copySelectedClip()).toBe(true)
    sendMock.mockClear()

    project.selectTrack(targetTrackId)
    const pastedId = project.pasteClipAtPlayhead(5_000)

    expect(pastedId).toBeTruthy()
    expect(project.clips[pastedId ?? '']?.trackId).toBe(targetTrackId)
    expect(project.clips[pastedId ?? '']?.startMs).toBe(5_000)
    expect(sendMock).toHaveBeenCalledWith(
      'CLIP_ADD',
      expect.objectContaining({
        trackId: targetTrackId,
        clipId: pastedId,
        positionMs: 5_000
      })
    )
  })

  it('skips waveform generation when a pasted stereo clip inherits every peak lane', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const sourceTrackId = project.addTrack()
    const targetTrackId = project.addTrack()
    const summary = new Float32Array([-0.5, 0.5])
    library.addItem({
      id: 'lib-copy',
      kind: 'source',
      filePath: 'C:\\audio\\copy.wav',
      fileName: 'copy.wav',
      durationMs: 1_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: summary,
      peaksPerSecond: 500,
      fromSnapshot: true
    })
    library.setItemChannelPeaks(
      'lib-copy',
      [new Float32Array([-0.6, 0.6]), new Float32Array([-0.4, 0.4])],
      500
    )
    const sourceClipId = project.addClipToTrack(
      sourceTrackId,
      {
        libraryItemId: 'lib-copy',
        filePath: 'C:\\audio\\copy.wav',
        fileName: 'copy.wav',
        durationMs: 1_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: summary,
        peaksPerSecond: 500
      },
      0
    )
    project.selectClip(sourceClipId)
    expect(project.copySelectedClip()).toBe(true)
    project.selectTrack(targetTrackId)
    sendMock.mockClear()

    const pastedId = project.pasteClipAtPlayhead(2_000)

    expect(pastedId).toBeTruthy()
    expect(sendMock).toHaveBeenCalledWith(
      'CLIP_ADD',
      expect.objectContaining({ clipId: pastedId, requestWaveform: false })
    )
  })

  it('requests waveform generation when paste has no live peak source', () => {
    const project = useProjectStore()
    const sourceTrackId = project.addTrack()
    const targetTrackId = project.addTrack()
    const sourceClipId = project.addClipToTrack(
      sourceTrackId,
      {
        libraryItemId: 'lib-copy',
        filePath: 'C:\\audio\\copy.wav',
        fileName: 'copy.wav',
        durationMs: 1_000,
        sampleRate: 44_100,
        channelCount: 1,
        peaks: new Float32Array([-0.5, 0.5]),
        peaksPerSecond: 500
      },
      0
    )
    project.selectClip(sourceClipId)
    expect(project.copySelectedClip()).toBe(true)
    project.removeClip(sourceClipId ?? '')
    project.selectTrack(targetTrackId)
    sendMock.mockClear()

    const pastedId = project.pasteClipAtPlayhead(2_000)
    const clipAdd = sendMock.mock.calls.find(([type]) => type === 'CLIP_ADD')

    expect(pastedId).toBeTruthy()
    expect(clipAdd?.[1]).not.toHaveProperty('requestWaveform')
  })

  it('does not split linked library-clip timeline instances', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const trackId = project.addTrack()
    library.addItem({
      id: 'source',
      kind: 'source',
      filePath: 'C:\\audio\\loop.wav',
      fileName: 'loop.wav',
      durationMs: 4_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array(),
      fromSnapshot: true
    })
    library.addItem({
      id: 'saved',
      kind: 'clip',
      filePath: 'C:\\audio\\loop.wav',
      fileName: 'loop.wav',
      durationMs: 2_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array(),
      derivedFrom: {
        sourceItemId: 'source',
        sourceClipId: 'c1',
        inMs: 0,
        durationMs: 2_000
      },
      fromSnapshot: true
    })
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'saved',
        filePath: 'C:\\audio\\loop.wav',
        fileName: 'Loop saved',
        durationMs: 2_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array()
      },
      0
    )
    sendMock.mockClear()

    const splitId = project.splitClipAt(clipId ?? '', 1_000)

    expect(splitId).toBeNull()
    expect(project.tracks[0]?.clipIds).toEqual([clipId])
    expect(sendMock).not.toHaveBeenCalledWith('CLIP_TRIM', expect.anything())
    expect(sendMock).not.toHaveBeenCalledWith('CLIP_ADD', expect.anything())
  })

  it('gives a split right-half its own effective duration, not the trimmed left half\'s', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const trackId = project.addTrack()
    library.addItem({
      id: 'src',
      kind: 'source',
      filePath: 'C:\\audio\\song.wav',
      fileName: 'song.wav',
      durationMs: 10_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array(),
      fromSnapshot: true
    })
    const clipId = project.addClipToTrack(
      trackId,
      {
        libraryItemId: 'src',
        filePath: 'C:\\audio\\song.wav',
        fileName: 'song.wav',
        durationMs: 10_000,
        inMs: 0,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array(),
        peaksPerSecond: 200
      },
      0
    )
    sendMock.mockClear()

    const rightId = project.splitClipAt(clipId ?? '', 2_000)

    expect(rightId).not.toBeNull()
    const left = project.clips[clipId ?? '']
    const right = project.clips[rightId ?? '']
    // Left keeps 0..2000ms; right covers the remaining 8000ms of source.
    expect(left?.durationMs).toBeCloseTo(2_000)
    expect(right?.durationMs).toBeCloseTo(8_000)
    // trimClip() mutates the source clip's effectiveDurationMs in place to the
    // left-half value; the right half must size to its own footprint (non-warped
    // ratio 1 => equals durationMs), never inherit the left half's.
    expect(right?.effectiveDurationMs).toBeCloseTo(8_000)
    expect(right?.effectiveDurationMs).not.toBe(left?.effectiveDurationMs)
    // The right half also carries the source peak-bucket rate for correct rendering.
    expect(right?.peaksPerSecond).toBe(200)
  })

  it('applies reset snapshots across project, library, transport, and bridge requests', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const transport = useTransportStore()
    const staleTrackId = project.addTrack()
    project.addClipToTrack(
      staleTrackId,
      {
        libraryItemId: 'lib-stale',
        filePath: 'C:\\audio\\stale.wav',
        fileName: 'stale.wav',
        durationMs: 1_000,
        sampleRate: 44_100,
        channelCount: 2,
        peaks: new Float32Array([0, 1])
      },
      0
    )
    library.addItem({
      id: 'l-old',
      filePath: 'C:\\audio\\stale.wav',
      fileName: 'stale.wav',
      durationMs: 1_000,
      sampleRate: 44_100,
      channelCount: 2,
      peaks: new Float32Array(),
      fromSnapshot: true
    })
    sendMock.mockClear()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\mix.silverdaw',
      name: 'Reloaded Mix',
      reset: true,
      viewPxPerSecond: 150,
      viewScrollX: 320,
      playheadMs: 2_500,
      bpm: 124.5,
      projectLengthMs: 180_000,
      markers: [
        { id: 'm2', positionMs: 4_000 },
        { id: 'm1', positionMs: 1_000 }
      ],
      library: [
        {
          id: 'l7',
          filePath: 'C:\\audio\\loop.wav',
          kind: 'source',
          fileName: 'loop.wav',
          durationMs: 4_000,
          sampleRate: 48_000,
          channelCount: 2,
          key: 'C minor',
          bpm: 124.5,
          beats: [0.25, 0.75],
          beatAnchorSec: 0.25,
          playbackFilePath: 'C:\\cache\\loop.wav',
          variableTempo: true
        },
        {
          id: 'l8',
          filePath: 'C:\\audio\\loop.wav',
          kind: 'clip',
          name: 'Loop chop',
          fileName: 'loop.wav',
          durationMs: 1_000,
          sourceItemId: 'l7',
          sourceClipId: 'c1',
          sourceInMs: 500,
          sourceDurationMs: 1_000
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'Drums',
          gain: 0.75,
          clips: [
            {
              id: 'c1',
              libraryItemId: 'l7',
              offsetMs: 1_000,
              inMs: 250,
              durationMs: 2_000,
              colorIndex: 3,
              unresolved: false
            }
          ]
        }
      ]
    })

    expect(project.currentFilePath).toBe('C:\\projects\\mix.silverdaw')
    expect(project.projectName).toBe('Reloaded Mix')
    expect(project.isDirty).toBe(false)
    expect(project.viewPxPerSecond).toBe(150)
    expect(project.viewScrollX).toBe(320)
    expect(transport.bpm).toBe(124.5)
    expect(transport.positionMs).toBe(2_500)
    expect(project.markers.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(project.tracks).toHaveLength(1)
    expect(project.tracks[0]).toMatchObject({
      id: 't1',
      name: 'Drums',
      volume: 0.75,
      lengthMs: 180_000
    })
    expect(project.clips.c1).toMatchObject({
      id: 'c1',
      trackId: 't1',
      libraryItemId: 'l7',
      filePath: 'C:\\audio\\loop.wav',
      startMs: 1_000,
      inMs: 250,
      durationMs: 2_000,
      unresolved: false,
      colorIndex: 3
    })
    expect(library.items).toHaveLength(2)
    expect(library.items[0]).toMatchObject({
      id: 'l7',
      kind: 'source',
      filePath: 'C:\\audio\\loop.wav',
      bpm: 124.5,
      beatAnchorSec: 0.25,
      beats: [0.25, 0.75],
      variableTempo: true,
      decodedCacheFilePath: 'C:\\cache\\loop.wav'
    })
    expect(library.items[1]).toMatchObject({
      id: 'l8',
      kind: 'clip',
      name: 'Loop chop',
      derivedFrom: {
        sourceItemId: 'l7',
        sourceClipId: 'c1',
        inMs: 500,
        durationMs: 1_000
      }
    })
    expect(sendMock).not.toHaveBeenCalledWith('LIBRARY_ADD', expect.anything())
    expect(sendMock).toHaveBeenCalledWith('WAVEFORM_REQUEST', { clipId: 'c1' })
    library.setItemAnalysis('l7', 100, 0.2, [0.2, 0.8], false, undefined, false, false)
    expect(resolveSourceBeatGrid(library.byId.l8!, library.byId)).toEqual({
      bpm: 100, spacingMs: 600, anchorMs: 200
    })
  })

  it('does not request peaks for a snapshot clip when its library item already has them', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const peaks = new Float32Array([-0.5, 0.5])
    library.addItem({
      id: 'l1',
      filePath: 'C:\\audio\\loop.wav',
      fileName: 'loop.wav',
      durationMs: 1_000,
      sampleRate: 48_000,
      channelCount: 2,
      peaks,
      fromSnapshot: true
    })
    sendMock.mockClear()

    project.applyProjectStateSnapshot({
      filePath: null,
      name: 'Loaded Mix',
      reset: false,
      bpm: 120,
      tracks: [
        {
          id: 't1',
          name: 'Drums',
          gain: 1,
          clips: [
            {
              id: 'c1',
              libraryItemId: 'l1',
              offsetMs: 0,
              inMs: 0,
              durationMs: 1_000
            }
          ]
        }
      ]
    })

    expect(project.clips.c1?.peaks).toBe(peaks)
    expect(sendMock).not.toHaveBeenCalledWith('WAVEFORM_REQUEST', expect.anything())
  })

  it('relinks every library item sharing a missing source and refreshes placed clips', () => {
    const project = useProjectStore()
    const library = useLibraryStore()

    const missing = 'C:\\old\\song.wav'
    const found = 'C:\\new\\song.wav'

    // Initial load: a source AND a saved clip derived from it
    // both reference the same missing file, but ONLY the saved clip is
    // placed on the timeline. The source has no clip of its own.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\mix.silverdaw',
      name: 'Mix',
      reset: true,
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: missing,
          fileName: 'song.wav',
          durationMs: 4_000,
          sampleRate: 44_100,
          channelCount: 2,
          unresolved: true
        },
        {
          id: 'l2',
          kind: 'clip',
          name: 'Chop',
          filePath: missing,
          fileName: 'song.wav',
          durationMs: 1_000,
          sourceItemId: 'l1',
          sourceClipId: 'c1',
          sourceInMs: 0,
          sourceDurationMs: 1_000,
          unresolved: true
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [
            { id: 'c1', libraryItemId: 'l2', offsetMs: 0, inMs: 0, durationMs: 1_000, unresolved: true }
          ]
        }
      ]
    })

    // Both items — including the unplaced source — are flagged
    // unresolved, so the Relink dialog can fan out to both.
    expect(library.byId.l1?.unresolved).toBe(true)
    expect(library.byId.l2?.unresolved).toBe(true)
    expect(project.clips.c1?.filePath).toBe(missing)
    expect(project.clips.c1?.unresolved).toBe(true)

    // Relink rebroadcast: the backend re-points BOTH items and clears the
    // missing-source flags. This arrives as a normal (non-reset) snapshot.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\mix.silverdaw',
      name: 'Mix',
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: found,
          fileName: 'song.wav',
          durationMs: 4_000,
          sampleRate: 44_100,
          channelCount: 2
        },
        {
          id: 'l2',
          kind: 'clip',
          name: 'Chop',
          filePath: found,
          fileName: 'song.wav',
          durationMs: 1_000,
          sourceItemId: 'l1',
          sourceClipId: 'c1',
          sourceInMs: 0,
          sourceDurationMs: 1_000
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [{ id: 'c1', libraryItemId: 'l2', offsetMs: 0, inMs: 0, durationMs: 1_000 }]
        }
      ]
    })

    // Existing library items are refreshed (path updated, flag cleared) —
    // the unplaced source no longer keeps the stale path that broke the
    // saved project file.
    expect(library.byId.l1?.filePath).toBe(found)
    expect(library.byId.l1?.unresolved).toBeUndefined()
    expect(library.byId.l2?.filePath).toBe(found)
    expect(library.byId.l2?.unresolved).toBeUndefined()
    // The already-drawn clip's cached source binding follows the relink.
    expect(project.clips.c1?.filePath).toBe(found)
    expect(project.clips.c1?.unresolved).toBe(false)
  })


  it('adopts the autosave manifest id while restoring an untitled project', async () => {
    const project = useProjectStore()
    sendMock.mockReturnValueOnce(true)

    const result = project.requestLoadRecovery(
      'C:\\Users\\ira\\AppData\\Roaming\\Silverdaw\\autosave\\recovered-id\\autosave.silverdaw',
      null,
      'recovered-id'
    )
    expect(sendMock).toHaveBeenCalledWith('PROJECT_LOAD_RECOVERY', {
      autosavePath:
        'C:\\Users\\ira\\AppData\\Roaming\\Silverdaw\\autosave\\recovered-id\\autosave.silverdaw',
      originalPath: null
    })

    project.applyProjectStateSnapshot({
      filePath: null,
      name: 'Recovered Untitled',
      reset: true,
      library: [],
      tracks: []
    })

    await expect(result).resolves.toEqual({ ok: true })
    expect(project.projectId).toBe('recovered-id')
    expect(project.pendingRecoveredProjectId).toBeNull()
  })

  it('reuses the imported stem waveform only when both stereo lanes are available', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    const item = {
      id: 'vocals', kind: 'stem' as const, filePath: 'C:\\audio\\vocals.wav', fileName: 'vocals.wav',
      derivedFrom: { sourceItemId: 'song', sourceClipId: 'clip', inMs: 0, durationMs: 0 },
      durationMs: 1000, sampleRate: 44100, channelCount: 2, peaksPerSecond: 500, peaks: new Float32Array(1000)
    }
    library.addItem(item)
    const missing = project.addClipFromLibrary(project.addTrack(), item, 0, 'exact')
    library.setItemChannelPeaks(item.id, [item.peaks.slice(), item.peaks.slice()], item.peaksPerSecond)
    const ready = project.addClipFromLibrary(project.addTrack(), item, 0, 'exact')
    const adds = sendMock.mock.calls.filter(([type]) => type === 'CLIP_ADD')
    expect(adds[0]?.[1]).toMatchObject({ clipId: missing })
    expect(adds[0]?.[1]).not.toHaveProperty('requestWaveform')
    expect(adds[1]?.[1]).toMatchObject({ clipId: ready, requestWaveform: false })
  })

  it('preserves fractional stem starts in the project and engine while ordinary drops still snap', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 120
    useTransportStore().bpmSeeded = true
    useUiStore().matchProjectTempoOnDrop = true
    useUiStore().alignClipsToGridOnAnalysis = true
    const item = {
      id: 'stem-1',
      kind: 'stem' as const,
      filePath: 'C:\\audio\\vocals.wav',
      fileName: 'vocals.wav',
      durationMs: 1500,
      sampleRate: 44100,
      channelCount: 2,
      peaks: new Float32Array([0, 1])
    }
    const sourceId = library.addItem({ ...item, id: 'src', kind: 'source', filePath: 'C:\\audio\\song.wav' })
    library.setItemAnalysis(sourceId, 120, 0, [0, 0.5, 1], false)
    library.addItem({ ...item, derivedFrom: { sourceItemId: sourceId, inMs: -125, durationMs: 0 } })
    inheritSourceAnalysis(library, item.id, library.getItem(sourceId), -0.125)
    expect(library.byId[item.id]?.beatAnchorSec).toBe(0.125)
    const exact = project.addClipFromLibrary(project.addTrack(), { ...item, bpm: 90 }, 427.045, 'exact')
    const dropped = project.addClipFromLibrary(project.addTrack(), item, 427.045)

    expect(project.clips[exact ?? '']?.startMs).toBe(427.045)
    expect(project.clips[dropped ?? '']?.startMs).toBe(427)
    expect(sendMock).toHaveBeenCalledWith('CLIP_ADD', expect.objectContaining({ clipId: exact, positionMs: 427.045 }))
    expect(sendMock).toHaveBeenCalledWith('CLIP_ADD', expect.objectContaining({ clipId: dropped, positionMs: 427 }))
    expect(project.clips[exact ?? '']?.warpEnabled).not.toBe(true)
    library.flushGridAlignAfterBpm()
    expect(project.clips[exact ?? '']?.startMs).toBe(427.045)
    const analysis = { itemId: item.id, bpm: 120, beatAnchorSec: 0, beats: [0, 0.5, 1], variableTempo: false }
    libraryBridgeHandlers.LIBRARY_ITEM_ANALYSIS({ ...analysis, inherited: true })
    library.flushGridAlignAfterBpm()
    expect(project.clips[exact ?? '']?.startMs).toBe(427.045)
    libraryBridgeHandlers.LIBRARY_ITEM_ANALYSIS(analysis)
    expect(project.clips[exact ?? '']?.startMs).toBe(500)
  })

  it('keeps exact stems in place through fallback detection without suppressing normal drops', () => {
    const project = useProjectStore()
    const library = useLibraryStore()
    useTransportStore().bpm = 120
    useTransportStore().bpmSeeded = true
    useUiStore().matchProjectTempoOnDrop = false
    useUiStore().alignClipsToGridOnAnalysis = true
    const item = {
      id: 'stem', kind: 'stem' as const, fileName: 'drums.wav', filePath: 'C:\\drums.wav',
      derivedFrom: { sourceItemId: 'src', sourceClipId: 'clip', inMs: 0, durationMs: 0 },
      durationMs: 2000, sampleRate: 44100, channelCount: 2, peaks: new Float32Array([0, 1])
    }
    library.addItem(item)
    const exact = project.addClipFromLibrary(project.addTrack(), item, 427.045, 'exact')
    const dropped = project.addClipFromLibrary(project.addTrack(), item, 427.045)
    const analysis = { itemId: item.id, beatAnchorSec: 0, variableTempo: false }
    libraryBridgeHandlers.LIBRARY_ITEM_ANALYSIS({ ...analysis, bpm: 0, beats: [], inherited: true })
    libraryBridgeHandlers.LIBRARY_ITEM_ANALYSIS({ ...analysis, bpm: 120, beats: [0, 0.5, 1] })
    library.flushGridAlignAfterBpm()
    expect(project.clips[exact ?? '']?.startMs).toBe(427.045)
    expect(project.clips[dropped ?? '']?.startMs).toBe(500)
  })

  it('places saved library clips using their source trim window', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    const clipId = project.addClipFromLibrary(
      trackId,
      {
        id: 'l2',
        kind: 'clip',
        name: 'Vocal chop',
        filePath: 'C:\\audio\\vocal.wav',
        fileName: 'vocal.wav',
        durationMs: 1_500,
        sampleRate: 48_000,
        channelCount: 2,
        peaks: new Float32Array([0, 1]),
        playbackFilePath: 'C:\\audio\\vocal.wav',
        derivedFrom: {
          sourceItemId: 'l1',
          sourceClipId: 'c1',
          inMs: 2_000,
          durationMs: 1_500
        }
      },
      3_000
    )

    expect(clipId).toBe('uuid-2')
    expect(project.clips[clipId ?? '']).toMatchObject({
      libraryItemId: 'l2',
      fileName: 'Vocal chop',
      name: 'Vocal chop',
      inMs: 2_000,
      durationMs: 1_500
    })
    expect(sendMock).toHaveBeenCalledWith('CLIP_ADD', {
      trackId,
      clipId,
      libraryItemId: 'l2',
      positionMs: 3_000,
      inMs: 2_000,
      durationMs: 1_500
    })
    expect(sendMock).toHaveBeenCalledWith('CLIP_RENAME', {
      clipId,
      name: 'Vocal chop'
    })
  })

  describe('library-clip window migration (finalizeProjectSnapshot)', () => {
    const sourceAndSavedLibrary = [
      {
        id: 'l3',
        kind: 'source' as const,
        filePath: 'C:\\audio\\drums.wav',
        fileName: 'drums.wav',
        durationMs: 20_000,
        sampleRate: 44_100,
        channelCount: 2
      },
      {
        id: 'l6',
        kind: 'clip' as const,
        name: 'Drum loop',
        filePath: 'C:\\audio\\drums.wav',
        fileName: 'drums.wav',
        durationMs: 4_000,
        sampleRate: 44_100,
        channelCount: 2,
        sourceItemId: 'l3',
        sourceClipId: 'origin',
        sourceInMs: 1_000,
        sourceDurationMs: 4_000
      }
    ]

    it('rebinds a source-referencing clip to a matching saved library-clip on project LOAD', () => {
      const project = useProjectStore()
      sendMock.mockClear()
      project.applyProjectStateSnapshot({
        filePath: 'C:\\projects\\mix.silverdaw',
        name: 'Mix',
        reset: true,
        library: sourceAndSavedLibrary,
        tracks: [
          {
            id: 't1',
            name: 'T1',
            gain: 1,
            clips: [{ id: 'c1', libraryItemId: 'l3', offsetMs: 0, inMs: 1_000, durationMs: 4_000 }]
          }
        ]
      })
      expect(sendMock).toHaveBeenCalledWith('CLIP_REBIND', { clipId: 'c1', libraryItemId: 'l6' })
      expect(project.clips.c1?.libraryItemId).toBe('l6')
    })

    it('does NOT migrate on an undo/redo soft-replace snapshot', () => {
      const project = useProjectStore()
      sendMock.mockClear()
      project.applyProjectStateSnapshot({
        filePath: null,
        name: 'Mix',
        softReplace: true,
        library: sourceAndSavedLibrary,
        tracks: [
          {
            id: 't1',
            name: 'T1',
            gain: 1,
            clips: [{ id: 'c1', libraryItemId: 'l3', offsetMs: 0, inMs: 1_000, durationMs: 4_000 }]
          }
        ]
      })
      expect(sendMock).not.toHaveBeenCalledWith('CLIP_REBIND', expect.anything())
      expect(project.clips.c1?.libraryItemId).toBe('l3')
    })

    it('skips an ambiguous match where two clips share the same window', () => {
      const project = useProjectStore()
      sendMock.mockClear()
      project.applyProjectStateSnapshot({
        filePath: 'C:\\projects\\mix.silverdaw',
        name: 'Mix',
        reset: true,
        library: sourceAndSavedLibrary,
        tracks: [
          {
            id: 't1',
            name: 'T1',
            gain: 1,
            clips: [
              { id: 'c1', libraryItemId: 'l3', offsetMs: 0, inMs: 1_000, durationMs: 4_000 },
              { id: 'c2', libraryItemId: 'l3', offsetMs: 8_000, inMs: 1_000, durationMs: 4_000 }
            ]
          }
        ]
      })
      expect(sendMock).not.toHaveBeenCalledWith('CLIP_REBIND', expect.anything())
      expect(project.clips.c1?.libraryItemId).toBe('l3')
      expect(project.clips.c2?.libraryItemId).toBe('l3')
    })
  })

  it('updates and forwards per-track Reverb / Delay sends, suppressing defaults', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    project.setTrackSends(trackId, { reverbSend: 0.4, delaySend: 0.25 }, { gestureEnd: true })

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.reverbSend).toBe(0.4)
    expect(track?.delaySend).toBe(0.25)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_SENDS', {
      trackId,
      reverbSend: 0.4,
      delaySend: 0.25,
      gestureId: undefined,
      gestureEnd: true
    })

    // Zero clamps back to undefined (default-suppressed) but is still
    // forwarded so the backend clears the stored value — and the untouched
    // sibling send is read back off the track so the wire carries both.
    sendMock.mockClear()
    project.setTrackSends(trackId, { reverbSend: 0 }, { gestureEnd: true })
    expect(track?.reverbSend).toBeUndefined()
    expect(track?.delaySend).toBe(0.25)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_SENDS', {
      trackId,
      reverbSend: 0,
      delaySend: 0.25,
      gestureId: undefined,
      gestureEnd: true
    })

    // A mid-drag sample forwards the minted gestureId so the backend can
    // coalesce the whole drag into one undo step.
    sendMock.mockClear()
    project.setTrackSends(trackId, { delaySend: 0.5 }, { gestureId: 'drag-1', gestureEnd: false })
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_SENDS', {
      trackId,
      reverbSend: 0,
      delaySend: 0.5,
      gestureId: 'drag-1',
      gestureEnd: false
    })

    // localOnly reconciliation (the ack path) must not echo to the bridge.
    sendMock.mockClear()
    project.setTrackSends(trackId, { reverbSend: 0.6 }, { localOnly: true })
    expect(track?.reverbSend).toBe(0.6)
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('updates and forwards per-track Saturation, suppressing neutral defaults', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    project.setTrackSaturation(trackId, { drive: 0.7, mix: 0.4 }, { gestureEnd: true })

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.saturationDrive).toBe(0.7)
    expect(track?.saturationMix).toBe(0.4)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_SATURATION', {
      trackId,
      drive: 0.7,
      mix: 0.4,
      gestureId: undefined,
      gestureEnd: true
    })

    sendMock.mockClear()
    project.setTrackSaturation(trackId, { drive: 0, mix: 1 }, { localOnly: true })
    expect(track?.saturationDrive).toBeUndefined()
    expect(track?.saturationMix).toBeUndefined()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('clamps and forwards per-track Punch, suppressing its neutral default', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    project.setTrackPunch(trackId, 2, { gestureId: 'punch-1', gestureEnd: true })

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.punchAmount).toBe(1)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_PUNCH', {
      trackId,
      amount: 1,
      gestureId: 'punch-1',
      gestureEnd: true
    })

    sendMock.mockClear()
    project.setTrackPunch(trackId, 0, { localOnly: true })
    expect(track?.punchAmount).toBeUndefined()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('updates and forwards per-track Bit Crusher, suppressing neutral defaults', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    project.setTrackBitCrusher(
      trackId,
      { rate: 0.5, bits: 8, boost: 0.25, mix: 0.7 },
      { gestureEnd: true }
    )

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.bitCrusherRate).toBe(0.5)
    expect(track?.bitCrusherBits).toBe(8)
    expect(track?.bitCrusherBoost).toBe(0.25)
    expect(track?.bitCrusherMix).toBe(0.7)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SET_BIT_CRUSHER', {
      trackId,
      rate: 0.5,
      bits: 8,
      boost: 0.25,
      mix: 0.7,
      gestureId: undefined,
      gestureEnd: true
    })

    sendMock.mockClear()
    project.setTrackBitCrusher(
      trackId,
      { rate: 1, bits: 16, boost: 0, mix: 0 },
      { localOnly: true }
    )
    expect(track?.bitCrusherRate).toBeUndefined()
    expect(track?.bitCrusherBits).toBeUndefined()
    expect(track?.bitCrusherBoost).toBeUndefined()
    expect(track?.bitCrusherMix).toBeUndefined()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('forwards Beat Repeat region add and delete requests without optimistic state', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    sendMock.mockClear()

    project.addTrackBeatRepeat(trackId, 8, 4, '1/16')
    expect(sendMock).toHaveBeenCalledWith('TRACK_BEAT_REPEAT_ADD', {
      trackId,
      startBeat: 8,
      lengthBeats: 4,
      division: '1/16'
    })

    sendMock.mockClear()
    project.deleteTrackBeatRepeat(trackId, 'repeat-1')
    expect(sendMock).toHaveBeenCalledWith('TRACK_BEAT_REPEAT_DELETE', {
      trackId,
      regionId: 'repeat-1'
    })
  })

  it('updates and forwards the project Reverb and Delay, clamping to [0, 1]', () => {
    const project = useProjectStore()
    sendMock.mockClear()

    project.setProjectReverb({ size: 0.5, decay: 2, mix: -1 }, { gestureEnd: true })
    expect(project.projectReverb).toMatchObject({ size: 0.5, decay: 1, tone: 0, mix: 0 })
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_REVERB', {
      size: 0.5,
      decay: 2,
      tone: undefined,
      mix: -1,
      gestureId: undefined,
      gestureEnd: true
    })

    project.setProjectDelay({ noteValue: '1/16', feedback: 0.7 }, { gestureEnd: true })
    expect(project.projectDelay).toMatchObject({ noteValue: '1/16', feedback: 0.7, tone: 0, mix: 0 })
    expect(sendMock).toHaveBeenCalledWith('PROJECT_SET_DELAY', {
      noteValue: '1/16',
      feedback: 0.7,
      tone: undefined,
      mix: undefined,
      gestureId: undefined,
      gestureEnd: true
    })

    // The ack path reconciles without echoing back to the bridge.
    sendMock.mockClear()
    project.setProjectReverb({ mix: 0.8 }, { localOnly: true })
    expect(project.projectReverb.mix).toBe(0.8)
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('hydrates project FX and per-track sends from a snapshot', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\fx.silverdaw',
      name: 'FX Mix',
      reset: true,
      bpm: 120,
      reverbSize: 0.6,
      reverbDecay: 0.4,
      reverbTone: 0.3,
      reverbMix: 0.5,
      delayNoteValue: '1/16',
      delayFeedback: 0.35,
      delayTone: 0.2,
      delayMix: 0.45,
      tracks: [
        {
          id: 't1',
          name: 'Synth',
          gain: 1,
          sendReverb: 0.7,
          sendDelay: 0.2,
          clips: []
        }
      ]
    })

    expect(project.projectReverb).toEqual({ size: 0.6, decay: 0.4, tone: 0.3, mix: 0.5 })
    expect(project.projectDelay).toEqual({
      noteValue: '1/16',
      feedback: 0.35,
      tone: 0.2,
      mix: 0.45
    })
    const track = project.tracks.find((t) => t.id === 't1')
    expect(track?.reverbSend).toBe(0.7)
    expect(track?.delaySend).toBe(0.2)
  })

  it('hydrates project FX to inaudible defaults when the snapshot omits them', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\bare.silverdaw',
      name: 'Bare',
      reset: true,
      bpm: 120,
      tracks: [{ id: 't1', name: 'Track 1', gain: 1, clips: [] }]
    })

    expect(project.projectReverb).toEqual({ size: 0, decay: 0, tone: 0, mix: 0 })
    expect(project.projectDelay).toEqual({ noteValue: '1/8', feedback: 0, tone: 0, mix: 0 })
    const track = project.tracks.find((t) => t.id === 't1')
    expect(track?.reverbSend).toBeUndefined()
    expect(track?.delaySend).toBeUndefined()
  })

  it('keeps effectiveDurationMs in sync when trimming so the block width tracks the drag', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\trim.silverdaw',
      name: 'Trim',
      reset: true,
      bpm: 120,
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: 'C:\\audio\\loop.wav',
          fileName: 'loop.wav',
          durationMs: 8_000,
          sampleRate: 44_100,
          channelCount: 2
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [
            // Warp-active clip: source 1000 ms plays back over 500 ms of
            // timeline (ratio 2). effectiveDurationMs is the timeline footprint.
            {
              id: 'c1',
              libraryItemId: 'l1',
              offsetMs: 0,
              inMs: 0,
              durationMs: 1_000,
              effectiveDurationMs: 500,
              effectiveTempoRatio: 2,
              effectiveWarpActive: true
            },
            // Un-warped clip: timeline footprint equals the source duration.
            {
              id: 'c2',
              libraryItemId: 'l1',
              offsetMs: 2_000,
              inMs: 0,
              durationMs: 1_000,
              effectiveDurationMs: 1_000
            }
          ]
        }
      ]
    })

    // Right-edge trim on the warped clip: source 1000 → 800 ms. The timeline
    // footprint must follow (800 / ratio 2 = 400) so the drawn block shrinks.
    project.trimClip('c1', 0, 0, 800)
    expect(project.clips.c1?.durationMs).toBe(800)
    expect(project.clips.c1?.effectiveDurationMs).toBe(400)

    // Un-warped clip: effectiveDurationMs tracks durationMs 1:1.
    project.trimClip('c2', 2_000, 0, 600)
    expect(project.clips.c2?.durationMs).toBe(600)
    expect(project.clips.c2?.effectiveDurationMs).toBe(600)
  })

  it('hydrates per-track transitions from a snapshot and clears them when absent', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      bpm: 120,
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [],
          transitions: [
            {
              id: 'tr1',
              leftClipId: 'c1',
              rightClipId: 'c2',
              recipe: { kind: 'smooth' }
            }
          ]
        }
      ]
    })

    const track = project.tracks.find((t) => t.id === 't1')
    expect(track?.transitions).toEqual([
      { id: 'tr1', leftClipId: 'c1', rightClipId: 'c2', recipe: { kind: 'smooth' } }
    ])

    // A later snapshot with no transitions resets to the suppressed default.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      bpm: 120,
      tracks: [{ id: 't1', name: 'T1', gain: 1, clips: [] }]
    })

    const cleared = project.tracks.find((t) => t.id === 't1')
    expect(cleared?.transitions).toBeUndefined()
  })

  it('honours the backend dirty flag on a non-reset snapshot so crossfade creation stays dirty', () => {
    const project = useProjectStore()

    // Genuine load/new baseline: backend reports a clean tree.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      dirty: false,
      bpm: 120,
      tracks: [{ id: 't1', name: 'T1', gain: 1, clips: [] }]
    })
    expect(project.isDirty).toBe(false)

    // Incremental rebroadcast (e.g. after TRANSITION_CREATE) must NOT clear the
    // unsaved-change state the backend still reports as dirty.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      dirty: true,
      bpm: 120,
      tracks: [{ id: 't1', name: 'T1', gain: 1, clips: [] }]
    })
    expect(project.isDirty).toBe(true)

    // A non-reset snapshot reporting clean (e.g. after Save As) clears it.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      dirty: false,
      bpm: 120,
      tracks: [{ id: 't1', name: 'T1', gain: 1, clips: [] }]
    })
    expect(project.isDirty).toBe(false)
  })

  it('clears dirty on a legacy non-reset snapshot that omits the dirty flag', () => {
    const project = useProjectStore()
    project.isDirty = true

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\legacy.silverdaw',
      name: 'Legacy',
      bpm: 120,
      tracks: [{ id: 't1', name: 'T1', gain: 1, clips: [] }]
    })

    expect(project.isDirty).toBe(false)
  })

  it('hydrates the metronome toggle from a project snapshot', () => {
    const project = useProjectStore()

    // Absent means off (the backend omits the default-off metronome).
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\m.silverdaw',
      name: 'M',
      reset: true,
      dirty: false,
      bpm: 120,
      tracks: []
    })
    expect(project.metronomeEnabled).toBe(false)

    // Present + true hydrates on.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\m.silverdaw',
      name: 'M',
      reset: true,
      dirty: false,
      bpm: 120,
      metronomeEnabled: true,
      tracks: []
    })
    expect(project.metronomeEnabled).toBe(true)

    // A later snapshot omitting it reverts to off.
    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\m.silverdaw',
      name: 'M',
      reset: true,
      dirty: false,
      bpm: 120,
      tracks: []
    })
    expect(project.metronomeEnabled).toBe(false)
  })

  it('sends fire-and-forget TRANSITION_* envelopes without mutating local state', () => {
    const project = useProjectStore()
    sendMock.mockClear()

    project.createTransition('t1', 'c1', 'c2')
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_CREATE', {
      trackId: 't1',
      leftClipId: 'c1',
      rightClipId: 'c2'
    })

    project.createTransition('t1', 'c3', 'c4', { kind: 'smooth' })
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_CREATE', {
      trackId: 't1',
      leftClipId: 'c3',
      rightClipId: 'c4',
      recipe: { kind: 'smooth' }
    })

    project.deleteTransition('t1', 'tr1')
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_DELETE', {
      trackId: 't1',
      transitionId: 'tr1'
    })

    project.setTransitionRecipe('t1', 'tr1', { kind: 'smooth' })
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_SET_RECIPE', {
      trackId: 't1',
      transitionId: 'tr1',
      recipe: { kind: 'smooth' }
    })
  })

  it('emits TRANSITION_CREATE after a right-edge trim overlaps a following clip', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      bpm: 120,
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: 'C:\\audio\\loop.wav',
          fileName: 'loop.wav',
          durationMs: 8_000,
          sampleRate: 44_100,
          channelCount: 2
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [
            { id: 'c1', libraryItemId: 'l1', offsetMs: 0, inMs: 0, durationMs: 1_000 },
            { id: 'c2', libraryItemId: 'l1', offsetMs: 800, inMs: 0, durationMs: 1_000 }
          ]
        }
      ]
    })
    sendMock.mockClear()

    // c1's tail (ends 1000) overlaps c2's head (starts 800) by 200 ms.
    project.maybeCreateTransitionAfterTrim('c1', 'right')
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_CREATE', {
      trackId: 't1',
      leftClipId: 'c1',
      rightClipId: 'c2'
    })
  })

  it('emits TRANSITION_CREATE after a left-edge trim overlaps the previous clip', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      bpm: 120,
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: 'C:\\audio\\loop.wav',
          fileName: 'loop.wav',
          durationMs: 8_000,
          sampleRate: 44_100,
          channelCount: 2
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [
            { id: 'c1', libraryItemId: 'l1', offsetMs: 0, inMs: 0, durationMs: 1_000 },
            // c2 was dragged left over c1's tail; its in-point (200) shows it had
            // leading source to reveal, so the start could move back into [800,1000].
            { id: 'c2', libraryItemId: 'l1', offsetMs: 800, inMs: 200, durationMs: 1_000 }
          ]
        }
      ]
    })
    sendMock.mockClear()

    // Dragging c2's start back is symmetric with extending c1's end: same overlap,
    // same crossfade. c2 is the right partner, c1 the left.
    project.maybeCreateTransitionAfterTrim('c2', 'left')
    expect(sendMock).toHaveBeenCalledWith('TRANSITION_CREATE', {
      trackId: 't1',
      leftClipId: 'c1',
      rightClipId: 'c2'
    })
  })

  it('does not emit TRANSITION_CREATE when clips do not overlap', () => {
    const project = useProjectStore()

    project.applyProjectStateSnapshot({
      filePath: 'C:\\projects\\xfade.silverdaw',
      name: 'Xfade',
      reset: true,
      bpm: 120,
      library: [
        {
          id: 'l1',
          kind: 'source',
          filePath: 'C:\\audio\\loop.wav',
          fileName: 'loop.wav',
          durationMs: 8_000,
          sampleRate: 44_100,
          channelCount: 2
        }
      ],
      tracks: [
        {
          id: 't1',
          name: 'T1',
          gain: 1,
          clips: [
            { id: 'c1', libraryItemId: 'l1', offsetMs: 0, inMs: 0, durationMs: 1_000 },
            { id: 'c2', libraryItemId: 'l1', offsetMs: 1_500, inMs: 0, durationMs: 1_000 }
          ]
        }
      ]
    })
    sendMock.mockClear()

    project.maybeCreateTransitionAfterTrim('c1', 'right')
    expect(sendMock).not.toHaveBeenCalledWith('TRANSITION_CREATE', expect.anything())
  })

  it('clears solo when a soloed track is muted (mute and solo are mutually exclusive)', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    project.toggleSolo(trackId)
    sendMock.mockClear()

    project.toggleMute(trackId)

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.muted).toBe(true)
    expect(track?.soloed).toBe(false)
    expect(sendMock).toHaveBeenCalledWith('TRACK_MUTE', { trackId, muted: true })
    expect(sendMock).toHaveBeenCalledWith('TRACK_SOLO', { trackId, soloed: false })
  })

  it('clears mute when a muted track is soloed (mute and solo are mutually exclusive)', () => {
    const project = useProjectStore()
    const trackId = project.addTrack()
    project.toggleMute(trackId)
    sendMock.mockClear()

    project.toggleSolo(trackId)

    const track = project.tracks.find((t) => t.id === trackId)
    expect(track?.soloed).toBe(true)
    expect(track?.muted).toBe(false)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SOLO', { trackId, soloed: true })
    expect(sendMock).toHaveBeenCalledWith('TRACK_MUTE', { trackId, muted: false })
  })

  it('soloOnly switches the solo to another track, unsoloing the previous one', () => {
    const project = useProjectStore()
    const t1 = project.addTrack()
    const t2 = project.addTrack()
    project.toggleSolo(t1)
    sendMock.mockClear()

    project.soloOnly(t2)

    expect(project.tracks.find((t) => t.id === t1)?.soloed).toBe(false)
    expect(project.tracks.find((t) => t.id === t2)?.soloed).toBe(true)
    expect(sendMock).toHaveBeenCalledWith('TRACK_SOLO', { trackId: t2, soloed: true })
    expect(sendMock).toHaveBeenCalledWith('TRACK_SOLO', { trackId: t1, soloed: false })
  })

  it('soloOnly clears the newly-soloed track\'s mute', () => {
    const project = useProjectStore()
    const t1 = project.addTrack()
    const t2 = project.addTrack()
    project.toggleMute(t2)
    project.toggleSolo(t1)
    sendMock.mockClear()

    project.soloOnly(t2)

    expect(project.tracks.find((t) => t.id === t2)?.soloed).toBe(true)
    expect(project.tracks.find((t) => t.id === t2)?.muted).toBe(false)
    expect(sendMock).toHaveBeenCalledWith('TRACK_MUTE', { trackId: t2, muted: false })
  })

  it('soloOnly is a no-op when the target is already the only soloed track', () => {
    const project = useProjectStore()
    const t1 = project.addTrack()
    project.addTrack()
    project.toggleSolo(t1)
    sendMock.mockClear()

    project.soloOnly(t1)

    expect(sendMock).not.toHaveBeenCalledWith('TRACK_SOLO', expect.anything())
  })
})
