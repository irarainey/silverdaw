import { computed, ref, shallowRef } from 'vue'
import { log } from '@/lib/log'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { WEBGPU_PROVIDER, type StemGpuPreference, type StemProviderStatus } from '@shared/bridge-protocol'
import type { StemPrefsDto, StemSetupProgress } from '@shared/types'
import {
  automaticProvider, GPU_PROVIDER_LABELS, isWindowsMLProvider, missingStemProvider, providerCheckFailed, stemProviderStatus
} from './stemProviderStatus'

const PROVIDER_CHECK_TIMEOUT_MS = 15_000
const providerCheck = shallowRef<ReturnType<typeof setTimeout>>()
const stemPreparation = ref<'ready' | 'checking' | 'required' | 'compiling' | 'failed' | 'cancelled'>('ready')
const progress = shallowRef<StemSetupProgress>()
const setupRequired = ref(false)
type ProviderSettings = Pick<StemPrefsDto, 'useGpu' | 'gpuProvider'>
const saved = shallowRef<ProviderSettings>({ useGpu: false, gpuProvider: 'auto' })
export const savedGpuProvider = computed(() => saved.value.useGpu ? saved.value.gpuProvider : undefined)
export const automaticDirectML = computed(() =>
  savedGpuProvider.value === 'auto' && stemPreparation.value === 'required')
export const needsStemSetup = computed(() => setupRequired.value &&
  savedGpuProvider.value === 'AMDGPUExecutionProvider' && !preparingModels.value)
export const AMD_SETUP_DESCRIPTION = 'The AMD GPU provider needs a copy of the models built for your graphics card and driver. ' +
  'Allow about 10 minutes and 1 GB of extra disk space for the vocal and rhythm models. ' +
  'Setup can take longer on some PCs or with more models. Choose DirectML in Preferences > Stems to skip setup.'
export const configuredGpuProvider = computed(() => {
  const { useGpu, gpuProvider } = saved.value
  if (!useGpu) return undefined
  if (automaticDirectML.value) return 'directml'
  const status = stemProviderStatus.value
  if (gpuProvider !== 'auto' || !status || status.error) return gpuProvider
  const preferred = automaticProvider(status)
  return preferred?.installed ? preferred.name : 'directml'
})
export const installingProvider = computed(() => {
  const { useGpu, gpuProvider } = saved.value
  const status = stemProviderStatus.value
  const selected = gpuProvider === 'auto'
    ? automaticProvider(status)
    : status?.providers.find(row => row.name === gpuProvider)
  return useGpu && selected?.download === 'installing'
})
export const stemModelsReady = computed(() => !providerCheck.value && !installingProvider.value &&
  (stemPreparation.value === 'ready' || automaticDirectML.value))
export const preparationMessage = computed(() => {
  if (installingProvider.value) return 'Installing the Windows ML provider…'
  if (providerCheck.value) return 'Checking for Windows ML providers…'
  switch (stemPreparation.value) {
    case 'checking': return 'Checking GPU models…'
    case 'required': return automaticDirectML.value
      ? 'Automatic is using DirectML so you can separate stems without AMD GPU setup.'
      : 'Set up the AMD GPU before separating stems.'
    case 'compiling': {
      const step = progress.value
      if (!step) return 'Starting AMD GPU setup…'
      const action = step.phase === 'verify' ? 'Verifying' : 'Compiling'
      return `${action} AMD GPU model ${step.index} of ${step.total}… Keep Silverdaw open until setup finishes.`
    }
    case 'failed': return 'GPU model preparation failed. Try again or choose another provider in Preferences > Stems.'
    case 'cancelled': return 'GPU model preparation was cancelled. Restart it in Preferences > Stems.'
    default: return ''
  }
})
export const compilingModels = computed(() => stemPreparation.value === 'compiling')
export const preparingModels = computed(() => stemPreparation.value === 'checking' || compilingModels.value)
export const canRetryCheck = computed(() => !needsStemSetup.value &&
  (stemPreparation.value === 'failed' || stemPreparation.value === 'cancelled'))
let generation = 0
let pending: Promise<void> | undefined

function endProviderCheck(): void {
  clearTimeout(providerCheck.value)
  providerCheck.value = undefined
}

