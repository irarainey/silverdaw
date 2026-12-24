import { shallowRef, watch, type Ref } from 'vue'
import type { StemGpuPreference, StemProviderName, StemProviderStatus } from '@shared/bridge-protocol'

export const GPU_PROVIDER_LABELS: Record<StemGpuPreference, string> = {
  auto: 'Automatic',
  directml: 'DirectML',
  OpenVINOExecutionProvider: 'Intel OpenVINO',
  AMDGPUExecutionProvider: 'AMD GPU',
  NvTensorRtRtxExecutionProvider: 'NVIDIA TensorRT RTX'
}

export const stemProviderStatus = shallowRef<StemProviderStatus>()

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
