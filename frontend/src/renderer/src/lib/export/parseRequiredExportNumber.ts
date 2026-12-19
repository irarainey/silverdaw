/** A cleared number input is invalid, not an explicit zero. */
export function parseRequiredExportNumber(text: string): number {
  return text.trim() === '' ? NaN : Number(text)
}
