<script setup lang="ts">
import { ref } from 'vue'

defineProps<Readonly<{
  inputId: string
  stepLabel: string
  min: number
  max: number
  step: number
  invalid: boolean
  describedBy?: string
}>>()

const text = defineModel<string>({ required: true })
const input = ref<HTMLInputElement | null>(null)

// Native v-model coerces number inputs, but export drafts must stay editable text.
function readInput(): void {
  if (input.value) text.value = input.value.value
}

function stepInput(delta: number): void {
  input.value?.stepUp(delta)
  readInput()
}
</script>

<template>
  <div
    class="flex items-center rounded border bg-zinc-950 pr-1 focus-within:border-sky-500"
    :class="invalid ? 'border-red-600' : 'border-zinc-700'"
  >
    <input
      :id="inputId"
      ref="input"
      :value="text"
      type="number"
      :min="min"
      :max="max"
      :step="step"
      :aria-invalid="invalid"
      :aria-describedby="describedBy"
      class="no-spinner h-6 min-w-0 flex-1 bg-transparent px-2 py-0 text-right font-mono text-xs leading-6 tabular-nums text-zinc-100 outline-none"
      @input="readInput"
    >
    <div class="flex flex-col">
      <button
        v-for="delta in [1, -1]"
        :key="delta"
        type="button"
        tabindex="-1"
        data-borderless-button="true"
        :aria-label="`${delta > 0 ? 'Increase' : 'Decrease'} ${stepLabel}`"
        class="flex h-3 w-4 items-center justify-center text-zinc-500 outline-none hover:text-zinc-100"
        @mousedown.prevent
        @click="stepInput(delta)"
      >
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          class="h-3 w-4"
          :class="{ 'rotate-180': delta < 0 }"
          aria-hidden="true"
        >
          <path d="M5 15l7-7 7 7z" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.no-spinner {
  appearance: textfield;
}
.no-spinner::-webkit-inner-spin-button,
.no-spinner::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
</style>
