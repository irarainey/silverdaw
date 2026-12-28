import { describe, expect, it } from 'vitest'
import {
  isClipRemovedPayload,
  isClipWarpAppliedPayload,
  isBridgeInboundType,
  isClipAckPayload,
  isEngineErrorPayload,
  isEngineAudioStatusPayload,
  isLibraryItemAnalysisPayload,
  FileAnalysedSchema,
  isMixdownDonePayload,
  TrackExportStartSchema,
  isMidiDevicesListPayload,
  isMidiMessagePayload,
  isMidiControlPayload,
  isMidiDeckSelectionPayload,
  isPlayheadUpdatePayload,
  isPongPayload,
  isPreviewEndedPayload,
  isPreviewPositionPayload,
  isPreviewStatePayload,
  isProjectBpmAppliedPayload,
  isProjectDirtyPayload,
  isProjectLoadFailedPayload,
  isProjectRenamedPayload,
  isProjectSavedPayload,
  isProjectViewStateSavedPayload,
  isProjectStatePayload,
  isReadyPayload,
  isTrackPunchAppliedPayload,
  isSampleSavedPayload,
  isScratchSourcePeaksReadyPayload,
  isStemProgressPayload,
  isStemPartialPayload,
  isStemReadyPayload,
  isStemFailedPayload,
  isTrackAddedPayload,
  isTrackGainAppliedPayload,
  isTrackRemovedPayload,
  isWaveformFailedPayload,
  isWaveformReadyPayload,
  type BridgeInboundType
} from '@shared/bridge-protocol'

const INBOUND_TYPES = {
  READY: true,
  PROJECT_STATE: true,
  PLAYHEAD_UPDATE: true,
  CLIP_ADDED: true,
  CLIP_ADD_FAILED: true,
  TRACK_ADDED: true,
  TRACK_REMOVED: true,
  CLIP_REMOVED: true,
  TRACK_GAIN_APPLIED: true,
  TRACK_MUTE_APPLIED: true,
  TRACK_SOLO_APPLIED: true,
  PROJECT_SAVED: true,
  PROJECT_VIEW_STATE_SAVED: true,
  PROJECT_AUTOSAVED: true,
  PROJECT_LOAD_FAILED: true,
  PROJECT_IMPORT_SOURCE_MANIFEST: true,
  PROJECT_IMPORT_SOURCE_FAILED: true,
  PROJECT_IMPORT_COMPLETED: true,
  PROJECT_RENAMED: true,
  PROJECT_DIRTY: true,
  WAVEFORM_READY: true,
  WAVEFORM_FAILED: true,
  CLIP_EDITOR_PEAKS_READY: true,
  SAMPLE_SAVED: true,
  LIBRARY_ITEM_ANALYSIS: true,
  FILE_ANALYSED: true,
  LIBRARY_ITEM_ATTRIBUTION: true,
  TEMPO_CORRECTION_APPLIED: true,
  CLIP_WARP_APPLIED: true,
  PROJECT_BPM_APPLIED: true,
  PREVIEW_STATE: true,
  PREVIEW_POSITION: true,
  PREVIEW_ENDED: true,
  AUDIO_DEVICES_LIST: true,
  AUDIO_DEVICE_CHANGED: true,
  MIDI_DEVICES_LIST: true,
  MIDI_MESSAGE: true,
  MIDI_POSITION_RESULT: true,
  MIDI_CONTROL: true,
  MIDI_DECK_SELECTION: true,
  EDIT_UNDO_STATE: true,
  AUDIO_FILE_PROBED: true,
  MIXDOWN_PROGRESS: true,
  TRACK_EXPORT_READY: true,
  MIXDOWN_DONE: true,
  MIXDOWN_FAILED: true,
  STEM_PROVIDER_STATUS: true,
  STEM_PROGRESS: true,
  STEM_PARTIAL: true,
  STEM_READY: true,
  STEM_FAILED: true,
  CHANNEL_SPLIT_READY: true,
  CHANNEL_SPLIT_FAILED: true,
  MASTER_LEVEL: true,
  TRACK_LEVELS: true,
  TRACK_SENDS_APPLIED: true,
  TRACK_TONE_APPLIED: true,
  TRACK_LEVELER_APPLIED: true,
  TRACK_PUNCH_APPLIED: true,
  TRACK_SATURATION_APPLIED: true,
  TRACK_BIT_CRUSHER_APPLIED: true,
  TRACK_PAN_APPLIED: true,
  TRACK_AUTOMATION_APPLIED: true,
  CLIP_ENVELOPE_APPLIED: true,
  PROJECT_REVERB_APPLIED: true,
  PROJECT_DELAY_APPLIED: true,
  PROJECT_MIX_GLUE_APPLIED: true,
  PONG: true,
  ENGINE_ERROR: true,
  ENGINE_AUDIO_STATUS: true,
  SCRATCH_SESSION_STATE: true,
  SCRATCH_PATTERN_RECORDED: true,
  SCRATCH_SOURCE_PEAKS_READY: true,
  RECORD_INPUTS_LIST: true,
  RECORD_SESSION_STATE: true,
  RECORD_INPUT_LEVEL: true,
  RECORD_RECORDING_READY: true,
  RECORD_CALIBRATE_STATE: true,
  PLUGIN_LIST: true,
  PLUGIN_SCAN_PROGRESS: true,
  PLUGIN_NOTICE: true,
  TRACK_PLUGIN_BYPASS_APPLIED: true
} satisfies Record<BridgeInboundType, true>

