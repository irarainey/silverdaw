import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useExportMixdownForm } from '@/lib/export/useExportMixdownForm'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import { useNotificationsStore } from '@/stores/notificationsStore'

// `send` returns false when the bridge is down; onSave now treats that as a
// failure to start, so the default mock has to report success.
const sendMock = vi.hoisted(() => vi.fn((..._args: unknown[]): boolean => true))
const beginMixdownMock = vi.hoisted(() => vi.fn())
const clearMixdownMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/bridgeService', () => ({ send: sendMock }))
vi.mock('@/lib/mixdownState', () => ({
  beginMixdown: beginMixdownMock,
  clearMixdownState: clearMixdownMock
}))
vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const resolveMixdownDefaultPath = vi.fn(async () => 'C:/proj/mixdown/Song.wav')
const chooseMixdownSaveAs = vi.fn(async () => 'C:/proj/mixdown/Picked.wav')
const confirmMixdownOverwrite = vi.fn(async () => 'overwrite' as 'overwrite' | 'cancel')

function stubSilverdaw(): void {
  globalThis.window = {
    silverdaw: { resolveMixdownDefaultPath, chooseMixdownSaveAs, confirmMixdownOverwrite }
  } as unknown as Window & typeof globalThis
}

function makeForm(): ReturnType<typeof useExportMixdownForm> {
  return useExportMixdownForm({ requestClose: requestCloseMock })
}

function addTone(startMs: number, durationMs: number) {
  const project = useProjectStore()
  return project.addClipToTrack(project.addTrack(), {
    libraryItemId: 'tone', fileName: 'tone.wav', filePath: 'C:\\tone.wav',
    durationMs, sampleRate: 44100, channelCount: 2, peaks: new Float32Array()
  }, startMs)!
}

const requestCloseMock = vi.fn()

