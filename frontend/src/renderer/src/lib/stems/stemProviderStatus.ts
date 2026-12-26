import { shallowRef, watch, type Ref } from 'vue'
import { WEBGPU_PROVIDER, type StemGpuPreference, type StemProviderName, type StemProviderStatus } from '@shared/bridge-protocol'

export const GPU_PROVIDER_LABELS: Record<StemGpuPreference, string> = {
  auto: 'Automatic',
  directml: 'DirectML',
  OpenVINOExecutionProvider: 'Intel OpenVINO',
  AMDGPUExecutionProvider: 'AMD GPU',
  NvTensorRtRtxExecutionProvider: 'NVIDIA TensorRT RTX',
  [WEBGPU_PROVIDER]: 'Microsoft WebGPU'
}

export const stemProviderStatus = shallowRef<StemProviderStatus>()

export function automaticProvider(status?: StemProviderStatus) {
  return status?.providers.find(row =>
    status.preferredProvider ? row.name === status.preferredProvider : row.name !== WEBGPU_PROVIDER
  )
}

export function isWindowsMLProvider(provider: StemGpuPreference): provider is StemProviderName {
  return provider !== 'auto' && provider !== 'directml'
}

export function providerCheckFailed(provider: StemGpuPreference, status: StemProviderStatus): boolean {
  return !!status.error || (provider === WEBGPU_PROVIDER && !!status.webGpuError)
}

export function missingStemProvider(provider: StemGpuPreference, status?: StemProviderStatus): boolean {
  return isWindowsMLProvider(provider) && !!status && !providerCheckFailed(provider, status) &&
    !status.providers.some(row => row.name === provider && (row.installed || row.download === 'installing'))
}

/** A removed provider changes the saved baseline, not an unrelated edit in the open dialog. */
export function useStemProviderFallback(initial: Ref<StemGpuPreference>, draft: Ref<StemGpuPreference>): void {
  watch([stemProviderStatus, initial], ([status, provider]) => {
    if (missingStemProvider(provider, status)) initial.value = 'auto'
    if (missingStemProvider(draft.value, status)) draft.value = 'auto'
  })
}

/** Keep the pending choice across tab changes, but never across Preferences sessions. */
export function useStemProviderDraft(enabled: Ref<boolean>, provider: Ref<StemGpuPreference>) {
  let pending: StemProviderName | undefined
  watch([enabled, provider], () => { pending = undefined })
  watch(stemProviderStatus, status => {
    if (!pending || !status) return
    const row = status.providers.find(entry => entry.name === pending)
    if (row && !row.installed && row.download !== 'failed') return
    if (enabled.value && row?.installed) provider.value = row.name
    pending = undefined
  })
  return (name: StemProviderName, cancelled = false) => {
    if (!cancelled) pending = name
    else if (pending === name) pending = undefined
  }
}