describe('isBridgeInboundType', () => {
  it('accepts every inbound type', () => {
    for (const t of Object.keys(INBOUND_TYPES)) {
      expect(isBridgeInboundType(t)).toBe(true)
    }
  })

  it('rejects unknown strings', () => {
    expect(isBridgeInboundType('NOT_REAL')).toBe(false)
  })

  it('rejects non-strings', () => {
    expect(isBridgeInboundType(42)).toBe(false)
    expect(isBridgeInboundType(null)).toBe(false)
    expect(isBridgeInboundType(undefined)).toBe(false)
  })
})

describe('isReadyPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isReadyPayload({ version: '0.1.0' })).toBe(true)
  })

  describe('isScratchSourcePeaksReadyPayload', () => {
    const payload = {
      sessionId: 'session-1',
      cachePath: 'C:\\Users\\example\\AppData\\Roaming\\Silverdaw\\peaks\\source.peaks',
      peakCount: 1_000,
      peaksPerSecond: 500,
      sampleRate: 48_000
    }

    it('accepts a disk-backed source-waveform envelope', () => {
      expect(isScratchSourcePeaksReadyPayload(payload)).toBe(true)
    })

    it('rejects an incomplete envelope', () => {
      expect(isScratchSourcePeaksReadyPayload({ ...payload, cachePath: '' })).toBe(false)
    })
  })

  describe('isTrackPunchAppliedPayload', () => {
    it('accepts only a clamped Punch acknowledgement', () => {
      expect(isTrackPunchAppliedPayload({ trackId: 'track-1', amount: 0.6, ok: true })).toBe(true)
      expect(isTrackPunchAppliedPayload({ trackId: 'track-1', amount: 1.1, ok: true })).toBe(false)
    })
  })

  it('rejects missing or wrong-typed version', () => {
    expect(isReadyPayload({})).toBe(false)
    expect(isReadyPayload({ version: 1 })).toBe(false)
  })
})

describe('track export encoding settings', () => {
  const base = { sampleRate: 44100, includeEffects: true, tailSeconds: 0, trackLabels: { t1: 'Lead' } }
  it('passes through the range opt-in only as a boolean', () => {
    expect(TrackExportStartSchema.parse({ ...base, bitDepth: 24, selectionOnly: true }).selectionOnly).toBe(true)
    expect(TrackExportStartSchema.safeParse({ ...base, bitDepth: 24, selectionOnly: 'true' }).success).toBe(false)
  })
  it('only accepts whole tail seconds from 0 through 60', () => {
    const accepts = (tailSeconds: number) => TrackExportStartSchema.safeParse({ ...base, bitDepth: 24, tailSeconds }).success
    for (const seconds of [0, 1, 60]) expect(accepts(seconds)).toBe(true)
    for (const seconds of [-1, 0.5, 61]) expect(accepts(seconds)).toBe(false)
  })

  it('accepts existing WAV requests and rejects incompatible encoding parameters', () => {
    expect(TrackExportStartSchema.parse({ ...base, bitDepth: 32 }).format).toBe('wav')
    for (const settings of [{ format: 'flac', bitDepth: 32 }, { format: 'mp3', bitDepth: 24 },
      { format: 'mp3', bitrateKbps: 999 }, { format: 'ogg', bitDepth: 16 }]) {
      expect(TrackExportStartSchema.safeParse({ ...base, ...settings }).success).toBe(false)
    }
  })
})

describe('isMixdownDonePayload', () => {
  const basePayload = {
    filePath: 'C:\\exports\\mix.wav',
    durationMs: 12_000
  }

  it('accepts an optional export warning', () => {
    expect(isMixdownDonePayload(basePayload)).toBe(true)
    expect(isMixdownDonePayload({
      ...basePayload,
      warning: 'Metadata could not be applied; the audio was exported without tags.'
    })).toBe(true)
  })

  it('rejects a non-string export warning', () => {
    expect(isMixdownDonePayload({ ...basePayload, warning: true })).toBe(false)
  })
})

