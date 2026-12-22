import { describe, expect, it } from 'vitest'
import { stemChunkLabel, stemDurationLabel, stemStageLabel } from '@/lib/stems/stemStageLabel'

describe('stemDurationLabel', () => {
  it('rounds to the nearest second before splitting into minutes and seconds', () => {
    expect(stemDurationLabel(10_176.928)).toBe('10 sec')
    expect(stemDurationLabel(59_499.9)).toBe('59 sec')
    expect(stemDurationLabel(59_500)).toBe('1 min')
    expect(stemDurationLabel(185_500)).toBe('3 min 6 sec')
  })

  it('distinguishes very short audio from missing durations', () => {
    expect(stemDurationLabel(499)).toBe('<1 sec')
    expect(stemDurationLabel(500)).toBe('1 sec')
    expect(stemDurationLabel(0)).toBe('')
    expect(stemDurationLabel(undefined)).toBe('')
  })
})

describe('stemChunkLabel', () => {
  it('identifies shared work and the residual without inventing additional chunks', () => {
    const chunks = {
      completed: 1, total: 3, sharedRhythm: true,
      byStem: { vocals: 1, drums: 2, bass: 2, other: 0 }
    }
    expect(stemChunkLabel('vocals', chunks)).toBe('1 chunk')
    expect(stemChunkLabel('drums', chunks)).toBe('2 shared chunks')
    expect(stemChunkLabel('bass', chunks)).toBe('2 shared chunks')
    expect(stemChunkLabel('other', chunks)).toBe('No extra chunks')
    expect(stemChunkLabel('bass', { ...chunks, total: 5, sharedRhythm: false })).toBe('2 chunks')
  })

  it('does not guess counts before the plan arrives or with older progress messages', () => {
    expect(stemChunkLabel('vocals', undefined)).toBe('')
    expect(stemChunkLabel('vocals', { completed: 1, total: 4 })).toBe('')
  })
})

describe('stemStageLabel', () => {
  it('shows the chunk in progress rather than the number already finished', () => {
    expect(stemStageLabel('separate', { completed: 0, total: 3 })).toEqual({ current: 1, total: 3 })
    expect(stemStageLabel('separate', { completed: 2, total: 3 })).toEqual({ current: 3, total: 3 })
    expect(stemStageLabel('separate', { completed: 3, total: 3 })).toBe('Finishing stems…')
    expect(stemStageLabel('load-model', { completed: 0, total: 1 })).toBe('Loading models…')
  })

  it('describes the overall job while individual stems can overlap', () => {
    expect(stemStageLabel('prepare')).toBe('Preparing audio…')
    expect(stemStageLabel('separate')).toBe('Processing audio…')
    expect(stemStageLabel('cleanup')).toBe('Finishing stems…')
    expect(stemStageLabel('write')).toBe('Adding stems…')
  })

  it('renders nothing when no job is running', () => {
    expect(stemStageLabel(undefined)).toBe('')
  })
})
