import { computed, shallowRef, watch, type Ref } from 'vue'
import { log } from '@/lib/log'
import { useNotificationsStore } from '@/stores/notificationsStore'
import type { StemGpuPreference, StemMethod, StemProviderName, StemProviderStatus } from '@shared/bridge-protocol'
import type { StemPrefsDto } from '@shared/types'

export const GPU_PROVIDER_LABELS: Record<StemMethod, string> = {
  cpu: 'CPU',
  directml: 'DirectML',
  'amd-hip': 'AMD HIP',
  OpenVINOExecutionProvider: 'Intel OpenVINO',
  NvTensorRtRtxExecutionProvider: 'NVIDIA TensorRT RTX'
}

export const stemProviderStatus = shallowRef<StemProviderStatus>()
export const configuredGpuProvider = shallowRef<StemGpuPreference>()
const providerCheck = shallowRef<ReturnType<typeof setTimeout>>()
const PROVIDER_CHECK_TIMEOUT_MS = 15_000
const resetting = shallowRef(false)
let generation = 0

export function windowsMLPackage(method: StemMethod): StemProviderName | undefined {
  if (method === 'cpu' || method === 'directml') return undefined
  return method
}

export function effectiveStemMethod(method: StemMethod, useBackupModel: boolean): StemMethod {
  return useBackupModel && windowsMLPackage(method) ? 'cpu' : method
}

export const preparationMessage = computed(() => {
  const name = windowsMLPackage(configuredGpuProvider.value ?? 'cpu')
  if (name && stemProviderStatus.value?.providers.some(row => row.name === name && row.download === 'installing'))
    return 'Installing the Windows ML provider…'
  return providerCheck.value || resetting.value ? 'Checking for Windows ML providers…' : ''
})
export const stemModelsReady = computed(() => !preparationMessage.value)

function endProviderCheck(): void {
  clearTimeout(providerCheck.value)
  providerCheck.value = undefined
}

export function applyStemProvider(method: StemMethod): void {
  ++generation
  resetting.value = false
  endProviderCheck()
  configuredGpuProvider.value = method === 'cpu' ? undefined : method
}

export function restoreStemProvider({ useGpu, gpuProvider, useBackupModel }: StemPrefsDto, query: () => boolean): void {
  const method = effectiveStemMethod(useGpu ? gpuProvider : 'cpu', useBackupModel)
  applyStemProvider(method)
  if (!windowsMLPackage(method)) return
  // A lost reply must neither erase the preference nor leave Start disabled.
  providerCheck.value = setTimeout(endProviderCheck, PROVIDER_CHECK_TIMEOUT_MS)
  if (!query()) endProviderCheck()
}

function missingStemProvider(method: StemMethod, status?: StemProviderStatus): boolean {
  const name = windowsMLPackage(method)
  return !!name && !!status && !status.error &&
    !status.providers.some(row => row.name === name && (row.installed || row.download === 'installing'))
}

export async function handleStemProviderStatus(status: StemProviderStatus): Promise<void> {
  stemProviderStatus.value = status
  endProviderCheck()
  const previous = configuredGpuProvider.value
  if (!previous || resetting.value || !missingStemProvider(previous, status)) return
  const current = ++generation
  resetting.value = true
  try {
    await window.silverdaw.setStemPrefs({ gpuProvider: 'directml' })
    if (current !== generation) return
    configuredGpuProvider.value = 'directml'
    useNotificationsStore().pushInfo(
      `Silverdaw couldn’t find ${GPU_PROVIDER_LABELS[previous]}. Stem separation has switched to DirectML.`
    )
  } catch (error) {
    log.warn('stems', `Could not reset missing GPU provider: ${String(error)}`)
    if (current === generation) useNotificationsStore().pushError('Choose a separation method in Preferences > Stems.')
  } finally {
    if (current === generation) resetting.value = false
  }
}

/** A removed provider changes the saved baseline, not an unrelated edit in the open dialog. */
export function useStemProviderFallback(
  initial: Ref<StemMethod>, draft: Ref<StemMethod>, initialAlternate: Ref<boolean>, alternate: Ref<boolean>
): void {
  watch([stemProviderStatus, initial, alternate], ([status, provider]) => {
    if (!initialAlternate.value && missingStemProvider(provider, status)) initial.value = 'directml'
    if (!alternate.value && missingStemProvider(draft.value, status)) draft.value = 'directml'
  })
}

/** Keep the pending choice across tab changes, but never across Preferences sessions. */
export function useStemProviderDraft(method: Ref<StemMethod>) {
  let pending: StemProviderName | undefined
  watch(method, () => { pending = undefined })
  watch(stemProviderStatus, status => {
    if (!pending || !status) return
    const row = status.providers.find(entry => entry.name === pending)
    if (row && !row.installed && row.download !== 'failed') return
    if (row?.installed) method.value = row.name
    pending = undefined
  })
  return (name: StemProviderName, cancelled = false) => {
    if (!cancelled) pending = name
    else if (pending === name) pending = undefined
  }
}
