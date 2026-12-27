<script setup lang="ts">
import type { StemModelState } from '@shared/types'
import { formatModelSize } from '@/lib/stems/stemModelSources'

defineProps<{ model: StemModelState }>()
</script>

<template>
  <div
    v-if="model.installed && model.upgradeBytes"
    class="space-y-1 rounded bg-sky-500/15 p-3 text-xs text-zinc-200"
    aria-live="polite"
  >
    <p>A smaller drums and bass model is available.</p>
    <p class="text-[11px] text-zinc-300">
      <template v-if="model.located">
        Switching models leaves your located file untouched.
      </template>
      <template v-else>
        Silverdaw replaces your {{ formatModelSize(model.totalBytes) }} download only after checking the new file.
      </template>
    </p>
    <slot :size="formatModelSize(model.upgradeBytes)" />
  </div>
</template>
