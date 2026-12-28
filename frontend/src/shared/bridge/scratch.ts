import { z } from 'zod'
import { DEFAULT_MIDI_DEVICE_PREFERENCES, MIDI_SCRATCH_TRAVEL_MAX, MIDI_SCRATCH_TRAVEL_MIN } from '../types'

export const MidiScratchTravelSchema = z.int()
  .min(MIDI_SCRATCH_TRAVEL_MIN)
  .max(MIDI_SCRATCH_TRAVEL_MAX)
  .default(DEFAULT_MIDI_DEVICE_PREFERENCES.scratchTravelPercent)
export const MidiCueOutputSchema = z.object({
  typeName: z.string().min(1).max(256),
  deviceName: z.string().min(1).max(512)
})
export type MidiCueOutput = z.infer<typeof MidiCueOutputSchema>
export const MidiScratchSettingsSetPayloadSchema = z.object({
  deviceIdentifier: z.string().min(1),
  crossfaderDirection: z.enum(['leftToRight', 'rightToLeft']),
  scratchTravelPercent: MidiScratchTravelSchema,
  cueOutput: MidiCueOutputSchema.optional()
})
export type MidiScratchSettingsSetPayload = z.input<typeof MidiScratchSettingsSetPayloadSchema>

export const SCRATCH_PROTOCOL_VERSION = 1 as const
export const SCRATCH_PATTERN_VERSION = 1 as const
export const SCRATCH_CROSSFADER_CURVE_VERSION = 'linear-v1' as const
export const MAX_SCRATCH_PATTERN_POINTS = 100_000
export const MAX_ABSOLUTE_SCRATCH_TURNS = 1_000_000
export const MAX_SCRATCH_EVENT_DELTA_TURNS = 8

const TimeUsSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const AbsoluteTurnsSchema = z
  .number()
  .finite()
  .min(-MAX_ABSOLUTE_SCRATCH_TURNS)
  .max(MAX_ABSOLUTE_SCRATCH_TURNS)

export const ScratchDeckSideSchema = z.union([z.literal(1), z.literal(2)])
export type ScratchDeckSide = z.infer<typeof ScratchDeckSideSchema>

export const ScratchPlatterKeyframeSchema = z.object({
  timeUs: TimeUsSchema,
  turns: AbsoluteTurnsSchema,
  touched: z.boolean()
})
export type ScratchPlatterKeyframe = z.infer<typeof ScratchPlatterKeyframeSchema>

export const ScratchCrossfaderKeyframeSchema = z.object({
  timeUs: TimeUsSchema,
  value: z.number().finite().min(0).max(1)
})
export type ScratchCrossfaderKeyframe = z.infer<typeof ScratchCrossfaderKeyframeSchema>

export const ScratchPatternProvenanceSchema = z.object({
  sourceClipId: z.string().min(1),
  sourceLibraryItemId: z.string().min(1).optional()
})
export type ScratchPatternProvenance = z.infer<typeof ScratchPatternProvenanceSchema>

/**
 * Version 1 stores simplified action keyframes. Once saved, these keyframes are
 * the source of truth for both live replay and offline rendering.
 */
export const ScratchPatternSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    version: z.literal(SCRATCH_PATTERN_VERSION),
    durationUs: TimeUsSchema,
    cropStartUs: TimeUsSchema,
    cropEndUs: TimeUsSchema,
    sourceOffsetTurns: AbsoluteTurnsSchema,
    ownerDeck: ScratchDeckSideSchema,
    crossfaderCurve: z.literal(SCRATCH_CROSSFADER_CURVE_VERSION),
    platter: z.array(ScratchPlatterKeyframeSchema).max(MAX_SCRATCH_PATTERN_POINTS),
    crossfader: z.array(ScratchCrossfaderKeyframeSchema).max(MAX_SCRATCH_PATTERN_POINTS),
    provenance: ScratchPatternProvenanceSchema.optional()
  })
  .superRefine((pattern, context) => {
    if (pattern.cropStartUs > pattern.cropEndUs || pattern.cropEndUs > pattern.durationUs) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['cropEndUs'],
        message: 'crop range must be ordered and contained by durationUs'
      })
    }

    for (const [field, points] of [
      ['platter', pattern.platter],
      ['crossfader', pattern.crossfader]
    ] as const) {
      // Lanes must be nonempty.
      if (points.length === 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} lane must not be empty`
        })
        continue
      }
      // First timestamp must be exactly 0.
      if (points[0]!.timeUs !== 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field, 0, 'timeUs'],
          message: `first ${field} keyframe must have timeUs === 0`
        })
      }
      // Last timestamp must be exactly durationUs (for duration > 0).
      // Duration zero: single point at 0.
      if (pattern.durationUs > 0 && points[points.length - 1]!.timeUs !== pattern.durationUs) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field, points.length - 1, 'timeUs'],
          message: `last ${field} keyframe must have timeUs === durationUs`
        })
      }
      if (pattern.durationUs === 0 && points.length !== 1) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} lane must have exactly one point when durationUs is zero`
        })
      }
      let previousTimeUs = -1
      for (let index = 0; index < points.length; index += 1) {
        const timeUs = points[index]?.timeUs ?? 0
        if (timeUs < previousTimeUs || (field === 'platter' && timeUs === previousTimeUs)
          || timeUs > pattern.durationUs) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field, index, 'timeUs'],
            message: `${field} times must be ${field === 'platter' ? 'strictly increasing' : 'nondecreasing'} and contained by durationUs`
          })
          break
        }
        previousTimeUs = timeUs
      }
    }
  })