describe('isMidiDevicesListPayload', () => {
  it('accepts an inputs array with status and activity', () => {
    expect(isMidiDevicesListPayload({ inputs: [] })).toBe(true)
    expect(isMidiDevicesListPayload({
      inputs: [{
        name: 'Launchkey MK3',
        identifier: 'launchkey',
        connected: true,
        enabled: true,
        manufacturer: 'Novation',
        controllerProfile: null,
        lastActivityMs: 1234
      }]
    })).toBe(true)
  })

  describe('isMidiControlPayload', () => {
    it('accepts mapped button, relative, pad, and absolute controls', () => {
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1234,
        kind: 'button',
        control: 'playPause',
        deck: 1,
        pressed: true
      })).toBe(true)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1234,
        kind: 'button',
        control: 'browsePress',
        deck: null,
        pressed: true
      })).toBe(true)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1235,
        kind: 'relative',
        control: 'jogScratch',
        deck: 2,
        value: -3
      })).toBe(true)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1236,
        kind: 'button',
        control: 'markerToggle',
        deck: 2,
        pad: 8,
        pressed: true
      })).toBe(true)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1237,
        kind: 'absolute',
        control: 'toneBass',
        deck: 1,
        value: 0.5
      })).toBe(true)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1238,
        kind: 'absolute',
        control: 'crossfader',
        deck: null,
        value: 0.5
      })).toBe(true)
    })

    describe('isMidiDeckSelectionPayload', () => {
      it('accepts independent persisted deck states', () => {
        expect(isMidiDeckSelectionPayload({
          deviceIdentifier: 'ddj-rb',
          deck1Enabled: false,
          deck2Enabled: true
        })).toBe(true)
      })

      it('rejects missing deck state', () => {
        expect(isMidiDeckSelectionPayload({
          deviceIdentifier: 'ddj-rb',
          deck1Enabled: true
        })).toBe(false)
      })
    })

    it('rejects invalid decks and mismatched payload shapes', () => {
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1234,
        kind: 'button',
        control: 'playPause',
        deck: 3,
        pressed: true
      })).toBe(false)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1234,
        kind: 'button',
        control: 'markerJump',
        deck: 1,
        pressed: true
      })).toBe(false)
      expect(isMidiControlPayload({
        deviceIdentifier: 'ddj-rb',
        timestampMs: 1234,
        kind: 'relative',
        control: 'jogScratch',
        deck: 1,
        pressed: true
      })).toBe(false)
    })
  })

  describe('isMidiMessagePayload', () => {
    it('accepts a MIDI control-change message', () => {
      expect(isMidiMessagePayload({
        deviceIdentifier: 'controller',
        timestampMs: 1234,
        statusByte: 0xb0,
        data1: 74,
        data2: 127
      })).toBe(true)
    })

    it('accepts absent data bytes and rejects invalid byte ranges', () => {
      expect(isMidiMessagePayload({
        deviceIdentifier: 'controller',
        timestampMs: 1234,
        statusByte: 0xfa,
        data1: null,
        data2: null
      })).toBe(true)
      expect(isMidiMessagePayload({
        deviceIdentifier: 'controller',
        timestampMs: 1234,
        statusByte: 256,
        data1: null,
        data2: null
      })).toBe(false)
    })
  })

  it('rejects a missing or wrong-typed inputs field', () => {
    expect(isMidiDevicesListPayload({})).toBe(false)
    expect(isMidiDevicesListPayload({ inputs: [{ name: 'Launchkey' }] })).toBe(false)
    expect(isMidiDevicesListPayload(null)).toBe(false)
  })
})

describe('isPongPayload', () => {
  it('accepts a numeric nonce id', () => {
    expect(isPongPayload({ id: 0 })).toBe(true)
    expect(isPongPayload({ id: 1234 })).toBe(true)
  })

  it('rejects missing or wrong-typed id', () => {
    expect(isPongPayload({})).toBe(false)
    expect(isPongPayload({ id: '1' })).toBe(false)
    expect(isPongPayload(null)).toBe(false)
  })
})

describe('isEngineErrorPayload', () => {
  it('accepts a message with optional context', () => {
    expect(isEngineErrorPayload({ message: 'boom' })).toBe(true)
    expect(isEngineErrorPayload({ message: 'boom', context: 'CLIP_ADD' })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isEngineErrorPayload({})).toBe(false)
    expect(isEngineErrorPayload({ message: 42 })).toBe(false)
    expect(isEngineErrorPayload({ message: 'ok', context: 7 })).toBe(false)
  })
})

describe('isEngineAudioStatusPayload', () => {
  it('accepts the known states', () => {
    expect(isEngineAudioStatusPayload({ state: 'starting' })).toBe(true)
    expect(isEngineAudioStatusPayload({ state: 'ready' })).toBe(true)
    expect(isEngineAudioStatusPayload({ state: 'failed' })).toBe(true)
    expect(isEngineAudioStatusPayload({ state: 'no_device' })).toBe(true)
  })

  it('rejects unknown or missing state', () => {
    expect(isEngineAudioStatusPayload({})).toBe(false)
    expect(isEngineAudioStatusPayload({ state: 'nope' })).toBe(false)
    expect(isEngineAudioStatusPayload({ state: 1 })).toBe(false)
  })
})

describe('isPlayheadUpdatePayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isPlayheadUpdatePayload({ positionMs: 0, isPlaying: false })).toBe(true)
  })

  it('rejects missing fields', () => {
    expect(isPlayheadUpdatePayload({ positionMs: 0 })).toBe(false)
    expect(isPlayheadUpdatePayload({ isPlaying: false })).toBe(false)
  })

  it('rejects wrong-typed fields', () => {
    expect(isPlayheadUpdatePayload({ positionMs: '0', isPlaying: false })).toBe(false)
  })
})

describe('isClipAckPayload', () => {
  it('accepts a success ack (no error field)', () => {
    expect(isClipAckPayload({ trackId: 't1', clipId: 'c1', libraryItemId: 'l1', ok: true })).toBe(true)
  })

  it('accepts a failure ack with an error string', () => {
    expect(
      isClipAckPayload({ trackId: 't1', clipId: 'c1', libraryItemId: 'l1', ok: false, error: 'boom' })
    ).toBe(true)
  })

  it('rejects an ack with a non-string error', () => {
    expect(
      isClipAckPayload({ trackId: 't1', clipId: 'c1', libraryItemId: 'l1', ok: false, error: 42 })
    ).toBe(false)
  })

  it('rejects missing required fields', () => {
    expect(isClipAckPayload({ clipId: 'c1', libraryItemId: 'l1', ok: true })).toBe(false)
    expect(isClipAckPayload({ trackId: 't1', libraryItemId: 'l1', ok: true })).toBe(false)
    expect(isClipAckPayload({ trackId: 't1', clipId: 'c1', ok: true })).toBe(false)
    expect(isClipAckPayload({ trackId: 't1', clipId: 'c1', libraryItemId: 'l1' })).toBe(false)
  })
})