describe('useExportMixdownForm', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sendMock.mockClear()
    // mockClear keeps a previously set return value, so restore the success default.
    sendMock.mockReturnValue(true)
    beginMixdownMock.mockClear()
    clearMixdownMock.mockClear()
    requestCloseMock.mockClear()
    resolveMixdownDefaultPath.mockClear()
    confirmMixdownOverwrite.mockClear()
    confirmMixdownOverwrite.mockResolvedValue('overwrite')
    stubSilverdaw()
  })

  it('availableBitDepths and ditherApplies track the selected format', () => {
    const f = makeForm()
    f.draftFormat.value = 'wav'
    f.draftBitDepth.value = 16
    expect(f.availableBitDepths.value).toEqual([16, 24, 32])
    expect(f.ditherApplies.value).toBe(true)
    f.draftBitDepth.value = 24
    expect(f.ditherApplies.value).toBe(false)
    f.draftFormat.value = 'flac'
    expect(f.availableBitDepths.value).toEqual([16, 24])
    f.draftFormat.value = 'mp3'
    expect(f.availableBitDepths.value).toEqual([])
    expect(f.ditherApplies.value).toBe(false)
  })

  it('switching format snaps an unsupported bit-depth and rewrites the path extension', async () => {
    const f = makeForm()
    f.draftOutputPath.value = 'C:/out/song.wav'
    f.draftFormat.value = 'wav'
    f.draftBitDepth.value = 32
    await nextTick()
    f.draftFormat.value = 'flac'
    await nextTick()
    expect(f.draftBitDepth.value).toBe(24)
    expect(f.draftOutputPath.value).toBe('C:/out/song.flac')
    expect(f.expectedFileExtension.value).toBe('flac')
  })

  it('loudness validation only gates the custom preset', () => {
    const f = makeForm()
    f.draftLoudnessPreset.value = 'off'
    expect(f.loudnessValid.value).toBe(true)
    f.draftLoudnessPreset.value = 'custom'
    f.draftCustomTargetText.value = '-14'
    f.draftCustomCeilingText.value = '-1'
    expect(f.customTargetValid.value).toBe(true)
    expect(f.customCeilingValid.value).toBe(true)
    expect(f.loudnessValid.value).toBe(true)
    f.draftCustomCeilingText.value = ''
    expect(f.loudnessValid.value).toBe(false)
    f.draftCustomCeilingText.value = '0'
    expect(f.loudnessValid.value).toBe(true)
    f.draftCustomTargetText.value = '-2'
    expect(f.customTargetValid.value).toBe(false)
    expect(f.loudnessValid.value).toBe(false)
  })

  it('formIsValid requires a path, a valid duration and a valid tail', () => {
    const f = makeForm()
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:10'
    f.draftTailSecondsText.value = '0'
    expect(f.pathValid.value).toBe(false)
    expect(f.formIsValid.value).toBe(false)
    f.draftOutputPath.value = 'C:/out/song.wav'
    expect(f.formIsValid.value).toBe(true)
    f.draftTailSecondsText.value = '999'
    expect(f.tailValid.value).toBe(false)
    expect(f.formIsValid.value).toBe(false)
  })

  it('reseedOnOpen applies persisted settings over the base defaults', async () => {
    const project = useProjectStore()
    project.exportSettingsJson = JSON.stringify({
      version: 1,
      outputPath: 'C:/saved/out.flac',
      format: 'flac',
      sampleRate: 48000,
      bitDepth: 24,
      dither: false,
      tailSecondsText: '2',
      bitrate: 320,
      loudnessPreset: 'streaming-14',
      customTargetText: '-14',
      customCeilingText: '-1',
      lengthMode: 'fixed-duration',
      durationText: '1:00',
      title: 'My Song',
      artist: 'Me',
      album: '',
      year: '',
      genre: '',
      comment: ''
    })
    const f = makeForm()
    f.draftFadeOut.value = true
    await f.reseedOnOpen()
    expect(f.draftFadeOut.value).toBe(false)
    expect(f.draftFormat.value).toBe('flac')
    expect(f.draftSampleRate.value).toBe(48000)
    expect(f.draftBitDepth.value).toBe(24)
    expect(f.draftLoudnessPreset.value).toBe('streaming-14')
    expect(f.draftLengthMode.value).toBe('fixed-duration')
    expect(f.draftTitle.value).toBe('My Song')
    expect(f.draftOutputPath.value).toBe('C:/saved/out.flac')
    expect(resolveMixdownDefaultPath).not.toHaveBeenCalled()
  })

  it('reseedOnOpen derives a default path when none is persisted', async () => {
    const f = makeForm()
    await f.reseedOnOpen()
    expect(resolveMixdownDefaultPath).toHaveBeenCalledOnce()
    expect(f.draftOutputPath.value).toBe('C:/proj/mixdown/Song.wav')
    expect(f.draftFormat.value).toBe('wav')
  })

  it('onSave is a no-op while the form is invalid', () => {
    const f = makeForm()
    f.draftOutputPath.value = ''
    f.onSave()
    expect(sendMock).not.toHaveBeenCalled()
    expect(requestCloseMock).not.toHaveBeenCalled()
  })

  it('onSave dispatches MIXDOWN_START, persists settings and closes', async () => {
    const project = useProjectStore()
    const trackExport = { outputFolder: 'D:\\Prints', trackIds: ['vocals'] }
    project.exportSettingsJson = JSON.stringify({ trackExport })
    const setExportSettingsJson = vi.spyOn(project, 'setExportSettingsJson')
    const f = makeForm()
    f.draftOutputPath.value = 'C:/out/song.wav'
    f.draftFormat.value = 'wav'
    f.draftSampleRate.value = 44100
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:30'
    f.draftTailSecondsText.value = '0'

    f.onSave()
    await Promise.resolve()
    await Promise.resolve()

    expect(confirmMixdownOverwrite).toHaveBeenCalledWith('C:/out/song.wav')
    expect(beginMixdownMock).toHaveBeenCalledWith('C:/out/song.wav', 'wav')
    expect(setExportSettingsJson).toHaveBeenCalledOnce()
    expect(JSON.parse(project.exportSettingsJson)).toMatchObject({ format: 'wav', trackExport })
    const startCall = sendMock.mock.calls.find((c) => c[0] === 'MIXDOWN_START')
    expect(startCall).toBeDefined()
    expect(startCall?.[1]).not.toHaveProperty('fadeOutSeconds')
    expect(startCall?.[1]).toMatchObject({
      outputPath: 'C:/out/song.wav',
      sampleRate: 44100,
      format: 'wav',
      lengthMode: 'fixed-duration',
      bitDepth: 16,
      dither: true
    })
    expect(requestCloseMock).toHaveBeenCalledOnce()
  })

  it('validates a fade against the time after the start bar and remembers the disabled tail', async () => {
    addTone(0, 5000)
    const f = makeForm()
    useTransportStore().setBpm(120)
    f.draftMixdownStartBar.value = useProjectStore().barCounterStart + 1
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:04.5'
    f.draftOutputPath.value = 'C:\\out\\fade.wav'
    f.draftFadeOut.value = true
    f.draftTailSecondsText.value = '7'
    for (const text of ['', '0', '-1', 'Infinity', 'abc', '2.501']) {
      f.draftFadeOutSecondsText.value = text
      expect(f.formIsValid.value).toBe(false)
      f.onSave()
    }
    expect(confirmMixdownOverwrite).not.toHaveBeenCalled()
    f.draftFadeOutSecondsText.value = '2.5'
    expect(f.formIsValid.value).toBe(true)
    f.onSave()
    await nextTick()
    const payload = sendMock.mock.calls.find(([type]) => type === 'MIXDOWN_START')?.[1]
    expect(payload).toMatchObject({ fadeOutSeconds: 2.5, startMs: 2000, lengthMs: 4500 })
    expect(payload).not.toHaveProperty('tailSeconds')
    const reopened = makeForm()
    await reopened.reseedOnOpen()
    expect(reopened.draftFadeOut.value).toBe(true)
    expect(reopened.draftFadeOutSecondsText.value).toBe('2.5')
    expect(reopened.draftTailSecondsText.value).toBe('7')
  })

  it('limits the fade to the final warped clip, excluding earlier audio, silence and muted clips', () => {
    const project = useProjectStore()
    addTone(0, 2000)
    const last = addTone(2500, 2000)
    Object.assign(project.clips[last]!, { warpEnabled: true, effectiveDurationMs: 1000 })
    addTone(3000, 2000)
    project.tracks[2]!.muted = true
    const f = makeForm()
    f.draftOutputPath.value = 'C:\\out\\trim.wav'
    f.draftDurationText.value = '0:30'
    f.draftTailSecondsText.value = 'bad'
    f.draftFadeOut.value = true
    for (const mode of ['fixed-duration', 'trim-to-last-clip'] as const) {
      f.draftLengthMode.value = mode
      f.draftFadeOutSecondsText.value = '1.001'
      expect(f.formIsValid.value).toBe(false)
      f.draftFadeOutSecondsText.value = '1'
      expect(f.formIsValid.value).toBe(true)
    }
    f.selectionOnly.value = true
    useUiStore().timelineSelection = { startMs: 2750, endMs: 4500 }
    expect(f.formIsValid.value).toBe(false)
    f.draftFadeOutSecondsText.value = '0.75'
    expect(f.formIsValid.value).toBe(true)
    f.selectionOnly.value = false
    f.draftFadeOut.value = false
    expect(f.formIsValid.value).toBe(false)
  })

  it('fades a selection independently of the inactive duration, start and tail', async () => {
    addTone(0, 3000)
    const f = makeForm()
    f.draftOutputPath.value = 'C:\\out\\range.wav'
    f.draftMixdownStartBar.value = 99
    f.draftTailSecondsText.value = 'bad'
    f.selectionOnly.value = true
    useUiStore().timelineSelection = { startMs: 2000, endMs: 2750 }
    f.draftFadeOut.value = true
    f.draftFadeOutSecondsText.value = '0.751'
    expect(f.formIsValid.value).toBe(false)
    f.draftFadeOutSecondsText.value = '0.75'
    expect(f.formIsValid.value).toBe(true)
    f.onSave()
    await nextTick()
    const payload = sendMock.mock.calls.find(([type]) => type === 'MIXDOWN_START')?.[1]
    expect(payload).toMatchObject({ fadeOutSeconds: 0.75, selectionOnly: true })
    for (const key of ['startMs', 'lengthMs', 'tailSeconds']) expect(payload).not.toHaveProperty(key)
  })

  it('onSave clears progress and reports an error when the send fails', async () => {
    // Regression: `beginMixdown` opens the progress dialog before the send. If the bridge is
    // down the send returns false and no backend DONE/FAILED envelope will ever arrive, so
    // without this cleanup the user is left staring at a progress dialog stuck at 0%.
    sendMock.mockReturnValue(false)
    const notifications = useNotificationsStore()
    // Spy rather than inspect `items`: `push` deliberately drops the toast when the
    // user has disabled notifications, but the error path must still run.
    const pushError = vi.spyOn(notifications, 'pushError')
    const f = makeForm()
    f.draftOutputPath.value = 'C:/out/song.wav'
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:30'

    f.onSave()
    await Promise.resolve()
    await Promise.resolve()

    expect(clearMixdownMock).toHaveBeenCalledOnce()
    expect(pushError).toHaveBeenCalledOnce()
    // The dialog stays open so the user can retry once the engine reconnects.
    expect(requestCloseMock).not.toHaveBeenCalled()
  })

  it('onSave stays open when the overwrite confirmation is declined', async () => {
    confirmMixdownOverwrite.mockResolvedValue('cancel')
    const f = makeForm()
    f.draftOutputPath.value = 'C:/out/song.wav'
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:30'

    f.onSave()
    await Promise.resolve()
    await Promise.resolve()

    expect(sendMock).not.toHaveBeenCalledWith('MIXDOWN_START', expect.anything())
    expect(requestCloseMock).not.toHaveBeenCalled()
  })

  it('onBrowseClick stores the chosen path', async () => {
    const f = makeForm()
    await f.onBrowseClick()
    expect(chooseMixdownSaveAs).toHaveBeenCalled()
    expect(f.draftOutputPath.value).toBe('C:/proj/mixdown/Picked.wav')
  })

  it('mp3 export sends a bitrate instead of bit-depth', async () => {
    const f = makeForm()
    f.draftOutputPath.value = 'C:/out/song.mp3'
    f.draftFormat.value = 'mp3'
    f.draftBitrate.value = 320
    f.draftLengthMode.value = 'fixed-duration'
    f.draftDurationText.value = '0:30'

    f.onSave()
    await Promise.resolve()
    await Promise.resolve()

    const startCall = sendMock.mock.calls.find((c) => c[0] === 'MIXDOWN_START')
    expect(startCall?.[1]).toMatchObject({ format: 'mp3', bitrateKbps: 320 })
    expect(startCall?.[1]).not.toHaveProperty('bitDepth')
  })

  it('clamps the start-bar render offset to the persisted property range', () => {
    const f = makeForm()
    f.draftMixdownStartBar.value = 4096
    const atMax = f.mixdownStartMs.value
    expect(atMax).toBeGreaterThan(0)
    // Beyond the upper bound renders from the same offset as the clamped maximum.
    f.draftMixdownStartBar.value = 999_999
    expect(f.mixdownStartMs.value).toBe(atMax)
    // Far below the lower bound renders from the project start (offset floored at 0).
    f.draftMixdownStartBar.value = -999_999
    expect(f.mixdownStartMs.value).toBe(0)
  })
})