export type ScratchPattern = z.infer<typeof ScratchPatternSchema>

export const ScratchSessionOpenPayloadSchema = z
  .object({
    protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
    clipId: z.string().min(1).optional(),
    libraryItemId: z.string().min(1).optional()
  })
  // Exactly one identity: a timeline clip or a whole library item.
  .refine(
    (payload) => (payload.clipId != null) !== (payload.libraryItemId != null),
    { message: 'exactly one of clipId or libraryItemId is required' }
  )
export type ScratchSessionOpenPayload = z.infer<typeof ScratchSessionOpenPayloadSchema>

export const ScratchSessionClosePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1)
})
export type ScratchSessionClosePayload = z.infer<typeof ScratchSessionClosePayloadSchema>

/**
 * Backing accompaniment monitor (ADR 0021, Amendment 1). A fixed-length
 * scratch-over bed the backend renders offline from the selected tracks over a
 * window anchored at the arrangement start or the current playhead.
 */
export const ScratchBackingStartAnchorSchema = z.enum(['arrangement', 'playhead'])
export type ScratchBackingStartAnchor = z.infer<typeof ScratchBackingStartAnchorSchema>

export const SCRATCH_BACKING_DURATIONS_SEC = [60, 120, 0] as const
export const ScratchBackingDurationSecSchema = z.union([
  z.literal(60),
  z.literal(120),
  z.literal(0)
])
export type ScratchBackingDurationSec = z.infer<typeof ScratchBackingDurationSecSchema>

export const ScratchBackingStatusSchema = z.enum(['none', 'preparing', 'ready', 'error'])
export type ScratchBackingStatus = z.infer<typeof ScratchBackingStatusSchema>

export const ScratchBackingPreparePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  trackIds: z.array(z.string().min(1)).min(1),
  startAnchor: ScratchBackingStartAnchorSchema,
  durationSec: ScratchBackingDurationSecSchema
})
export type ScratchBackingPreparePayload = z.infer<typeof ScratchBackingPreparePayloadSchema>

export const ScratchBackingClearPayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1)
})
export type ScratchBackingClearPayload = z.infer<typeof ScratchBackingClearPayloadSchema>

const ScratchSessionControlBase = {
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1)
}

export const ScratchSessionControlPayloadSchema = z.discriminatedUnion('action', [
  z.object({ ...ScratchSessionControlBase, action: z.literal('play') }),
  z.object({ ...ScratchSessionControlBase, action: z.literal('pause') }),
  z.object({ ...ScratchSessionControlBase, action: z.literal('recordArm') }),
  z.object({ ...ScratchSessionControlBase, action: z.literal('recordDisarm') }),
  z.object({ ...ScratchSessionControlBase, action: z.literal('recordStart') }),
  z.object({ ...ScratchSessionControlBase, action: z.literal('recordStop') }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('seek'),
    positionUs: TimeUsSchema
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('platterMove'),
    deck: ScratchDeckSideSchema,
    deltaTurns: z
      .number()
      .finite()
      .min(-MAX_SCRATCH_EVENT_DELTA_TURNS)
      .max(MAX_SCRATCH_EVENT_DELTA_TURNS),
    // Monotonic client clock (performance.now(), ms) captured when this delta was
    // flushed. The backend derives elapsed time from consecutive client
    // timestamps so the rate's numerator and denominator share one clock; absent
    // for non-pointer sources (e.g. MIDI), where the backend falls back to its
    // own receive time.
    clientTimeMs: z.number().finite().nonnegative().optional()
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('platterTouch'),
    deck: ScratchDeckSideSchema,
    touched: z.boolean()
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('crossfader'),
    value: z.number().finite().min(0).max(1)
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('backingGain'),
    value: z.number().finite().min(0).max(1)
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('scratchGain'),
    value: z.number().finite().min(0).max(1)
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('headphoneCue'),
    enabled: z.boolean()
  }),
  z.object({
    ...ScratchSessionControlBase,
    action: z.literal('backingLoop'),
    enabled: z.boolean()
  })
])
export type ScratchSessionControlPayload = z.infer<typeof ScratchSessionControlPayloadSchema>

