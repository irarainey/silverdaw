<script setup lang="ts">
import { computed, watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { send } from '@/lib/bridgeService'
import { GPU_PROVIDER_LABELS as labels, stemProviderStatus as status } from '@/lib/stems/stemProviderStatus'
import { useTransportStore } from '@/stores/transportStore'
import { AMD_DIRECTX, stemMethodForPackage, type StemMethod, type StemProviderName } from '@shared/bridge-protocol'
import type { StemGpuStatus } from '@shared/types'

const props = defineProps<{ gpu: StemGpuStatus | null; gpuError: boolean; busy: boolean }>()
const emit = defineEmits<{ installing: [name: StemProviderName, cancelled?: boolean] }>()
const method = defineModel<StemMethod>({ required: true })
const transport = useTransportStore()
const recommendationClass = 'shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-200'
const adapters = computed(() => {
  const name = status.value?.preferredAdapterName?.toLowerCase()
  const names = props.gpu?.names ?? []
  return names.map(adapter => ({
    name: adapter,
    recommended: names.length > 1 && adapter.toLowerCase() === name
  })).sort((a, b) => Number(b.recommended) - Number(a.recommended))
})
const providers = computed(() => {
  if (!props.gpu?.available || !transport.connected || !status.value) return []
  const rows = status.value.providers
  const preferred = status.value.preferredProvider ?? rows[0]?.name
  return rows.map(row => ({ ...row, choice: stemMethodForPackage(row.name), preferred: row.name === preferred }))
    .sort((a, b) => Number(b.preferred) - Number(a.preferred))
})
const preferDirectML = computed(() => providers.value.some(row => row.preferred && row.choice === AMD_DIRECTX))

function disconnected(): void {
  status.value = { providers: [], error: 'Could not reach the audio engine.' }
}

function check(): void {
  if (!transport.connected || !status.value?.providers.some(row => row.download === 'installing')) status.value = undefined
  if (transport.connected && props.gpu?.available && !send('STEM_PROVIDER_QUERY')) disconnected()
}

function install(name: StemProviderName): void {
  if (props.busy || !providers.value.some(row => row.name === name && !row.installed && row.download !== 'installing')) return
  if (!send('STEM_PROVIDER_INSTALL', { name })) return disconnected()
  emit('installing', name)
}

function cancel(name: StemProviderName): void {
  emit('installing', name, true)
  if (!send('STEM_PROVIDER_CANCEL', { name })) disconnected()
}

watch([() => transport.connected, () => props.gpu?.available], check, { immediate: true })
</script>

<template>
  <fieldset class="min-w-0 space-y-2 text-xs text-zinc-400">
    <legend class="mb-1 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
      Stem separation method
    </legend>
    <div
      v-if="adapters.length"
      class="flex items-baseline gap-1"
    >
      Detected:
      <ul class="min-w-0 space-y-1">
        <li
          v-for="adapter in adapters"
          :key="adapter.name"
          class="flex flex-wrap items-baseline gap-x-2"
        >
          <span class="text-sm font-semibold text-zinc-100">{{ adapter.name }}</span>
          <span
            v-if="adapter.recommended"
            :class="recommendationClass"
          >Recommended</span>
        </li>
      </ul>
    </div>
    <div class="radio-group">
      <label>
        <input
          v-model="method"
          type="radio"
          name="stem-method"
          value="cpu"
        >
        <span class="font-medium text-zinc-200">{{ labels.cpu }}</span>
      </label>
      <div
        v-for="row in providers"
        :key="row.name"
        class="radio-row"
      >
        <label>
          <input
            v-model="method"
            type="radio"
            name="stem-method"
            :disabled="!row.installed"
            :value="row.choice"
            :aria-label="labels[row.choice]"
          >
          <span class="shrink-0 font-medium text-zinc-200">{{ labels[row.choice] }}</span>
          <span
            v-if="row.preferred && !preferDirectML"
            :class="recommendationClass"
          >Recommended</span>
          <span
            v-if="row.installed"
            class="ml-auto truncate text-[11px]"
          >Windows ML{{ row.version ? ` · ${row.version}` : '' }}</span>
        </label>
        <template v-if="row.download === 'installing'">
          <span
            role="status"
            class="flex items-center gap-2"
          ><BusySpinner /> Installing…</span>
          <button
            type="button"
            class="dialog-btn-cancel py-1 text-[11px] outline-none focus:border-sky-500"
            :aria-label="`Cancel Download for ${labels[row.choice]}`"
            @click="cancel(row.name)"
          >
            Cancel Download
          </button>
        </template>
        <template v-else-if="!row.installed">
          <span
            v-if="row.download === 'failed'"
            role="alert"
            class="text-red-400"
          >Install failed. Try again.</span>
          <button
            type="button"
            :aria-label="`Install ${labels[row.choice]}`"
            :disabled="busy"
            class="dialog-btn-primary shrink-0 py-1 text-[11px] outline-none focus:border-sky-400"
            @click="install(row.name)"
          >
            Install
          </button>
        </template>
      </div>
      <label>
        <input
          v-model="method"
          type="radio"
          name="stem-method"
          value="directml"
          :disabled="!gpu?.available"
          :aria-label="labels.directml"
        >
        <span class="font-medium text-zinc-200">{{ labels.directml }}</span>
        <span
          v-if="preferDirectML"
          :class="recommendationClass"
        >Recommended</span>
        <span class="ml-auto text-[11px]">Built in</span>
      </label>
    </div>
    <p
      v-if="gpuError"
      role="alert"
      class="text-red-400"
    >
      Could not check your GPU. Reopen Preferences to try again.
    </p>
    <p v-else-if="gpu && !gpu.available">
      No compatible GPU was detected.
    </p>
    <p v-else-if="!transport.connected">
      Waiting for the audio engine…
    </p>
    <p
      v-else-if="!gpu || !status"
      role="status"
      class="flex items-center gap-2"
    >
      <BusySpinner /> Checking GPU methods…
    </p>
    <div
      v-else-if="status.error"
      role="alert"
      class="flex items-center gap-2"
    >
      <span class="text-red-400">{{ status.error }}</span>
      <button
        type="button"
        class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px] outline-none focus:border-sky-500"
        @click="check"
      >
        Check Again
      </button>
    </div>
  </fieldset>
</template>
