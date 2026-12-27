import { describe, expect, it, vi } from 'vitest'

// preferences.ts imports `electron` at module load; stub it so the pure
// validation helpers can be unit-tested in the node environment.
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getName: () => 'silverdaw' } }))

import { buildDefaultPrefs, latencyCalibrationKey, sanitiseKeepAwakeByDevice, sanitiseLatencyCalibrations, sanitiseStemModelDir, sanitiseStemPrefs, sanitiseUiPrefs, MAX_LATENCY_CALIBRATION_MS, type UiPrefs } from '@main/preferences'

const base: UiPrefs = {
  theme: 'dark',
  trackHeaderWidth: 240,
  libraryPanelHeight: 180,
  followPlayback: true,
  showLibraryTileImages: true,
  matchProjectTempoOnDrop: true,
  seedProjectTempoFromFirstClip: true,
  alignClipsToGridOnAnalysis: true,
  cleanupProjectFiles: false,
  defaultProjectSampleRate: 44100,
  skipButtonTarget: 'timelineEnds',
  waveformDisplayMode: 'summary',
  libraryPanelCollapsed: false,
  rulerShowsTime: false,
  fileBrowserFolders: [],
  fileBrowserColumnWidths: {}
}

describe('sanitiseUiPrefs', () => {
  it('opens legacy preferences in dark and preserves a chosen theme across partial writes', () => {
    const legacy = sanitiseUiPrefs({ followPlayback: false }, buildDefaultPrefs().ui)
    expect(legacy.theme).toBe('dark')
    const light = sanitiseUiPrefs({ theme: 'light' }, legacy)
    expect(light.theme).toBe('light')
    expect(sanitiseUiPrefs({ theme: 'system' }, light).theme).toBe('light')
    expect(sanitiseUiPrefs({ trackHeaderWidth: 300 }, light).theme).toBe('light')
    expect(sanitiseUiPrefs({ theme: 'dark' }, light).theme).toBe('dark')
  })

  it('returns the base unchanged for a non-object partial', () => {
    expect(sanitiseUiPrefs(undefined, base)).toEqual(base)
    expect(sanitiseUiPrefs(null, base)).toEqual(base)
    expect(sanitiseUiPrefs(42, base)).toEqual(base)
  })

  it('keeps base values for missing fields (partial merge)', () => {
    const result = sanitiseUiPrefs({ followPlayback: false }, base)
    expect(result.followPlayback).toBe(false)
    expect(result.trackHeaderWidth).toBe(base.trackHeaderWidth)
    expect(result.defaultProjectSampleRate).toBe(44100)
  })

  it('preserves added file browser folders when an unrelated field is pushed', () => {
    // The renderer's UI-prefs push never carries fileBrowserFolders, so a routine
    // panel-resize save must not wipe the browsed folders off disk.
    const withFolders: UiPrefs = { ...base, fileBrowserFolders: ['C:\\Music', 'D:\\Samples'] }

    const result = sanitiseUiPrefs({ libraryPanelHeight: 240 }, withFolders)

    expect(result.libraryPanelHeight).toBe(240)
    expect(result.fileBrowserFolders).toEqual(['C:\\Music', 'D:\\Samples'])
  })

  it('drops non-absolute and non-string file browser folders', () => {
    const result = sanitiseUiPrefs(
      { fileBrowserFolders: ['C:\\Music', 'relative\\path', 42, null, ''] },
      base
    )

    expect(result.fileBrowserFolders).toEqual(['C:\\Music'])
  })

  it('replaces the folder list when a valid one is supplied', () => {
    const withFolders: UiPrefs = { ...base, fileBrowserFolders: ['C:\\Music'] }

    expect(sanitiseUiPrefs({ fileBrowserFolders: [] }, withFolders).fileBrowserFolders).toEqual([])
    expect(
      sanitiseUiPrefs({ fileBrowserFolders: ['D:\\Samples'] }, withFolders).fileBrowserFolders
    ).toEqual(['D:\\Samples'])
  })

  it('widens legacy track headers to fit the controls and rounds valid widths', () => {
    expect(sanitiseUiPrefs({ trackHeaderWidth: 193 }, base).trackHeaderWidth).toBe(212)
    expect(sanitiseUiPrefs({ trackHeaderWidth: 9999 }, base).trackHeaderWidth).toBe(480)
    expect(sanitiseUiPrefs({ trackHeaderWidth: 230.7 }, base).trackHeaderWidth).toBe(231)
  })

  it('clamps libraryPanelHeight into range', () => {
    expect(sanitiseUiPrefs({ libraryPanelHeight: 0 }, base).libraryPanelHeight).toBe(80)
    expect(sanitiseUiPrefs({ libraryPanelHeight: 100000 }, base).libraryPanelHeight).toBe(2000)
  })

  it('keeps Files column overrides through unrelated saves and validates only known widths', () => {
    const resized = sanitiseUiPrefs({
      fileBrowserColumnWidths: { tags: 234.6, genre: -1, name: 99999, artist: 'bad', other: 200 }
    }, base)
    expect(resized.fileBrowserColumnWidths).toEqual({ tags: 235, genre: 76, name: 2048 })
    expect(sanitiseUiPrefs({ libraryPanelHeight: 400 }, resized).fileBrowserColumnWidths)
      .toEqual(resized.fileBrowserColumnWidths)
    expect(sanitiseUiPrefs({ fileBrowserColumnWidths: { tags: 240 } }, resized).fileBrowserColumnWidths)
      .toEqual({ tags: 240 })
  })

  it('falls back to base for non-numeric / non-finite numeric fields', () => {
    expect(sanitiseUiPrefs({ trackHeaderWidth: 'big' }, base).trackHeaderWidth).toBe(base.trackHeaderWidth)
    expect(sanitiseUiPrefs({ libraryPanelHeight: Number.NaN }, base).libraryPanelHeight).toBe(180)
  })

  it('falls back to base for wrong-typed booleans', () => {
    expect(sanitiseUiPrefs({ followPlayback: 'yes' }, base).followPlayback).toBe(true)
    expect(sanitiseUiPrefs({ libraryPanelCollapsed: 1 }, base).libraryPanelCollapsed).toBe(false)
  })

  it('only accepts whitelisted sample rates', () => {
    expect(sanitiseUiPrefs({ defaultProjectSampleRate: 48000 }, base).defaultProjectSampleRate).toBe(48000)
    expect(sanitiseUiPrefs({ defaultProjectSampleRate: 96000 }, base).defaultProjectSampleRate).toBe(44100)
    expect(sanitiseUiPrefs({ defaultProjectSampleRate: '48000' }, base).defaultProjectSampleRate).toBe(44100)
  })

  it('only accepts valid enum values', () => {
    expect(sanitiseUiPrefs({ skipButtonTarget: 'markers' }, base).skipButtonTarget).toBe('markers')
    expect(sanitiseUiPrefs({ skipButtonTarget: 'bogus' }, base).skipButtonTarget).toBe('timelineEnds')
    expect(sanitiseUiPrefs({ waveformDisplayMode: 'stereo' }, base).waveformDisplayMode).toBe('stereo')
    expect(sanitiseUiPrefs({ waveformDisplayMode: 'bogus' }, base).waveformDisplayMode).toBe('summary')
  })

  it('only accepts a boolean ruler time preference', () => {
    expect(sanitiseUiPrefs({ rulerShowsTime: true }, base).rulerShowsTime).toBe(true)
    expect(sanitiseUiPrefs({ rulerShowsTime: 'yes' }, base).rulerShowsTime).toBe(false)
  })

  it('ignores unknown extra keys', () => {
    const result = sanitiseUiPrefs({ hax: true, __proto__: { polluted: true } }, base)
    expect(result).toEqual(base)
    expect((result as unknown as Record<string, unknown>).hax).toBeUndefined()
  })
})