export const ScratchSessionStatePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  clipId: z.string().min(1),
  status: z.enum(['preparing', 'ready', 'playing', 'recording', 'paused', 'error']),
  preparationProgress: z.number().finite().min(0).max(1).optional(),
  positionUs: TimeUsSchema,
  durationUs: TimeUsSchema,
  platterTurns: AbsoluteTurnsSchema,
  playbackRate: z.number().finite().min(-8).max(8),
  crossfader: z.number().finite().min(0).max(1),
  crossfaderReversed: z.boolean().optional(),
  selectedDeck: ScratchDeckSideSchema.nullable().optional(),
  ownerDeviceIdentifier: z.string().min(1).nullable(),
  ownerDeck: ScratchDeckSideSchema.nullable(),
  touched: z.boolean(),
  armed: z.boolean().optional(),
  backingStatus: ScratchBackingStatusSchema.optional(),
  backingDurationUs: TimeUsSchema.optional(),
  backingPositionUs: TimeUsSchema.optional(),
  backingLoop: z.boolean().optional(),
  backingGain: z.number().finite().min(0).max(1).optional(),
  scratchMonitorGain: z.number().finite().min(0).max(1).optional(),
  headphoneCueAvailable: z.boolean().optional(),
  headphoneCueEnabled: z.boolean().optional(),
  replaying: z.boolean().optional(),
  replayPositionNormalized: z.number().finite().min(0).max(1).optional(),
  backingError: z.string().min(1).optional(),
  error: z.string().min(1).optional()
})
export type ScratchSessionStatePayload = z.infer<typeof ScratchSessionStatePayloadSchema>

export const ScratchSourcePeaksReadyPayloadSchema = z.object({
  sessionId: z.string().min(1),
  cachePath: z.string().min(1),
  peakCount: z.number().int().positive(),
  peaksPerSecond: z.number().positive(),
  sampleRate: z.number().positive()
})
export type ScratchSourcePeaksReadyPayload = z.infer<typeof ScratchSourcePeaksReadyPayloadSchema>

export function isScratchSessionStatePayload(value: unknown): value is ScratchSessionStatePayload {
  return ScratchSessionStatePayloadSchema.safeParse(value).success
}

export const ScratchPatternRecordedPayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  pattern: ScratchPatternSchema
})
export type ScratchPatternRecordedPayload = z.infer<typeof ScratchPatternRecordedPayloadSchema>

export function isScratchPatternRecordedPayload(
  value: unknown
): value is ScratchPatternRecordedPayload {
  return ScratchPatternRecordedPayloadSchema.safeParse(value).success
}

export const ScratchPatternSavePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  pattern: ScratchPatternSchema
})
export type ScratchPatternSavePayload = z.infer<typeof ScratchPatternSavePayloadSchema>

/**
 * Bake the recorded scratch into a frozen library sample (WAV) that can be
 * dragged onto the timeline, while preserving the notation for re-editing.
 * `itemId` is the target library item: a fresh id for a new scratch, or the
 * existing id to update it in place on re-save.
 */
export const ScratchSaveAsSamplePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  sessionId: z.string().min(1),
  itemId: z.string().min(1),
  sampleName: z.string().min(1),
  // Library item the scratch was recorded over, so the baked sample inherits its
  // cover art. Optional: a scratch may be recorded without a resolvable source.
  sourceItemId: z.string().min(1).optional(),
  // The source window (in the source item's timeline) the scratch was performed
  // over, persisted so re-opening the saved scratch can display the original
  // source aligned to the playhead instead of the baked waveform.
  sourceInMs: z.number().nonnegative().optional(),
  sourceDurationMs: z.number().nonnegative().optional(),
  pattern: ScratchPatternSchema
})
export type ScratchSaveAsSamplePayload = z.infer<typeof ScratchSaveAsSamplePayloadSchema>

export const ScratchPatternDeletePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  patternId: z.string().min(1)
})
export type ScratchPatternDeletePayload = z.infer<typeof ScratchPatternDeletePayloadSchema>

export const ScratchPatternRenamePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  patternId: z.string().min(1),
  name: z.string().min(1)
})
export type ScratchPatternRenamePayload = z.infer<typeof ScratchPatternRenamePayloadSchema>

export const ScratchPatternApplyPayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  clipId: z.string().min(1),
  patternId: z.string().min(1)
})
export type ScratchPatternApplyPayload = z.infer<typeof ScratchPatternApplyPayloadSchema>

export const ScratchPatternRemovePayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
  clipId: z.string().min(1)
})
export type ScratchPatternRemovePayload = z.infer<typeof ScratchPatternRemovePayloadSchema>

export const ScratchPatternReplayStartPayloadSchema = z.union([
  z.object({
    protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
    patternId: z.string().min(1)
  }),
  z.object({
    protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION),
    pattern: ScratchPatternSchema
  })
])
export type ScratchPatternReplayStartPayload = z.infer<typeof ScratchPatternReplayStartPayloadSchema>

export const ScratchPatternReplayStopPayloadSchema = z.object({
  protocolVersion: z.literal(SCRATCH_PROTOCOL_VERSION)
})
export type ScratchPatternReplayStopPayload = z.infer<typeof ScratchPatternReplayStopPayloadSchema>
