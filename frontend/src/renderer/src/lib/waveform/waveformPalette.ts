// Canvas 2D takes CSS colours directly; the Clip Editor derives Pixi colours
// from the same palette as Scratch and Record Audio.
export const WAVEFORM_COLORS = {
  dark: {
    wave: '#3b82f6',
    baseline: '#27272a',
    beat: '#facc15',
    playhead: '#f97316',
    background: '#0a0a0a',
    ruler: '#18181b',
    tick: '#3f3f46',
    label: '#a1a1aa'
  },
  light: {
    wave: '#225caa',
    baseline: '#9ca5b1',
    beat: '#815100',
    playhead: '#c44205',
    background: '#d2d6dd',
    ruler: '#e3e5e9',
    tick: '#76808e',
    label: '#384352'
  }
} as const
export type WaveformColors = (typeof WAVEFORM_COLORS)[keyof typeof WAVEFORM_COLORS]

/** Beat lines sit under the audio, not over it, so they are drawn faint. */
export const WAVEFORM_BEAT_ALPHA = 0.55

/** Bar lines are the same colour held back less, so bars read before beats. */
export const WAVEFORM_BAR_ALPHA = 0.9

/** A palette colour as the 24-bit integer Pixi wants. */
export function waveformColorValue(color: string): number {
  return Number.parseInt(color.slice(1), 16)
}