describe('sanitiseStemPrefs', () => {
  const stemBase = buildDefaultPrefs().stems

  it.each(['auto', 'WebGpuExecutionProvider', 'AMDGPUExecutionProvider', 'amd-directx'])(
    'migrates %s without enabling acceleration for CPU users', gpuProvider => {
      const base = sanitiseStemPrefs({ gpuProvider: 'OpenVINOExecutionProvider' }, stemBase)
      for (const useGpu of [false, true]) {
        expect(sanitiseStemPrefs({ useGpu, gpuProvider }, base)).toMatchObject({ useGpu, gpuProvider: 'directml' })
      }
    }
  )

  it.each([false, true])('migrates AMD Hybrid to HIP with useGpu=%s', useGpu => {
    const migrated = sanitiseStemPrefs({ useGpu, gpuProvider: 'amd-hybrid' }, stemBase)
    expect(migrated).toMatchObject({ useGpu, gpuProvider: 'amd-hip' })
    expect(sanitiseStemPrefs(migrated, stemBase)).toEqual(migrated)
  })

  it('defaults older GPU preferences to DirectML and preserves a valid provider on partial updates', () => {
    expect(sanitiseStemPrefs({ useGpu: true }, stemBase).gpuProvider).toBe('directml')
    const selected = sanitiseStemPrefs({ gpuProvider: 'OpenVINOExecutionProvider' }, stemBase)
    expect(sanitiseStemPrefs({ quality: 'fast' }, selected).gpuProvider).toBe('OpenVINOExecutionProvider')
    expect(sanitiseStemPrefs({ gpuProvider: 'unknown' }, selected).gpuProvider).toBe('OpenVINOExecutionProvider')
    expect(sanitiseStemPrefs({ gpuProvider: 'directml' }, selected).gpuProvider).toBe('directml')
  })

  it('defaults old preferences to full pace and rejects unsupported values without losing the setting', () => {
    expect(sanitiseStemPrefs({ useGpu: true }, stemBase).gpuPace).toBe('full')
    const gentle = sanitiseStemPrefs({ gpuPace: 'gentle' }, stemBase)
    expect(sanitiseStemPrefs({ gpuPace: 0 }, gentle).gpuPace).toBe('gentle')
    expect(sanitiseStemPrefs({ quality: 'fast' }, gentle).gpuPace).toBe('gentle')
  })

  it('ignores the retired preload switch without resetting other stem settings', () => {
    expect(sanitiseStemPrefs({ preloadModels: false, quality: 'fast' }, stemBase))
      .toEqual({ ...stemBase, quality: 'fast' })
  })

  it('keeps the base for a non-object partial', () => {
    expect(sanitiseStemPrefs(undefined, stemBase)).toEqual(stemBase)
    expect(sanitiseStemPrefs(42, stemBase)).toEqual(stemBase)
  })

  it('accepts a valid boolean and falls back for the wrong type', () => {
    expect(sanitiseStemPrefs({ useGpu: true }, stemBase).useGpu).toBe(true)
    expect(sanitiseStemPrefs({ useGpu: 'yes' }, stemBase).useGpu).toBe(false)
    expect(
      sanitiseStemPrefs({ useGpu: true }, { ...stemBase, useGpu: true, quality: 'best' }).useGpu
    ).toBe(true)
  })

  it('accepts a valid quality preset and falls back for an unknown value', () => {
    expect(sanitiseStemPrefs({ quality: 'best' }, stemBase).quality).toBe('best')
    expect(sanitiseStemPrefs({ quality: 'fast' }, stemBase).quality).toBe('fast')
    expect(sanitiseStemPrefs({ quality: 'ultra' }, stemBase).quality).toBe('balanced')
    expect(
      sanitiseStemPrefs({ quality: 99 }, { ...stemBase, quality: 'best' }).quality
    ).toBe('best')
  })

  it('accepts vocal-cleanup settings and falls back for wrong types', () => {
    expect(sanitiseStemPrefs({ enhanceVocals: true }, stemBase).enhanceVocals).toBe(true)
    expect(sanitiseStemPrefs({ enhanceVocals: 'yes' }, stemBase).enhanceVocals).toBe(false)
    expect(
      sanitiseStemPrefs({ vocalEnhanceStrength: 'strong' }, stemBase).vocalEnhanceStrength
    ).toBe('strong')
    expect(
      sanitiseStemPrefs({ vocalEnhanceStrength: 'ultra' }, stemBase).vocalEnhanceStrength
    ).toBe('medium')
  })

  it('accepts drum-cleanup settings and falls back for wrong types', () => {
    expect(sanitiseStemPrefs({ enhanceDrums: true }, stemBase).enhanceDrums).toBe(true)
    expect(sanitiseStemPrefs({ enhanceDrums: 'yes' }, stemBase).enhanceDrums).toBe(false)
    expect(
      sanitiseStemPrefs({ drumEnhanceStrength: 'strong' }, stemBase).drumEnhanceStrength
    ).toBe('strong')
    expect(
      sanitiseStemPrefs({ drumEnhanceStrength: 'ultra' }, stemBase).drumEnhanceStrength
    ).toBe('medium')
  })

  it('accepts bass-cleanup settings and falls back for wrong types', () => {
    expect(sanitiseStemPrefs({ enhanceBass: true }, stemBase).enhanceBass).toBe(true)
    expect(sanitiseStemPrefs({ enhanceBass: 'yes' }, stemBase).enhanceBass).toBe(false)
    expect(
      sanitiseStemPrefs({ bassEnhanceStrength: 'strong' }, stemBase).bassEnhanceStrength
    ).toBe('strong')
    expect(
      sanitiseStemPrefs({ bassEnhanceStrength: 'ultra' }, stemBase).bassEnhanceStrength
    ).toBe('medium')
  })

  it('accepts other-cleanup settings and falls back for wrong types', () => {
    expect(sanitiseStemPrefs({ enhanceOther: true }, stemBase).enhanceOther).toBe(true)
    expect(sanitiseStemPrefs({ enhanceOther: 'yes' }, stemBase).enhanceOther).toBe(false)
    expect(
      sanitiseStemPrefs({ otherEnhanceStrength: 'strong' }, stemBase).otherEnhanceStrength
    ).toBe('strong')
    expect(
      sanitiseStemPrefs({ otherEnhanceStrength: 'ultra' }, stemBase).otherEnhanceStrength
    ).toBe('medium')
  })
})

