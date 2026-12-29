import type { StemName, StemProgressPayload } from '@shared/bridge-protocol'
import { isStemProgressFor, type StemSeparationActiveState, type StemStage, type StemStatus } from '@/lib/stemSeparationState'

export const PROVIDER_NOTICES: Record<NonNullable<StemSeparationActiveState['providerNotice']>, string> = {
  initial: 'GPU unavailable. Using the CPU.',
  'gpu-retry': 'Retrying GPU acceleration.',
  'gpu-switch': 'Switched GPU methods to finish separation.',
  'cpu-fallback': 'Finishing separation on the CPU.'
}

// User-facing progress text for a stem separation. Kept out of the dialog so the
// wording is unit-testable.
export const STAGE_LABELS: Record<StemStage, string> = {
  prepare: 'Preparing audio…',
  'load-model': 'Loading the stem separation model…',
  separate: 'Processing audio…',
  cleanup: 'Finishing stems…',
  write: 'Adding stems to the library…'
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
  detail?: string,
  clipId?: string
): string {
  if (!stage) return ''
  if (stage === 'prepare' && detail === 'check-models') return 'Checking which stem models are installed…'
  if (stage === 'prepare' && detail === 'mp3') return 'Decoding the source MP3…'
  if (stage === 'write' && clipId) return 'Adding stems to the timeline…'
  const part = stemPart(detail)
  if (stage === 'load-model') {
    switch (detail) {
      case 'preload': return 'Waiting for the stem models to finish loading…'
      case 'preload-vocals': return 'Waiting for the vocal model to finish loading…'
      case 'preload-rhythm': return 'Waiting for the rhythm model to finish loading…'
      case 'provider': return 'Setting up stem processing…'
      case 'gpu-provider': return 'Setting up GPU acceleration…'
      case 'gpu-retry': return 'Reloading the model on the GPU…'
      case 'gpu-fallback': return 'Loading the model on the CPU instead…'
      case 'other-preparation': return 'Loading models for the Other stem…'
      case 'vocal-removal': return 'Loading the model that removes vocals…'
    }
    if (part) return `Loading the model for ${part}…`
  }
  if (stage === 'separate') {
    if (chunks && chunks.completed >= chunks.total) return STAGE_LABELS.cleanup
    if (detail === 'other-preparation') return 'Preparing the mix for the Other stem…'
    if (detail === 'vocal-removal') return 'Removing vocals from the mix…'
    return part ? `Separating ${part}…` : STAGE_LABELS.separate
  }
  if (stage === 'cleanup') {
    if (detail === 'save') return 'Saving the separated audio…'
    if (part) return `Finishing ${part}…`
  }
  return STAGE_LABELS[stage]
}

function stemPart(detail?: string): string | undefined {
  if (detail === 'drums+bass') return 'drums and bass'
  if (detail === 'other') return 'the Other stem'
  if (detail === 'vocals' || detail === 'drums' || detail === 'bass') return detail
  return undefined
}

export function stemProgressRow(stem: StemName, active: StemSeparationActiveState) {
  const status = active.status[stem]
  const cleanup = stem === 'vocals' && status === 'finishing' && active.vocalCleanupPercent !== 100
    ? active.vocalCleanupPercent
    : undefined
  const finishing = active.stage === 'cleanup' && isStemProgressFor(stem, active.detail)
  const separating = status === 'processing' && active.stage === 'separate'
  let message = status ? STEM_STATUS_LABELS[status] : 'Waiting'
  if (separating && active.detail === 'other-preparation') message = 'Preparing…'
  else if (cleanup !== undefined) message = 'Cleaning up…'
  else if (status === 'finishing' && !finishing) message = 'Separated'
  else if (active.stage === 'load-model' && (status === 'processing' || isStemProgressFor(stem, active.detail))) {
    message = 'Loading model…'
  }
  return {
    label: STEM_LABELS[stem],
    chunks: stemChunkLabel(stem, active.chunks),
    busy: !active.cancelling && (separating || cleanup !== undefined || (status === 'finishing' && finishing)),
    message,
    cleanup,
    added: status === 'placed' || (status === 'library' && !active.target.clipId)
  }
}
