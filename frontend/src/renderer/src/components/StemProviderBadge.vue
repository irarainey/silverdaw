<script setup lang="ts">
import { GPU_PROVIDER_LABELS } from '@/lib/stems/stemProviderStatus'
import type { StemGpuPreference } from '@shared/bridge-protocol'

defineProps<{
  provider: 'cpu' | 'gpu'
  gpuProvider?: StemGpuPreference
  configured?: boolean
  fallbackNotice?: string
}>()
</script>

<template>
  <span
    class="shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tracking-wide"
    :class="fallbackNotice ? 'bg-amber-500/15 text-amber-200' : 'bg-zinc-800 text-zinc-300'"
    :title="fallbackNotice ?? (configured ? 'Configured in Preferences > Stems' : undefined)"
    role="status"
  >
    <span class="sr-only">{{ configured ? 'Configured for ' : fallbackNotice ? 'Switched to ' : 'Separating on ' }}</span>
    {{ provider.toUpperCase() }}{{ gpuProvider ? ` · ${GPU_PROVIDER_LABELS[gpuProvider]}` : '' }}
  </span>
</template>