describe('isTrackAddedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isTrackAddedPayload({ trackId: 't1', ok: true })).toBe(true)
    expect(isTrackAddedPayload({ trackId: 't1', ok: false })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isTrackAddedPayload({ trackId: 't1' })).toBe(false)
    expect(isTrackAddedPayload({ ok: true })).toBe(false)
  })
})

describe('isTrackRemovedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isTrackRemovedPayload({ trackId: 't1', ok: true })).toBe(true)
    expect(isTrackRemovedPayload({ trackId: 't1', ok: false })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isTrackRemovedPayload({ trackId: 't1' })).toBe(false)
    expect(isTrackRemovedPayload({ ok: true })).toBe(false)
    expect(isTrackRemovedPayload({ trackId: 1, ok: true })).toBe(false)
    expect(isTrackRemovedPayload({ trackId: 't1', ok: 'yes' })).toBe(false)
  })
})

describe('isTrackGainAppliedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isTrackGainAppliedPayload({ trackId: 't1', gain: 0.5, ok: true })).toBe(true)
    expect(isTrackGainAppliedPayload({ trackId: 't1', gain: 0, ok: false })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isTrackGainAppliedPayload({ trackId: 't1', gain: 0.5 })).toBe(false)
    expect(isTrackGainAppliedPayload({ trackId: 't1', ok: true })).toBe(false)
    expect(isTrackGainAppliedPayload({ gain: 0.5, ok: true })).toBe(false)
    expect(isTrackGainAppliedPayload({ trackId: 't1', gain: '0.5', ok: true })).toBe(false)
  })
})

