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

export function automaticProvider(rows: StemProviderStatus['providers']) {
  return rows.find(row => row.name !== WEBGPU_PROVIDER)
}

export function isWindowsMLProvider(provider: StemGpuPreference): provider is StemProviderName {
  return provider !== 'auto' && provider !== 'directml'
}

export function missingStemProvider(provider: StemGpuPreference, status?: StemProviderStatus): boolean {
  return isWindowsMLProvider(provider) && !!status && !status.error && !status.downloading &&
    !status.providers.some(row => row.name === provider && row.installed)
}

/** A removed provider changes the saved baseline, not an unrelated edit in the open dialog. */
export function useStemProviderFallback(initial: Ref<StemGpuPreference>, draft: Ref<StemGpuPreference>): void {
  watch([stemProviderStatus, initial], ([status, provider]) => {
    if (missingStemProvider(provider, status)) initial.value = 'auto'
    if (missingStemProvider(draft.value, status)) draft.value = 'auto'
  })
}

export function completedProviderInstall(status: StemProviderStatus, name?: StemProviderName): boolean {
  return !!name && !status.downloading && !status.error &&
    status.providers.some(row => row.name === name && row.installed)
}

/** Keep the pending choice across tab changes, but never across Preferences sessions. */
export function useStemProviderDraft(enabled: Ref<boolean>, provider: Ref<StemGpuPreference>) {
  let pending: StemProviderName | undefined
  watch([enabled, provider], () => { pending = undefined })
  watch(stemProviderStatus, status => {
    if (!pending || !status || status.downloading) return
    if (enabled.value && completedProviderInstall(status, pending)) provider.value = pending
    pending = undefined
  })
  return (name?: StemProviderName) => { pending = name }
}
