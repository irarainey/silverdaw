// Renderer-side stem-separation state: a single reactive source of truth for the
// active separation job so a progress dialog mounts/dismisses off it and non-Vue
// listeners (bridge dispatch) can push updates without importing the dialog.
// At most one job is in flight (the backend separator is single-slot); `null`
// means no separation in progress.

import { ref, readonly, type Ref } from 'vue'
import { log } from '@/lib/log'
import type { StemName, StemProgressPayload, StemReadyPayload } from '@shared/bridge-protocol'
import type { Clip } from '@/stores/projectTypes'

export type StemStage = StemProgressPayload['stage']
export type StemImportStatus = 'adding' | 'placed' | 'library' | 'unconfirmed' | 'retry'
export type StemStatus = 'processing' | 'finishing' | StemImportStatus

/** What a separation produces and where (if anywhere) its stems are placed. The
 *  renderer is the single source of truth for this so the bridge envelopes stay
 *  minimal and placement never depends on echoed fields. */
export interface StemSeparationTarget {
  /** Resolved top-level source the stems derive from. */
  sourceItemId: string
  /** Friendly source name for filenames, track names, and the dialog. */
  sourceName: string
  /** Full source length for library requests. Clips use their trimmed playback.durationMs. */
  libraryDurationMs?: number
  /** Present for timeline separations: place stems on new tracks aligned to this
   *  clip. Absent for library-source separations (stems imported to library only). */
  clipId?: string
  /** Start of the source clip (ms) used to align placed stem clips. */
  startMs?: number
  /** The source clip's trim-in (ms) at separation time. A clip-scoped separation
   *  extracts only [inMs, inMs+duration) of the source, so the stem WAV's sample 0
   *  is source-time `inMs`. The inherited beat grid is shifted back by this so it
   *  lands on the stem's own timeline. Absent/0 for full-source separations. */
  sourceInMs?: number
  /** Snapshot only the playback settings, not the source clip's audio or peaks. */
  playback?: Pick<Clip,
    'durationMs' | 'reversed' | 'beatOffsetMs' | 'warpEnabled' | 'warpMode' |
    'tempoRatio' | 'semitones' | 'cents' | 'pendingAutoWarp' |
    'effectiveDurationMs' | 'effectiveTempoRatio' | 'effectiveWarpActive'
  >
}

export interface StemSeparationActiveState {
  /** Correlates the picker, model check, engine work and imports. */
  jobId: string
  startedAt: number
  /** Source and placement intent; the source is never mutated. */
  target: StemSeparationTarget
  /** Stems being extracted, in canonical order; drives the progress counter. */
  stems: readonly StemName[]
  /** 0..100 progress as broadcast by the backend. */
  percent: number
  /** Latest stage label so the dialog can surface the current phase. */
  stage: StemStage
  /** Optional per-step context (e.g. the stem name currently being separated). */
  detail?: string
  provider?: 'cpu' | 'gpu'
  gpuProvider?: StemProgressPayload['gpuProvider']
  providerNotice?: 'initial' | 'gpu-retry' | 'gpu-switch' | 'cpu-fallback'
  chunks?: StemProgressPayload['chunks']
  vocalCleanupPercent?: StemProgressPayload['vocalCleanupPercent']
  status: Partial<Record<StemName, StemStatus>>
  cancelling?: boolean
  closeRequest?: { confirmed: boolean; proceed: () => void }
}

/** Snapshot only the timing fields; analysis can settle while the picker is open. */
export function stemClipTiming(clip: Clip): Pick<StemSeparationTarget, 'startMs' | 'sourceInMs' | 'playback'> {
  return {
    startMs: clip.startMs,
    sourceInMs: clip.inMs,
    playback: {
      durationMs: clip.durationMs,
      reversed: clip.reversed,
      beatOffsetMs: clip.beatOffsetMs,
      warpEnabled: clip.warpEnabled,
      warpMode: clip.warpMode,
      tempoRatio: clip.tempoRatio,
      semitones: clip.semitones,
      cents: clip.cents,
      pendingAutoWarp: clip.pendingAutoWarp,
      effectiveDurationMs: clip.effectiveDurationMs,
      effectiveTempoRatio: clip.effectiveTempoRatio,
      effectiveWarpActive: clip.effectiveWarpActive
    }
  }
}

const state: Ref<StemSeparationActiveState | null> = ref(null)
// A failed job no longer owns the engine, but its explanation must outlive progress.
const failure = ref<string | null>(null)
export const stemSeparationFailure = readonly(failure)

export function showStemSeparationFailure(message: string): void {
  failure.value = message.trim() || 'Silverdaw could not separate the selected stems.'
}

export function dismissStemSeparationFailure(): void {
  failure.value = null
}

export function logStemAction(active: StemSeparationActiveState, action: string): void {
  const { jobId, startedAt, stems, stage, chunks, percent } = active
  log.info(
    'stem-perf',
    `${action} job=${jobId} stage=${stage} requested=${stems.length} ` +
      `chunks=${chunks?.completed ?? 0}/${chunks?.total ?? 0} percent=${percent.toFixed(1)} ` +
      `elapsedMs=${(performance.now() - startedAt).toFixed(1)}`
  )
}

export function useStemSeparationState(): Readonly<Ref<StemSeparationActiveState | null>> {
  return readonly(state)
}

/** Open progress before dispatch so preparation time is included. */
export function beginStemSeparation(
  jobId: string,
  target: StemSeparationTarget,
  stems: readonly StemName[],
  startedAt = performance.now()
): void {
  dismissStemSeparationFailure()
  state.value = { jobId, startedAt, target, stems: [...stems], percent: 0, stage: 'prepare', detail: 'check-models', status: {} }
  logStemAction(state.value, 'prepare')
}

