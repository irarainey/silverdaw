import type { AppTheme } from '@shared/types'
import { WAVEFORM_COLORS, waveformColorValue } from '@/lib/waveform/waveformPalette'
import { BACKSPIN_LINE, BRAKE_LINE, TIMELINE_THEME } from '@/lib/timeline/constants'

function editorTheme(theme: AppTheme) {
  const colors = WAVEFORM_COLORS[theme]
  const light = theme === 'light'
  return {
    labelStyle: {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 10,
      fill: waveformColorValue(colors.label)
    },
    ruler: waveformColorValue(colors.ruler),
    background: waveformColorValue(colors.background),
    tick: waveformColorValue(colors.tick),
    baseline: waveformColorValue(colors.baseline),
    wave: waveformColorValue(colors.wave),
    beat: waveformColorValue(colors.beat),
    playhead: waveformColorValue(colors.playhead),
    selection: light ? 0x063c5c : 0x3b82f6,
    volume: light ? 0x6327a9 : 0xa78bfa,
    endpoint: light ? 0x512098 : 0x8b5cf6,
    midpoint: light ? 0x9562d1 : 0xc4b5fd,
    focus: TIMELINE_THEME[theme].accent,
    slice: light ? 0x006044 : 0x34d399,
    sliceHandle: light ? 0x087756 : 0x6ee7b7,
    brake: light ? 0x991b1b : BRAKE_LINE,
    backspin: light ? 0x6327a9 : BACKSPIN_LINE
  }
}

export type EditorTheme = ReturnType<typeof editorTheme>
export const EDITOR_THEME = { dark: editorTheme('dark'), light: editorTheme('light') }