describe('sanitiseStemModelDir', () => {
  it('returns a trimmed non-empty string', () => {
    expect(sanitiseStemModelDir('  C:/models/htdemucs  ')).toBe('C:/models/htdemucs')
  })

  it('returns undefined for empty / non-string input', () => {
    expect(sanitiseStemModelDir('')).toBeUndefined()
    expect(sanitiseStemModelDir('   ')).toBeUndefined()
    expect(sanitiseStemModelDir(undefined)).toBeUndefined()
    expect(sanitiseStemModelDir(123)).toBeUndefined()
  })
})

describe('sanitiseKeepAwakeByDevice', () => {
  it('keeps only devices explicitly enabled (value === true), keyed by a non-empty name', () => {
    expect(
      sanitiseKeepAwakeByDevice({ 'USB DAC': true, 'Speakers (Realtek)': false })
    ).toEqual({ 'USB DAC': true })
  })

  it('drops false entries (off is the default) and trims device names', () => {
    expect(sanitiseKeepAwakeByDevice({ '  USB DAC  ': true, Onboard: false })).toEqual({
      'USB DAC': true
    })
  })

  it('drops empty names and wrong-typed values, and tolerates non-object input', () => {
    expect(sanitiseKeepAwakeByDevice({ '': true, Good: 'on', Fine: true })).toEqual({
      Fine: true
    })
    expect(sanitiseKeepAwakeByDevice(undefined)).toEqual({})
    expect(sanitiseKeepAwakeByDevice(42)).toEqual({})
    expect(sanitiseKeepAwakeByDevice(null)).toEqual({})
  })
})

