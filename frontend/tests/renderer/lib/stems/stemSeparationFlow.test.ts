import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import {
  requestStemSeparationForClip,
  requestStemSeparationForLibraryItem,
  useStemSelection,
  toggleStemSelection,
  toggleStemDereverb,
  setStemDereverbStrength,
  setStemQuality,
  confirmStemSelection,
  cancelStemSelection,
  confirmModelDownload,
  confirmDownloadedStemSetup,
  cancelModelFlow,
  useStemModelFlow,
  isStemFlowBusy,
  resetStemFlowForProject,
  abandonActiveStemSeparation,
  cancelActiveStemSeparation,
  loadStemQualityPreference
} from '@/lib/stems/stemSeparationFlow'
import {
  clearStemSeparationState,
  dismissStemSeparationFailure,
  guardStemClose,
  snapshotStemSeparationState,
  stemSeparationFailure
} from '@/lib/stemSeparationState'
import { stemBridgeHandlers } from '@/lib/bridge/handlers/stemHandlers'
import {
  configuredGpuProvider, preparationMessage, prepareStemModels, startStemSetup, waitForStemPreparation
} from '@/lib/stems/stemModelPreparation'
import type { StemGpuStatus, StemPrefsDto, StemPreparationResult, StemSetupProgress } from '@shared/types'

// `send` returns false when the bridge is down; the flow now treats that as a
// dispatch failure, so the default mock has to report success.
const sendMock = vi.fn((..._args: unknown[]): boolean => true)
vi.mock('@/lib/bridgeService', () => ({ send: (...args: unknown[]) => sendMock(...args) }))
vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))

const registerStemJob = vi.fn()
const forgetStemJob = vi.fn()
const finishPublishedStems = vi.fn()
vi.mock('@/lib/stems/createStemTracks', () => ({
  registerStemJob: (...args: unknown[]) => registerStemJob(...args),
  finishPublishedStems: (jobId: string) => finishPublishedStems(jobId),
  forgetStemJob: (...args: unknown[]) => forgetStemJob(...args)
}))

const pushInfo = vi.fn()
const pushError = vi.fn()
vi.mock('@/stores/notificationsStore', () => ({
  useNotificationsStore: () => ({ pushInfo, pushError })
}))
vi.mock('@/stores/projectStore', () => ({
  useProjectStore: () => ({
    clips: {
      c1: {
        libraryItemId: 'i1', fileName: 'song.wav', startMs: 4000, inMs: -125, durationMs: 5000,
        reversed: true, warpEnabled: true, tempoRatio: 1.25, beatOffsetMs: 10, effectiveDurationMs: 4000
      },
      // A clip that is itself an already-separated stem (its library item derives
      // from an original source that may no longer be present).
      cstem: { libraryItemId: 'stem1', fileName: 'vocals.wav', startMs: 8000, inMs: 0 }
    }
  })
}))
vi.mock('@/stores/libraryStore', () => ({
  useLibraryStore: () => ({
    byId: {
      i1: { id: 'i1', fileName: 'song.wav', durationMs: 180_000 },
      stem1: {
        id: 'stem1',
        kind: 'stem',
        fileName: 'vocals.wav',
        derivedFrom: { sourceItemId: 'gone-source' }
      }
    },
    getItem: (id: string) =>
      id === 'i1'
        ? { id, fileName: 'song.wav' }
        : id === 'stem1'
          ? { id, kind: 'stem', fileName: 'vocals.wav', derivedFrom: { sourceItemId: 'gone-source' } }
          : null
  }),
  libraryItemDisplayName: (item: { fileName: string }) => item.fileName
}))

type ProgressHandler = (p: {
  receivedBytes: number
  totalBytes: number
  fileName: string
  fileIndex: number
  fileCount: number
}) => void

// Per-source progress handlers — the flow subscribes simultaneously to each
// active source, so each needs its own slot; ensure* mocks call the right one.
const progressHandlers = {
  vocal: null as ProgressHandler | null,
  rhythm: null as ProgressHandler | null,
  htdemucs: null as ProgressHandler | null
}

const INSTALLED_STATE = { installed: true, presentBytes: 100, totalBytes: 100, fileCount: 2 }

function captureVocalProgress(handler: ProgressHandler): () => void {
  progressHandlers.vocal = handler
  return () => { progressHandlers.vocal = null }
}
function captureRhythmProgress(handler: ProgressHandler): () => void {
  progressHandlers.rhythm = handler
  return () => { progressHandlers.rhythm = null }
}
function captureHtdemucsProgress(handler: ProgressHandler): () => void {
  progressHandlers.htdemucs = handler
  return () => { progressHandlers.htdemucs = null }
}

type EnsureResult = { ok: true } | { ok: false; error: string }

const PREFS = {
  useGpu: true,
  gpuProvider: 'OpenVINOExecutionProvider' as const,
  gpuPace: 'full' as const,
  quality: 'balanced' as 'fast' | 'balanced' | 'best',
  useBackupModel: false,
  preloadModels: true,
  enhanceVocals: false,
  vocalEnhanceStrength: 'medium' as const,
  enhanceDrums: false,
  drumEnhanceStrength: 'medium' as const,
  enhanceBass: false,
  bassEnhanceStrength: 'medium' as const,
  enhanceOther: false,
  otherEnhanceStrength: 'medium' as const
}

const api = {
  prepareStemModels: vi.fn(async (_progress: (step: StemSetupProgress) => void,
    _allowCompile: boolean): Promise<StemPreparationResult> => true),
  cancelStemPreparation: vi.fn(),
  getStemModelDir: vi.fn(async () => 'C:\\models\\htdemucs-ft'),
  getStemPrefs: vi.fn(async (): Promise<StemPrefsDto> => PREFS),
  getStemGpuStatus: vi.fn(
    async (): Promise<StemGpuStatus> => ({
      available: true,
      names: ['Test GPU']
    })
  ),
  // htdemucs backup
  getStemModelState: vi.fn(async () => INSTALLED_STATE),
  ensureStemModel: vi.fn(async (): Promise<EnsureResult> => ({ ok: true })),
  cancelStemModelDownload: vi.fn(),
  onStemModelDownloadProgress: vi.fn(captureHtdemucsProgress),
  // Mel-Band RoFormer vocal pack (primary)
  getVocalPackState: vi.fn(async () => INSTALLED_STATE),
  getVocalPackPath: vi.fn(async () => 'C:\\models\\mel\\core.onnx'),
  ensureVocalPack: vi.fn(async (): Promise<EnsureResult> => ({ ok: true })),
  cancelVocalPackDownload: vi.fn(),
  onVocalPackDownloadProgress: vi.fn(captureVocalProgress),
  // BS-RoFormer rhythm pack (primary)
  getRhythmPackState: vi.fn(async () => INSTALLED_STATE),
  getRhythmPackPath: vi.fn(async () => 'C:\\models\\bs\\core.onnx'),
  ensureRhythmPack: vi.fn(async (): Promise<EnsureResult> => ({ ok: true })),
  cancelRhythmPackDownload: vi.fn(),
  onRhythmPackDownloadProgress: vi.fn(captureRhythmProgress),
  setStemPrefs: vi.fn()
}

const ALL_STEMS = ['vocals', 'drums', 'bass', 'other']

