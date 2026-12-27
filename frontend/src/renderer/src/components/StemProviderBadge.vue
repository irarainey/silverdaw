<script setup lang="ts">
import { computed } from 'vue'
import { configuredGpuProvider, GPU_PROVIDER_LABELS } from '@/lib/stems/stemProviderStatus'
import type { StemGpuPreference } from '@shared/bridge-protocol'

const props = defineProps<{
  provider?: 'cpu' | 'gpu'
  gpuProvider?: StemGpuPreference
  fallbackNotice?: string
}>()

const gpu = computed(() => props.provider ? props.gpuProvider : configuredGpuProvider.value)
const gpuLabel = computed(() => {
  if (!gpu.value) return ''
  return props.provider && gpu.value === 'amd-hybrid' ? 'AMD HIP' : GPU_PROVIDER_LABELS[gpu.value]
})
const processor = computed(() => props.provider ?? (gpu.value ? 'gpu' : 'cpu'))
</script>

<template>
  <span
    class="shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tracking-wide"
    :class="fallbackNotice ? 'bg-amber-500/15 text-amber-200' : 'bg-zinc-800 text-zinc-300'"
    :title="fallbackNotice ?? (!provider ? 'Configured in Preferences > Stems' : undefined)"
    role="status"
  >
    <span class="sr-only">{{ !provider ? 'Configured for ' : fallbackNotice ? 'Switched to ' : 'Separating on ' }}</span>
    {{ processor.toUpperCase() }}{{ gpuLabel ? ` · ${gpuLabel}` : '' }}
  </span>
</template>
