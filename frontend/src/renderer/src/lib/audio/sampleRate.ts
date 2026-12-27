export const PROJECT_SAMPLE_RATES = [44100, 48000] as const

/** Display integer Hz in kHz without rounding non-standard source rates. */
export function formatSampleRate(hz: number): string {
  return `${hz / 1000} kHz`
}
