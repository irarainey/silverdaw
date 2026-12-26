import type { StemName, StemProgressPayload } from '@shared/bridge-protocol'
import { isStemProgressFor, type StemSeparationActiveState, type StemStage, type StemStatus } from '@/lib/stemSeparationState'

export const PROVIDER_NOTICES: Record<NonNullable<StemSeparationActiveState['providerNotice']>, string> = {
  initial: 'GPU unavailable. Using the CPU.',
  'gpu-retry': 'Retrying GPU acceleration.',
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
  if (!chunks?.byStem) return ''
  const { byStem, sharedRhythm, completed, total } = chunks
  const count = byStem[stem]
  if (count === 0) return 'No extra chunks'
  const start = {
    vocals: 0,
    drums: byStem.vocals,
    bass: byStem.vocals + (sharedRhythm ? 0 : byStem.drums),
    other: total - byStem.other
  }[stem]
  const done = Math.min(count, Math.max(0, completed - start))
  const shared = sharedRhythm && (stem === 'drums' || stem === 'bass')
  return `${done}/${count} ${shared ? 'shared ' : ''}${count === 1 ? 'chunk' : 'chunks'}`
}

export function stemStageLabel(
  stage: StemStage | undefined,
  chunks?: StemProgressPayload['chunks'],
  detail?: string
): string {
  if (!stage) return ''
  if (stage === 'load-model' && detail === 'preload') return 'Waiting for models to load…'
  if (stage === 'load-model' && detail === 'provider') return 'Setting up stem processing…'
  if (stage === 'separate' && chunks) {
    if (chunks.completed >= chunks.total) return STAGE_LABELS.cleanup
    return `Chunks processed: ${chunks.completed}/${chunks.total}`
  }
  if (stage === 'cleanup' && detail) {
    if (detail === 'drums+bass') return 'Finishing drums and bass…'
    if (detail === 'other') return 'Finishing the Other stem…'
    if (detail === 'vocals' || detail === 'drums' || detail === 'bass') return `Finishing ${detail}…`
  }
  return STAGE_LABELS[stage]
}

export function stemProgressRow(stem: StemName, active: StemSeparationActiveState) {
  const status = active.status[stem]
  const cleanup = stem === 'vocals' && status === 'finishing' && active.vocalCleanupPercent !== 100
    ? active.vocalCleanupPercent
    : undefined
  const finishing = active.stage === 'cleanup' && isStemProgressFor(stem, active.detail)
  const separating = status === 'processing' && active.stage === 'separate'
  let message = status ? STEM_STATUS_LABELS[status] : 'Waiting'
  if (cleanup !== undefined) message = 'Cleaning up…'
  else if (status === 'finishing' && !finishing) message = 'Separated'
  else if (status === 'processing' && active.stage === 'load-model') message = 'Loading…'
  return {
    label: STEM_LABELS[stem],
    chunks: stemChunkLabel(stem, active.chunks),
    busy: !active.cancelling && (separating || cleanup !== undefined || (status === 'finishing' && finishing)),
    message,
    cleanup,
    added: status === 'placed' || (status === 'library' && !active.target.clipId)
  }
}
