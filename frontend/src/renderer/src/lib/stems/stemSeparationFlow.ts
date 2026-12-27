// Pick stems first so the download prompt covers only missing models this run needs.
// Once dispatched, the running job's progress lives in `stemSeparationState`.

import { ref, readonly, watch, type Ref } from 'vue'
import { send as sendBridge } from '@/lib/bridgeService'
import {
  beginStemSeparation,
  clearStemSeparationState,
  dismissStemSeparationFailure,
  finishStemSeparation,
  logStemAction,
  showStemSeparationFailure,
  snapshotStemSeparationState,
  stemClipTiming,
  stemSeparationFailure,
  type StemSeparationTarget
} from '@/lib/stemSeparationState'
import { forgetStemJob, registerStemJob } from '@/lib/stems/createStemTracks'
import {
  startDownloadRun,
  type DownloadRunHandle
} from '@/lib/stems/stemModelDownloadRunner'
import { MODEL_SOURCES, type StemModelKind, type StemModelSource } from '@/lib/stems/stemModelSources'
import { resolveStemRuntime, startStemPreload } from '@/lib/stems/stemModelPreload'
import {
  restoreStemProvider, cancelStemPreparation, configuredGpuProvider, preparingModels, preparationMessage,
  needsStemSetup, startStemSetup, stemModelsReady, waitForStemPreparation
} from '@/lib/stems/stemModelPreparation'
import { useProjectStore } from '@/stores/projectStore'
import { useLibraryStore, libraryItemDisplayName } from '@/stores/libraryStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { log } from '@/lib/log'
import type { StemName, StemQuality, DereverbStrength } from '@shared/bridge-protocol'
import type { StemModelState, StemPrefsDto } from '@shared/types'

/** Canonical four-stem order; the selection dialog and dispatch use it. */
const ALL_STEMS: readonly StemName[] = ['vocals', 'drums', 'bass', 'other']

// ─── Stem-picker dialog ─────────────────────────────────────────────────────

export interface StemSelectionState {
  jobId: string
  openedAt: number
  target: StemSeparationTarget
  /** Which stems are currently ticked; at least one is required to start. */
  selected: Record<StemName, boolean>
  /** Quality preset trading speed against separation smoothness. */
  quality: StemQuality
  /** Per-run: remove reverb/echo from the vocals stem. Chosen fresh each run (never
   *  persisted), so it defaults off every time the picker opens. */
  dereverb: boolean
  /** Per-run strength of that reverb removal (only meaningful when `dereverb`). */
  dereverbStrength: DereverbStrength
}

const selection: Ref<StemSelectionState | null> = ref(null)
let preload: ReturnType<typeof startStemPreload> | undefined

function releasePickerPreload(): void {
  preload?.release()
  preload = undefined
}

// A token prevents duplicate preparation and invalidates pending IPC on cancellation.
let activePreparation: symbol | null = null

// The last-used separation quality, persisted with application preferences so the
// picker reopens on the user's choice instead of resetting each time. Cached in the
// module (and primed once at startup via loadStemQualityPreference) so the dialog can
// seed it synchronously when it opens; setStemQuality keeps it and the store in sync.
let preferredQuality: StemQuality = 'balanced'

export function useStemSelection(): Readonly<Ref<StemSelectionState | null>> {
  return readonly(selection)
}

/** Prime the cached quality preference from persisted app preferences. Call once at
 *  app startup; failures leave the default ('balanced') in place. */
