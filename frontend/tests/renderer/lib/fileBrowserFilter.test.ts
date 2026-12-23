import { describe, expect, it } from 'vitest'
import { createFileFilter } from '@/lib/library/fileBrowserFilter'

describe('Files filter tags', () => {
  it.each([
    ['lt', [true, false, false]],
    ['lte', [true, true, false]],
    ['eq', [false, true, false]],
    ['gte', [false, true, true]],
    ['gt', [false, false, true]]
  ] as const)('compares %s at the precision shown in the BPM column', (op, expected) => {
    const matches = createFileFilter('', [{ field: 'bpm', op, value: 120 }])
    expect([119.99, 119.999, 120.01].map((bpm) => matches('track', undefined, { state: 'done', bpm })))
      .toEqual(expected)
  })

  it('includes both ends of a range, but not missing, unknown or unfinished tempos', () => {
    const matches = createFileFilter('', [{ field: 'bpm', op: 'between', value: 100, upper: 120 }])
    expect([99.99, 100, 110.5, 120, 120.01].filter((bpm) => matches('track', undefined, { state: 'done', bpm })))
      .toEqual([100, 110.5, 120])
    const slow = createFileFilter('', [{ field: 'bpm', op: 'lt', value: 120 }])
    expect(slow('track')).toBe(false)
    expect(slow('track', undefined, { state: 'done', bpm: 0 })).toBe(false)
    for (const state of ['queued', 'running', 'failed'] as const) {
      expect(slow('track', undefined, { state, bpm: 110 })).toBe(false)
    }
  })

  it('matches major, minor and exact keys by pitch and mode, independently of BPM', () => {
    const major = createFileFilter('', [{ field: 'key', op: 'major' }])
    const minor = createFileFilter('', [{ field: 'key', op: 'minor' }])
    const exact = createFileFilter('', [{ field: 'key', op: 'equals', value: 'Eb major' }])
    const keys = ['D# major', 'Eb minor', 'C major', null]
    const matching = (test: typeof exact) => keys.filter((key) => test('track', undefined, { state: 'done', key, bpm: 0 }))
    expect(matching(major)).toEqual(['D# major', 'C major'])
    expect(matching(minor)).toEqual(['Eb minor'])
    expect(matching(exact)).toEqual(['D# major'])
  })

  it('requires all text fields and the search box to match, falling back to untagged names', () => {
    const matches = createFileFilter('road', [
      { field: 'title', op: 'starts', value: 'night' },
      { field: 'title', op: 'ends', value: 'mix' },
      { field: 'artist', op: 'equals', value: 'DJ' },
      { field: 'name', op: 'contains', value: '02' },
      { field: 'name', op: 'excludes', value: 'demo' }
    ])
    const tags = { title: 'Night Road Mix', artist: 'dj' }
    expect(matches('02', tags)).toBe(true)
    expect(matches('02 demo', tags)).toBe(false)
    expect(matches('03', tags)).toBe(false)
    expect(matches('02', { ...tags, artist: 'DJ 2' })).toBe(false)
    expect(matches('02', { ...tags, title: 'Night Mix' })).toBe(false)
    expect(matches('Night Road 02 Mix', { artist: 'DJ' })).toBe(true)
    expect(matches('Night Road 02 Mix', { ...tags, title: 'Road' })).toBe(false)
  })
})
