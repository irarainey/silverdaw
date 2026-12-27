import { expect, it } from 'vitest'
import { fileGenres, fileTagRequest, tagKey } from '@shared/fileTags'
import { countTags, distinctFiles, editFiles, valuesOf, type EditableFile } from '@/lib/library/fileTagEditing'
import { createFileFilter, remapTagFilters, type FileFilterTag } from '@/lib/library/fileBrowserFilter'

const files: EditableFile[] = [
  { path: 'a', stamp: '1', embedded: ['House', 'Disco'], choice: { genre: null, tags: ['FX'] } },
  { path: 'b', stamp: '2', embedded: ['Breaks'], choice: { genre: null, tags: [] } }
]

it('preserves partial values per file and distinguishes a cleared genre from following the file', () => {
  const add = editFiles(files, { action: 'add', field: 'genre', name: 'Garage' })
  expect(add.map(file => file.choice.genre)).toEqual([['House', 'Disco', 'Garage'], ['Breaks', 'Garage']])
  const reverted = editFiles(add, { action: 'remove', field: 'genre', name: 'Garage' })
  expect(reverted.map(file => file.choice.genre)).toEqual([null, null])
  expect(countTags(add.map(file => valuesOf(file, 'tags')))).toEqual([{ name: 'FX', count: 1 }])
  const cleared = editFiles(files, { action: 'remove', field: 'genre', name: 'BREAKS' })
  expect(cleared.map(file => file.choice.genre)).toEqual([null, []])
  const replace = editFiles(cleared, { action: 'replace', genres: ['Soul'] })
  expect(replace.map(file => file.choice.genre)).toEqual([['Soul'], ['Soul']])
  const reset = editFiles(replace, { action: 'reset' })
  expect(fileGenres(['New'], cleared[1]!.choice)).toEqual([])
  expect(fileGenres(['New'], reset[1]!.choice)).toEqual(['New'])
  expect(distinctFiles(['a', 'A', 'b'])).toHaveLength(2)
})

it('rejects duplicate, blank and malformed choices and normalises Unicode whitespace and case', () => {
  expect(tagKey('  Cafe\u0301   / dub ')).toBe(tagKey('Café / DUB'))
  for (const tags of [[''], ['  '], ['fx', 'FX'], [42]]) {
    expect(fileTagRequest.safeParse({ action: 'apply', revision: 0,
      files: [{ path: 'a', stamp: '1', choice: { genre: null, tags } }] }).success).toBe(false)
  }
})

it('combines whole tag conditions with existing fields and updates them after a merge or deletion', () => {
  const filters: FileFilterTag[] = [
    { field: 'genre', op: 'any', values: ['House', 'Garage'] },
    { field: 'tags', op: 'all', values: ['FX', 'Vocal'] },
    { field: 'tags', op: 'none', values: ['Played Out'] },
    { field: 'artist', op: 'equals', value: 'DJ' },
    { field: 'bpm', op: 'between', value: 122, upper: 128 },
    { field: 'key', op: 'minor' }
  ]
  const matches = createFileFilter('song', filters)
  const match = (genre: string | null, tags: string[]) => matches('Song', { artist: 'DJ', genres: ['House'] },
    { state: 'done', key: 'C minor', bpm: 124 }, { genre: genre ? [genre] : null, tags })
  expect(match(null, ['fx', 'Vocal', 'Clean'])).toBe(true)
  expect(match('Deep House', ['FX', 'Vocal'])).toBe(false)
  expect(match('Garage', ['FX'])).toBe(false)
  expect(match('Garage', ['FX', 'Vocal', 'Played Out'])).toBe(false)
  const merged = remapTagFilters(filters, 'tags', 'fx', 'Vocal')
  expect(merged[1]).toEqual({ field: 'tags', op: 'all', values: ['Vocal'] })
  expect(remapTagFilters(merged, 'tags', 'Vocal', null)).toHaveLength(5)
  for (const op of ['none', 'empty'] as const) {
    const test = createFileFilter('', [{ field: 'genre', op, values: ['House'] }])
    expect(test('a')).toBe(false)
    expect(test('a', { genres: [] })).toBe(true)
  }
})