// The dispatch payload shared by the common all-four, packs-installed path.
const FULL_DISPATCH = {
  jobId: 'job-123',
  sourceItemId: 'i1',
  clipId: 'c1',
  modelDir: 'C:\\models\\htdemucs-ft',
  roformerModelPath: 'C:\\models\\mel\\core.onnx',
  rhythmModelPath: 'C:\\models\\bs\\core.onnx',
  sourceName: 'song',
  stems: ALL_STEMS,
  quality: 'balanced',
  useGpu: true,
  gpuProvider: 'OpenVINOExecutionProvider',
  enhanceVocals: false,
  vocalEnhanceStrength: 'medium',
  enhanceDrums: false,
  drumEnhanceStrength: 'medium',
  enhanceBass: false,
  bassEnhanceStrength: 'medium',
  enhanceOther: false,
  otherEnhanceStrength: 'medium'
}

/** Start a clip separation and click Start with all four stems ticked (the picker
 *  now opens with everything UNticked, so tick them explicitly). */
async function startClipSeparation(): Promise<void> {
  await requestStemSeparationForClip('c1')
  for (const stem of ALL_STEMS) toggleStemSelection(stem as never)
  await confirmStemSelection()
}

/** Mark both RoFormer packs as needing a download, with the given byte totals. */
function packsMissing(vocalTotal: number, rhythmTotal: number): void {
  api.getVocalPackState.mockResolvedValue({
    installed: false,
    presentBytes: 0,
    totalBytes: vocalTotal,
    fileCount: 2
  })
  api.getRhythmPackState.mockResolvedValue({
    installed: false,
    presentBytes: 0,
    totalBytes: rhythmTotal,
    fileCount: 1
  })
}

/** Make the pack ensure() calls stream some progress and, realistically, flip
 *  that pack's install state to installed (so a later state check passes). */
function packsInstallOnEnsure(): void {
  api.ensureVocalPack.mockImplementation(async () => {
    progressHandlers.vocal?.({
      receivedBytes: 800,
      totalBytes: 800,
      fileName: 'mel-band-roformer.onnx',
      fileIndex: 0,
      fileCount: 2
    })
    api.getVocalPackState.mockResolvedValue(INSTALLED_STATE)
    return { ok: true }
  })
  api.ensureRhythmPack.mockImplementation(async () => {
    progressHandlers.rhythm?.({
      receivedBytes: 400,
      totalBytes: 400,
      fileName: 'bs-roformer-rhythm.onnx',
      fileIndex: 0,
      fileCount: 1
    })
    api.getRhythmPackState.mockResolvedValue(INSTALLED_STATE)
    return { ok: true }
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  // clearAllMocks keeps implementations, so restore the "bridge connected" default
  // that the failed-dispatch test overrides.
  sendMock.mockImplementation(() => true)
  clearStemSeparationState()
  cancelStemSelection()
  cancelModelFlow()
  progressHandlers.vocal = null
  progressHandlers.rhythm = null
  progressHandlers.htdemucs = null
  vi.stubGlobal('window', { silverdaw: api })
  vi.stubGlobal('crypto', { randomUUID: () => 'job-123' })
  api.getStemModelDir.mockResolvedValue('C:\\models\\htdemucs-ft')
  api.getStemPrefs.mockResolvedValue(PREFS)
  api.getStemGpuStatus.mockResolvedValue({ available: true, names: ['Test GPU'] })
  api.getStemModelState.mockResolvedValue(INSTALLED_STATE)
  api.getVocalPackState.mockResolvedValue(INSTALLED_STATE)
  api.getRhythmPackState.mockResolvedValue(INSTALLED_STATE)
  api.getVocalPackPath.mockResolvedValue('C:\\models\\mel\\core.onnx')
  api.getRhythmPackPath.mockResolvedValue('C:\\models\\bs\\core.onnx')
  api.ensureVocalPack.mockResolvedValue({ ok: true })
  api.ensureRhythmPack.mockResolvedValue({ ok: true })
  api.onVocalPackDownloadProgress.mockImplementation(captureVocalProgress)
  api.onRhythmPackDownloadProgress.mockImplementation(captureRhythmProgress)
  api.onStemModelDownloadProgress.mockImplementation(captureHtdemucsProgress)
  // Reset the module-cached preferred quality to the default before each test.
  await loadStemQualityPreference()
  stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: PREFS.gpuProvider, installed: true }] })
  await waitForStemPreparation()
  vi.clearAllMocks()
})

afterEach(() => {
  cancelStemSelection()
  cancelModelFlow()
  clearStemSeparationState()
})

