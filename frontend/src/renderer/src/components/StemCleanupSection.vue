<script setup lang="ts">
import type { StemEnhanceStrength } from '@shared/bridge-protocol'

interface StrengthOption {
  readonly value: StemEnhanceStrength
  readonly label: string
  readonly hint: string
}

const props = defineProps<{
  /** Primary checkbox label. */
  checkboxLabel: string
  /** Explanatory copy shown under the checkbox. */
  description: string
  /** Unique radio-group name so multiple sections don't share selection state. */
  radioName: string
  /** Intensity choices revealed when cleanup is enabled. */
  options: ReadonlyArray<StrengthOption>
  enabled: boolean
  strength: StemEnhanceStrength
}>()

const emit = defineEmits<{
  (event: 'update:enabled', value: boolean): void
  (event: 'update:strength', value: StemEnhanceStrength): void
}>()

function onEnabledChange(event: Event): void {
  emit('update:enabled', (event.currentTarget as HTMLInputElement).checked)
}

function onStrengthChange(value: StemEnhanceStrength): void {
  emit('update:strength', value)
}
</script>

<template>
  <div>
    <label class="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        :checked="props.enabled"
        class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        @change="onEnabledChange"
      >
      <span class="w-12 shrink-0 font-medium text-zinc-200">{{ checkboxLabel }}</span>
      <span class="flex-1 text-zinc-500">{{ description }}</span>
    </label>

    <div
      v-if="props.enabled"
      class="mt-2 ml-7 grid grid-cols-3 gap-2"
      role="radiogroup"
      :aria-label="`${checkboxLabel} cleanup strength`"
    >
      <label
        v-for="option in options"
        :key="option.value"
        class="flex cursor-pointer items-center gap-3 rounded-md border border-zinc-800 bg-zinc-950/40 px-3 py-2.5"
      >
        <input
          type="radio"
          :name="radioName"
          :value="option.value"
          :checked="props.strength === option.value"
          class="h-4 w-4 shrink-0 cursor-pointer accent-sky-500"
          @change="onStrengthChange(option.value)"
        >
        <span
          class="font-medium text-zinc-200"
          :title="option.hint"
        >{{ option.label }}</span>
      </label>
    </div>
  </div>
</template>
