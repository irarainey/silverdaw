<script setup lang="ts">
import { computed, watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { send } from '@/lib/bridgeService'
import { automaticProvider, GPU_PROVIDER_LABELS as labels, stemProviderStatus as status } from '@/lib/stems/stemProviderStatus'
import {
  cancelStemPreparation, installingProvider, prepareStemModels, preparingModels, preparationMessage
} from '@/lib/stems/stemModelPreparation'
import { useTransportStore } from '@/stores/transportStore'
import { WEBGPU_PROVIDER, type StemGpuPreference, type StemProviderName } from '@shared/bridge-protocol'
import type { StemGpuStatus } from '@shared/types'

const props = defineProps<{ gpu: StemGpuStatus; busy: boolean }>()
const emit = defineEmits<{ installing: [name: StemProviderName, cancelled?: boolean] }>()
const enabled = defineModel<boolean>('enabled', { required: true })
const provider = defineModel<StemGpuPreference>('provider', { required: true })
const transport = useTransportStore()

const recommendationClass = 'shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-200'
const adapters = computed(() => {
  const name = status.value?.preferredAdapterName?.toLowerCase()
  return props.gpu.names.map(adapter => ({
    name: adapter,
    recommended: props.gpu.names.length > 1 && adapter.toLowerCase() === name
  })).sort((a, b) => Number(b.recommended) - Number(a.recommended))
})
const preferred = computed(() => automaticProvider(status.value))
const providerError = computed(() => status.value?.error ?? status.value?.webGpuError)
const providers = computed(() => [...(status.value?.providers ?? [])].sort((a, b) =>
  Number(b === preferred.value) - Number(a === preferred.value)
))
const available = computed(() => providers.value.filter(row => !row.installed))
const automaticHint = computed(() => {
  if (status.value?.error) return ''
  if (preferred.value?.installed) return `Prefers ${labels[preferred.value.name]}`
  if (preferred.value) return `Uses DirectML until you install ${labels[preferred.value.name]}`
  return status.value?.preferredProvider
    ? `Uses DirectML · ${labels[status.value.preferredProvider]} unavailable`
    : 'Uses DirectML'
})
const choices = computed(() => [
  { name: 'auto', hint: automaticHint.value },
  ...providers.value.filter(row => row.installed).map(row => ({
    name: row.name,
    hint: `Windows ML · Installed${row.version ? ` · ${row.version}` : ''}`
  })),
  {
    name: 'directml',
    hint: preferred.value ? `Built in · Usually slower than ${labels[preferred.value.name]}` : 'Built in'
  }
] as const)

function disconnected(): void {
  status.value = { providers: [], error: 'Could not reach the audio engine.' }
}

function check(): void {
  if (!transport.connected || !status.value?.providers.some(row => row.download === 'installing')) status.value = undefined
  if (transport.connected && props.gpu.available && !send('STEM_PROVIDER_QUERY')) disconnected()
}

function install(name: StemProviderName): void {
  if (!enabled.value || props.busy ||
    !available.value.some(row => row.name === name && row.download !== 'installing')) return
  if (!send('STEM_PROVIDER_INSTALL', { name })) return disconnected()
  emit('installing', name)
}

function cancel(name: StemProviderName): void {
  emit('installing', name, true)
  if (!send('STEM_PROVIDER_CANCEL', { name })) disconnected()
}

watch([() => transport.connected, () => props.gpu.available], check, { immediate: true })
</script>

<template>
  <div>
    <h2 class="mb-2 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
      Hardware acceleration
    </h2>
    <label
      class="flex items-start gap-3"
      :class="gpu.available || enabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'"
    >
      <input
        v-model="enabled"
        type="checkbox"
        :disabled="!gpu.available && !enabled"
        class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500 disabled:cursor-not-allowed"
      >
      <span class="font-medium text-zinc-200">Use GPU acceleration for stem separation</span>
    </label>
    <div
      v-if="gpu.available && gpu.names.length"
      class="mt-2 ml-7 flex items-baseline gap-1 text-xs text-zinc-300"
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
    <p
      v-else-if="!gpu.available"
      class="mt-2 ml-7 text-xs text-zinc-400"
    >
      No compatible GPU was detected.
    </p>
    <fieldset
      v-if="gpu.available"
      class="mt-3 min-w-0 space-y-2 text-xs text-zinc-400"
    >
      <legend class="mb-1 font-medium text-zinc-200">
        GPU provider
      </legend>
      <p v-if="!transport.connected">
        Waiting for the audio engine…
      </p>
      <p
        v-else-if="!status"
        role="status"
        class="flex items-center gap-2"
      >
        <BusySpinner /> Checking for Windows ML providers…
      </p>
      <template v-else>
        <div
          v-if="available.length"
          class="space-y-2"
        >
          <div
            v-for="row in available"
            :key="row.name"
            class="flex items-center gap-2"
          >
            <span class="min-w-0 flex-1">
              <span class="font-medium text-zinc-200">{{ labels[row.name] }}</span>
              <span class="ml-2 text-[11px]">Windows ML</span>
              <span
                v-if="row.name === preferred?.name"
                class="ml-2"
                :class="recommendationClass"
              >Recommended</span>
            </span>
            <template v-if="row.download === 'installing'">
              <span
                role="status"
                class="flex items-center gap-2"
              ><BusySpinner /> Installing…</span>
              <button
                type="button"
                class="dialog-btn-cancel py-1 text-[11px] outline-none focus:border-sky-500"
                :aria-label="`Cancel Download for ${labels[row.name]}`"
                @click="cancel(row.name)"
              >
                Cancel Download
              </button>
            </template>
            <template v-else>
              <span
                v-if="row.download === 'failed'"
                role="alert"
                class="text-red-400"
              >Install failed. Try again.</span>
              <button
                type="button"
                :aria-label="`Install ${labels[row.name]}`"
                :disabled="!enabled || busy"
                class="dialog-btn-primary shrink-0 py-1 text-[11px] outline-none focus:border-sky-400"
                @click="install(row.name)"
              >
                Install
              </button>
            </template>
          </div>
        </div>
        <div
          class="radio-group"
          :class="{ 'opacity-50': !enabled }"
        >
          <label
            v-for="choice in choices"
            :key="choice.name"
          >
            <input
              v-model="provider"
              type="radio"
              name="stem-gpu-provider"
              :disabled="!enabled"
              :value="choice.name"
              :aria-label="labels[choice.name]"
            >
            <span class="shrink-0 font-medium text-zinc-200">{{ labels[choice.name] }}</span>
            <span
              v-if="choice.name === preferred?.name"
              :class="recommendationClass"
            >Recommended</span>
            <span class="ml-auto text-right text-[11px]">{{ choice.hint }}</span>
          </label>
        </div>
        <div
          v-if="providerError"
          role="alert"
          class="flex items-center gap-2"
        >
          <span class="text-red-400">{{ providerError }}</span>
          <button
            type="button"
            class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px] outline-none focus:border-sky-500"
            :disabled="!enabled"
            @click="check"
          >
            Check Again
          </button>
        </div>
        <div
          v-if="enabled && provider !== 'directml' && provider !== WEBGPU_PROVIDER && !installingProvider && preparationMessage"
          class="flex items-center gap-2 text-[11px] text-zinc-400"
          role="status"
        >
          <template v-if="preparingModels">
            <BusySpinner />
            {{ preparationMessage }}
            <button
              type="button"
              class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px]"
              @click="cancelStemPreparation"
            >
              Cancel Preparation
            </button>
          </template>
          <template v-else>
            {{ preparationMessage }}
            <button
              type="button"
              class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px]"
              @click="prepareStemModels"
            >
              Try Again
            </button>
          </template>
        </div>
      </template>
    </fieldset>
  </div>
</template>
