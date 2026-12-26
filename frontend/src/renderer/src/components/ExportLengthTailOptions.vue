<script setup lang="ts">
import { computed, useId } from 'vue'
import { formatTime } from '@/lib/musicTime'
import ExportSelectionCheckbox from './ExportSelectionCheckbox.vue'

type ExportLengthMode = 'trim-to-last-clip' | 'fixed-duration'

const id = useId()
const selectionOnly = defineModel<boolean>('selectionOnly', { required: true })
const lengthMode = defineModel<ExportLengthMode>('lengthMode', { required: true })
const durationText = defineModel<string>('durationText', { required: true })
const tailSecondsText = defineModel<string>('tailSecondsText', { required: true })
const mixdownStartBar = defineModel<number>('mixdownStartBar', { required: true })
const fadeOut = defineModel<boolean>('fadeOut', { required: true })
const fadeOutSecondsText = defineModel<string>('fadeOutSecondsText', { required: true })

const props = defineProps<Readonly<{
  lastClipEndMs: number
  tailValid: boolean
  fadeOutValid: boolean
  maxFadeSeconds: number
  mixdownStartMs: number
}>>()

const inputClass = 'h-6 w-20 rounded border border-zinc-700 bg-zinc-950 px-2 text-right font-mono text-xs tabular-nums text-zinc-100 outline-none focus:border-sky-500 aria-invalid:border-red-600 disabled:cursor-not-allowed disabled:opacity-50'
const tailDisabled = computed(() => selectionOnly.value || fadeOut.value)
const endingError = computed(() => {
  if (!tailDisabled.value && !props.tailValid) return 'Enter a tail between 0 and 60 seconds.'
  if (props.fadeOutValid) return ''
  if (props.maxFadeSeconds <= 0) return 'Choose an export range with audio to fade.'
  const limit = Math.floor(props.maxFadeSeconds * 1000) / 1000 || props.maxFadeSeconds
  return `Enter a fade longer than zero and no more than ${limit} ${limit === 1 ? 'second' : 'seconds'}.`
})
</script>

<template>
  <section class="mb-5 grid items-start gap-3 text-xs sm:grid-cols-2">
    <div
      class="flex items-center gap-2"
      :class="{ 'text-zinc-500': selectionOnly }"
    >
      <label :for="`${id}-start`">Start from bar</label>
      <input
        :id="`${id}-start`"
        v-model.number="mixdownStartBar"
        type="number"
        min="-64"
        max="4096"
        step="1"
        :disabled="selectionOnly"
        :class="inputClass"
        class="no-spinner"
      >
      <span
        v-if="!selectionOnly"
        class="font-mono tabular-nums text-zinc-400"
      >({{ formatTime(mixdownStartMs) }})</span>
    </div>
    <ExportSelectionCheckbox
      v-model="selectionOnly"
      class="min-h-6"
    />

    <fieldset
      :disabled="selectionOnly"
      class="min-w-0 disabled:opacity-50"
    >
      <legend class="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">
        End time
      </legend>
      <div class="radio-group">
        <label class="h-8">
          <input
            v-model="lengthMode"
            type="radio"
            name="mixdown-length"
            value="trim-to-last-clip"
          >
          Trim to end of last clip
          <span class="ml-auto px-2 font-mono tabular-nums text-zinc-400">
            {{ formatTime(lastClipEndMs) }}
          </span>
        </label>
        <div class="radio-row">
          <label>
            <input
              v-model="lengthMode"
              type="radio"
              name="mixdown-length"
              value="fixed-duration"
            >
            Fixed time
          </label>
          <input
            v-model="durationText"
            aria-label="Fixed end time"
            type="text"
            spellcheck="false"
            :disabled="lengthMode !== 'fixed-duration'"
            :class="inputClass"
          >
        </div>
      </div>
    </fieldset>

    <fieldset class="min-w-0">
      <legend class="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">
        Tail or fade
      </legend>
      <div class="radio-group">
        <div class="radio-row">
          <label>
            <input
              v-model="fadeOut"
              type="radio"
              name="mixdown-ending"
              :value="false"
            >
            No fade
          </label>
          <label
            :for="`${id}-tail`"
            :class="tailDisabled ? 'text-zinc-500' : 'text-zinc-400'"
          >Tail</label>
          <input
            :id="`${id}-tail`"
            v-model="tailSecondsText"
            aria-label="Tail (seconds)"
            :aria-describedby="!tailDisabled && !tailValid ? `${id}-ending-error` : undefined"
            :aria-invalid="!tailDisabled && !tailValid"
            :disabled="tailDisabled"
            type="text"
            spellcheck="false"
            inputmode="decimal"
            :class="inputClass"
          >
          <span class="text-zinc-400">seconds</span>
        </div>
        <div class="radio-row">
          <label>
            <input
              v-model="fadeOut"
              type="radio"
              name="mixdown-ending"
              :value="true"
            >
            Fade out
          </label>
          <input
            v-model="fadeOutSecondsText"
            aria-label="Fade duration (seconds)"
            :aria-describedby="!fadeOutValid ? `${id}-ending-error` : undefined"
            :aria-invalid="!fadeOutValid"
            :disabled="!fadeOut"
            type="text"
            inputmode="decimal"
            spellcheck="false"
            :class="inputClass"
          >
          <span class="text-zinc-400">seconds</span>
        </div>
      </div>
      <p
        v-if="endingError"
        :id="`${id}-ending-error`"
        role="alert"
        class="mt-1 text-[11px] text-red-400"
      >
        {{ endingError }}
      </p>
    </fieldset>
  </section>
</template>

<style scoped>
/* Hide native number spinners to match the other Silverdaw numeric inputs. */
.no-spinner::-webkit-outer-spin-button,
.no-spinner::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.no-spinner {
  -moz-appearance: textfield;
  appearance: textfield;
}
</style>
