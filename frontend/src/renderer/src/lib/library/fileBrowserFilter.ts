import { parseMusicalKey } from '@/lib/pitchKey'
import type { AnalysisRow } from './fileAnalysis'

export const FILE_BROWSER_FILTER_MIN_LENGTH = 3
export const filterFields = {
  bpm: 'BPM', key: 'Key', title: 'Track Name', artist: 'Artist', name: 'File Name'
} as const
export const bpmComparisons = {
  between: 'Between', lt: 'Less than', lte: 'At most', eq: 'Equals', gte: 'At least', gt: 'Greater than'
} as const
export const textComparisons = {
  contains: 'Contains', equals: 'Equals', starts: 'Starts with', ends: 'Ends with', excludes: 'Does not contain'
} as const

export type FilterField = keyof typeof filterFields
export type FileFilterTag =
  | { field: 'bpm'; op: 'between'; value: number; upper: number }
  | { field: 'bpm'; op: Exclude<keyof typeof bpmComparisons, 'between'>; value: number }
  | { field: 'key'; op: 'major' | 'minor' }
  | { field: 'key'; op: 'equals'; value: string }
  | { field: 'title' | 'artist' | 'name'; op: keyof typeof textComparisons; value: string }

export function fileBrowserActiveFilter(filter: string): string {
  const query = filter.trim()
  return query.length >= FILE_BROWSER_FILTER_MIN_LENGTH ? query : ''
}

export function filterTagLabel(tag: FileFilterTag): string {
  if (tag.field === 'key') {
    if (tag.op === 'equals') return `Key: ${tag.value}`
    return tag.op === 'major' ? 'Major keys' : 'Minor keys'
  }
  if (tag.field === 'bpm') {
    if (tag.op === 'between') return `BPM: ${tag.value.toFixed(2)} to ${tag.upper.toFixed(2)}`
    return `BPM ${bpmComparisons[tag.op].toLowerCase()} ${tag.value.toFixed(2)}`
  }
  return `${filterFields[tag.field]} ${textComparisons[tag.op].toLowerCase()} "${tag.value}"`
}

type TextInfo = Pick<FileBrowserFileTags, 'title' | 'artist'>
type Matcher = (name: string, info?: TextInfo, analysis?: AnalysisRow) => boolean

export function fileBrowserFileMatchesFilter(query: string, name: string, info?: TextInfo): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || [info?.title, name, info?.artist].some((field) => field?.toLocaleLowerCase().includes(needle))
}

function tagMatcher(tag: FileFilterTag): Matcher {
  if (tag.field === 'bpm') {
    return (_name, _info, row) => {
      if (row?.state !== 'done' || !row.bpm) return false
      // Compare the value the user sees, not sub-cent differences in the beat grid.
      const bpm = Number(row.bpm.toFixed(2))
      switch (tag.op) {
        case 'between': return bpm >= tag.value && bpm <= tag.upper
        case 'lt': return bpm < tag.value
        case 'lte': return bpm <= tag.value
        case 'eq': return bpm === tag.value
        case 'gte': return bpm >= tag.value
        case 'gt': return bpm > tag.value
      }
    }
  }
  if (tag.field === 'key') {
    const target = tag.op === 'equals' ? parseMusicalKey(tag.value) : null
    return (_name, _info, row) => {
      const key = row?.state === 'done' ? parseMusicalKey(row.key ?? undefined) : null
      if (!key) return false
      return tag.op === 'equals'
        ? key.pitchClass === target?.pitchClass && key.mode === target.mode
        : key.mode === tag.op
    }
  }
  const needle = tag.value.trim().toLocaleLowerCase()
  return (name, info) => {
    const field = tag.field === 'name' ? name : tag.field === 'title' ? info?.title?.trim() || name : info?.artist
    const value = field?.trim().toLocaleLowerCase() ?? ''
    switch (tag.op) {
      case 'contains': return value.includes(needle)
      case 'equals': return value === needle
      case 'starts': return value.startsWith(needle)
      case 'ends': return value.endsWith(needle)
      case 'excludes': return !value.includes(needle)
    }
  }
}

/** Compile once per filter change, not once per file. */
export function createFileFilter(query: string, tags: readonly FileFilterTag[]): Matcher {
  const matchers = tags.map(tagMatcher)
  return (name, info, analysis) => (!query || fileBrowserFileMatchesFilter(query, name, info))
    && matchers.every((matches) => matches(name, info, analysis))
}