// Latency calibration (ADR 0030, Amendment 17). A calibration drags every recorded take, so a
// corrupt or implausible stored value must be dropped rather than trusted.
describe('sanitiseLatencyCalibrations', () => {
  const good = {
    roundTripMs: 96,
    manual: false,
    sampleRate: 48000,
    measuredAt: '2026-01-01T00:00:00.000Z'
  }

  it('keeps a well-formed entry as it stands', () => {
    expect(sanitiseLatencyCalibrations({ 'mic\u0000speakers': good })).toEqual({
      'mic\u0000speakers': good
    })
  })

  it('drops entries whose round trip is missing, negative or beyond a plausible delay', () => {
    expect(
      sanitiseLatencyCalibrations({
        a: { ...good, roundTripMs: -1 },
        b: { ...good, roundTripMs: MAX_LATENCY_CALIBRATION_MS + 1 },
        c: { ...good, roundTripMs: 'lots' },
        d: { manual: true }
      })
    ).toEqual({})
  })

  it('defaults the descriptive fields rather than dropping an otherwise usable figure', () => {
    expect(sanitiseLatencyCalibrations({ k: { roundTripMs: 96 } })).toEqual({
      k: { roundTripMs: 96, manual: false, sampleRate: 0, measuredAt: '' }
    })
  })

  it('drops empty keys and tolerates non-object input', () => {
    expect(sanitiseLatencyCalibrations({ '  ': good })).toEqual({})
    expect(sanitiseLatencyCalibrations(undefined)).toEqual({})
    expect(sanitiseLatencyCalibrations(42)).toEqual({})
  })
})

describe('latencyCalibrationKey', () => {
  // Both device names take part: the same microphone through a different output is a
  // different round trip, and sharing a key would silently apply the wrong figure.
  it('distinguishes the same input paired with different outputs', () => {
    expect(latencyCalibrationKey('Mic', 'Speakers')).not.toBe(latencyCalibrationKey('Mic', 'DAC'))
  })

  it('treats missing and blank device names the same, so a half-known pair cannot collide', () => {
    expect(latencyCalibrationKey(null, ' Speakers ')).toBe(latencyCalibrationKey('', 'Speakers'))
  })
})
