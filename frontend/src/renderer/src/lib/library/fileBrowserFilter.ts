import { parseMusicalKey } from '@/lib/pitchKey'
import { distinctTags, fileGenres, tagFields, tagKey, type TagChoice, type TagField } from '@shared/fileTags'
import type { AnalysisRow } from './fileAnalysis'

export const FILE_BROWSER_FILTER_MIN_LENGTH = 3
export const filterFields = {
  bpm: 'BPM', key: 'Key', title: 'Track Name', artist: 'Artist', name: 'File Name', ...tagFields
} as const
export const tagComparisons = { any: 'Any of', all: 'All of', none: 'None of', empty: 'Is empty' } as const
export const bpmComparisons = {
  between: 'Between', lt: 'Less than', lte: 'At most', eq: 'Equals', gte: 'At least', gt: 'Greater than'
} as const
export const textComparisons = {
  contains: 'Contains', equals: 'Equals', starts: 'Starts with', ends: 'Ends with', excludes: 'Does not contain'
} as const

export type FilterField = keyof typeof filterFields
export type FileFilterTag =
  | { field: TagField; op: keyof typeof tagComparisons; values: string[] }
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
  if ('values' in tag) {
    const prefix = `${filterFields[tag.field]} ${tagComparisons[tag.op].toLowerCase()}`
    return tag.op === 'empty' ? prefix : `${prefix}: ${tag.values.join(', ')}`
  }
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

type TextInfo = Pick<FileBrowserFileTags, 'title' | 'artist' | 'genres'>
type Matcher = (name: string, info?: TextInfo, analysis?: AnalysisRow, personal?: TagChoice) => boolean

export function remapTagFilters(filters: FileFilterTag[], field: TagField, from: string, to: string | null): FileFilterTag[] {
  return filters.flatMap((filter): FileFilterTag[] => {
    if (!('values' in filter) || filter.field !== field || filter.op === 'empty') return [filter]
    const values = distinctTags(filter.values.map(value => tagKey(value) === tagKey(from) ? to ?? '' : value))
    return values.length ? [{ ...filter, values }] : []
  })
}

export function fileBrowserFileMatchesFilter(query: string, name: string, info?: TextInfo): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || [info?.title, name, info?.artist].some((field) => field?.toLocaleLowerCase().includes(needle))
}

function tagMatcher(tag: FileFilterTag): Matcher {
  if ('values' in tag) {
    const keys = tag.values.map(tagKey)
    return (_name, info, _row, personal) => {
      const values = tag.field === 'genre' ? fileGenres(info?.genres, personal) : personal?.tags
      if (!values) return false
      if (tag.op === 'empty') return !values.length
      if (!keys.length) return false
      const actual = new Set(values.map(tagKey))
      if (tag.op === 'all') return keys.every(key => actual.has(key))
      const any = keys.some(key => actual.has(key))
      return tag.op === 'any' ? any : !any
    }
  }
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
  return (name, info, analysis, personal) => (!query || fileBrowserFileMatchesFilter(query, name, info))
    && matchers.every((matches) => matches(name, info, analysis, personal))
}