describe('isProjectStatePayload', () => {
  const base = { filePath: null as string | null, name: 'Untitled' }

  it('accepts an empty project', () => {
    expect(isProjectStatePayload({ ...base, tracks: [] })).toBe(true)
  })

  it('accepts a project with filePath and reset flag', () => {
    expect(
      isProjectStatePayload({ filePath: '/p/x.silverdaw', name: 'x', reset: true, tracks: [] })
    ).toBe(true)
  })

  it('accepts tracks with clips', () => {
    expect(
      isProjectStatePayload({
        ...base,
        markers: [{ id: 'm1', positionMs: 1250 }],
        library: [
          {
            id: 'l1',
            filePath: '/sample.wav',
            kind: 'source',
            fileName: 'sample.wav',
            durationMs: 1000,
            sampleRate: 44100,
            channelCount: 2,
            key: 'C minor',
            bpm: 124.5,
            beats: [0.25, 0.75],
            beatAnchorSec: 0.25,
            playbackFilePath: '/cache/sample.wav',
            variableTempo: true,
            unresolved: false
          },
          {
            id: 'l2',
            filePath: '/sample.wav',
            kind: 'clip',
            name: 'Sample chop',
            fileName: 'sample.wav',
            durationMs: 500,
            sourceItemId: 'l1',
            sourceClipId: 'c1',
            sourceInMs: 250,
            sourceDurationMs: 500
          }
        ],
        tracks: [
          {
            id: 't1',
            gain: 1.0,
            clips: [
              {
                id: 'c1',
                libraryItemId: 'l1',
                offsetMs: 0,
                inMs: 25,
                durationMs: 1000,
                colorIndex: 4,
                unresolved: true
              }
            ]
          }
        ]
      })
    ).toBe(true)
  })

  it('accepts beat repeat regions and rejects invalid timing or divisions', () => {
    const track = { id: 't1', gain: 1.0, clips: [] }
    expect(isProjectStatePayload({
      ...base,
      tracks: [{
        ...track,
        beatRepeats: [{ id: 'repeat-1', startBeat: 4, lengthBeats: 4, division: '1/8' }]
      }]
    })).toBe(true)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{
        ...track,
        beatRepeats: [{ id: 'repeat-1', startBeat: -1, lengthBeats: 4, division: '1/8' }]
      }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{
        ...track,
        beatRepeats: [{ id: 'repeat-1', startBeat: 4, lengthBeats: 0, division: '1/8' }]
      }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{
        ...track,
        beatRepeats: [{ id: 'repeat-1', startBeat: 4, lengthBeats: 4, division: '1/32' }]
      }]
    })).toBe(false)
  })

  it('rejects missing name or wrong-typed filePath', () => {
    expect(isProjectStatePayload({ filePath: null, tracks: [] })).toBe(false)
    expect(isProjectStatePayload({ name: 'x', tracks: [] })).toBe(false)
    expect(isProjectStatePayload({ filePath: 123, name: 'x', tracks: [] })).toBe(false)
  })

  it('rejects missing or wrong-typed track fields', () => {
    expect(isProjectStatePayload({})).toBe(false)
    expect(isProjectStatePayload({ ...base, tracks: [{ id: 't1', clips: [] }] })).toBe(false)
    expect(
      isProjectStatePayload({ ...base, tracks: [{ id: 't1', gain: '1.0', clips: [] }] })
    ).toBe(false)
    expect(isProjectStatePayload({ ...base, tracks: [{ id: 't1', gain: 1.0 }] })).toBe(false)
  })

  it('rejects out-of-range Saturation and Bit Crusher track state', () => {
    const track = { id: 't1', gain: 1.0, clips: [] }
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, saturationDrive: 2 }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, saturationMix: -1 }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, bitCrusherRate: 0 }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, bitCrusherBits: 8.5 }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, bitCrusherBoost: 2 }]
    })).toBe(false)
    expect(isProjectStatePayload({
      ...base,
      tracks: [{ ...track, bitCrusherMix: -1 }]
    })).toBe(false)
  })

  it('accepts a bounded Glue Compressor amount and rejects an invalid amount', () => {
    expect(isProjectStatePayload({ ...base, mixGlueAmount: 0.65, tracks: [] })).toBe(true)
    expect(isProjectStatePayload({ ...base, mixGlueAmount: 1.01, tracks: [] })).toBe(false)
  })

  it('rejects malformed clip entries', () => {
    expect(
      isProjectStatePayload({
        ...base,
        tracks: [{ id: 't1', gain: 1.0, clips: [{ id: 'c1', libraryItemId: 'lib1', offsetMs: 0 }] }]
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        tracks: [{ id: 't1', gain: 1.0, clips: [{ libraryItemId: 'lib1', offsetMs: 0, durationMs: 1 }] }]
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l1', filePath: '/sample.wav', durationMs: '1000' }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l1', filePath: '/sample.wav', sampleRate: '44100' }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l1', filePath: '/sample.wav', key: 7 }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l1', filePath: '/sample.wav', beats: [0.1, 'bad'] }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l1', filePath: '/sample.wav', variableTempo: 'yes' }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        library: [{ id: 'l2', filePath: '/sample.wav', kind: 'clip', sourceInMs: 0 }],
        tracks: []
      })
    ).toBe(false)
    expect(
      isProjectStatePayload({
        ...base,
        tracks: [
          {
            id: 't1',
            gain: 1.0,
            clips: [{ id: 'c1', libraryItemId: 'lib1', offsetMs: 0, durationMs: 1, unresolved: 'yes' }]
          }
        ]
      })
    ).toBe(false)
    expect(isProjectStatePayload({ ...base, markers: [{ id: 'm1' }], tracks: [] })).toBe(false)
    expect(isProjectStatePayload({ ...base, markers: [{ id: 'm1', positionMs: '1000' }], tracks: [] })).toBe(false)
  })

  it('accepts a track carrying a smooth transition', () => {
    expect(
      isProjectStatePayload({
        ...base,
        tracks: [
          {
            id: 't1',
            gain: 1.0,
            clips: [
              { id: 'c1', libraryItemId: 'l1', offsetMs: 0, durationMs: 1000 },
              { id: 'c2', libraryItemId: 'l1', offsetMs: 800, durationMs: 1000 }
            ],
            transitions: [
              { id: 'x1', leftClipId: 'c1', rightClipId: 'c2', recipe: { kind: 'smooth' } }
            ]
          }
        ]
      })
    ).toBe(true)
  })

  it('accepts a track carrying a linear transition', () => {
    expect(
      isProjectStatePayload({
        ...base,
        tracks: [
          {
            id: 't1',
            gain: 1.0,
            clips: [
              { id: 'c1', libraryItemId: 'l1', offsetMs: 0, durationMs: 1000 },
              { id: 'c2', libraryItemId: 'l1', offsetMs: 800, durationMs: 1000 }
            ],
            transitions: [
              { id: 'x1', leftClipId: 'c1', rightClipId: 'c2', recipe: { kind: 'linear' } }
            ]
          }
        ]
      })
    ).toBe(true)
  })

  it('rejects a transition with an unknown recipe kind or missing fields', () => {
    const track = (transitions: unknown): unknown => ({
      ...base,
      tracks: [{ id: 't1', gain: 1.0, clips: [], transitions }]
    })
    expect(
      isProjectStatePayload(track([{ id: 'x1', leftClipId: 'c1', rightClipId: 'c2', recipe: { kind: 'warp' } }]))
    ).toBe(false)
    expect(
      isProjectStatePayload(track([{ id: 'x1', leftClipId: 'c1', rightClipId: 'c2' }]))
    ).toBe(false)
    expect(
      isProjectStatePayload(track([{ id: 'x1', leftClipId: 'c1', recipe: { kind: 'smooth' } }]))
    ).toBe(false)
  })
})

describe('isProjectSavedPayload', () => {
  it('accepts ok and failure shapes', () => {
    expect(isProjectSavedPayload({ filePath: '/p.silverdaw', ok: true })).toBe(true)
    expect(isProjectSavedPayload({ filePath: '/p.silverdaw', ok: false, error: 'oops' })).toBe(true)
  })

  it('rejects missing fields and wrong types', () => {
    expect(isProjectSavedPayload({ filePath: '/p', ok: 'yes' })).toBe(false)
    expect(isProjectSavedPayload({ ok: true })).toBe(false)
    expect(isProjectSavedPayload({ filePath: '/p', ok: false, error: 123 })).toBe(false)
  })
})

