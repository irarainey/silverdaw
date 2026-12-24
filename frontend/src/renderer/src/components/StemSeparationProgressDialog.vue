<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import {
  dismissStemClose,
  dismissStemSeparationFailure,
  stemSeparationFailure as failure,
  useStemSeparationState
} from '@/lib/stemSeparationState'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { cancelActiveStemSeparation } from '@/lib/stems/stemSeparationFlow'
import { GPU_PROVIDER_LABELS } from '@/lib/stems/stemProviderStatus'
import {
  PROVIDER_NOTICES,
  stemDurationLabel,
  stemProgressRow,
  stemStageLabel
} from '@/lib/stems/stemStageLabel'
import { useSmoothProgress } from '@/lib/stems/useSmoothProgress'
import { formatTime } from '@/lib/musicTime'
import { log } from '@/lib/log'
import { useAppStore } from '@/stores/appStore'

const state = useStemSeparationState()

const cpuFallbackNotice = computed(() => {
  const notice = state.value?.providerNotice
  return notice === 'initial' || notice === 'cpu-fallback' ? PROVIDER_NOTICES[notice] : undefined
})
const visible = computed(() => state.value !== null || failure.value !== null)
const { displayPercent, elapsedSeconds } = useSmoothProgress(state, useAppStore().loggingEnabled)
const rows = computed(() => {
  const active = state.value
  return active?.stems.map((stem) => stemProgressRow(stem, active)) ?? []
})
const percent = computed(() => Math.min(
  rows.value.every((row) => row.added) ? 100 : 99,
  displayPercent.value
))
// Once finalising (reading + placing stems), the backend job is done, so there
// is nothing left to cancel — the button is disabled for that phase.
const canCancel = computed(() => state.value?.stage !== 'write')
const stageLabel = computed(() => {
  const active = state.value
  if (active?.cancelling) return 'Cancelling…'
  return stemStageLabel(active?.stage, active?.chunks, active?.detail)
})
const sourceName = computed(() => state.value?.target.sourceName ?? '')
const sourceDuration = computed(() => {
  const target = state.value?.target
  return stemDurationLabel(target?.playback?.durationMs ?? target?.libraryDurationMs)
})

const cancelling = computed(() => state.value?.cancelling === true)
const confirmingClose = computed(() => canCancel.value && state.value?.closeRequest?.confirmed === false)
const title = computed(() => {
  if (failure.value) return 'Stem Separation Failed'
  return confirmingClose.value ? 'Cancel Stem Separation and Exit?' : 'Separating Stems'
})
const dialog = ref<HTMLDivElement | null>(null)
const defaultButton = ref<HTMLButtonElement | null>(null)
useFocusTrap(dialog, computed(() => dialog.value !== null && (confirmingClose.value || failure.value !== null)))
watch(defaultButton, (button) => button?.focus(), { flush: 'post' })

