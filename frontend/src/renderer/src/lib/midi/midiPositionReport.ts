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
      if (!result.replies.length) return result.connection ? 'No short messages at connection.' : 'No short MIDI replies received.'
      if (result.positions.length < 2) return 'No clear position snapshot. The report includes the messages received.'
      return `${result.positions.length} possible control positions. Repeat the test to confirm.`
  }
}

/** Share only the recognised model and test data, never the Windows port identifier. */
export function formatPositionReport(result: MidiPositionResult): string {
  const time = (ms?: number): string => ms === undefined ? '' : `+${ms.toFixed(2)} ms  `
  return [
    `Silverdaw MIDI startup positions: ${result.model}`,
    result.connection ? 'Connection capture (times from input opening)' : 'Manual test (times from request)',
    positionTestSummary(result),
    ...result.request.map(frame => `${time(result.requestOffsetMs)}Sent: ${hex(frame)}`),
    ...(!result.request.length ? ['No position request sent.'] : []),
    `Mapped positions (${result.positions.length}):`,
    ...result.positions.map(({ control, deck, value }) =>
      `${deck ? `Deck ${deck}` : 'Mixer'} ${control}: ${value.toFixed(6)}`),
    `Received (${result.replies.length} short messages${result.truncated ? ', truncated' : ''}):`,
    ...result.replies.map((reply, i) => `${time(result.offsetsMs?.[i])}${hex(reply)}`)
  ].join('\n')
}
