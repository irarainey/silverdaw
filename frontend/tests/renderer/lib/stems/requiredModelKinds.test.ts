import { describe, expect, it } from 'vitest'
import { requiredModelKinds } from '@/lib/stems/stemSeparationFlow'

describe('requiredModelKinds', () => {
  it('returns only the alternate model when explicitly selected', () => {
    expect(requiredModelKinds(['vocals', 'drums', 'bass', 'other'], true)).toEqual(['htdemucs'])
    expect(requiredModelKinds(['vocals'], true)).toEqual(['htdemucs'])
    expect(requiredModelKinds(['other'], true)).toEqual(['htdemucs'])
  })

  it('downloads both RoFormer packs together for the default four-stem set', () => {
    expect(requiredModelKinds(['vocals', 'drums', 'bass', 'other'], false)).toEqual([
      'vocalPack',
      'rhythmPack'
    ])
  })

  it('requires only the pack for the selected stems', () => {
    expect(requiredModelKinds(['vocals'], false)).toEqual(['vocalPack'])
    expect(requiredModelKinds(['drums'], false)).toEqual(['rhythmPack'])
    expect(requiredModelKinds(['bass'], false)).toEqual(['rhythmPack'])
    expect(requiredModelKinds(['drums', 'bass'], false)).toEqual(['rhythmPack'])
  })

  it('uses both default models for every partial selection containing Other', () => {
    for (const stems of [
      ['other'], ['vocals', 'other'], ['drums', 'other'], ['bass', 'other'],
      ['vocals', 'bass', 'other'], ['vocals', 'drums', 'other'], ['drums', 'bass', 'other']
    ] as const) {
      expect(requiredModelKinds(stems, false)).toEqual(['vocalPack', 'rhythmPack'])
    }
  })
})
