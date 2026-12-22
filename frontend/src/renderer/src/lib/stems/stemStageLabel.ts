import type { StemName, StemProgressPayload } from '@shared/bridge-protocol'
import type { StemSeparationActiveState, StemStage, StemStatus } from '@/lib/stemSeparationState'

export const PROVIDER_NOTICES: Record<NonNullable<StemSeparationActiveState['providerNotice']>, string> = {
  initial: 'GPU unavailable. Using the CPU.',
  'gpu-retry': 'Retrying with less GPU memory.',
  'cpu-fallback': 'Finishing separation on the CPU.'
}

// User-facing progress text for a stem separation. Kept out of the dialog so the
// wording is unit-testable.
export const STAGE_LABELS: Record<StemStage, string> = {
  prepare: 'Preparing audio…',
  'load-model': 'Loading models…',
  separate: 'Processing audio…',
  cleanup: 'Finishing stems…',
  write: 'Adding stems…'
}

// Friendly labels keep backend stem names out of user-facing text.
export const STEM_LABELS: Record<StemName, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Other'
}

export const STEM_STATUS_LABELS: Record<StemStatus, string> = {
  processing: 'Separating…',
  finishing: 'Finishing…',
  adding: 'Adding…',
  placed: 'Complete',
  library: 'In library',
  unconfirmed: 'Awaiting confirmation…',
  retry: 'Waiting to retry…'
}

export function stemDurationLabel(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs <= 0) return ''
  const totalSeconds = Math.round(durationMs / 1000)
  if (totalSeconds === 0) return '<1 sec'
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (!minutes) return `${seconds} sec`
  return seconds ? `${minutes} min ${seconds} sec` : `${minutes} min`
}

export function stemChunkLabel(stem: StemName, chunks: StemProgressPayload['chunks']): string {
  const count = chunks?.byStem?.[stem]
  if (count === undefined) return ''
  if (count === 0) return 'No extra chunks'
  const shared = chunks?.sharedRhythm && (stem === 'drums' || stem === 'bass')
  return `${count} ${shared ? 'shared ' : ''}${count === 1 ? 'chunk' : 'chunks'}`
}

export function stemStageLabel(
  stage: StemStage | undefined,
  chunks?: StemProgressPayload['chunks']
): string | { current: number; total: number } {
  if (!stage) return ''
  if (stage === 'separate' && chunks) {
    if (chunks.completed >= chunks.total) return STAGE_LABELS.cleanup
    return { current: chunks.completed + 1, total: chunks.total }
  }
  return STAGE_LABELS[stage]
}