describe('isProjectViewStateSavedPayload', () => {
  it('accepts ok and failure shapes', () => {
    expect(isProjectViewStateSavedPayload({ filePath: '/p.silverdaw', ok: true })).toBe(true)
    expect(
      isProjectViewStateSavedPayload({ filePath: '/p.silverdaw', ok: false, error: 'oops' })
    ).toBe(true)
  })

  it('rejects missing fields and wrong types', () => {
    expect(isProjectViewStateSavedPayload({ filePath: '/p', ok: 'yes' })).toBe(false)
    expect(isProjectViewStateSavedPayload({ ok: true })).toBe(false)
    expect(isProjectViewStateSavedPayload({ filePath: '/p', ok: false, error: 123 })).toBe(false)
  })
})

describe('isProjectLoadFailedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isProjectLoadFailedPayload({ filePath: '/p.silverdaw', error: 'bad' })).toBe(true)
  })

  it('rejects missing fields', () => {
    expect(isProjectLoadFailedPayload({ filePath: '/p' })).toBe(false)
    expect(isProjectLoadFailedPayload({ error: 'bad' })).toBe(false)
  })
})

describe('isProjectRenamedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isProjectRenamedPayload({ name: 'My Mix', ok: true })).toBe(true)
  })

  it('rejects wrong-typed fields', () => {
    expect(isProjectRenamedPayload({ name: 'x' })).toBe(false)
    expect(isProjectRenamedPayload({ name: 1, ok: true })).toBe(false)
  })
})

describe('isWaveformReadyPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(
      isWaveformReadyPayload({
        clipId: 'c1',
        cachePath: 'C:/x/y.peaks',
        peakCount: 1000,
        peaksPerSecond: 200,
        sampleRate: 44100
      })
    ).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isWaveformReadyPayload({ clipId: 'c1' })).toBe(false)
    expect(
      isWaveformReadyPayload({
        clipId: 'c1',
        cachePath: '/x',
        peakCount: '1000',
        peaksPerSecond: 200,
        sampleRate: 44100
      })
    ).toBe(false)
  })
})

describe('isWaveformFailedPayload', () => {
  it('accepts only a clip id and error string', () => {
    expect(isWaveformFailedPayload({ clipId: 'c1', error: 'decode failed' })).toBe(true)
    expect(isWaveformFailedPayload({ clipId: 'c1' })).toBe(false)
    expect(isWaveformFailedPayload({ clipId: 1, error: 'decode failed' })).toBe(false)
  })
})

describe('isSampleSavedPayload', () => {
  it('accepts a successful sample payload', () => {
    expect(
      isSampleSavedPayload({
        clipId: 'c1',
        itemId: 'sample-1',
        filePath: 'C:\\Samples\\Kick.wav',
        fileName: 'Kick.wav',
        name: 'Kick',
        durationMs: 1000,
        sampleRate: 44100,
        channelCount: 2,
        cachePath: 'C:\\peaks\\x.peaks',
        peakCount: 500,
        peaksPerSecond: 500,
        ok: true
      })
    ).toBe(true)
  })

  it('rejects missing success fields', () => {
    expect(isSampleSavedPayload({ itemId: 'x', ok: true })).toBe(false)
  })

  it('accepts a failed sample payload without file metadata', () => {
    expect(isSampleSavedPayload({ itemId: 'sample-1', clipId: 'c1', ok: false, error: 'nope' })).toBe(true)
  })
})

describe('isClipRemovedPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isClipRemovedPayload({ clipId: 'c1', ok: true })).toBe(true)
    expect(isClipRemovedPayload({ clipId: 'c1', ok: false })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isClipRemovedPayload({ clipId: 'c1' })).toBe(false)
    expect(isClipRemovedPayload({ ok: true })).toBe(false)
    expect(isClipRemovedPayload({ clipId: 1, ok: true })).toBe(false)
  })
})

describe('isProjectDirtyPayload', () => {
  it('accepts a well-shaped payload', () => {
    expect(isProjectDirtyPayload({ dirty: true })).toBe(true)
    expect(isProjectDirtyPayload({ dirty: false })).toBe(true)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isProjectDirtyPayload({})).toBe(false)
    expect(isProjectDirtyPayload({ dirty: 'yes' })).toBe(false)
  })
})

it('accepts an independent Files result and rejects malformed grids', () => {
  const tempo = { bpm: 120, beatAnchorSec: -0.01, beats: [0.49, 0.99], variableTempo: false }
  const reply = { requestId: 'request', ok: true, tempo }
  expect(FileAnalysedSchema.safeParse(reply).success).toBe(true)
  expect(FileAnalysedSchema.safeParse({ requestId: 'request', ok: true, decoded: true }).success).toBe(true)
  expect(FileAnalysedSchema.safeParse({ requestId: 'request', ok: true, decoded: false }).success).toBe(false)
  expect(FileAnalysedSchema.safeParse({ ...reply, tempo: { ...tempo, beats: ['invalid'] } }).success).toBe(false)
  expect(FileAnalysedSchema.safeParse({ ...reply, tempo: { ...tempo, beats: [0.5, 0.4] } }).success).toBe(false)
  expect(FileAnalysedSchema.safeParse({ ...reply, tempo: { ...tempo, bpm: 0 } }).success).toBe(false)
  expect(FileAnalysedSchema.safeParse({ ...reply, tempo: { ...tempo, bpm: 0, beats: [] } }).success).toBe(true)
  expect(FileAnalysedSchema.safeParse({ requestId: 'request', ok: false, error: 'Missing file' }).success).toBe(true)
})