function onCancel(): void {
  const jobId = state.value?.jobId
  if (!jobId || cancelling.value) return
  log.info('stems', 'cancel button clicked')
  cancelActiveStemSeparation()
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="dialog"
      class="dialog-backdrop z-1200"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="stem-progress-title"
      :aria-describedby="failure ? 'stem-failure-detail' : undefined"
      @keydown.esc.stop.prevent="failure ? dismissStemSeparationFailure() : dismissStemClose()"
    >
      <div
        tabindex="-1"
        class="dialog-card w-[min(440px,88vw)]"
      >
        <div class="dialog-header">
          <div class="flex items-center justify-between gap-2">
            <h1
              id="stem-progress-title"
              class="dialog-title"
            >
              {{ title }}
            </h1>
            <span
              v-if="!confirmingClose && state?.provider"
              class="shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tracking-wide"
              :class="cpuFallbackNotice ? 'bg-amber-500/15 text-amber-200' : 'bg-zinc-800 text-zinc-300'"
              :title="cpuFallbackNotice"
              role="status"
            >
              <span class="sr-only">{{ cpuFallbackNotice ? 'Switched to ' : 'Separating on ' }}</span>{{ state.provider.toUpperCase() }}
              <template v-if="state.gpuProvider"> · {{ GPU_PROVIDER_LABELS[state.gpuProvider] }}</template>
            </span>
          </div>
          <p
            v-if="!confirmingClose && !failure"
            class="mt-1 flex items-baseline gap-2 text-xs text-zinc-400"
          >
            <span
              class="truncate"
              :title="sourceName"
            >{{ sourceName }}</span>
            <span
              v-if="sourceDuration"
              class="shrink-0 font-mono tabular-nums"
            >({{ sourceDuration }})</span>
          </p>
        </div>

        <div
          v-if="failure"
          id="stem-failure-detail"
          class="dialog-body max-h-[50vh] overflow-auto whitespace-pre-line break-words text-zinc-200"
        >
          {{ failure }}
        </div>
        <div
          v-else-if="confirmingClose"
          class="dialog-body text-zinc-300"
        >
          Exiting will stop stem separation. Stems already added to your project will stay there.
        </div>
        <div
          v-else
          class="dialog-body flex flex-col gap-3"
        >
          <div class="flex items-baseline justify-between gap-3 text-xs text-zinc-300">
            <span
              role="status"
              class="inline-flex items-center gap-1.5 tabular-nums"
            >
              {{ stageLabel }}
              <BusySpinner v-if="!cancelling && (state?.stage === 'prepare' || state?.stage === 'load-model')" />
            </span>
            <span
              class="shrink-0 font-mono tabular-nums"
              role="timer"
              aria-label="Elapsed time"
            >{{ formatTime(elapsedSeconds * 1000) }}</span>
          </div>
          <div
            class="h-2 w-full overflow-hidden rounded bg-zinc-800"
            role="progressbar"
            aria-labelledby="stem-progress-title"
            :aria-valuenow="Math.round(percent)"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full origin-left bg-sky-500 transition-transform duration-150 ease-linear"
              :style="{ transform: `scaleX(${percent / 100})` }"
            />
          </div>
          <ul
            class="space-y-1 text-xs"
            aria-label="Stem status"
            aria-live="polite"
          >
            <li
              v-for="row in rows"
              :key="row.label"
              class="flex items-center gap-3"
            >
              <span class="w-12 text-zinc-200">{{ row.label }}</span>
              <span
                class="font-mono tabular-nums text-zinc-400"
                aria-live="off"
              >{{ row.chunks }}</span>
              <span
                class="ml-auto inline-flex items-center gap-1.5"
                :class="row.added ? 'text-emerald-400' : 'text-zinc-400'"
              >
                {{ row.message }}
                <BusySpinner v-if="row.busy" />
                <span
                  v-if="row.cleanup !== undefined"
                  class="font-mono tabular-nums"
                  aria-live="off"
                >{{ row.cleanup }}%</span>
              </span>
            </li>
          </ul>
        </div>

        <div
          v-if="failure"
          class="dialog-footer"
        >
          <button
            ref="defaultButton"
            type="button"
            class="dialog-btn-primary"
            @click="dismissStemSeparationFailure"
          >
            OK
          </button>
        </div>
        <div
          v-else-if="confirmingClose"
          class="dialog-footer"
        >
          <button
            ref="defaultButton"
            type="button"
            class="dialog-btn-cancel outline-none focus:border-sky-500"
            @click="dismissStemClose"
          >
            Keep Separating
          </button>
          <button
            type="button"
            class="dialog-btn-destructive outline-none focus:border-sky-500"
            @click="cancelActiveStemSeparation(true)"
          >
            Cancel and Exit
          </button>
        </div>
        <div
          v-else
          class="dialog-footer"
        >
          <p
            v-if="state?.providerNotice === 'gpu-retry'"
            class="mr-auto text-xs text-amber-200"
            role="status"
          >
            {{ PROVIDER_NOTICES[state.providerNotice] }}
          </p>
          <button
            type="button"
            class="dialog-btn-cancel inline-flex items-center justify-center gap-2 disabled:cursor-not-allowed"
            :class="
              cancelling
                ? 'border-amber-600 bg-amber-900/40 text-amber-200 hover:bg-amber-900/40'
                : !canCancel
                  ? 'opacity-50'
                  : ''
            "
            :disabled="!canCancel || cancelling"
            @click="onCancel"
          >
            <BusySpinner v-if="cancelling" />
            {{ cancelling ? 'Cancelling…' : 'Cancel' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
