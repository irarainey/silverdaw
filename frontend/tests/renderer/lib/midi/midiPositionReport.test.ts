import { describe, expect, it } from 'vitest'
import { MidiPositionResultSchema, type MidiPositionResult } from '@shared/bridge-protocol'
import { formatPositionReport, positionTestSummary } from '@/lib/midi/midiPositionReport'

const result: MidiPositionResult = {
  deviceIdentifier: 'windows-port-identifier',
  model: 'DDJ-SB2',
  status: 'complete',
  request: [[155, 9, 127]],
  replies: [[176, 19, 64], [176, 51, 0], [177, 19, 0], [177, 51, 0]],
  positions: [
    { deck: 1, control: 'trackGain', value: 8192 / 16383 },
    { deck: 2, control: 'trackGain', value: 0 }
  ],
  truncated: false
}

describe('MIDI startup position report', () => {
  it('shares the exact command, raw order and decoded values without the local port ID', () => {
    const report = formatPositionReport(MidiPositionResultSchema.parse(result))
    expect(report).toContain('DDJ-SB2')
    expect(report).toContain('Sent: 9B 09 7F')
    expect(report).toContain('B0 13 40\nB0 33 00\nB1 13 00\nB1 33 00')
    expect(report).toContain('Deck 1 trackGain: 0.500031')
    expect(report).not.toContain(result.deviceIdentifier)
  })

  it('does not mistake noise, a partial capture or silence for success', () => {
    expect(positionTestSummary({ ...result, positions: [] })).toContain('No clear')
    expect(positionTestSummary({ ...result, truncated: true })).toContain('lost')
    expect(positionTestSummary({ ...result, replies: [], positions: [] })).toContain('No short')
    expect(MidiPositionResultSchema.safeParse({ ...result, replies: [[176, 128, 0]] }).success).toBe(false)
  })

  it('shows passive connection timing without inventing a request or exposing port details', () => {
    const connection = { ...result, connection: true, request: [], offsetsMs: [1, 1.25, 4, 5] }
    const report = formatPositionReport(MidiPositionResultSchema.parse(connection))
    expect(report).toContain('No position request sent.')
    expect(report).toContain('+1.25 ms  B0 33 00')
    expect(report).not.toContain(result.deviceIdentifier)
    expect(MidiPositionResultSchema.safeParse({ ...connection, offsetsMs: [1] }).success).toBe(false)
    expect(formatPositionReport({ ...result, connection: true, requestOffsetMs: 1501 }))
      .toContain('+1501.00 ms  Sent: 9B 09 7F')
  })
})