describe('isLibraryItemAnalysisPayload', () => {
  it('accepts only boolean flags for inherited grids', () => {
    const analysis = { itemId: 'stem', bpm: 120, beatAnchorSec: 0, beats: [0], variableTempo: false }
    expect(isLibraryItemAnalysisPayload({ ...analysis, inherited: true })).toBe(true)
    expect(isLibraryItemAnalysisPayload({ ...analysis, inherited: 'true' })).toBe(false)
    expect(isLibraryItemAnalysisPayload({ ...analysis, decodeFailed: true })).toBe(true)
    expect(isLibraryItemAnalysisPayload({ ...analysis, decodeFailed: 'true' })).toBe(false)
  })

  it('accepts a complete analysis payload', () => {
    expect(
      isLibraryItemAnalysisPayload({
        itemId: 'l1',
        bpm: 124.5,
        beatAnchorSec: 0.25,
        beats: [0.25, 0.75],
        variableTempo: false,
        playbackFilePath: '/cache/source.wav'
      })
    ).toBe(true)
  })

  it('rejects malformed beat arrays and optional fields', () => {
    expect(
      isLibraryItemAnalysisPayload({
        itemId: 'l1',
        bpm: 124.5,
        beatAnchorSec: 0.25,
        beats: [0.25, 'bad'],
        variableTempo: false
      })
    ).toBe(false)
    expect(
      isLibraryItemAnalysisPayload({
        itemId: 'l1',
        bpm: 124.5,
        beatAnchorSec: 0.25,
        beats: [0.25],
        variableTempo: false,
        playbackFilePath: 123
      })
    ).toBe(false)
  })
})

describe('isProjectBpmAppliedPayload', () => {
  it('accepts a numeric BPM', () => {
    expect(isProjectBpmAppliedPayload({ bpm: 124.5 })).toBe(true)
  })

  it('rejects missing or wrong-typed BPM', () => {
    expect(isProjectBpmAppliedPayload({})).toBe(false)
    expect(isProjectBpmAppliedPayload({ bpm: '124.5' })).toBe(false)
  })
})

describe('isClipWarpAppliedPayload', () => {
  it('accepts a well-shaped warp update payload', () => {
    expect(
      isClipWarpAppliedPayload({
        clipId: 'c1',
        warpEnabled: true,
        warpMode: 'rhythmic',
        pendingAutoWarp: false
      })
    ).toBe(true)
    expect(
      isClipWarpAppliedPayload({
        clipId: 'c1',
        tempoRatio: null
      })
    ).toBe(true)
  })

  it('rejects malformed fields', () => {
    expect(isClipWarpAppliedPayload({ clipId: 1 })).toBe(false)
    expect(isClipWarpAppliedPayload({ clipId: 'c1', warpMode: 'bad' })).toBe(false)
    expect(isClipWarpAppliedPayload({ clipId: 'c1', pendingAutoWarp: 'yes' })).toBe(false)
  })
})

describe('isPreviewStatePayload', () => {
  it('accepts a fully populated payload', () => {
    expect(
      isPreviewStatePayload({
        libraryItemId: 'lib1',
        isPlaying: false,
        isLoaded: true,
        durationMs: 1_000,
        generation: 3
      })
    ).toBe(true)
  })
  it('accepts payload without libraryItemId', () => {
    expect(
      isPreviewStatePayload({ isPlaying: false, isLoaded: false, durationMs: 0, generation: 1 })
    ).toBe(true)
  })
  it('rejects wrong-typed fields', () => {
    expect(isPreviewStatePayload({ isPlaying: 'no', isLoaded: true, durationMs: 0, generation: 1 })).toBe(false)
    expect(isPreviewStatePayload({ isPlaying: false, isLoaded: true, durationMs: '0', generation: 1 })).toBe(false)
  })
})

describe('isPreviewPositionPayload', () => {
  it('accepts a populated payload', () => {
    expect(isPreviewPositionPayload({ positionMs: 250, isPlaying: true, generation: 1 })).toBe(true)
  })
  it('rejects missing fields', () => {
    expect(isPreviewPositionPayload({ positionMs: 250 })).toBe(false)
  })
})

describe('isPreviewEndedPayload', () => {
  it('accepts a generation number', () => {
    expect(isPreviewEndedPayload({ generation: 2 })).toBe(true)
  })
  it('rejects non-numeric generation', () => {
    expect(isPreviewEndedPayload({ generation: '2' })).toBe(false)
  })
})