export async function loadStemQualityPreference(): Promise<void> {
  try {
    const prefs = await window.silverdaw.getStemPrefs()
    preferredQuality = prefs.quality
    restoreStemProvider(prefs, () => sendBridge('STEM_PROVIDER_QUERY'))
  } catch (err) {
    log.warn(
      'stems',
      `loadStemQualityPreference failed, keeping default: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

/**
 * Abandon any in-flight separation, surfacing a clear error. Called when the
 * audio engine restarts mid-job (e.g. a GPU driver reset / TDR can crash the
 * backend before it can send STEM_FAILED), so the job never just vanishes from
 * the UI without explanation.
 */
export function abandonActiveStemSeparation(reason: string): void {
  const active = snapshotStemSeparationState()
  if (active === null) return
  activePreparation = null
  releasePickerPreload()
  forgetStemJob(active.jobId)
  clearStemSeparationState()
  showStemSeparationFailure(reason)
  log.warn('stems', `active separation abandoned jobId=${active.jobId}: ${reason}`)
}

export function cancelActiveStemSeparation(closeAfterCancel = false): void {
  const active = snapshotStemSeparationState()
  if (!active || active.cancelling) return
  if (closeAfterCancel) {
    if (!active.closeRequest) return
    active.closeRequest.confirmed = true
    if (active.stage === 'write') return
  }
  active.cancelling = true
  logStemAction(active, 'cancel-request')
  if (activePreparation !== null) {
    forgetStemJob(active.jobId)
    activePreparation = null
    releasePickerPreload()
    finishStemSeparation(active.jobId, 'cancelled')
    log.info('stems', `cancelled during preparation jobId=${active.jobId}`)
    return
  }
  if (!sendBridge('STEM_SEPARATE_CANCEL', { jobId: active.jobId })) {
    abandonActiveStemSeparation('Could not cancel stem separation — the audio engine is not connected.')
  }
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

/** Open the stem picker. All stems start UNticked so the user picks only what they
 *  want (Start stays disabled until at least one is chosen) — faster than unticking
 *  from a full set. The quality preset is seeded from the persisted preference. */
function openPicker(target: StemSeparationTarget): void {
  selection.value = {
    jobId: crypto.randomUUID(),
    openedAt: performance.now(),
    target,
    selected: { vocals: false, drums: false, bass: false, other: false },
    quality: preferredQuality,
    dereverb: false,
    dereverbStrength: 'medium'
  }
  logSelection('open')
  if (configuredGpuProvider.value === 'auto') sendBridge('STEM_PROVIDER_QUERY')
  startPickerPreload()
}

function startPickerPreload(): void {
  const picker = selection.value
  if (!picker || !stemModelsReady.value) return
  preload ??= startStemPreload(picker.jobId)
  preload.selectRhythm(picker.selected.drums || picker.selected.bass)
}

watch(stemModelsReady, ready => {
  if (!selection.value) return
  if (ready) startPickerPreload()
  else releasePickerPreload()
})

function logSelection(action: string): void {
  const picker = selection.value
  if (!picker) return
  const selected = ALL_STEMS.filter((stem) => picker.selected[stem])
  log.info(
    'stem-perf',
    `selection job=${picker.jobId} action=${action} count=${selected.length} stems=${selected.join(',') || '-'} ` +
      `quality=${picker.quality} dereverb=${picker.dereverb ? picker.dereverbStrength : 'off'} ` +
      `elapsedMs=${(performance.now() - picker.openedAt).toFixed(1)}`
  )
}

function beginRequest(target: StemSeparationTarget): void {
  if (snapshotStemSeparationState() !== null) {
    useNotificationsStore().pushInfo('A stem separation is already running.')
    return
  }
  if (isStemFlowBusy()) return
  openPicker(target)
}

/**
 * Entry from the clip context menu: separate a timeline clip's source. The
 * resulting stems are placed on new tracks aligned to the clip.
 */
export async function requestStemSeparationForClip(clipId: string): Promise<void> {
  const project = useProjectStore()
  const library = useLibraryStore()
  const clip = project.clips[clipId]
  if (!clip) return
  // Separate the audio the clip actually plays — its own library item — not the
  // original top-level source. A clip's trim window (`inMs`/`durationMs`) is
  // defined against its own item's file (e.g. a stem is a standalone WAV), so the
  // backend must read that file to window the clip correctly. Resolving to the
  // top-level source would read the wrong file (and fail outright when the source
  // is no longer in the library), which is why separating an already-separated
  // stem failed. Provenance for the new stems flows from this item too.
  const sourceItemId = clip.libraryItemId
  if (!sourceItemId) return
  const sourceItem = library.byId[sourceItemId]
  const name = sourceItem ? libraryItemDisplayName(sourceItem) : clip.fileName
  beginRequest({
    sourceItemId,
    sourceName: stripExtension(name),
    clipId,
    ...stemClipTiming(clip)
  })
}

/**
 * Entry from the library context menu: separate a source library item. The
 * stems are imported to the library only — adding them to the timeline is a
 * manual step.
 */
export async function requestStemSeparationForLibraryItem(itemId: string): Promise<void> {
  const library = useLibraryStore()
  // Separate the selected item's own audio (a stem/clip is a standalone file),
  // not a resolved top-level source — the user chose this item, and resolving
  // away from it would separate the wrong audio (or fail if the original source
  // is gone).
  const sourceItem = library.byId[itemId]
  if (!sourceItem) return
  beginRequest({
    sourceItemId: itemId,
    libraryDurationMs: sourceItem.durationMs,
    sourceName: stripExtension(libraryItemDisplayName(sourceItem))
  })
}

/** Toggle one stem in the picker. */
export function toggleStemSelection(stem: StemName): void {
  if (!selection.value) return
  selection.value = {
    ...selection.value,
    selected: { ...selection.value.selected, [stem]: !selection.value.selected[stem] }
  }
  logSelection('toggle')
  startPickerPreload()
}

/** Set the quality preset in the picker and persist it as the new default so the
 *  dialog reopens on this choice next time (this session and after restart). */
export function setStemQuality(quality: StemQuality): void {
  if (!selection.value) return
  selection.value = { ...selection.value, quality }
  logSelection('quality')
  preferredQuality = quality
  void window.silverdaw.setStemPrefs({ quality })
}

/** Toggle the per-run vocal dereverb (remove reverb/echo) in the picker. */
export function toggleStemDereverb(): void {
  if (!selection.value) return
  selection.value = { ...selection.value, dereverb: !selection.value.dereverb }
  logSelection('dereverb')
}

/** Set the per-run vocal dereverb strength in the picker. */
export function setStemDereverbStrength(strength: DereverbStrength): void {
  if (!selection.value) return
  selection.value = { ...selection.value, dereverbStrength: strength }
  logSelection('dereverb-strength')
}

/** Dismiss the picker without starting anything. */
export function cancelStemSelection(): void {
  logSelection('cancel')
  releasePickerPreload()
  selection.value = null
}

/** Start: collect the ticked stems and proceed to the model gate. No-op when
 *  nothing is ticked (the dialog disables Start in that case too). */
export async function confirmStemSelection(): Promise<void> {
  const current = selection.value
  if (!current || !stemModelsReady.value) return
  const stems = ALL_STEMS.filter((s) => current.selected[s])
  if (stems.length === 0) return
  const quality = current.quality
  // Dereverb only affects the vocals stem; pass the chosen strength (or null = off).
  const dereverb: DereverbStrength | null =
    current.dereverb && current.selected.vocals ? current.dereverbStrength : null
  logSelection('confirm')
  const pending = preload
  selection.value = null
  const gate = Symbol('stem-model-check')
  const { jobId } = current
  const started = performance.now()
  const action = `model-check job=${jobId} requested=${stems.length}`
  log.info('stem-perf', `${action} outcome=start`)
  activePreparation = gate
  beginStemSeparation(jobId, current.target, stems, started)
  try {
    // Use the same backup preference for the download decision and the eventual job.
    const handoff = pending?.confirm()
    const prefs = await (handoff?.prefs ?? window.silverdaw.getStemPrefs())
    if (activePreparation !== gate) return
    const request = { jobId, target: current.target, stems, quality, dereverb, prefs }
    const missing = await resolveMissingModels(request)
    if (activePreparation !== gate) return
    log.info('stem-perf', `${action} missing=${missing.length} durationMs=${(performance.now() - started).toFixed(1)}`)
    if (missing.length) {
      clearStemSeparationState('download-required')
      showDownloadFlow(request, missing)
    } else await dispatchSeparation(request, gate, handoff?.resolving)
  } catch (err) {
    if (activePreparation !== gate) return
    clearStemSeparationState('model-check-failed')
    showStemSeparationFailure('Could not check the stem-separation models. Try again.')
    log.error('stem-perf', `${action} outcome=failed durationMs=${(performance.now() - started).toFixed(1)} error=${String(err)}`)
  } finally {
    if (preload === pending) releasePickerPreload()
    if (activePreparation === gate) activePreparation = null
  }
}

// ─── Model-download dialog ──────────────────────────────────────────────────

export type StemModelFlowPhase = 'confirm' | 'downloading' | 'preparing' | 'error'

interface SeparationRequest {
  readonly jobId: string
  readonly target: StemSeparationTarget
  readonly stems: readonly StemName[]
  readonly prefs: StemPrefsDto
  readonly quality: StemQuality
  readonly dereverb: DereverbStrength | null
}

export interface StemModelFlowState {
  openedAt: number
  mayCompile: boolean
  phase: StemModelFlowPhase
  receivedBytes: number
  totalBytes: number
  fileName: string
  models: readonly StemModelKind[]
  error: string
}

const flow: Ref<StemModelFlowState | null> = ref(null)
let flowNext: SeparationRequest | null = null

/** Include the gap between dismissing the picker and resolving the model check. */
export function isStemFlowBusy(): boolean {
  return selection.value !== null || flow.value !== null ||
    snapshotStemSeparationState() !== null || stemSeparationFailure.value !== null
}

/** A replacement snapshot invalidates every continuation from the previous project. */
export function resetStemFlowForProject(): void {
  dismissStemSeparationFailure()
  cancelStemSelection()
  cancelModelFlow()
  const active = snapshotStemSeparationState()
  if (active) {
    forgetStemJob(active.jobId)
    cancelActiveStemSeparation()
    clearStemSeparationState()
  }
}

export function useStemModelFlow(): Readonly<Ref<StemModelFlowState | null>> {
  return readonly(flow)
}

// ─── Model sources ──────────────────────────────────────────────────────────

export type { StemModelKind } from '@/lib/stems/stemModelSources'

/** The engine can use an installed vocal pack before rhythm, but does not require it. */
export function requiredModelKinds(
  stems: readonly StemName[],
  useBackupModel: boolean
): StemModelKind[] {
  if (useBackupModel) return ['htdemucs']
  const kinds: StemModelKind[] = []
  const sel = new Set(stems)
  if (sel.has('vocals')) kinds.push('vocalPack')
  if (sel.has('drums') || sel.has('bass')) kinds.push('rhythmPack')
  // With all four selected, Other is the residual of the other three stems.
  if (sel.has('other') && sel.size < ALL_STEMS.length) kinds.push('htdemucs')
  return kinds
}

// The not-yet-installed models to fetch when the user confirms, paired with byte
// totals and on-disk seed bytes for initialising per-source monotonic progress.
let pendingSources: ReadonlyArray<{
  readonly src: StemModelSource
  readonly totalBytes: number
  readonly presentBytes: number
}> = []

/** Required models for the given selection that are not yet installed, paired
 *  with their current on-disk state (for the combined size / progress display). */
async function resolveMissingModels(
  request: SeparationRequest
): Promise<Array<{ src: StemModelSource; state: StemModelState }>> {
  const kinds = requiredModelKinds(request.stems, request.prefs.useBackupModel)
  const states = await Promise.all(
    kinds.map(async (kind) => {
      const src = MODEL_SOURCES[kind]
      return { src, state: await src.getState() }
    })
  )
  return states.filter(({ state }) => !state.installed)
}

function showDownloadFlow(
  next: SeparationRequest,
  missing: ReadonlyArray<{ src: StemModelSource; state: StemModelState }>
): void {
  pendingSources = missing.map(({ src, state }) => ({
    src,
    totalBytes: state.totalBytes,
    presentBytes: state.presentBytes
  }))
  flowNext = next
  const totalBytes = missing.reduce((sum, { state }) => sum + Math.max(0, state.totalBytes), 0)
  flow.value = {
    openedAt: performance.now(),
    mayCompile: next.prefs.useGpu && next.prefs.gpuProvider === 'AMDGPUExecutionProvider',
    phase: 'confirm',
    receivedBytes: missing.reduce(
      (sum, { state }) => sum + Math.max(0, Math.min(state.presentBytes, Math.max(0, state.totalBytes))),
      0
    ),
    totalBytes,
    fileName: '',
    models: missing.map(({ src }) => src.kind),
    error: ''
  }
}

// Active download run handle — identity-scoped so a cancel from a previous run
// cannot interfere with a new one.
let activeRunHandle: DownloadRunHandle | null = null
// Token identifying the current download run; old continuations check this to
// avoid mutating state belonging to a newer run.
let activeRunId: symbol | null = null

/** User accepted the download. Delegates to the extracted runner which owns
 *  bounded concurrency, progress clamping, immediate-error, and cancel semantics. */
export async function confirmModelDownload(): Promise<void> {
  const current = flow.value
  if (!current || current.phase !== 'confirm') return
  const continuation = flowNext
  const sources = [...pendingSources]
  const started = performance.now()
  const action = `download job=${continuation?.jobId} models=${sources.length} totalBytes=${current.totalBytes}`
  log.info('stem-perf', `${action} outcome=start presentBytes=${current.receivedBytes}`)
  flow.value = { ...current, phase: 'downloading', error: '' }

  const runToken = Symbol('model-download-run')
  activeRunId = runToken

  const downloadSources = sources.map((entry) => entry.src.download(entry))

  const { handle, done } = startDownloadRun(downloadSources, (progress) => {
    if (activeRunId !== runToken) return
    if (flow.value?.phase !== 'downloading') return
    flow.value = {
      ...flow.value,
      receivedBytes: progress.receivedBytes,
      totalBytes: progress.totalBytes,
      fileName: progress.fileName
    }
  })

  activeRunHandle = handle

  const result = await done
  log.info('stem-perf', `${action} outcome=${result.outcome} durationMs=${(performance.now() - started).toFixed(1)}`)

  // Identity check: if a newer run was started (cancel→re-enter), bail out
  if (activeRunId !== runToken) return

  activeRunHandle = null
  if (result.outcome === 'cancelled' || !flow.value) {
    activeRunId = null
    return
  }

  if (result.outcome === 'error') {
    activeRunId = null
    flow.value = { ...flow.value, phase: 'error', error: result.error }
    return
  }

  await finishModelDownload(runToken)
}

export async function confirmDownloadedStemSetup(): Promise<void> {
  if (flow.value?.phase !== 'preparing' || !needsStemSetup.value || !activeRunId) return
  startStemSetup()
  await finishModelDownload(activeRunId)
}

async function finishModelDownload(runToken: symbol): Promise<void> {
  if (!flow.value) return
  if (preparingModels.value || needsStemSetup.value) {
    flow.value = { ...flow.value, phase: 'preparing' }
    await waitForStemPreparation()
    if (activeRunId !== runToken || needsStemSetup.value) return
  }
  const continuation = flowNext
  activeRunId = null
  flow.value = null
  flowNext = null
  pendingSources = []

  if (continuation) await dispatchSeparation(continuation)
}

/** Dismiss the model flow; aborts an in-progress download. */
export function cancelModelFlow(): void {
  if (flow.value && flowNext) {
    const { phase, models, receivedBytes, openedAt } = flow.value
    log.info('stem-perf', `download-close job=${flowNext.jobId} phase=${phase} models=${models.length} ` +
      `receivedBytes=${receivedBytes} elapsedMs=${(performance.now() - openedAt).toFixed(1)}`)
  }
  if (flow.value?.phase === 'downloading') {
    activeRunHandle?.cancel()
  }
  if (flow.value?.phase === 'preparing' && preparingModels.value) cancelStemPreparation()
  activeRunHandle = null
  activeRunId = null
  pendingSources = []
  flowNext = null
  flow.value = null
}

async function dispatchSeparation(
  request: SeparationRequest,
  gate?: symbol,
  resolving?: ReturnType<typeof resolveStemRuntime>
): Promise<void> {
  const { jobId, target, stems, prefs, quality, dereverb } = request
  if (!stemModelsReady.value) {
    if (gate) clearStemSeparationState('preparation-unavailable')
    showStemSeparationFailure(preparationMessage.value)
    return
  }
  // Reject a duplicate before it reaches the single-slot backend. The check-and-set is
  // synchronous (no await between), so a second concurrent call is blocked; `state`
  // covers the window after the job is registered.
  if (!gate && (activePreparation !== null || snapshotStemSeparationState() !== null)) {
    log.warn('stems', 'ignored duplicate stem separation (one is already in progress)')
    return
  }
  const preparation = gate ?? Symbol('stem-preparation')
  activePreparation = preparation
  const preparationStarted = performance.now()
  registerStemJob(jobId, target, stems)
  if (!gate) beginStemSeparation(jobId, target, stems)
  try {
    const [modelDir, runtime] = await Promise.all([
      window.silverdaw.getStemModelDir(),
      resolving ?? resolveStemRuntime(prefs)
    ])
    const { useGpu } = runtime
    if (activePreparation !== preparation || snapshotStemSeparationState()?.jobId !== jobId) {
      log.info('stems', `skipped dispatch for abandoned preparation jobId=${jobId}`)
      return
    }
    if (!stemModelsReady.value) throw new Error(preparationMessage.value)
    const clip = target.clipId ? useProjectStore().clips[target.clipId] : undefined
    if (clip && clip.libraryItemId === target.sourceItemId) Object.assign(target, stemClipTiming(clip))
    if (
      !sendBridge('STEM_SEPARATE', {
      jobId,
      sourceItemId: target.sourceItemId,
      clipId: target.clipId,
      modelDir,
      ...runtime,
      sourceName: target.sourceName,
      stems: [...stems],
      quality,
      enhanceVocals: prefs.enhanceVocals,
      vocalEnhanceStrength: prefs.vocalEnhanceStrength,
      enhanceDrums: prefs.enhanceDrums,
      drumEnhanceStrength: prefs.drumEnhanceStrength,
      enhanceBass: prefs.enhanceBass,
      bassEnhanceStrength: prefs.bassEnhanceStrength,
      enhanceOther: prefs.enhanceOther,
      otherEnhanceStrength: prefs.otherEnhanceStrength,
      // Per-run vocal dereverb (chosen in the picker, not persisted). Sent with its
      // strength only when the user enabled it for a vocals run.
      ...(dereverb ? { dereverb: true, dereverbStrength: dereverb } : {})
      })
    ) {
      // The job and its progress state were opened before the send. If the
      // envelope never reaches the engine no progress or completion will ever
      // arrive, so the panel would sit at 0% until the app restarts — and
      // cancelling only sends a second doomed envelope. Same cleanup as the
      // preparation-failure path below.
      forgetStemJob(jobId)
      clearStemSeparationState('dispatch-rejected')
      showStemSeparationFailure('The audio engine is not connected. Try again when it reconnects.')
      log.error('stems', `dispatch failed: bridge rejected STEM_SEPARATE jobId=${jobId}`)
      return
    }
    if (preload?.jobId === jobId) preload = undefined
    log.info(
      'stem-perf',
      `dispatch job=${jobId} requested=${stems.length} preparationMs=${(performance.now() - preparationStarted).toFixed(1)}`
    )
    log.info(
      'stems',
      `dispatch STEM_SEPARATE jobId=${jobId} source=${target.sourceItemId} ` +
        `clip=${target.clipId ?? '(library)'} stems=${stems.join(',')} quality=${quality} ` +
        `useGpu=${useGpu} dereverb=${dereverb ?? 'off'} ` +
        `enhanceVocals=${prefs.enhanceVocals ? prefs.vocalEnhanceStrength : 'off'} ` +
        `enhanceDrums=${prefs.enhanceDrums ? prefs.drumEnhanceStrength : 'off'} ` +
        `enhanceBass=${prefs.enhanceBass ? prefs.bassEnhanceStrength : 'off'} ` +
        `enhanceOther=${prefs.enhanceOther ? prefs.otherEnhanceStrength : 'off'}`
    )
  } catch (err) {
    // A preparation failure (prefs / model-dir / pack-path lookup) must not leave a
    // half-registered job or a stuck progress dialog — clean up and surface it.
    if (activePreparation !== preparation) return
    forgetStemJob(jobId)
    clearStemSeparationState('preparation-failed')
    showStemSeparationFailure('Could not prepare the selected models. Check Preferences > Stems and try again.')
    log.error('stems', `dispatch failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (activePreparation === preparation) activePreparation = null
  }
}