export function isStemProgressFor(stem: StemName, detail?: string): boolean {
  if (detail === 'other-preparation') return stem === 'other'
  return detail === stem || ((detail === 'drums+bass' || detail === 'vocal-removal') && (stem === 'drums' || stem === 'bass'))
}

/** Describe internal passes by the output the user is waiting for. */
function outputDetail(stems: readonly StemName[], detail?: string): string | undefined {
  if (!stems.includes('other')) return detail
  const drums = stems.includes('drums')
  const bass = stems.includes('bass')
  if (detail === 'drums+bass' && !(drums && bass)) return drums ? 'drums' : bass ? 'bass' : 'other'
  if (!drums && !bass) {
    if (detail === 'vocal-removal') return 'other-preparation'
    if (detail === 'preload-rhythm') return 'other'
  }
  return detail
}

/**
 * Apply a STEM_PROGRESS envelope. No-op if no job is tracked, or if the envelope
 * belongs to a different (stale) job — guards against late ticks after cancel.
 */
export function applyStemProgress(payload: StemProgressPayload): void {
  const active = state.value
  if (!active || active.jobId !== payload.jobId || active.stage === 'write') return
  let { provider, providerNotice } = active
  if (payload.stage === 'prepare' && (payload.detail === 'cpu' || payload.detail === 'gpu')) {
    provider = payload.detail
  } else if (payload.detail === 'gpu-fallback') {
    provider = 'cpu'
    providerNotice = payload.stage === 'prepare' ? 'initial' : 'cpu-fallback'
  } else if (payload.detail === 'gpu-retry') {
    provider = 'gpu'
    if (providerNotice !== 'gpu-switch') providerNotice = 'gpu-retry'
  } else if (providerNotice === 'gpu-retry' && payload.chunks?.completed !== active.chunks?.completed) {
    providerNotice = undefined
  }
  const gpuProvider = provider === 'gpu' ? payload.gpuProvider ?? active.gpuProvider : undefined
  if (active.gpuProvider && gpuProvider && active.gpuProvider !== gpuProvider) {
    providerNotice = 'gpu-switch'
  }
  const status: StemSeparationActiveState['status'] = payload.stage === 'prepare' ? {} : { ...active.status }
  const detail = outputDetail(active.stems, payload.detail)
  for (const stem of active.stems) {
    const previous = status[stem]
    // Once a WAV is handed off, only import/placement can change its status.
    if (previous && previous !== 'processing' && previous !== 'finishing') continue
    const current = isStemProgressFor(stem, detail)
    if (current && payload.stage === 'separate') {
      status[stem] = payload.chunks && payload.chunks.completed === payload.chunks.total
        ? 'finishing'
        : 'processing'
    } else if ((current && payload.stage === 'cleanup') ||
      (previous === 'processing' && !current && payload.stage !== 'load-model')) {
      status[stem] = 'finishing'
    }
  }
  state.value = {
    ...active,
    status,
    provider,
    gpuProvider,
    providerNotice,
    chunks: payload.chunks ?? active.chunks,
    vocalCleanupPercent: payload.vocalCleanupPercent,
    percent: Math.max(active.percent, payload.percent),
    stage: payload.stage,
    detail
  }
  if (!active.chunks?.completed && payload.chunks?.completed) logStemAction(state.value, 'first-chunk')
  if (active.stage !== payload.stage || active.detail !== detail ||
      active.chunks?.completed !== payload.chunks?.completed) {
    logStemAction(state.value, `progress detail=${payload.detail || '-'}`)
  }
}

export function setStemImportStatus(jobId: string, stem: StemName, status: StemImportStatus): void {
  const active = state.value
  if (active?.jobId === jobId && !active.cancelling && active.stems.includes(stem)) {
    const usable = active.target.clipId ? 'placed' : 'library'
    if (status === usable && !Object.values(active.status).includes(usable)) {
      logStemAction(active, `first-usable stem=${stem}`)
    }
    active.status[stem] = status
  }
}

/** Defer exit until this job has released its files and finished any imports. */
export function guardStemClose(proceed: () => void): void {
  const active = state.value
  if (!active) {
    proceed()
    return
  }
  active.closeRequest ??= { confirmed: active.cancelling === true || active.stage === 'write', proceed }
}

export function dismissStemClose(): void {
  if (state.value?.closeRequest?.confirmed === false) state.value.closeRequest = undefined
}

/** A reset or disconnect is not confirmation that the worker cleaned up. */
export function clearStemSeparationState(outcome = 'abandoned'): void {
  dismissStemSeparationFailure()
  if (state.value) logStemAction(state.value, `summary outcome=${outcome}`)
  state.value = null
}

export function finishStemSeparation(jobId: string, outcome = 'ready'): void {
  if (state.value?.jobId !== jobId) return
  const close = state.value.closeRequest
  clearStemSeparationState(outcome)
  if (close?.confirmed) close.proceed()
}

/** Keep the dialog open until the renderer has finished importing and placing stems. */
export function markStemSeparationFinalizing(jobId: string): void {
  if (!state.value || state.value.jobId !== jobId) return
  state.value = { ...state.value, percent: 100, stage: 'write', detail: undefined }
}

/** Inspect the active job (e.g. to confirm a ready/failed envelope is current). */
export function snapshotStemSeparationState(): StemSeparationActiveState | null {
  return state.value
}

export type { StemReadyPayload }