/** Check saved Windows ML choices before asking the worker to load any models. */
export function restoreStemProvider({ useGpu, gpuProvider }: ProviderSettings, query: () => boolean): void {
  endProviderCheck()
  saved.value = { useGpu, gpuProvider }
  if (!isWindowsMLProvider(gpuProvider)) {
    if (useGpu && gpuProvider === 'auto') query()
    if (useGpu) prepareStemModels()
    return
  }
  // A lost reply must neither erase the preference nor leave Start disabled.
  if (useGpu) providerCheck.value = setTimeout(endProviderCheck, PROVIDER_CHECK_TIMEOUT_MS)
  if (!query()) endProviderCheck()
}

export function handleStemProviderStatus(status: StemProviderStatus): void {
  const wasInstalling = installingProvider.value
  stemProviderStatus.value = status
  if (installingProvider.value) return
  const restoring = !!providerCheck.value
  endProviderCheck()
  const { useGpu, gpuProvider } = saved.value
  if (providerCheckFailed(gpuProvider, status)) return
  if (missingStemProvider(gpuProvider, status)) {
    if (preparingModels.value) window.silverdaw.cancelStemPreparation()
    saved.value = { useGpu, gpuProvider: 'auto' }
    stemPreparation.value = 'checking'
    pending = resetMissingProvider(++generation, gpuProvider, useGpu && !!automaticProvider(status)?.installed)
  } else if (useGpu && (restoring || (wasInstalling && gpuProvider !== WEBGPU_PROVIDER &&
    (gpuProvider !== 'auto' || automaticProvider(status)?.installed)))) {
    prepareStemModels()
  }
}

async function resetMissingProvider(current: number, previous: StemGpuPreference, needsPreparation: boolean): Promise<void> {
  try {
    // The worker and picker both read the persisted preference.
    await window.silverdaw.setStemPrefs({ gpuProvider: 'auto' })
    if (current !== generation) return
    useNotificationsStore().pushInfo(
      `Silverdaw couldn’t find ${GPU_PROVIDER_LABELS[previous]}. Stem separation has switched to Automatic.`
    )
    if (needsPreparation) await prepare(current)
    else stemPreparation.value = 'ready'
  } catch (error) {
    if (current !== generation) return
    saved.value = { ...saved.value, gpuProvider: previous }
    stemPreparation.value = 'failed'
    log.warn('stems', `Could not reset missing GPU provider: ${String(error)}`)
  }
}

export function applyStemProvider(useGpu: boolean, provider: StemGpuPreference): void {
  endProviderCheck()
  saved.value = { useGpu, gpuProvider: provider }
  prepareStemModels()
}

/** Only the most recent scan can declare all installed models ready. */
export function prepareStemModels(): void {
  if (providerCheck.value) return
  const current = ++generation
  setupRequired.value = false
  stemPreparation.value = 'checking'
  pending = prepare(current)
}

export function startStemSetup(): void {
  if (!needsStemSetup.value || providerCheck.value || installingProvider.value) return
  progress.value = undefined
  stemPreparation.value = 'compiling'
  pending = prepare(++generation, true)
}

async function prepare(current: number, allowCompile = false): Promise<void> {
  try {
    const ready = await window.silverdaw.prepareStemModels(step => {
      if (current === generation && allowCompile) progress.value = step
    }, allowCompile)
    if (current !== generation) return
    if (ready === 'setup-required') {
      setupRequired.value = true
      stemPreparation.value = 'required'
      return
    }
    if (ready) setupRequired.value = false
    stemPreparation.value = ready ? 'ready' : 'failed'
    if (!ready) useNotificationsStore().pushError(preparationMessage.value)
    else if (allowCompile) useNotificationsStore().pushInfo('AMD GPU models are ready.')
  } catch (error) {
    if (current !== generation) return
    stemPreparation.value = 'failed'
    log.warn('stems', `GPU preparation failed: ${String(error)}`)
  }
}

export async function waitForStemPreparation(): Promise<void> {
  while (preparingModels.value) await pending
}

export function cancelStemPreparation(): void {
  ++generation
  stemPreparation.value = 'cancelled'
  window.silverdaw.cancelStemPreparation()
}
