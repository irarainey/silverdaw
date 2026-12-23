import { shallowRef } from 'vue'
import type { StemGpuPreference, StemProviderStatus } from '@shared/bridge-protocol'

export const GPU_PROVIDER_LABELS: Record<StemGpuPreference, string> = {
  auto: 'Automatic',
  directml: 'DirectML',
  OpenVINOExecutionProvider: 'Intel OpenVINO',
  AMDGPUExecutionProvider: 'AMD GPU',
  NvTensorRtRtxExecutionProvider: 'NVIDIA TensorRT RTX'
}

export const stemProviderStatus = shallowRef<StemProviderStatus>()
