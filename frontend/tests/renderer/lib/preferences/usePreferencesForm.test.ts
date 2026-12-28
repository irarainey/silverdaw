import { computed } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesForm } from '@/lib/preferences/usePreferencesForm'
import { useUiStore } from '@/stores/uiStore'
import { useAudioDeviceStore } from '@/stores/audioDeviceStore'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import type { UniqueDevice } from '@/lib/audio/audioOutputPicker'

const devicesRef = vi.hoisted(() => ({ value: [] as UniqueDevice[] }))

vi.mock('@/lib/audio/audioOutputPicker', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/audio/audioOutputPicker')>()
  return { ...actual, useUniqueAudioDevices: () => computed(() => devicesRef.value) }
})

vi.mock('@/lib/bridgeService', () => ({ send: vi.fn() }))
vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const DEFAULTS = {
  debug: { loggingEnabled: false, devToolsEnabled: false, logDirectory: '' },
  qol: { toasts: { enabled: true }, paths: { defaultProjectDir: 'P:\\', defaultClipDir: 'C:\\' } },
  autosave: { enabled: true, intervalSeconds: 30 },
  audio: { typeName: null as string | null, deviceName: null as string | null },
  stems: {
    useGpu: false,
    gpuProvider: 'directml' as const,
    gpuPace: 'full' as const,
    quality: 'balanced' as const,
    useBackupModel: false,
    enhanceVocals: false,
    vocalEnhanceStrength: 'medium' as const,
    enhanceDrums: false,
    drumEnhanceStrength: 'medium' as const,
    enhanceBass: false,
    bassEnhanceStrength: 'medium' as const,
    enhanceOther: false,
    otherEnhanceStrength: 'medium' as const
  }
}

function stubSilverdaw(): void {
  ;(globalThis as unknown as { window: unknown }).window = {
    silverdaw: {
      getDebugPreferences: vi.fn(async () => ({ ...DEFAULTS.debug })),
      getQolPrefs: vi.fn(async () => structuredClone(DEFAULTS.qol)),
      getAutosaveConfig: vi.fn(async () => ({ ...DEFAULTS.autosave })),
      getAudioOutput: vi.fn(async () => ({ ...DEFAULTS.audio })),
      getKeepAwakeByDevice: vi.fn(async () => ({})),
      getEnabledMidiInputs: vi.fn(async () => ({})),
      getMidiDevicePreferences: vi.fn(async () => ({})),
      getBrakeSettings: vi.fn(async () => ({ duration: 'medium', curve: 'curved' })),
      getBackspinSettings: vi.fn(async () => ({ duration: 'long', intensity: 'medium' })),
      getScratchRealismSettings: vi.fn(async () => ({ level: 'medium' as const })),
      getScratchSettings: vi.fn(async () => ({ crossfaderCutKey: 'KeyZ' })),
      getStemPrefs: vi.fn(async () => ({ ...DEFAULTS.stems })),
      setQolPrefs: vi.fn(),
      setDebugPreferences: vi.fn(),
      setAutosaveConfig: vi.fn(),
      setMidiDevicePreferences: vi.fn((_identifier, preferences) => {
        structuredClone(preferences)
      }),
      setStemPrefs: vi.fn(async () => {}),
      setScratchSettings: vi.fn(),
      chooseDirectory: vi.fn()
    }
  }
}

