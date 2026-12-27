export const fileColumns = {
  name: { label: 'Name', min: 148 },
  artist: { label: 'Artist', min: 72 },
  album: { label: 'Album', min: 72 },
  genre: { label: 'Genre', min: 76 },
  tags: { label: 'My Tags', min: 80 },
  key: { label: 'Key', min: 78 },
  bpm: { label: 'BPM', min: 70 },
  type: { label: 'Type', min: 48 },
  position: { label: 'Position', min: 72 },
  length: { label: 'Length', min: 64 },
  actions: { label: 'Actions', min: 120 }
} as const

export type FileColumn = keyof typeof fileColumns
export type FileColumnWidths = Partial<Record<FileColumn, number>>
export const fileColumnIds = Object.keys(fileColumns) as FileColumn[]
export const MAX_FILE_COLUMN_WIDTH = 2048

export function clampFileColumnWidth(id: FileColumn, value: number): number {
  return Math.round(Math.max(fileColumns[id].min, Math.min(MAX_FILE_COLUMN_WIDTH, value)))
}

/** Only explicit overrides are saved. Missing columns follow the panel width. */
export function sanitiseFileColumnWidths(value: unknown, base: FileColumnWidths = {}): FileColumnWidths {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...base }
  const widths: FileColumnWidths = {}
  for (const id of fileColumnIds) {
    if (!Object.hasOwn(value, id)) continue
    const width = (value as Record<string, unknown>)[id]
    if (typeof width === 'number' && Number.isFinite(width)) widths[id] = clampFileColumnWidth(id, width)
    else if (base[id] !== undefined) widths[id] = base[id]
  }
  return widths
}