describe('stem selection dialog', () => {
  it('keeps WebGPU installs separate from AMD preparation and passes the saved choice to both stages', async () => {
    const gpuProvider = 'WebGpuExecutionProvider'
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [
      { name: PREFS.gpuProvider, installed: true }, { name: gpuProvider, installed: false, download: 'installing' }
    ] })
    const providers = [{ name: PREFS.gpuProvider, installed: true }, { name: gpuProvider, installed: true }] as const
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [...providers] })
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider })
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [...providers] })
    await waitForStemPreparation()
    await requestStemSeparationForClip('c1')
    expect(configuredGpuProvider.value).toBe(gpuProvider)
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', expect.objectContaining({ gpuProvider })))
    toggleStemSelection('vocals')
    toggleStemSelection('drums')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ gpuProvider, useGpu: true }))
  })

  it('keeps WebGPU on inconclusive package checks but resets it on confirmed removal', async () => {
    const gpuProvider = 'WebGpuExecutionProvider'
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider })
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [], webGpuError: 'Check WebGPU again' })
    expect(configuredGpuProvider.value).toBe(gpuProvider)
    expect(api.setStemPrefs).not.toHaveBeenCalled()
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: gpuProvider, installed: false }] })
    await waitForStemPreparation()
    expect(api.setStemPrefs).toHaveBeenCalledExactlyOnceWith({ gpuProvider: 'auto' })
  })

  it('still prepares the selected vendor when only WebGPU verification failed', async () => {
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({
      providers: [{ name: PREFS.gpuProvider, installed: true }], webGpuError: 'Check WebGPU again'
    })
    await waitForStemPreparation()
    expect(api.prepareStemModels).toHaveBeenCalledOnce()
    expect(api.setStemPrefs).not.toHaveBeenCalled()
  })

  it('resets a removed provider before preload and separation, and notifies only once', async () => {
    const gpuProvider = 'AMDGPUExecutionProvider'
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider })
    api.setStemPrefs.mockImplementationOnce((patch: Partial<StemPrefsDto>) => {
      api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider, ...patch })
    })
    await loadStemQualityPreference()
    expect(sendMock).toHaveBeenCalledWith('STEM_PROVIDER_QUERY')
    await startClipSeparation()
    expect(sendMock).toHaveBeenCalledOnce()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: gpuProvider, installed: false }] })
    await waitForStemPreparation()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [] })
    expect(api.setStemPrefs).toHaveBeenCalledExactlyOnceWith({ gpuProvider: 'auto' })
    expect(pushInfo).toHaveBeenCalledExactlyOnceWith(
      'Silverdaw couldn’t find AMD GPU. Stem separation has switched to Automatic.'
    )
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
    expect(preparationMessage.value).toBe('')
    cancelStemSelection()
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD',
      expect.objectContaining({ useGpu: true, gpuProvider: 'auto' })))
    toggleStemSelection('vocals')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ useGpu: true, gpuProvider: 'auto' }))
  })

  it('preserves a named provider on discovery errors and genuine preparation failures', async () => {
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [], error: 'Could not check providers' })
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    expect(pushError).not.toHaveBeenCalled()
    expect(preparationMessage.value).toBe('')
    api.prepareStemModels.mockResolvedValueOnce(false)
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: PREFS.gpuProvider, installed: true }] })
    await waitForStemPreparation()
    expect(pushError).toHaveBeenCalledWith(expect.stringContaining('preparation failed'))
    expect(api.setStemPrefs).not.toHaveBeenCalled()
    expect(pushInfo).not.toHaveBeenCalled()
  })

  it('saves Automatic before preparing models for another installed provider', async () => {
    let finishSave!: () => void
    api.setStemPrefs.mockReturnValueOnce(new Promise<void>(resolve => { finishSave = resolve }))
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: 'AMDGPUExecutionProvider', installed: true }] })
    expect(api.setStemPrefs).toHaveBeenCalledWith({ gpuProvider: 'auto' })
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    expect(pushInfo).not.toHaveBeenCalled()
    finishSave()
    await waitForStemPreparation()
    expect(api.prepareStemModels).toHaveBeenCalledOnce()
    expect(pushInfo).toHaveBeenCalledWith(expect.stringContaining('Intel OpenVINO'))
  })

  it('Automatic ignores downloads for the integrated GPU on a hybrid laptop', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider: 'auto' })
    await loadStemQualityPreference()
    await waitForStemPreparation()
    api.prepareStemModels.mockClear()
    const preferredProvider = 'NvTensorRtRtxExecutionProvider'
    const name = 'OpenVINOExecutionProvider'
    stemBridgeHandlers.STEM_PROVIDER_STATUS({
      preferredProvider, providers: [{ name, installed: false, download: 'installing' }]
    })
    expect(preparationMessage.value).toBe('')
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ preferredProvider, providers: [{ name, installed: true }] })
    expect(configuredGpuProvider.value).toBe('directml')
    expect(api.prepareStemModels).not.toHaveBeenCalled()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({
      preferredProvider, providers: [{ name, installed: true }, { name: preferredProvider, installed: true }]
    })
    expect(configuredGpuProvider.value).toBe(preferredProvider)
  })

  it('Automatic waits for a vendor install but not a concurrent WebGPU download', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider: 'auto' })
    await loadStemQualityPreference()
    await waitForStemPreparation()
    expect(sendMock).toHaveBeenCalledExactlyOnceWith('STEM_PROVIDER_QUERY')
    sendMock.mockClear()
    api.prepareStemModels.mockClear()
    const name = 'AMDGPUExecutionProvider'
    const webGpu = { name: 'WebGpuExecutionProvider', installed: false, download: 'installing' } as const
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name, installed: false, download: 'installing' }, webGpu] })
    await startClipSeparation()
    expect(sendMock).not.toHaveBeenCalled()
    expect(preparationMessage.value).toContain('Installing')
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name, installed: true }, webGpu] })
    await waitForStemPreparation()
    expect(api.prepareStemModels).toHaveBeenCalledOnce()
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ gpuProvider: 'auto' }))
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [
      { name, installed: true }, { name: webGpu.name, installed: true }
    ] })
    expect(api.prepareStemModels).toHaveBeenCalledOnce()
  })

  it('keeps Automatic usable without local setup and uses DirectML for preload and separation', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider: 'auto' })
    api.prepareStemModels.mockResolvedValueOnce('setup-required')
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: 'AMDGPUExecutionProvider', installed: true }] })
    await waitForStemPreparation()
    expect(configuredGpuProvider.value).toBe('directml')
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', expect.objectContaining({ gpuProvider: 'directml' })))
    toggleStemSelection('vocals')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ gpuProvider: 'directml' }))
    expect(api.prepareStemModels).toHaveBeenCalledExactlyOnceWith(expect.any(Function), false)
    expect(api.setStemPrefs).not.toHaveBeenCalled()
  })

  it('requires explicit setup before a named AMD provider can preload or separate', async () => {
    const gpuProvider = 'AMDGPUExecutionProvider'
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider })
    let finish!: (ready: boolean) => void
    api.prepareStemModels.mockResolvedValueOnce('setup-required')
    api.prepareStemModels.mockImplementationOnce(onProgress => {
      onProgress({ phase: 'compile', index: 1, total: 2 })
      return new Promise(resolve => { finish = resolve })
    })
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: gpuProvider, installed: true }] })
    await waitForStemPreparation()
    sendMock.mockClear()
    await startClipSeparation()
    expect(api.prepareStemModels).toHaveBeenCalledExactlyOnceWith(expect.any(Function), false)
    expect(preparationMessage.value).toContain('Set up')
    startStemSetup()
    expect(api.prepareStemModels).toHaveBeenLastCalledWith(expect.any(Function), true)
    expect(preparationMessage.value).toContain('Compiling AMD GPU model 1 of 2')
    expect(useStemSelection().value).not.toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
    finish(true)
    await waitForStemPreparation()
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ gpuProvider, useGpu: true }))
  })

  it('does not treat a model download as consent to compile and resumes without downloading twice', async () => {
    const gpuProvider = 'AMDGPUExecutionProvider'
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider })
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: gpuProvider, installed: true }] })
    await waitForStemPreparation()
    api.getVocalPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false })
    api.prepareStemModels.mockResolvedValueOnce('setup-required')
    await startClipSeparation()
    await confirmModelDownload()
    expect(useStemModelFlow().value?.phase).toBe('preparing')
    expect(api.prepareStemModels).toHaveBeenLastCalledWith(expect.any(Function), false)
    expect(registerStemJob).not.toHaveBeenCalled()
    await confirmDownloadedStemSetup()
    expect(api.prepareStemModels).toHaveBeenLastCalledWith(expect.any(Function), true)
    expect(api.ensureVocalPack).toHaveBeenCalledOnce()
    expect(registerStemJob).toHaveBeenCalledOnce()
  })

  it('does not dispatch if preparation fails after downloading a model', async () => {
    api.getVocalPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false })
    api.prepareStemModels.mockResolvedValueOnce(false)
    await startClipSeparation()
    await confirmModelDownload()
    expect(stemSeparationFailure.value).toBeTruthy()
    expect(registerStemJob).not.toHaveBeenCalled()
    dismissStemSeparationFailure()
  })

  it('cancels compilation after download and ignores a late success until the user retries', async () => {
    api.getVocalPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false })
    let finish!: (ready: boolean) => void
    api.prepareStemModels.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await startClipSeparation()
    const running = confirmModelDownload()
    await vi.waitFor(() => expect(useStemModelFlow().value?.phase).toBe('preparing'))
    cancelModelFlow()
    expect(api.cancelStemPreparation).toHaveBeenCalledOnce()
    finish(true)
    await running
    expect(preparationMessage.value).toContain('cancelled')
    expect(registerStemJob).not.toHaveBeenCalled()
    prepareStemModels()
    await waitForStemPreparation()
    expect(preparationMessage.value).toBe('')
  })

  it('preloads installed packs without downloading or separating, then releases them on cancel', async () => {
    api.getRhythmPackPath.mockResolvedValue('')
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', {
      jobId: 'job-123', useGpu: true, gpuProvider: PREFS.gpuProvider, roformerModelPath: FULL_DISPATCH.roformerModelPath,
      rhythmModelPath: undefined
    }))
    expect(api.ensureVocalPack).not.toHaveBeenCalled()
    expect(api.ensureRhythmPack).not.toHaveBeenCalled()
    expect(api.ensureStemModel).not.toHaveBeenCalled()
    expect(registerStemJob).not.toHaveBeenCalled()
    cancelStemSelection()
    expect(sendMock).toHaveBeenLastCalledWith('STEM_PRELOAD_CANCEL', { jobId: 'job-123' })
  })

  it('warms only the first GPU pass, then hands it to Start without cancelling it', async () => {
    await requestStemSeparationForLibraryItem('i1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', {
      jobId: 'job-123', useGpu: true, gpuProvider: PREFS.gpuProvider, roformerModelPath: FULL_DISPATCH.roformerModelPath
    }))
    toggleStemSelection('vocals')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenLastCalledWith('STEM_SEPARATE', expect.objectContaining({
      jobId: 'job-123', stems: ['vocals'], gpuProvider: PREFS.gpuProvider
    }))
    expect(sendMock).toHaveBeenCalledTimes(2)
  })

  it('uses the same reduced GPU pace for preload and separation', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuPace: 'gentle' })
    await requestStemSeparationForLibraryItem('i1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', expect.objectContaining({ gpuPace: 'gentle' })))
    toggleStemSelection('vocals')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenLastCalledWith('STEM_SEPARATE', expect.objectContaining({ gpuPace: 'gentle' }))
  })

  it('extends the same GPU preload once for drums and bass, keeping vocal removal first', async () => {
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledOnce())
    toggleStemSelection('drums')
    toggleStemSelection('bass')
    expect(sendMock).toHaveBeenCalledTimes(2)
    expect(sendMock).toHaveBeenLastCalledWith('STEM_PRELOAD', {
      jobId: 'job-123', useGpu: true, gpuProvider: PREFS.gpuProvider,
      roformerModelPath: FULL_DISPATCH.roformerModelPath, rhythmModelPath: FULL_DISPATCH.rhythmModelPath
    })
    cancelStemSelection()
    expect(sendMock).toHaveBeenLastCalledWith('STEM_PRELOAD_CANCEL', { jobId: 'job-123' })
  })

  it('waits for a rhythm selection without vocals installed and releases it before a download', async () => {
    api.getVocalPackPath.mockResolvedValue('')
    api.getVocalPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false })
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(api.getRhythmPackPath).toHaveBeenCalledOnce())
    expect(sendMock).not.toHaveBeenCalled()
    toggleStemSelection('bass')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD',
      expect.objectContaining({ rhythmModelPath: FULL_DISPATCH.rhythmModelPath })))
    toggleStemSelection('vocals')
    await confirmStemSelection()
    expect(useStemModelFlow().value?.models).toEqual(['vocalPack'])
    expect(sendMock).toHaveBeenLastCalledWith('STEM_PRELOAD_CANCEL', { jobId: 'job-123' })
  })

  it('shares an unfinished picker lookup with a quick Start and never sends a late preload', async () => {
    let finish!: (path: string) => void
    api.getVocalPackPath.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(api.getVocalPackPath).toHaveBeenCalledOnce())
    toggleStemSelection('drums')
    const starting = confirmStemSelection()
    expect(snapshotStemSeparationState()?.stage).toBe('prepare')
    await vi.waitFor(() => expect(registerStemJob).toHaveBeenCalledOnce())
    expect(sendMock).not.toHaveBeenCalled()
    finish(FULL_DISPATCH.roformerModelPath)
    await starting
    expect(api.getVocalPackPath).toHaveBeenCalledOnce()
    expect(sendMock).toHaveBeenCalledExactlyOnceWith('STEM_SEPARATE',
      expect.objectContaining({ stems: ['drums'], roformerModelPath: FULL_DISPATCH.roformerModelPath }))
  })

  it('preloads only the installed backup when forced and respects CPU mode', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, useBackupModel: true, useGpu: false })
    await requestStemSeparationForClip('c1')
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalledWith('STEM_PRELOAD', {
      jobId: 'job-123', useGpu: false, modelDir: FULL_DISPATCH.modelDir
    }))
    expect(api.getVocalPackPath).not.toHaveBeenCalled()
    expect(api.getRhythmPackPath).not.toHaveBeenCalled()
  })

  it('keeps opens deferred during the model check and invalidates it on replacement', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    const checking = confirmStemSelection()
    expect(useStemSelection().value).toBeNull()
    expect(isStemFlowBusy()).toBe(true)
    resetStemFlowForProject()
    await checking
    expect(isStemFlowBusy()).toBe(false)
    expect(sendMock).not.toHaveBeenCalled()
    expect(registerStemJob).not.toHaveBeenCalled()
  })

  it('opens with all stems unticked and a stripped source name', async () => {
    await requestStemSeparationForClip('c1')
    const selection = useStemSelection().value
    expect(selection?.target).toMatchObject({
      sourceItemId: 'i1',
      sourceName: 'song',
      clipId: 'c1',
      playback: { durationMs: 5000, effectiveDurationMs: 4000 },
      startMs: 4000
    })
    expect(selection?.selected).toEqual({ vocals: false, drums: false, bass: false, other: false })
    expect(selection?.quality).toBe('balanced')
  })

  it('cancel dismisses without dispatching', async () => {
    await requestStemSeparationForClip('c1')
    cancelStemSelection()
    expect(useStemSelection().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('a library request omits clip placement fields', async () => {
    await requestStemSeparationForLibraryItem('i1')
    const selection = useStemSelection().value
    expect(selection?.target.sourceItemId).toBe('i1')
    expect(selection?.target.libraryDurationMs).toBe(180_000)
    expect(selection?.target.clipId).toBeUndefined()
    expect(selection?.target.startMs).toBeUndefined()
  })

  it('separates a stem clip from the stem itself, not its (missing) original source', async () => {
    await requestStemSeparationForClip('cstem')
    toggleStemSelection('vocals')
    await confirmStemSelection()

    // The audio source is the clip's own library item (the stem WAV on the
    // timeline), never the resolved top-level source — which here is gone.
    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ sourceItemId: 'stem1', clipId: 'cstem' })
    )
  })

  it('separates a stem library item from itself, not its original source', async () => {
    await requestStemSeparationForLibraryItem('stem1')
    expect(useStemSelection().value?.target.sourceItemId).toBe('stem1')
  })

  it('dispatches only the ticked stems', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    toggleStemSelection('drums')
    await confirmStemSelection()

    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ stems: ['vocals', 'drums'] })
    )
  })

  it('dispatches the chosen quality preset', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    setStemQuality('best')
    await confirmStemSelection()

    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ quality: 'best' })
    )
  })

  it('persists the chosen quality to preferences', async () => {
    await requestStemSeparationForClip('c1')
    setStemQuality('fast')
    expect(api.setStemPrefs).toHaveBeenCalledWith({ quality: 'fast' })
  })

  it('seeds the picker from the persisted quality preference', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, quality: 'best' })
    await loadStemQualityPreference()
    stemBridgeHandlers.STEM_PROVIDER_STATUS({ providers: [{ name: PREFS.gpuProvider, installed: true }] })
    await waitForStemPreparation()
    await requestStemSeparationForClip('c1')
    expect(useStemSelection().value?.quality).toBe('best')
  })

  it('dispatches useGpu=false when the GPU preference is off', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, useGpu: false })
    await startClipSeparation()

    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ useGpu: false })
    )
  })

  it('dispatches useGpu=false when Automatic detects no GPU', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, gpuProvider: 'auto' })
    api.getStemGpuStatus.mockResolvedValue({ available: false, names: [] })
    await startClipSeparation()

    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ useGpu: false })
    )
  })

  it('does not substitute the CPU for an unavailable named Windows ML provider', async () => {
    api.getStemGpuStatus.mockResolvedValue({ available: false, names: [] })
    await startClipSeparation()
    expect(sendMock).not.toHaveBeenCalled()
    expect(stemSeparationFailure.value).toBeTruthy()
    dismissStemSeparationFailure()
  })

  it('defers model lookups until Start when disabled, then prepares in parallel', async () => {
    api.getStemPrefs.mockResolvedValue({ ...PREFS, preloadModels: false })
    let resolveModelDir: ((path: string) => void) | undefined
    api.getStemModelDir.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveModelDir = resolve
      })
    )

    await requestStemSeparationForClip('c1')
    expect(api.getStemGpuStatus).not.toHaveBeenCalled()
    expect(api.getVocalPackPath).not.toHaveBeenCalled()
    expect(api.getRhythmPackPath).not.toHaveBeenCalled()
    for (const stem of ALL_STEMS) toggleStemSelection(stem as never)
    const confirmation = confirmStemSelection()
    await vi.waitFor(() => expect(registerStemJob).toHaveBeenCalledWith('job-123', expect.anything(), ALL_STEMS))

    expect(snapshotStemSeparationState()).toMatchObject({ jobId: 'job-123', stage: 'prepare' })
    expect(api.getStemPrefs).toHaveBeenCalledOnce()
    expect(api.getStemGpuStatus).toHaveBeenCalledTimes(1)
    expect(api.getVocalPackPath).toHaveBeenCalledTimes(1)
    expect(api.getRhythmPackPath).toHaveBeenCalledTimes(1)
    expect(sendMock).not.toHaveBeenCalled()

    resolveModelDir?.('C:\\models\\htdemucs-ft')
    await confirmation
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
  })

  it('keeps published imports alive on cancel but abandons them on project replacement', async () => {
    await startClipSeparation()
    cancelActiveStemSeparation()

    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE_CANCEL', { jobId: 'job-123' })
    expect(forgetStemJob).not.toHaveBeenCalled()
    expect(snapshotStemSeparationState()?.jobId).toBe('job-123')
    resetStemFlowForProject()
    expect(forgetStemJob).toHaveBeenCalledWith('job-123')
    expect(snapshotStemSeparationState()).toBeNull()
  })

  it('waits for the matching terminal event before resuming a confirmed exit', async () => {
    await startClipSeparation()
    const close = vi.fn()
    guardStemClose(close)
    expect(sendMock).not.toHaveBeenCalledWith('STEM_SEPARATE_CANCEL', expect.anything())
    cancelActiveStemSeparation(true)
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE_CANCEL', { jobId: 'job-123' })
    await stemBridgeHandlers.STEM_FAILED({ jobId: 'older', code: 'cancelled', error: 'Cancelled' })
    expect(close).not.toHaveBeenCalled()
    let finish!: () => void
    finishPublishedStems.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    const cancelled = stemBridgeHandlers.STEM_FAILED({ jobId: 'job-123', code: 'cancelled', error: 'Cancelled' })
    expect(close).not.toHaveBeenCalled()
    finish()
    await cancelled
    expect(close).toHaveBeenCalledTimes(1)
    expect(snapshotStemSeparationState()).toBeNull()
  })

  it('does not exit on a lost connection in place of a cancellation acknowledgement', async () => {
    await startClipSeparation()
    const close = vi.fn()
    guardStemClose(close)
    sendMock.mockReturnValueOnce(false)
    cancelActiveStemSeparation(true)
    expect(close).not.toHaveBeenCalled()
    expect(stemSeparationFailure.value).toContain('not connected')
    expect(snapshotStemSeparationState()).toBeNull()
  })

  it('does not dispatch when the user cancels during preparation', async () => {
    let resolveModelDir: ((path: string) => void) | undefined
    api.getStemModelDir.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveModelDir = resolve
      })
    )

    await requestStemSeparationForClip('c1')
    for (const stem of ALL_STEMS) toggleStemSelection(stem as never)
    const confirmation = confirmStemSelection()
    await vi.waitFor(() => expect(registerStemJob).toHaveBeenCalled())

    cancelActiveStemSeparation()
    expect(snapshotStemSeparationState()).toBeNull()

    await requestStemSeparationForClip('c1')
    for (const stem of ALL_STEMS) toggleStemSelection(stem as never)
    await confirmStemSelection()

    resolveModelDir?.('C:\\models\\htdemucs-ft')
    await confirmation

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
    expect(forgetStemJob).toHaveBeenCalledWith('job-123')
  })

  it('does not start when no stem is ticked', async () => {
    await requestStemSeparationForClip('c1')
    // The picker now opens with nothing ticked, so a straight confirm must not start.
    await confirmStemSelection()
    expect(sendMock).not.toHaveBeenCalled()
    // The dialog stays open so the user can tick something.
    expect(useStemSelection().value).not.toBeNull()
  })

  it('does not send dereverb by default (per-run, off unless ticked)', async () => {
    await startClipSeparation()
    const payload = sendMock.mock.calls.find((c) => c[0] === 'STEM_SEPARATE')?.[1] as
      | Record<string, unknown>
      | undefined
    expect(payload).toBeDefined()
    expect(payload).not.toHaveProperty('dereverb')
  })

  it('dispatches dereverb when the vocal reverb toggle is on', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    toggleStemDereverb()
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ dereverb: true, dereverbStrength: 'medium' })
    )
  })

  it('dispatches the chosen dereverb strength', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    toggleStemDereverb()
    setStemDereverbStrength('strong')
    await confirmStemSelection()
    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ dereverb: true, dereverbStrength: 'strong' })
    )
  })

  it('omits dereverb when vocals are not being extracted', async () => {
    await requestStemSeparationForClip('c1')
    toggleStemSelection('drums') // extract drums only
    toggleStemDereverb() // reverb removal ticked, but no vocals stem
    await confirmStemSelection()
    const payload = sendMock.mock.calls.find((c) => c[0] === 'STEM_SEPARATE')?.[1] as
      | Record<string, unknown>
      | undefined
    expect(payload).toBeDefined()
    expect(payload).not.toHaveProperty('dereverb')
  })

  it('carries the dereverb choice through a model download to dispatch', async () => {
    packsMissing(800, 400)
    packsInstallOnEnsure()

    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    toggleStemDereverb()
    await confirmStemSelection()
    expect(useStemModelFlow().value?.totalBytes).toBe(800)
    await confirmModelDownload()

    expect(api.ensureRhythmPack).not.toHaveBeenCalled()
    expect(sendMock).toHaveBeenCalledWith(
      'STEM_SEPARATE',
      expect.objectContaining({ dereverb: true })
    )
  })
})

