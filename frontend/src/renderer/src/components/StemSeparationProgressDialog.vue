<script setup lang="ts">
// Modal progress dialog shown while a stem separation runs. Driven by the
// singleton `stemSeparationState` ref: mounts on the first STEM_PROGRESS and
// dismisses when a terminal envelope (READY/FAILED/cancel) clears the state.
// Modal with backdrop so the timeline can't be edited mid-separation.

import { computed, ref, watch } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { dismissStemClose, useStemSeparationState } from '@/lib/stemSeparationState'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { cancelActiveStemSeparation } from '@/lib/stems/stemSeparationFlow'
import { stemStageLabel } from '@/lib/stems/stemStageLabel'
import { useSmoothProgress } from '@/lib/stems/useSmoothProgress'
import { log } from '@/lib/log'

const state = useStemSeparationState()

const visible = computed(() => state.value !== null)
// The backend delivers progress in bursts (websocket flushes stall during sustained inference),
// so drive the bar through a smoothing layer that keeps it moving and snaps to each real value.
const { displayPercent } = useSmoothProgress({
  target: () => state.value?.percent ?? 0,
  active: () => state.value !== null,
  done: () => state.value?.stage === 'write'
})
const percent = computed(() => Math.round(displayPercent.value))
// Once finalising (reading + placing stems), the backend job is done, so there
// is nothing left to cancel — the button is disabled for that phase.
const canCancel = computed(() => state.value?.stage !== 'write')
const stageLabel = computed(() => stemStageLabel(state.value?.stage, state.value?.detail))
const sourceName = computed(() => state.value?.target.sourceName ?? '')

const cancelling = computed(() => state.value?.cancelling === true)
const confirmingClose = computed(() => canCancel.value && state.value?.closeRequest?.confirmed === false)
const dialog = ref<HTMLDivElement | null>(null)
const keepOpen = ref<HTMLButtonElement | null>(null)
useFocusTrap(dialog, confirmingClose)
watch(keepOpen, (button) => button?.focus(), { flush: 'post' })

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
      @keydown.esc.stop.prevent="dismissStemClose"
    >
      <div
        tabindex="-1"
        class="dialog-card w-[min(440px,88vw)]"
      >
        <div class="dialog-header">
          <h1
            id="stem-progress-title"
            class="dialog-title"
          >
            {{ confirmingClose ? 'Cancel Stem Separation and Exit?' : 'Separating Stems' }}
          </h1>
        </div>

        <div
          v-if="confirmingClose"
          class="dialog-body text-zinc-300"
        >
          Exiting will stop stem separation. Stems already added to your project will stay there.
        </div>
        <div
          v-else
          class="dialog-body flex flex-col gap-3"
        >
          <div class="flex items-baseline justify-between gap-3">
            <span class="text-zinc-300">{{ stageLabel }}</span>
            <span class="font-mono text-xs tabular-nums text-zinc-400">{{ percent }}%</span>
          </div>
          <div
            class="h-2 w-full overflow-hidden rounded bg-zinc-800"
            role="progressbar"
            :aria-valuenow="percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="h-full bg-sky-500 transition-[width] duration-150 ease-out"
              :style="{ width: `${percent}%` }"
            />
          </div>
          <div
            class="truncate font-mono text-[10px] text-zinc-500"
            :title="sourceName"
          >
            {{ sourceName }}
          </div>
        </div>

        <div
          v-if="confirmingClose"
          class="dialog-footer"
        >
          <button
            ref="keepOpen"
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
