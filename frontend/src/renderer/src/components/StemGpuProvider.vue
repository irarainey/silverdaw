<script setup lang="ts">
import { computed, watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { send } from '@/lib/bridgeService'
import { GPU_PROVIDER_LABELS as labels, stemProviderStatus as status } from '@/lib/stems/stemProviderStatus'
import {
  cancelStemPreparation, compilationHint, prepareStemModels, preparingModels, preparationMessage
} from '@/lib/stems/stemModelPreparation'
import { useTransportStore } from '@/stores/transportStore'
import type { StemGpuPreference, StemProviderName } from '@shared/bridge-protocol'
import type { StemGpuStatus } from '@shared/types'

const props = defineProps<{ gpu: StemGpuStatus; busy: boolean }>()
const emit = defineEmits<{ installing: [name?: StemProviderName] }>()
const enabled = defineModel<boolean>('enabled', { required: true })
const provider = defineModel<StemGpuPreference>('provider', { required: true })
const transport = useTransportStore()

const installed = computed(() => status.value?.providers.filter(row => row.installed) ?? [])
const available = computed(() => status.value?.providers.filter(row => !row.installed) ?? [])
const recommended = computed(() => installed.value.length ? undefined : available.value[0])
const preferred = computed(() => installed.value[0] ?? recommended.value)
const automaticHint = computed(() => {
  if (status.value?.error) return ''
  if (installed.value[0]) return `Prefers ${labels[installed.value[0].name]}`
  return recommended.value ? `Uses DirectML until you install ${labels[recommended.value.name]}` : 'Uses DirectML'
})
const choices = computed(() => [
  { name: 'auto', hint: automaticHint.value },
  ...installed.value.map(row => ({
    name: row.name,
    hint: `Windows ML · Installed${row.version ? ` · ${row.version}` : ''}`
  })),
  {
    name: 'directml',
    hint: preferred.value ? `Built in · Usually slower than ${labels[preferred.value.name]}` : 'Built in'
  }
] as const)
const unavailable = computed(() => !choices.value.some(row => row.name === provider.value))

function disconnected(): void {
  status.value = { providers: [], error: 'Could not reach the audio engine.' }
}

function check(): void {
  if (!transport.connected || !status.value?.downloading) status.value = undefined
  if (transport.connected && props.gpu.available && !send('STEM_PROVIDER_QUERY')) disconnected()
}

function install(name: StemProviderName): void {
  const current = status.value
  if (!enabled.value || props.busy || !current || current.downloading ||
    !current.providers.some(row => row.name === name && !row.installed)) return
  if (!send('STEM_PROVIDER_INSTALL', { name })) return disconnected()
  emit('installing', name)
  status.value = { providers: current.providers, downloading: name }
}

function cancel(): void {
  emit('installing')
  if (!send('STEM_PROVIDER_CANCEL')) disconnected()
}

watch([() => transport.connected, () => props.gpu.available], check, { immediate: true })
</script>

<template>
  <div>
    <div class="mb-2 flex items-center justify-between gap-3">
      <h2 class="shrink-0 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
        Hardware acceleration
      </h2>
      <span
        v-if="gpu.available && gpu.name"
        class="truncate text-[11px] text-zinc-400"
        :title="gpu.name"
      >{{ gpu.name }}</span>
    </div>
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
      <span class="flex-1">
        <span class="block font-medium text-zinc-200">Use GPU acceleration for stem separation</span>
        <span class="mt-0.5 block text-zinc-500">
          <template v-if="gpu.available">
            {{ enabled ? 'Turn this off if separation fails or the display resets.' : 'Off uses only the CPU.' }}
          </template>
          <template v-else>No compatible GPU was detected. Turn off acceleration to use the CPU.</template>
        </span>
      </span>
    </label>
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
                v-if="row.name === recommended?.name"
                class="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[11px] font-medium text-sky-200"
              >Recommended</span>
            </span>
            <template v-if="status.downloading === row.name">
              <span
                role="status"
                class="flex items-center gap-2"
              ><BusySpinner /> Installing…</span>
              <button
                type="button"
                class="dialog-btn-cancel py-1 text-[11px] outline-none focus:border-sky-500"
                @click="cancel"
              >
                Cancel Download
              </button>
            </template>
            <button
              v-else
              type="button"
              :aria-label="`Install ${labels[row.name]}`"
              :disabled="!enabled || busy || !!status.downloading"
              class="dialog-btn-primary shrink-0 py-1 text-[11px] outline-none focus:border-sky-400"
              @click="install(row.name)"
            >
              Install
            </button>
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
            <span class="ml-auto truncate text-[11px]">{{ choice.hint }}</span>
          </label>
        </div>
        <div
          v-if="status.error"
          role="alert"
          class="flex items-center gap-2"
        >
          <span class="text-red-400">{{ status.error }}</span>
          <button
            type="button"
            class="dialog-btn-cancel ml-auto shrink-0 py-1 text-[11px] outline-none focus:border-sky-500"
            :disabled="!enabled"
            @click="check"
          >
            Check Again
          </button>
        </div>
        <p
          v-else-if="enabled && unavailable"
          class="text-amber-300"
        >
          {{ labels[provider] }} is unavailable. Install it or choose another provider.
        </p>
        <div
          v-if="enabled && provider !== 'directml' && !status.downloading && preparationMessage"
          class="flex items-center gap-2 text-[11px] text-zinc-400"
          role="status"
        >
          <template v-if="preparingModels">
            <BusySpinner />
            {{ preparationMessage }} Separation will be available when they're ready.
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
        <p
          v-else-if="enabled"
          class="text-[11px] text-zinc-500"
        >
          <template v-if="provider === 'directml'">
            DirectML skips Windows ML. If needed, Silverdaw uses the CPU.
          </template>
          <template v-else-if="provider === 'AMDGPUExecutionProvider' || (provider === 'auto' && preferred?.name === 'AMDGPUExecutionProvider')">
            {{ compilationHint }} You can separate stems once it's finished.
          </template>
          <template v-else-if="available.length">
            Install selects the provider. Save applies your choice. Cancel keeps downloads.
          </template>
          <template v-else-if="installed.length">
            Save applies your choice. Separation starts only when the provider is ready.
          </template>
          <template v-else>
            If DirectML can't run, Silverdaw uses the CPU.
          </template>
        </p>
      </template>
    </fieldset>
  </div>
</template>
