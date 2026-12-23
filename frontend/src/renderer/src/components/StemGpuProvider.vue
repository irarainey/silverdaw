<script setup lang="ts">
import { watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { send } from '@/lib/bridgeService'
import { stemProviderStatus as status } from '@/lib/stems/stemProviderStatus'
import { useTransportStore } from '@/stores/transportStore'
import type { StemProviderName } from '@shared/bridge-protocol'

defineProps<{ busy: boolean }>()

const labels: Record<StemProviderName, string> = {
  OpenVINOExecutionProvider: 'Intel OpenVINO',
  AMDGPUExecutionProvider: 'AMD GPU',
  NvTensorRtRtxExecutionProvider: 'NVIDIA TensorRT RTX'
}
const transport = useTransportStore()

function check(): void {
  status.value = undefined
  if (transport.connected && !send('STEM_PROVIDER_QUERY')) disconnected()
}

function disconnected(): void {
  status.value = { state: 'failed', error: 'Could not reach the audio engine.' }
}

function download(): void {
  if (status.value?.state !== 'available') return
  const { name } = status.value
  if (send('STEM_PROVIDER_INSTALL', { name })) status.value = { state: 'downloading', name }
  else disconnected()
}

function cancel(): void {
  if (!send('STEM_PROVIDER_CANCEL')) disconnected()
}

watch(() => transport.connected, check, { immediate: true })
</script>

<template>
  <div
    v-if="transport.connected && status?.state !== 'unavailable'"
    class="mt-2 ml-7 flex items-center gap-2 text-[11px] text-zinc-400"
    aria-live="polite"
  >
    <template v-if="!status">
      <BusySpinner /> Checking for a Windows ML provider…
    </template>
    <template v-else-if="status.state === 'failed'">
      <span class="text-red-400">{{ status.error }}</span>
      <button
        type="button"
        class="dialog-btn-cancel ml-auto py-1 text-[11px] outline-none focus:border-sky-500"
        @click="check"
      >
        Check Again
      </button>
    </template>
    <template v-else-if="status.state === 'available'">
      <span>Windows can download and install {{ labels[status.name] }} for your GPU. This is optional.</span>
      <button
        type="button"
        :disabled="busy"
        class="dialog-btn-primary ml-auto shrink-0 py-1 text-[11px] outline-none focus:border-sky-400"
        @click="download"
      >
        Download Provider
      </button>
    </template>
    <template v-else-if="status.state === 'downloading'">
      <BusySpinner /> Downloading and installing {{ labels[status.name] }}…
      <button
        type="button"
        class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px] outline-none focus:border-sky-500"
        @click="cancel"
      >
        Cancel Download
      </button>
    </template>
    <span v-else-if="status.state === 'installed'">Windows ML provider installed: {{ labels[status.name] }}.</span>
  </div>
</template>