describe('stemSeparationFlow', () => {
  it('opens the picker directly when the required models are installed', async () => {
    await requestStemSeparationForClip('c1')

    expect(useStemSelection().value).not.toBeNull()
    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('dispatches when the picker is confirmed and models are installed', async () => {
    await startClipSeparation()

    expect(useStemModelFlow().value).toBeNull()
    expect(registerStemJob).toHaveBeenCalledWith('job-123', expect.objectContaining({
      clipId: 'c1',
      sourceInMs: -125,
      playback: expect.objectContaining({
        durationMs: 5000, reversed: true, warpEnabled: true, tempoRatio: 1.25, beatOffsetMs: 10, effectiveDurationMs: 4000
      })
    }), ALL_STEMS)
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
    expect(snapshotStemSeparationState()?.jobId).toBe('job-123')
    // The default path uses the RoFormer packs, not the htdemucs backup.
    expect(api.ensureStemModel).not.toHaveBeenCalled()
  })

  it('clears the job and reports an error when the dispatch send fails', async () => {
    // Regression: the job and its progress state are opened before the send. If the
    // bridge is down no progress or completion envelope will ever arrive, so the panel
    // would sit at 0% until the app restarts and cancelling only sends a second doomed
    // envelope.
    sendMock.mockImplementation((...args: unknown[]) => args[0] !== 'STEM_SEPARATE')

    await startClipSeparation()

    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
    expect(forgetStemJob).toHaveBeenCalledWith('job-123')
    expect(snapshotStemSeparationState()).toBeNull()
    expect(stemSeparationFailure.value).toContain('not connected')
    expect(isStemFlowBusy()).toBe(true)
    dismissStemSeparationFailure()
    expect(isStemFlowBusy()).toBe(false)
  })

  it('does not dispatch a second separation while one is already in progress', async () => {
    await startClipSeparation()
    expect(snapshotStemSeparationState()?.jobId).toBe('job-123')
    expect(sendMock.mock.calls.filter((c) => c[0] === 'STEM_SEPARATE')).toHaveLength(1)

    // A second attempt while the job is still active must be ignored — otherwise it
    // reaches the single-slot backend, which can only reject it with an error toast.
    await startClipSeparation()

    expect(sendMock.mock.calls.filter((c) => c[0] === 'STEM_SEPARATE')).toHaveLength(1)
  })

  it('waits for the selection before checking or offering any downloads', async () => {
    packsMissing(800, 400)

    await requestStemSeparationForClip('c1')
    expect(useStemSelection().value).not.toBeNull()
    expect(useStemModelFlow().value).toBeNull()
    expect(api.getVocalPackState).not.toHaveBeenCalled()
    expect(api.getRhythmPackState).not.toHaveBeenCalled()
    toggleStemSelection('bass')
    await confirmStemSelection()

    const flow = useStemModelFlow().value
    expect(flow?.phase).toBe('confirm')
    expect(flow?.totalBytes).toBe(400)
    expect(flow?.models).toEqual(['rhythmPack'])
    expect(useStemSelection().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('rechecks the disk after removal and restores only the missing pack', async () => {
    await startClipSeparation()
    clearStemSeparationState()
    sendMock.mockClear()
    api.getRhythmPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false, presentBytes: 0 })

    await startClipSeparation()
    expect(useStemModelFlow().value?.models).toEqual(['rhythmPack'])
    await confirmModelDownload()

    expect(api.ensureVocalPack).not.toHaveBeenCalled()
    expect(api.ensureRhythmPack).toHaveBeenCalledOnce()
    expect(api.ensureStemModel).not.toHaveBeenCalled()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
  })

  it('does not prompt to restore a removed pack unrelated to the selected stems', async () => {
    api.getVocalPackState.mockResolvedValue({ ...INSTALLED_STATE, installed: false, presentBytes: 0 })
    api.getVocalPackPath.mockResolvedValue('')
    await requestStemSeparationForLibraryItem('i1')
    toggleStemSelection('drums')
    await confirmStemSelection()
    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({
      stems: ['drums'], roformerModelPath: undefined, rhythmModelPath: FULL_DISPATCH.rhythmModelPath
    }))
  })

  it('offers only a missing backup for Other alone', async () => {
    packsMissing(800, 400)
    api.getStemModelState.mockResolvedValue({ ...INSTALLED_STATE, installed: false, presentBytes: 0 })
    await requestStemSeparationForClip('c1')
    toggleStemSelection('other')
    await confirmStemSelection()
    expect(useStemModelFlow().value?.models).toEqual(['htdemucs'])
    await confirmModelDownload()
    expect(api.ensureStemModel).toHaveBeenCalledOnce()
    expect(api.ensureVocalPack).not.toHaveBeenCalled()
    expect(api.ensureRhythmPack).not.toHaveBeenCalled()
  })

  it('keeps a forced backup selection through download and dispatch', async () => {
    api.getStemPrefs.mockResolvedValueOnce({ ...PREFS, useBackupModel: true })
    api.getStemModelState.mockResolvedValue({ ...INSTALLED_STATE, installed: false, presentBytes: 0 })
    await startClipSeparation()
    expect(useStemModelFlow().value?.models).toEqual(['htdemucs'])
    await confirmModelDownload()
    expect(api.getVocalPackState).not.toHaveBeenCalled()
    expect(api.getRhythmPackState).not.toHaveBeenCalled()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', {
      ...FULL_DISPATCH, roformerModelPath: undefined, rhythmModelPath: undefined
    })
  })

  it('does not suggest a backup download when model preferences cannot be read', async () => {
    api.getStemPrefs.mockRejectedValueOnce(new Error('Unavailable'))
    api.getStemModelState.mockResolvedValue({ ...INSTALLED_STATE, installed: false, presentBytes: 0 })
    await startClipSeparation()
    expect(stemSeparationFailure.value).toContain('Could not check')
    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('dispatches the chosen stems after both downloads complete', async () => {
    packsMissing(800, 400)
    packsInstallOnEnsure()

    await startClipSeparation()
    expect(useStemModelFlow().value?.totalBytes).toBe(1200)
    await confirmModelDownload()

    expect(api.ensureStemModel).not.toHaveBeenCalled()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
  })

  it('surfaces an error when a pack download fails and cancels the concurrent other', async () => {
    packsMissing(800, 400)
    api.ensureVocalPack.mockResolvedValue({ ok: false, error: 'integrity check failed' })
    // Rhythm starts concurrently; keep it pending so the cancel can be observed
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    // Vocal fails → rhythm is cancelled; wait for that, then let it resolve
    await vi.waitFor(() => expect(api.cancelRhythmPackDownload).toHaveBeenCalled())
    resolveRhythm({ ok: false, error: 'cancelled' })
    await downloading

    const flow = useStemModelFlow().value
    expect(flow?.phase).toBe('error')
    expect(flow?.error).toBe('integrity check failed')
    // Both packs start concurrently; rhythm is cancelled when vocal fails
    expect(api.ensureRhythmPack).toHaveBeenCalled()
    expect(useStemSelection().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('cancel during download aborts all active downloads and clears the flow', async () => {
    packsMissing(800, 400)
    let resolveEnsure: (v: { ok: false; error: string }) => void = () => {}
    api.ensureVocalPack.mockImplementation(
      () =>
        new Promise<{ ok: false; error: string }>((resolve) => {
          resolveEnsure = resolve
        })
    )

    await startClipSeparation()
    const confirming = confirmModelDownload()
    expect(useStemModelFlow().value?.phase).toBe('downloading')

    cancelModelFlow()
    // Both vocal and rhythm are active at cancel time; both must be aborted
    expect(api.cancelVocalPackDownload).toHaveBeenCalled()
    expect(api.cancelRhythmPackDownload).toHaveBeenCalled()
    expect(useStemModelFlow().value).toBeNull()

    resolveEnsure({ ok: false, error: 'download aborted' })
    await confirming
    // Cancel already nulled the flow; the late error must not resurrect it, and
    // the picker must not open.
    expect(useStemModelFlow().value).toBeNull()
    expect(useStemSelection().value).toBeNull()
  })

  it('ignores a request while a separation is already running', async () => {
    await startClipSeparation()
    sendMock.mockClear()

    await requestStemSeparationForClip('c1')
    expect(useStemSelection().value).toBeNull()
    expect(pushInfo).toHaveBeenCalledWith('A stem separation is already running.')
    expect(sendMock).not.toHaveBeenCalled()
  })
})

describe('abandonActiveStemSeparation', () => {
  it('clears the active job, forgets it, and surfaces the reason', async () => {
    await startClipSeparation()
    expect(snapshotStemSeparationState()?.jobId).toBe('job-123')

    abandonActiveStemSeparation('engine restarted')

    expect(snapshotStemSeparationState()).toBeNull()
    expect(forgetStemJob).toHaveBeenCalledWith('job-123')
    expect(stemSeparationFailure.value).toBe('engine restarted')
  })

  it('is a no-op when no separation is active', () => {
    abandonActiveStemSeparation('engine restarted')
    expect(forgetStemJob).not.toHaveBeenCalled()
    expect(stemSeparationFailure.value).toBeNull()
    expect(pushError).not.toHaveBeenCalled()
  })
})

describe('model download concurrency', () => {
  it('keeps separation downloading when Preferences detaches and replays the latest progress', async () => {
    const { useStemQualityModels } = await import('@/lib/stems/useStemQualityModels')
    const preferences = useStemQualityModels()
    packsMissing(800, 400)
    let finishVocal!: (v: EnsureResult) => void
    let finishRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((resolve) => { finishVocal = resolve }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((resolve) => { finishRhythm = resolve }))
    const preferenceRun = preferences.downloadQualityModels()
    await vi.waitFor(() => expect(api.ensureVocalPack).toHaveBeenCalledOnce())
    const tick = { receivedBytes: 300, totalBytes: 800, fileName: 'vocal', fileIndex: 0, fileCount: 2 }
    progressHandlers.vocal?.(tick)
    await startClipSeparation()
    const separationRun = confirmModelDownload()
    expect(useStemModelFlow().value?.receivedBytes).toBe(300)
    expect(api.onVocalPackDownloadProgress).toHaveBeenCalledOnce()
    preferences.cancelQualityDownload()
    await preferenceRun
    expect(api.cancelVocalPackDownload).not.toHaveBeenCalled()
    progressHandlers.vocal?.({ ...tick, receivedBytes: 600 })
    expect(preferences.qualityPercent.value).toBe(25)
    expect(useStemModelFlow().value?.receivedBytes).toBe(600)
    finishVocal({ ok: true })
    finishRhythm({ ok: true })
    await separationRun
    expect(api.ensureVocalPack).toHaveBeenCalledOnce()
    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', FULL_DISPATCH)
  })

  it('only cancels a shared transfer when its last owner leaves', async () => {
    const { useStemQualityModels } = await import('@/lib/stems/useStemQualityModels')
    const preferences = useStemQualityModels()
    packsMissing(800, 400)
    let finishVocal!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((resolve) => { finishVocal = resolve }))
    await startClipSeparation()
    const separationRun = confirmModelDownload()
    const preferenceRun = preferences.downloadQualityModels()
    await vi.waitFor(() => expect(preferences.qualityBusy.value).toBe(true))
    await vi.waitFor(() => {
      progressHandlers.vocal?.({ receivedBytes: 600, totalBytes: 800, fileName: 'vocal', fileIndex: 0, fileCount: 2 })
      expect(preferences.qualityPercent.value).toBe(50)
    })
    cancelModelFlow()
    await separationRun
    expect(api.cancelVocalPackDownload).not.toHaveBeenCalled()
    preferences.cancelQualityDownload()
    expect(api.cancelVocalPackDownload).toHaveBeenCalledOnce()
    finishVocal({ ok: false, error: 'Cancelled' })
    await preferenceRun
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('starts both quality packs simultaneously before either resolves', async () => {
    packsMissing(800, 400)
    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    // Both ensure() calls are in flight before either resolves
    expect(api.ensureVocalPack).toHaveBeenCalledTimes(1)
    expect(api.ensureRhythmPack).toHaveBeenCalledTimes(1)

    resolveVocal({ ok: true })
    resolveRhythm({ ok: true })
    await downloading

    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).toHaveBeenCalledOnce()
  })

  it('third source waits until a slot is free (concurrency limit of 2)', async () => {
    packsMissing(800, 400)
    api.getStemModelState.mockResolvedValue({ installed: false, presentBytes: 0, totalBytes: 600, fileCount: 1 })

    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))
    api.ensureStemModel.mockResolvedValue({ ok: true })

    await requestStemSeparationForClip('c1')
    toggleStemSelection('vocals')
    toggleStemSelection('bass')
    toggleStemSelection('other')  // partial selection → htdemucs also required
    await confirmStemSelection()

    await vi.waitFor(() => expect(useStemModelFlow().value?.phase).toBe('confirm'))
    const downloading = confirmModelDownload()

    // Vocal and rhythm fill the 2 slots; htdemucs must not have started yet
    expect(api.ensureVocalPack).toHaveBeenCalledTimes(1)
    expect(api.ensureRhythmPack).toHaveBeenCalledTimes(1)
    expect(api.ensureStemModel).not.toHaveBeenCalled()

    // Freeing one slot by resolving vocal triggers htdemucs
    resolveVocal({ ok: true })
    await vi.waitFor(() => expect(api.ensureStemModel).toHaveBeenCalledTimes(1))

    resolveRhythm({ ok: true })
    await downloading

    expect(sendMock).toHaveBeenCalledWith('STEM_SEPARATE', expect.objectContaining({ stems: ['vocals', 'bass', 'other'] }))
  })

  it('interleaved and regressing progress events produce monotonic aggregate bytes', async () => {
    packsMissing(800, 400)
    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    confirmModelDownload()

    // Handlers are registered synchronously during confirmModelDownload
    progressHandlers.vocal?.({ receivedBytes: 300, totalBytes: 800, fileName: 'vocals.onnx', fileIndex: 0, fileCount: 2 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(300)

    progressHandlers.rhythm?.({ receivedBytes: 200, totalBytes: 400, fileName: 'rhythm.onnx', fileIndex: 0, fileCount: 1 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(500)

    // Regressing vocal event must be ignored (monotonic)
    progressHandlers.vocal?.({ receivedBytes: 250, totalBytes: 800, fileName: 'vocals.onnx', fileIndex: 0, fileCount: 2 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(500)

    // Advancing vocal
    progressHandlers.vocal?.({ receivedBytes: 600, totalBytes: 800, fileName: 'vocals.onnx', fileIndex: 0, fileCount: 2 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(800)

    resolveVocal({ ok: true })
    resolveRhythm({ ok: true })
    await vi.waitFor(() => expect(useStemModelFlow().value).toBeNull())
  })

  it('first failure cancels other active downloads and prevents continuation', async () => {
    packsMissing(800, 400)
    api.ensureVocalPack.mockResolvedValue({ ok: false, error: 'network error' })
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    // Vocal failure triggers rhythm cancellation
    await vi.waitFor(() => expect(api.cancelRhythmPackDownload).toHaveBeenCalled())
    resolveRhythm({ ok: false, error: 'cancelled' })
    await downloading

    expect(useStemModelFlow().value?.phase).toBe('error')
    expect(useStemModelFlow().value?.error).toBe('network error')
    // Continuation must not have run
    expect(useStemSelection().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('cancel aborts all active sources', async () => {
    packsMissing(800, 400)
    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    cancelModelFlow()

    expect(api.cancelVocalPackDownload).toHaveBeenCalled()
    expect(api.cancelRhythmPackDownload).toHaveBeenCalled()
    expect(useStemModelFlow().value).toBeNull()

    resolveVocal({ ok: false, error: 'cancelled' })
    resolveRhythm({ ok: false, error: 'cancelled' })
    await downloading

    expect(useStemModelFlow().value).toBeNull()
    expect(useStemSelection().value).toBeNull()
  })

  it('success continuation runs exactly once after all sources succeed', async () => {
    packsMissing(800, 400)
    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    resolveVocal({ ok: true })
    resolveRhythm({ ok: true })
    await downloading

    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).toHaveBeenCalledOnce()
  })

  it('cancel→re-enter: old promises settling do not affect the new flow', async () => {
    packsMissing(800, 400)
    let resolveVocalOld!: (v: EnsureResult) => void
    let resolveRhythmOld!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocalOld = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythmOld = res }))

    await startClipSeparation()
    const firstRun = confirmModelDownload()
    expect(useStemModelFlow().value?.phase).toBe('downloading')

    // Cancel the first run mid-flight
    cancelModelFlow()
    expect(useStemModelFlow().value).toBeNull()

    // Re-enter: start a new download (same missing packs scenario)
    packsMissing(800, 400)
    packsInstallOnEnsure()
    await startClipSeparation()
    expect(useStemModelFlow().value?.phase).toBe('confirm')
    const secondRun = confirmModelDownload()

    // Old promises from run 1 settle late — must not corrupt the new flow
    resolveVocalOld({ ok: false, error: 'stale error from old run' })
    resolveRhythmOld({ ok: false, error: 'stale cancelled' })
    await firstRun

    // Second run should complete successfully, not be stuck in error
    await secondRun
    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).toHaveBeenCalledOnce()
  })

  it('cancel→re-enter: late progress from old run does not update new flow', async () => {
    packsMissing(800, 400)
    let resolveVocalOld!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocalOld = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>(() => {}))

    await startClipSeparation()
    confirmModelDownload()

    // Capture the old progress handler before cancel disposes it
    const oldVocalHandler = progressHandlers.vocal

    cancelModelFlow()

    // Set up new run
    packsMissing(800, 400)
    let resolveVocalNew!: (v: EnsureResult) => void
    let resolveRhythmNew!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocalNew = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythmNew = res }))
    await startClipSeparation()
    confirmModelDownload()
    expect(useStemModelFlow().value?.phase).toBe('downloading')
    expect(useStemModelFlow().value?.receivedBytes).toBe(0)

    // Old handler was disposed by cancel — calling it is a no-op
    oldVocalHandler?.({ receivedBytes: 500, totalBytes: 800, fileName: 'stale.onnx', fileIndex: 0, fileCount: 2 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(0)
    expect(useStemModelFlow().value?.fileName).toBe('')

    // New handler works correctly
    progressHandlers.vocal?.({ receivedBytes: 200, totalBytes: 800, fileName: 'fresh.onnx', fileIndex: 0, fileCount: 2 })
    expect(useStemModelFlow().value?.receivedBytes).toBe(200)

    resolveVocalOld({ ok: true })
    resolveVocalNew({ ok: true })
    resolveRhythmNew({ ok: true })
    await vi.waitFor(() => expect(useStemModelFlow().value).toBeNull())
  })

  it('first failure transitions to error immediately even if peers never settle', async () => {
    packsMissing(800, 400)
    api.ensureVocalPack.mockResolvedValue({ ok: false, error: 'checksum mismatch' })
    // Rhythm never settles — simulates a hung IPC peer
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>(() => {}))

    await startClipSeparation()
    const downloading = confirmModelDownload()

    // Must resolve with error without waiting for the stuck peer
    await downloading

    expect(useStemModelFlow().value?.phase).toBe('error')
    expect(useStemModelFlow().value?.error).toBe('checksum mismatch')
    expect(api.cancelRhythmPackDownload).toHaveBeenCalled()
    expect(useStemSelection().value).toBeNull()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('clamps oversized presentBytes seed in aggregate progress display', async () => {
    // presentBytes > totalBytes — the confirm dialog shows clamped values
    api.getVocalPackState.mockResolvedValue({
      installed: false,
      presentBytes: 9999,
      totalBytes: 800,
      fileCount: 2
    })
    api.getRhythmPackState.mockResolvedValue({
      installed: false,
      presentBytes: 500,
      totalBytes: 400,
      fileCount: 1
    })

    await startClipSeparation()
    // confirm dialog shows sum of presentBytes (capped per-source by the runner)
    const flowState = useStemModelFlow().value
    expect(flowState?.phase).toBe('confirm')

    // Start download with those seeds
    let resolveVocal!: (v: EnsureResult) => void
    let resolveRhythm!: (v: EnsureResult) => void
    api.ensureVocalPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveVocal = res }))
    api.ensureRhythmPack.mockReturnValue(new Promise<EnsureResult>((res) => { resolveRhythm = res }))
    confirmModelDownload()

    // Aggregate must never exceed totalBytes (1200)
    expect(useStemModelFlow().value?.receivedBytes).toBeLessThanOrEqual(1200)

    resolveVocal({ ok: true })
    resolveRhythm({ ok: true })
    await vi.waitFor(() => expect(useStemModelFlow().value).toBeNull())
  })

  it('succeeds with receivedBytes at total even when no progress events fire', async () => {
    packsMissing(800, 400)
    // ensure() returns ok immediately without any progress events
    api.ensureVocalPack.mockResolvedValue({ ok: true })
    api.ensureRhythmPack.mockResolvedValue({ ok: true })

    await startClipSeparation()
    await confirmModelDownload()

    expect(useStemModelFlow().value).toBeNull()
    expect(sendMock).toHaveBeenCalledOnce()
  })
})
