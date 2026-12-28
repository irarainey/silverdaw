import type { MidiPositionResult } from '@shared/bridge-protocol'

function hex(bytes: readonly number[]): string {
  return bytes.map(byte => byte.toString(16).padStart(2, '0')).join(' ').toUpperCase()
}

export function positionTestSummary(result: MidiPositionResult): string {
  switch (result.status) {
    case 'unavailable': return 'No matching MIDI output. Check the connection and enable the input again.'
    case 'busy': return 'Close the Scratch Editor or wait a moment, then try again.'
    case 'interrupted': return 'The controller disconnected or was disabled. The report is incomplete.'
    case 'complete':
      if (result.truncated) return 'Some messages were lost. Repeat the test without touching the controls.'
      if (!result.replies.length) return 'No short MIDI replies received.'
      if (result.positions.length < 2) return 'No clear position snapshot. The report includes the messages received.'
      return `${result.positions.length} possible control positions. Repeat the test to confirm.`
  }
}

/** Share only the recognised model and test data, never the Windows port identifier. */
export function formatPositionReport(result: MidiPositionResult): string {
  return [
    `Silverdaw MIDI startup positions: ${result.model}`,
    positionTestSummary(result),
    ...result.request.map(frame => `Sent: ${hex(frame)}`),
    `Mapped positions (${result.positions.length}):`,
    ...result.positions.map(({ control, deck, value }) =>
      `${deck ? `Deck ${deck}` : 'Mixer'} ${control}: ${value.toFixed(6)}`),
    `Received (${result.replies.length} short messages${result.truncated ? ', truncated' : ''}):`,
    ...result.replies.map(hex)
  ].join('\n')
}
