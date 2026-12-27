<script setup lang="ts">
import { useId } from 'vue'

const outputPath = defineModel<string>('outputPath', { required: true })
const inputId = useId()

defineProps<Readonly<{
  label?: string
  placeholder?: string
  onBrowseClick: () => void | Promise<void>
}>>()
</script>

<template>
  <section>
    <label
      :for="inputId"
      class="field-label mb-1 block"
    >
      {{ label ?? 'Output file' }}
    </label>
    <div class="flex gap-2">
      <input
        :id="inputId"
        v-model="outputPath"
        :placeholder="placeholder"
        type="text"
        spellcheck="false"
        class="app-input min-w-0 flex-1 font-mono"
      >
      <button
        type="button"
        class="dialog-btn-cancel shrink-0 py-1 outline-none focus:border-sky-500"
        @click="onBrowseClick"
      >
        Browse…
      </button>
    </div>
  </section>
</template>
