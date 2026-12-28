import { describe, expect, it } from 'vitest'
import {
  SCRATCH_PROTOCOL_VERSION,
  SCRATCH_PATTERN_VERSION,
  SCRATCH_CROSSFADER_CURVE_VERSION,
  MidiScratchSettingsSetPayloadSchema,
  ScratchPatternSavePayloadSchema,
  ScratchPatternDeletePayloadSchema,
  ScratchPatternRenamePayloadSchema
} from '@shared/bridge-protocol'

it('accepts legacy MIDI settings and only whole scratch travel percentages from 50 to 100', () => {
  const device = { deviceIdentifier: 'a', crossfaderDirection: 'leftToRight' }
  expect(MidiScratchSettingsSetPayloadSchema.parse(device).scratchTravelPercent).toBe(75)
  for (const scratchTravelPercent of [50, 60, 75, 100]) {
    const payload = { ...device, scratchTravelPercent }
    expect(MidiScratchSettingsSetPayloadSchema.parse(payload)).toEqual(payload)
  }
  for (const scratchTravelPercent of [49, 101, 60.1, '60', null, Infinity]) {
    expect(MidiScratchSettingsSetPayloadSchema.safeParse({ ...device, scratchTravelPercent }).success)
      .toBe(false)
  }
})

it('requires a driver and endpoint together for a separate cue output', () => {
  const device = { deviceIdentifier: 'a', crossfaderDirection: 'leftToRight' }
  const cueOutput = { typeName: 'ASIO', deviceName: 'DDJ-RB ASIO' }
  expect(MidiScratchSettingsSetPayloadSchema.parse({ ...device, cueOutput }).cueOutput).toEqual(cueOutput)
  for (const invalid of [null, { typeName: 'ASIO' }, { ...cueOutput, typeName: '' }]) {
    expect(MidiScratchSettingsSetPayloadSchema.safeParse({ ...device, cueOutput: invalid }).success).toBe(false)
  }
})

function makePattern() {
  return {
    id: 'sp-1',
    name: 'Test',
    version: SCRATCH_PATTERN_VERSION,
    durationUs: 1_000_000,
    cropStartUs: 0,
    cropEndUs: 1_000_000,
    sourceOffsetTurns: 0,
    ownerDeck: 1 as const,
    crossfaderCurve: SCRATCH_CROSSFADER_CURVE_VERSION,
    platter: [
      { timeUs: 0, turns: 0, touched: true },
      { timeUs: 1_000_000, turns: 1, touched: false }
    ],
    crossfader: [
      { timeUs: 0, value: 0 },
      { timeUs: 1_000_000, value: 1 }
    ]
  }
}

describe('ScratchPatternSavePayload schema', () => {
  it('permits ordered crossfader cuts but rejects decreasing times and platter teleports', () => {
    const pattern = makePattern()
    const payload = { protocolVersion: SCRATCH_PROTOCOL_VERSION, sessionId: 's', pattern }
    pattern.crossfader.splice(1, 0, { timeUs: 10, value: 0.2 }, { timeUs: 10, value: 0.8 })
    expect(ScratchPatternSavePayloadSchema.parse(payload).pattern.crossfader).toEqual(pattern.crossfader)
    pattern.crossfader[1]!.timeUs++
    expect(ScratchPatternSavePayloadSchema.safeParse(payload).success).toBe(false)
    pattern.crossfader[1]!.timeUs--
    pattern.platter.splice(1, 0, { ...pattern.platter[0]!, turns: 1 })
    expect(ScratchPatternSavePayloadSchema.safeParse(payload).success).toBe(false)
  })
  it('accepts a valid save payload', () => {
    const result = ScratchPatternSavePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      sessionId: 'session-1',
      pattern: makePattern()
    })
    expect(result.success).toBe(true)
  })

  it('rejects when protocolVersion is wrong', () => {
    const result = ScratchPatternSavePayloadSchema.safeParse({
      protocolVersion: 2,
      sessionId: 'session-1',
      pattern: makePattern()
    })
    expect(result.success).toBe(false)
  })

  it('rejects when sessionId is empty', () => {
    const result = ScratchPatternSavePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      sessionId: '',
      pattern: makePattern()
    })
    expect(result.success).toBe(false)
  })

  it('rejects when pattern fails ScratchPatternSchema invariants', () => {
    const badPattern = makePattern()
    // Platter must start at timeUs=0; use a non-zero first timestamp to trigger invariant.
    badPattern.platter = [
      { timeUs: 100, turns: 0, touched: true },
      { timeUs: 1_000_000, turns: 1, touched: false }
    ]
    const result = ScratchPatternSavePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      sessionId: 'session-1',
      pattern: badPattern
    })
    expect(result.success).toBe(false)
  })

  it('rejects when pattern field is missing', () => {
    const result = ScratchPatternSavePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      sessionId: 'session-1'
    })
    expect(result.success).toBe(false)
  })
})

describe('ScratchPatternDeletePayload schema', () => {
  it('accepts a valid delete payload', () => {
    const result = ScratchPatternDeletePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: 'sp-1'
    })
    expect(result.success).toBe(true)
  })

  it('rejects when protocolVersion is wrong', () => {
    const result = ScratchPatternDeletePayloadSchema.safeParse({
      protocolVersion: 99,
      patternId: 'sp-1'
    })
    expect(result.success).toBe(false)
  })

  it('rejects when patternId is empty', () => {
    const result = ScratchPatternDeletePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: ''
    })
    expect(result.success).toBe(false)
  })

  it('rejects when patternId is missing', () => {
    const result = ScratchPatternDeletePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION
    })
    expect(result.success).toBe(false)
  })
})

describe('ScratchPatternRenamePayload schema', () => {
  it('accepts a valid rename payload', () => {
    const result = ScratchPatternRenamePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: 'sp-1',
      name: 'New Name'
    })
    expect(result.success).toBe(true)
  })

  it('rejects when protocolVersion is wrong', () => {
    const result = ScratchPatternRenamePayloadSchema.safeParse({
      protocolVersion: 0,
      patternId: 'sp-1',
      name: 'New Name'
    })
    expect(result.success).toBe(false)
  })

  it('rejects when patternId is empty', () => {
    const result = ScratchPatternRenamePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: '',
      name: 'New Name'
    })
    expect(result.success).toBe(false)
  })

  it('rejects when name is empty', () => {
    const result = ScratchPatternRenamePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: 'sp-1',
      name: ''
    })
    expect(result.success).toBe(false)
  })

  it('rejects when name is missing', () => {
    const result = ScratchPatternRenamePayloadSchema.safeParse({
      protocolVersion: SCRATCH_PROTOCOL_VERSION,
      patternId: 'sp-1'
    })
    expect(result.success).toBe(false)
  })
})
