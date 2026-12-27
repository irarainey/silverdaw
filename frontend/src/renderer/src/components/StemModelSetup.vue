<script setup lang="ts">
import BusySpinner from '@/components/BusySpinner.vue'
import {
  AMD_SETUP_DESCRIPTION, cancelStemPreparation, compilingModels, needsStemSetup,
  canRetryCheck, preparationMessage, preparingModels, prepareStemModels
} from '@/lib/stems/stemModelPreparation'

defineProps<{ downloading?: boolean; busy?: boolean }>()
defineEmits<{ setup: [] }>()
</script>

<template>
  <div
    v-if="preparationMessage"
    class="space-y-2 text-xs text-zinc-300"
  >
    <p
      role="status"
      class="flex items-center gap-2"
    >
      <BusySpinner v-if="preparingModels" />
      {{ preparationMessage }}
    </p>
    <template v-if="needsStemSetup">
      <p>{{ AMD_SETUP_DESCRIPTION }}</p>
      <button
        type="button"
        class="dialog-btn-primary"
        :disabled="busy"
        @click="$emit('setup')"
      >
        Set Up AMD GPU
      </button>
    </template>
    <button
      v-else-if="compilingModels && !downloading"
      type="button"
      class="dialog-btn-cancel"
      @click="cancelStemPreparation"
    >
      Cancel Setup
    </button>
    <button
      v-else-if="canRetryCheck && !downloading"
      type="button"
      class="dialog-btn-cancel"
      @click="prepareStemModels"
    >
      Check Again
    </button>
  </div>
</template>
