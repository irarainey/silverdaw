import { describe, expect, it } from 'vitest'
import { stemChunkLabel, stemDurationLabel, stemProgressRow, stemStageLabel } from '@/lib/stems/stemStageLabel'
import type { StemSeparationActiveState } from '@/lib/stemSeparationState'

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
    expect(stemChunkLabel('vocals', chunks)).toBe('1/1 chunk')
    expect(stemChunkLabel('drums', chunks)).toBe('0/2 shared chunks')
    expect(stemChunkLabel('bass', { ...chunks, completed: 2 })).toBe('1/2 shared chunks')
    expect(stemChunkLabel('other', chunks)).toBe('No extra chunks')
    const backup = { ...chunks, completed: 4, total: 5, sharedRhythm: false }
    expect(stemChunkLabel('drums', backup)).toBe('2/2 chunks')
    expect(stemChunkLabel('bass', backup)).toBe('1/2 chunks')
  })

  it('does not guess counts before the plan arrives or with older progress messages', () => {
    expect(stemChunkLabel('vocals', undefined)).toBe('')
    expect(stemChunkLabel('vocals', { completed: 1, total: 4 })).toBe('')
  })
})

describe('stemStageLabel', () => {
  it('distinguishes an unfinished picker preload from loading a model on demand', () => {
    expect(stemStageLabel('prepare', undefined, 'check-models')).toBe('Checking which stem models are installed…')
    expect(stemStageLabel('load-model', undefined, 'preload')).toBe('Waiting for the stem models to finish loading…')
    expect(stemStageLabel('load-model', undefined, 'preload-vocals')).toBe('Waiting for the vocal model to finish loading…')
    expect(stemStageLabel('load-model', undefined, 'provider')).toBe('Setting up stem processing…')
    expect(stemStageLabel('load-model', { completed: 0, total: 1 }, 'vocals')).toBe('Loading the model for vocals…')
    expect(stemStageLabel('load-model', undefined, 'drums+bass')).toBe('Loading the model for drums and bass…')
    expect(stemStageLabel('load-model', undefined, 'gpu-fallback')).toBe('Loading the model on the CPU instead…')
    expect(stemStageLabel('load-model', undefined, 'vocal-removal')).toBe('Loading the model that removes vocals…')
  })

  it('keeps chunk counts out of the stage label and switches to finishing after the last chunk', () => {
    expect(stemStageLabel('separate', { completed: 0, total: 3 }, 'vocal-removal')).toBe('Removing vocals from the mix…')
    expect(stemStageLabel('separate', { completed: 2, total: 3 }, 'drums+bass')).toBe('Separating drums and bass…')
    expect(stemStageLabel('separate', { completed: 3, total: 3 })).toBe('Finishing stems…')
  })

  it('shows progress for Other through preparation, separation and cleanup', () => {
    const chunks = { completed: 2, total: 7, byStem: { vocals: 0, drums: 0, bass: 0, other: 7 } }
    expect(stemStageLabel('load-model', chunks, 'other-preparation')).toBe('Loading models for the Other stem…')
    expect(stemStageLabel('separate', chunks, 'other-preparation')).toBe('Preparing the mix for the Other stem…')
    expect(stemChunkLabel('other', chunks)).toBe('2/7 chunks')
    expect(stemStageLabel('separate', chunks, 'other')).toBe('Separating the Other stem…')
    expect(stemStageLabel('cleanup', chunks, 'other')).toBe('Finishing the Other stem…')
  })

  it('shows the slower vocal worker after all 73 model chunks but before publication', () => {
    const active: StemSeparationActiveState = {
      jobId: 'job', startedAt: 0, target: { sourceItemId: 'source', sourceName: 'Track' },
      stems: ['vocals', 'drums', 'bass', 'other'], stage: 'cleanup', detail: 'vocals',
      percent: 75, vocalCleanupPercent: 74,
      status: { vocals: 'finishing', drums: 'finishing', bass: 'finishing' },
      chunks: {
        completed: 73, total: 73, sharedRhythm: true,
        byStem: { vocals: 31, drums: 42, bass: 42, other: 0 }
      }
    }
    expect(stemStageLabel(active.stage, active.chunks, active.detail)).toBe('Finishing vocals…')
    expect(stemProgressRow('vocals', active)).toMatchObject({ busy: true, cleanup: 74, added: false })
    for (const stem of ['drums', 'bass'] as const) {
      expect(stemProgressRow(stem, active)).toMatchObject({
        chunks: '42/42 shared chunks', message: 'Separated', busy: false, added: false
      })
    }
    expect(stemProgressRow('other', active).message).toBe('Waiting')
    active.detail = 'other'
    active.status.other = 'finishing'
    expect(stemStageLabel(active.stage, active.chunks, active.detail)).toBe('Finishing the Other stem…')
    expect(stemProgressRow('other', active)).toMatchObject({ busy: true, added: false })
  })

  it('describes the overall job while individual stems can overlap', () => {
    expect(stemStageLabel('prepare')).toBe('Preparing audio…')
    expect(stemStageLabel('separate')).toBe('Processing audio…')
    expect(stemStageLabel('cleanup')).toBe('Finishing stems…')
    expect(stemStageLabel('write')).toBe('Adding stems to the library…')
    expect(stemStageLabel('write', undefined, undefined, 'clip')).toBe('Adding stems to the timeline…')
  })

  it('renders nothing when no job is running', () => {
    expect(stemStageLabel(undefined)).toBe('')
  })
})