describe('isStemProgressPayload', () => {
  it('accepts a well-shaped progress tick', () => {
    expect(
      isStemProgressPayload({ jobId: 'j1', clipId: 'c1', stage: 'separate', percent: 42 })
    ).toBe(true)
    expect(
      isStemProgressPayload({ jobId: 'j1', stage: 'load-model', percent: 10, detail: 'vocals' })
    ).toBe(true)
  })

  it('counts shared rhythm chunks once and rejects inconsistent per-stem totals', () => {
    const tick = { jobId: 'j1', stage: 'separate', percent: 40 }
    const byStem = { vocals: 3, drums: 4, bass: 4, other: 0 }
    const chunks = { completed: 3, total: 7, byStem, sharedRhythm: true }
    expect(isStemProgressPayload({ ...tick, chunks })).toBe(true)
    expect(isStemProgressPayload({ ...tick, chunks: { ...chunks, sharedRhythm: false } })).toBe(false)
    expect(isStemProgressPayload({ ...tick, chunks: { ...chunks, byStem: { ...byStem, bass: 1 } } })).toBe(false)
    expect(isStemProgressPayload({ ...tick, chunks: { ...chunks, sharedRhythm: false, total: 11 } })).toBe(true)
  })

  it('accepts optional whole chunk counts only within the job total', () => {
    const tick = { jobId: 'j1', stage: 'separate', percent: 40 }
    expect(isStemProgressPayload(tick)).toBe(true)
    expect(isStemProgressPayload({ ...tick, chunks: { completed: 2, total: 5 } })).toBe(true)
    expect(isStemProgressPayload({ ...tick, vocalCleanupPercent: 42 })).toBe(true)
    expect(isStemProgressPayload({ ...tick, vocalCleanupPercent: 101 })).toBe(false)
    for (const [completed, total] of [[0, 0], [-1, 4], [1.5, 2], [3, 2]]) {
      expect(isStemProgressPayload({ ...tick, chunks: { completed, total } })).toBe(false)
    }
  })

  it('rejects an unknown stage', () => {
    expect(
      isStemProgressPayload({ jobId: 'j1', clipId: 'c1', stage: 'mixing', percent: 0 })
    ).toBe(false)
  })

  it('rejects missing or wrong-typed fields', () => {
    expect(isStemProgressPayload({ jobId: 'j1', clipId: 'c1', stage: 'prepare' })).toBe(false)
    expect(isStemProgressPayload({ jobId: '', clipId: 'c1', stage: 'prepare', percent: 0 })).toBe(false)
    expect(isStemProgressPayload({ jobId: 'j1', clipId: 'c1', stage: 'prepare', percent: '0' })).toBe(false)
  })
})

describe('isStemPartialPayload', () => {
  it('accepts a single written stem', () => {
    expect(
      isStemPartialPayload({
        jobId: 'j1',
        clipId: 'c1',
        sourceName: 'Loop',
        stem: 'drums',
        filePath: '/cache/drums.wav',
        sampleRate: 44100,
        durationMs: 50000,
        channelCount: 2
      })
    ).toBe(true)
  })

  it('rejects an unknown stem name or missing path', () => {
    expect(
      isStemPartialPayload({ jobId: 'j1', clipId: 'c1', sourceName: 'Loop', stem: 'guitar', filePath: '/x.wav' })
    ).toBe(false)
    expect(
      isStemPartialPayload({ jobId: 'j1', clipId: 'c1', sourceName: 'Loop', stem: 'drums', filePath: '' })
    ).toBe(false)
    expect(
      isStemPartialPayload({
        jobId: 'j1',
        sourceName: 'Loop',
        stem: 'drums',
        filePath: '/x.wav',
        channelCount: 0
      })
    ).toBe(false)
  })
})

describe('isStemReadyPayload', () => {
  it('accepts a populated stem list', () => {
    expect(
      isStemReadyPayload({
        jobId: 'j1',
        clipId: 'c1',
        sourceName: 'Loop',
        stems: [
          {
            stem: 'vocals',
            filePath: '/cache/vocals.wav',
            sampleRate: 44100,
            durationMs: 50000,
            channelCount: 2
          },
          { stem: 'drums', filePath: '/cache/drums.wav' },
          { stem: 'bass', filePath: '/cache/bass.wav' },
          { stem: 'other', filePath: '/cache/other.wav' }
        ]
      })
    ).toBe(true)
  })

  it('accepts an empty stem list (sourceName may be empty)', () => {
    expect(isStemReadyPayload({ jobId: 'j1', clipId: 'c1', sourceName: '', stems: [] })).toBe(true)
  })

  it('rejects an unknown stem name or a non-string path', () => {
    expect(
      isStemReadyPayload({
        jobId: 'j1',
        clipId: 'c1',
        sourceName: 'Loop',
        stems: [{ stem: 'guitar', filePath: '/cache/guitar.wav' }]
      })
    ).toBe(false)
    expect(
      isStemReadyPayload({
        jobId: 'j1',
        clipId: 'c1',
        sourceName: 'Loop',
        stems: [{ stem: 'vocals', filePath: 42 }]
      })
    ).toBe(false)
  })

  it('rejects missing required fields', () => {
    expect(isStemReadyPayload({ jobId: 'j1', clipId: 'c1', stems: [] })).toBe(false)
    expect(isStemReadyPayload({ clipId: 'c1', sourceName: 'x', stems: [] })).toBe(false)
  })

  it('accepts an omitted clipId (library-source separation)', () => {
    expect(isStemReadyPayload({ jobId: 'j1', sourceName: 'x', stems: [] })).toBe(true)
  })
})

describe('isStemFailedPayload', () => {
  it('accepts each failure code', () => {
    for (const code of ['cancelled', 'model', 'decode', 'inference', 'io', 'invalid']) {
      expect(isStemFailedPayload({ jobId: 'j1', clipId: 'c1', code, error: 'boom' })).toBe(true)
    }
  })

  it('rejects an unknown code or missing error', () => {
    expect(isStemFailedPayload({ jobId: 'j1', clipId: 'c1', code: 'timeout', error: 'x' })).toBe(false)
    expect(isStemFailedPayload({ jobId: 'j1', clipId: 'c1', code: 'io' })).toBe(false)
  })
})