describe('usePreferencesForm', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    devicesRef.value = []
    stubSilverdaw()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('pickDevice selects the device and auto-picks its preferred backend', () => {
    const form = usePreferencesForm()
    const device: UniqueDevice = { name: 'Speakers', backends: ['DirectSound', 'Windows Audio'] }
    form.pickDevice(device)
    expect(form.audioOutputDeviceName.value).toBe('Speakers')
    // 'Windows Audio' outranks 'DirectSound' in BACKEND_PREFERENCE.
    expect(form.audioOutputTypeName.value).toBe('Windows Audio')
  })

  it('hasChanges is false right after load and true once a working ref changes', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    expect(form.hasChanges.value).toBe(false)
    form.toastsEnabled.value = false
    expect(form.hasChanges.value).toBe(true)
  })

  it('save dispatches only the changed deltas', async () => {
    const ui = useUiStore()
    const setFollow = vi.spyOn(ui, 'setFollowPlayback')
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.loggingEnabled.value = true
    await form.save()

    expect(window.silverdaw.setDebugPreferences).toHaveBeenCalledWith({
      loggingEnabled: true,
      devToolsEnabled: false,
      logDirectory: ''
    })
    // Untouched preferences must not be pushed.
    expect(window.silverdaw.setQolPrefs).not.toHaveBeenCalled()
    expect(setFollow).not.toHaveBeenCalled()
  })

  it('save routes a pending audio selection through the device store', async () => {
    const audioDevices = useAudioDeviceStore()
    const selectDevice = vi.spyOn(audioDevices, 'selectDevice').mockImplementation(() => {})
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.pickDevice({ name: 'Speakers', backends: ['Windows Audio'] })
    await form.save()

    expect(selectDevice).toHaveBeenCalledWith('Windows Audio', 'Speakers')
  })

  it('saves per-device MIDI preferences and updates runtime behavior', async () => {
    const midiDevices = useMidiDeviceStore()
    const applyPreferences = vi.spyOn(midiDevices, 'applyDevicePreferences')
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.setMidiScrubAudio('ddj-rb', false)
    form.setMidiCrossfaderDirection('ddj-rb', 'rightToLeft')
    expect(form.hasChanges.value).toBe(true)
    await form.save()

    const expected = {
      'ddj-rb': {
        scrubAudioEnabled: false,
        lockMixerControls: true,
        lockScratchFader: true,
        crossfaderDirection: 'rightToLeft' as const,
        scratchTravelPercent: 75,
        defaultDeck: 'none' as const
      }
    }
    expect(window.silverdaw.setMidiDevicePreferences).toHaveBeenCalledWith(
      'ddj-rb',
      expected['ddj-rb']
    )
    expect(applyPreferences).toHaveBeenCalledWith(expected)
    expect(midiDevices.isScrubAudioEnabled('ddj-rb')).toBe(false)
  })

  it('starts both MIDI locks on and only applies independent opt-outs on save', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    form.setMidiLocks('deck', { lockScratchFader: false })
    expect(form.hasChanges.value).toBe(true)
    form.setMidiLocks('deck', { lockScratchFader: true })
    expect(form.hasChanges.value).toBe(false)
    form.setMidiLocks('deck', { lockMixerControls: false })
    expect(useMidiDeviceStore().devicePreferencesByIdentifier.deck).toBeUndefined()
    await form.save()
    expect(useMidiDeviceStore().devicePreferencesByIdentifier.deck)
      .toMatchObject({ lockMixerControls: false, lockScratchFader: true })
  })

  it('saves the per-device Default deck preference', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.setMidiDefaultDeck('ddj-rb', 'deck2')
    expect(form.hasChanges.value).toBe(true)
    await form.save()

    expect(window.silverdaw.setMidiDevicePreferences).toHaveBeenCalledWith('ddj-rb', {
      scrubAudioEnabled: false,
      lockMixerControls: true,
      lockScratchFader: true,
      crossfaderDirection: 'leftToRight',
      scratchTravelPercent: 75,
      defaultDeck: 'deck2'
    })
  })

  it('saves travel alone for one controller and treats a reset as unchanged', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    form.setMidiScratchTravel('other', 100)
    form.setMidiScratchTravel('other', 75)
    expect(form.hasChanges.value).toBe(false)
    form.setMidiScratchTravel('ddj-rb', 60)
    expect(form.hasChanges.value).toBe(true)
    await form.save()
    expect(window.silverdaw.setMidiDevicePreferences).toHaveBeenCalledTimes(1)
    expect(window.silverdaw.setMidiDevicePreferences).toHaveBeenCalledWith(
      'ddj-rb', expect.objectContaining({ scratchTravelPercent: 60 })
    )
  })

  it('saves only one headphone destination without changing the main audio device', async () => {
    const form = usePreferencesForm()
    const select = vi.spyOn(useAudioDeviceStore(), 'selectDevice')
    await form.loadCurrent()
    const cueOutput = { typeName: 'ASIO', deviceName: 'DDJ-RB ASIO' }
    form.setMidiCueOutput('other', cueOutput)
    form.setMidiCueOutput('ddj-rb', cueOutput)
    expect(form.midiDevicePreferencesDraft.value.other?.cueOutput).toBeUndefined()
    expect(form.hasChanges.value).toBe(true)
    await form.save()
    expect(window.silverdaw.setMidiDevicePreferences).toHaveBeenCalledWith(
      'ddj-rb', expect.objectContaining({ cueOutput })
    )
    expect(select).not.toHaveBeenCalled()
  })

  it('discards per-device MIDI preference drafts', async () => {
    vi.mocked(window.silverdaw.getMidiDevicePreferences).mockResolvedValueOnce({
      'ddj-rb': {
        scrubAudioEnabled: false,
        crossfaderDirection: 'rightToLeft',
        scratchTravelPercent: 75,
        defaultDeck: 'none'
      }
    })
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.setMidiScrubAudio('ddj-rb', true)
    form.setMidiCrossfaderDirection('ddj-rb', 'leftToRight')
    form.setMidiScratchTravel('ddj-rb', 50)
    form.setMidiCueOutput('ddj-rb', { typeName: 'ASIO', deviceName: 'DDJ-RB ASIO' })
    form.discardMidiInputChanges()

    expect(form.midiDevicePreferencesDraft.value['ddj-rb']).toEqual({
      scrubAudioEnabled: false,
      crossfaderDirection: 'rightToLeft',
      scratchTravelPercent: 75,
      defaultDeck: 'none'
    })
  })

  it('save is a no-op against the backend when nothing changed', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    await form.save()
    expect(window.silverdaw.setQolPrefs).not.toHaveBeenCalled()
    expect(window.silverdaw.setDebugPreferences).not.toHaveBeenCalled()
    expect(window.silverdaw.setAutosaveConfig).not.toHaveBeenCalled()
    expect(window.silverdaw.setStemPrefs).not.toHaveBeenCalled()
  })

  it('saves GPU pace separately from the provider and quality preset', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    form.gpuPace.value = 'moderate'
    expect(form.hasChanges.value).toBe(true)
    await form.save()
    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledWith({ gpuPace: 'moderate' })
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({ ...DEFAULTS.stems, gpuPace: 'moderate' })
    const reopened = usePreferencesForm()
    await reopened.loadCurrent()
    expect(reopened.gpuPace.value).toBe('moderate')
    expect(reopened.hasChanges.value).toBe(false)
  })

  it('selects a GPU method in one step even when a different provider was previously disabled', async () => {
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({
      ...DEFAULTS.stems, gpuProvider: 'OpenVINOExecutionProvider'
    })
    const form = usePreferencesForm()
    await form.loadCurrent()
    expect(form.stemMethod.value).toBe('cpu')
    form.stemMethod.value = 'NvTensorRtRtxExecutionProvider'
    expect(form.hasChanges.value).toBe(true)
    expect(window.silverdaw.setStemPrefs).not.toHaveBeenCalled()
    await form.save()
    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledWith({ useGpu: true, gpuProvider: 'NvTensorRtRtxExecutionProvider' })
  })

  it('selects CPU without changing other stem settings', async () => {
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({ ...DEFAULTS.stems, useGpu: true })
    const form = usePreferencesForm()
    await form.loadCurrent()
    expect(form.stemMethod.value).toBe('directml')
    form.stemMethod.value = 'cpu'
    expect(form.hasChanges.value).toBe(true)
    await form.save()
    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledWith({ useGpu: false })
  })

  it('loads stem preferences independently of unrelated preference failures', async () => {
    vi.mocked(window.silverdaw.getQolPrefs).mockRejectedValueOnce(new Error('unavailable'))
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({
      ...DEFAULTS.stems,
      enhanceVocals: true,
      enhanceDrums: true,
      enhanceBass: true,
      enhanceOther: true
    })
    const form = usePreferencesForm()

    await form.loadCurrent()

    expect(form.enhanceVocals.value).toBe(true)
    expect(form.enhanceDrums.value).toBe(true)
    expect(form.enhanceBass.value).toBe(true)
    expect(form.enhanceOther.value).toBe(true)
  })

  it('hydrates stem preferences without waiting for unrelated settings', async () => {
    let resolveQol: ((value: typeof DEFAULTS.qol) => void) | undefined
    vi.mocked(window.silverdaw.getQolPrefs).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveQol = resolve
      })
    )
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({
      ...DEFAULTS.stems,
      enhanceVocals: true,
      enhanceDrums: true,
      enhanceBass: true,
      enhanceOther: true
    })
    const form = usePreferencesForm()

    const loading = form.loadCurrent()
    await vi.waitFor(() => expect(form.enhanceVocals.value).toBe(true))
    expect(form.enhanceDrums.value).toBe(true)
    expect(form.enhanceBass.value).toBe(true)
    expect(form.enhanceOther.value).toBe(true)

    resolveQol?.(structuredClone(DEFAULTS.qol))
    await loading
  })

  it('persists cleanup as disabled regardless of its retained strength', async () => {
    vi.mocked(window.silverdaw.getStemPrefs).mockResolvedValueOnce({
      ...DEFAULTS.stems,
      enhanceVocals: true
    })
    const form = usePreferencesForm()
    await form.loadCurrent()

    form.enhanceVocals.value = false
    await form.save()

    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledWith({
      enhanceVocals: false,
      vocalEnhanceStrength: 'medium'
    })
  })

  it('persists all cleanup changes in one acknowledged update', async () => {
    const form = usePreferencesForm()
    await form.loadCurrent()
    form.enhanceVocals.value = true
    form.enhanceDrums.value = true
    form.enhanceBass.value = true
    form.enhanceOther.value = true

    await form.save()

    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledTimes(1)
    expect(window.silverdaw.setStemPrefs).toHaveBeenCalledWith({
      enhanceVocals: true,
      vocalEnhanceStrength: 'medium',
      enhanceDrums: true,
      drumEnhanceStrength: 'medium',
      enhanceBass: true,
      bassEnhanceStrength: 'medium',
      enhanceOther: true,
      otherEnhanceStrength: 'medium'
    })
  })
})
