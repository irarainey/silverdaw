// Regression coverage for the stem-preference IPC handler. A prior guard only
// compared useGpu/quality before persisting, so toggling a cleanup flag on its
// own was silently dropped — stems were always separated with enhancement OFF.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getName: () => 'silverdaw' },
  dialog: {},
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    on: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn)
  }
}))

import { registerPreferencesHandlers } from '@main/ipc/preferencesHandlers'
import {
  buildDefaultPrefs,
  sanitiseMidiDevicePreferences,
  sanitiseMidiDeckSelections,
  type Preferences
} from '@main/preferences'

describe('preferences IPC: setStems', () => {
  let store: Preferences
  let flush: ReturnType<typeof vi.fn>

  beforeEach(() => {
    handlers.clear()
    store = buildDefaultPrefs()
    flush = vi.fn()
    registerPreferencesHandlers({
      getMainWindow: () => null,
      getStartupLoggingEnabled: () => false,
      getStartupDevToolsEnabled: () => false,
      prefs: {
        get: () => store,
        flushSaveSync: flush,
        schedulePrefsSave: flush
      } as never
    })
  })

  const setStems = (partial: unknown): void => {
    const fn = handlers.get('prefs:setStems')
    expect(fn).toBeTypeOf('function')
    fn?.({}, partial)
  }

  it('persists a cleanup toggle even when useGpu/quality are unchanged', () => {
    expect(store.stems.enhanceVocals).toBe(false)
    setStems({ enhanceVocals: true, vocalEnhanceStrength: 'strong' })
    expect(store.stems.enhanceVocals).toBe(true)
    expect(store.stems.vocalEnhanceStrength).toBe('strong')
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('persists each stem cleanup flag independently', () => {
    setStems({ enhanceDrums: true })
    setStems({ enhanceBass: true })
    setStems({ enhanceOther: true, otherEnhanceStrength: 'light' })
    expect(store.stems.enhanceDrums).toBe(true)
    expect(store.stems.enhanceBass).toBe(true)
    expect(store.stems.enhanceOther).toBe(true)
    expect(store.stems.otherEnhanceStrength).toBe('light')
    expect(flush).toHaveBeenCalledTimes(3)
  })

  it('does not flush when nothing actually changed', () => {
    setStems({ enhanceVocals: false })
    expect(flush).not.toHaveBeenCalled()
  })

  it('persists valid scratch realism and rejects an invalid level', () => {
    const setRealism = handlers.get('prefs:setScratchRealism')
    expect(store.scratchRealism.level).toBe('medium')
    setRealism?.({}, { level: 'high' })
    expect(store.scratchRealism.level).toBe('high')
    expect(flush).toHaveBeenCalledTimes(1)

    setRealism?.({}, { level: 'maximum' })
    expect(store.scratchRealism.level).toBe('high')
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('still persists useGpu and quality changes', () => {
    setStems({ useGpu: true, quality: 'best' })
    expect(store.stems.useGpu).toBe(true)
    expect(store.stems.quality).toBe('best')
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('persists valid per-device MIDI deck selection', () => {
    const setSelection = handlers.get('prefs:setMidiDeckSelection')
    setSelection?.({}, 'ddj-rb', {
      deck1Enabled: false,
      deck2Enabled: true
    })

    expect(store.midiDeckSelections['ddj-rb']).toEqual({
      deck1Enabled: false,
      deck2Enabled: true
    })
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('sanitises corrupt persisted MIDI deck selection', () => {
    expect(sanitiseMidiDeckSelections({
      valid: { deck1Enabled: true, deck2Enabled: false },
      partial: { deck1Enabled: true },
      wrong: 'enabled'
    })).toEqual({
      valid: { deck1Enabled: true, deck2Enabled: false }
    })
  })

  it('persists valid per-device MIDI interaction preferences', () => {
    const setPreferences = handlers.get('prefs:setMidiDevicePreferences')
    setPreferences?.({}, 'ddj-rb', {
      scrubAudioEnabled: false,
      crossfaderDirection: 'rightToLeft',
      scratchTravelPercent: 75,
      defaultDeck: 'deck1'
    })

    for (const scratchTravelPercent of [49, 101, 50.5, '75', null, NaN]) {
      setPreferences?.({}, 'ddj-rb', {
        scrubAudioEnabled: true,
        crossfaderDirection: 'leftToRight',
        scratchTravelPercent,
        defaultDeck: 'deck2'
      })
    }
    expect(store.midiDevicePreferences['ddj-rb']).toEqual({
      scrubAudioEnabled: false,
      lockMixerControls: true,
      lockScratchFader: true,
      crossfaderDirection: 'rightToLeft',
      scratchTravelPercent: 75,
      defaultDeck: 'deck1'
    })
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('persists a complete headphone route and removes it when using the main device', () => {
    const save = handlers.get('prefs:setMidiDevicePreferences')
    const prefs = { scrubAudioEnabled: false, crossfaderDirection: 'leftToRight', defaultDeck: 'none' }
    const cueOutput = { typeName: 'ASIO', deviceName: 'DDJ-RB ASIO' }
    save?.({}, 'deck', { ...prefs, cueOutput })
    save?.({}, 'deck', { ...prefs, cueOutput: { typeName: 'ASIO' } })
    expect(sanitiseMidiDevicePreferences(store.midiDevicePreferences).deck?.cueOutput).toEqual(cueOutput)
    save?.({}, 'deck', prefs)
    expect(store.midiDevicePreferences.deck?.cueOutput).toBeUndefined()
    expect(flush).toHaveBeenCalledTimes(2)
  })

  it('round trips independent control lock opt-outs and rejects non-boolean flags', () => {
    const save = handlers.get('prefs:setMidiDevicePreferences')
    const prefs = { scrubAudioEnabled: false, crossfaderDirection: 'leftToRight', defaultDeck: 'none' }
    save?.({}, 'deck', { ...prefs, lockMixerControls: false, lockScratchFader: false })
    save?.({}, 'deck', { ...prefs, lockScratchFader: 'yes' })
    expect(sanitiseMidiDevicePreferences(store.midiDevicePreferences).deck)
      .toMatchObject({ lockMixerControls: false, lockScratchFader: false })
    save?.({}, 'deck', { ...prefs, lockMixerControls: false, lockScratchFader: true })
    expect(store.midiDevicePreferences.deck?.lockMixerControls).toBe(false)
    expect(store.midiDevicePreferences.deck?.lockScratchFader).toBe(true)
  })

  it('defaults corrupt MIDI device preference fields safely', () => {
    const locks = { lockMixerControls: true, lockScratchFader: true }
    expect(sanitiseMidiDevicePreferences({
      valid: { scrubAudioEnabled: false, crossfaderDirection: 'rightToLeft', defaultDeck: 'deck2' },
      partial: { scrubAudioEnabled: 'no', scratchTravelPercent: 120, cueOutput: { deviceName: '' }, lockMixerControls: 'true' },
      adjusted: { scratchTravelPercent: 60 },
      wrong: 'enabled'
    })).toEqual({
      valid: { ...locks, scrubAudioEnabled: false, crossfaderDirection: 'rightToLeft', defaultDeck: 'deck2', scratchTravelPercent: 75 },
      partial: { ...locks, scrubAudioEnabled: false, crossfaderDirection: 'leftToRight', defaultDeck: 'none', scratchTravelPercent: 75 },
      adjusted: { ...locks, scrubAudioEnabled: false, crossfaderDirection: 'leftToRight', defaultDeck: 'none', scratchTravelPercent: 60 }
    })
  })
})
