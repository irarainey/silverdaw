<script setup lang="ts">
import type { StemEnhanceStrength } from '@shared/bridge-protocol'

const STRENGTH_OPTIONS = [
  { value: 'light', label: 'Light', hint: 'Gentlest cleanup' },
  { value: 'medium', label: 'Medium', hint: 'Balanced cleanup' },
  { value: 'strong', label: 'Strong', hint: 'Strongest cleanup' }
] as const

const props = defineProps<{
  checkboxLabel: string
  description: string
  radioName: string
  strengthLabel?: string
  disabled?: boolean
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
  <div class="radio-group">
    <label :class="{ 'cursor-not-allowed hover:bg-transparent': disabled }">
      <input
        type="checkbox"
        :aria-label="checkboxLabel"
        :aria-describedby="`${radioName}-description`"
        :checked="props.enabled"
        :disabled="disabled"
        class="h-4 w-4 shrink-0 cursor-pointer accent-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        @change="onEnabledChange"
      >
      <span
        class="min-w-12 font-medium text-zinc-200"
        :class="{ 'opacity-50': disabled }"
      >{{ checkboxLabel }}</span>
      <span
        :id="`${radioName}-description`"
        class="flex-1 text-zinc-400"
      >{{ description }}</span>
    </label>

    <div
      v-if="props.enabled && !disabled"
      class="radio-group-inline"
      role="radiogroup"
      :aria-label="strengthLabel ?? `${checkboxLabel} cleanup strength`"
    >
      <label
        v-for="option in STRENGTH_OPTIONS"
        :key="option.value"
      >
        <input
          type="radio"
          :name="radioName"
          :value="option.value"
          :checked="props.strength === option.value"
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
