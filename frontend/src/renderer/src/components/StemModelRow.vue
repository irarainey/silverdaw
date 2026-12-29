<script setup lang="ts">
import { computed, ref } from 'vue'
import type { StemModelKind, StemModelState } from '@shared/types'
import { formatModelSize, MODEL_LABELS } from '@/lib/stems/stemModelSources'
import DestructiveConfirmation from './DestructiveConfirmation.vue'

const props = defineProps<{ kind: StemModelKind; model: StemModelState | null; busy: boolean; cacheBytes?: number }>()
const emit = defineEmits<{ locate: []; remove: []; clearCache: [] }>()
const confirming = ref(false)
const clearingCache = ref(false)

const label = computed(() => MODEL_LABELS[props.kind])
const status = computed(() => {
  const model = props.model
  if (!model) return 'Checking…'
  if (model.installed) return model.located ? 'Located' : 'Installed'
  return model.presentBytes > 0 || model.removableBytes > 0 ? 'Incomplete' : 'Not installed'
})

const removedCache = computed(() => props.model?.located ? 0 : props.cacheBytes ?? 0)

function confirmRemoval(): void {
  confirming.value = false
  if (clearingCache.value) emit('clearCache')
  else emit('remove')
}

function confirm(cacheOnly: boolean): void {
  clearingCache.value = cacheOnly
  confirming.value = true
}
</script>

<template>
  <div
    role="group"
    :aria-label="label"
    class="col-span-full grid grid-cols-subgrid items-center text-[11px]"
  >
    <span class="whitespace-nowrap text-zinc-300">{{ label }}</span>
    <div class="flex flex-wrap items-center gap-2">
      <span
        class="mr-auto rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
        :class="model?.installed ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-700/40 text-zinc-400'"
      >{{ status }}</span>
      <span
        v-if="model?.removableBytes"
        class="shrink-0 font-mono text-zinc-400"
      >{{ formatModelSize(model.removableBytes) }}</span>
      <button
        v-if="model && model.removableBytes > 0"
        type="button"
        :disabled="busy"
        aria-haspopup="dialog"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="confirm(false)"
      >
        {{ model.located ? 'Remove Download…' : 'Remove…' }}
      </button>
      <button
        type="button"
        :disabled="busy"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="emit('locate')"
      >
        Locate…
      </button>
    </div>
    <div
      v-if="cacheBytes"
      class="col-span-full mt-1 flex items-center gap-2 pl-3 text-zinc-400"
    >
      <span class="mr-auto">AMD cache</span>
      <span class="font-mono">{{ formatModelSize(cacheBytes) }}</span>
      <button
        type="button"
        :disabled="busy"
        aria-haspopup="dialog"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="confirm(true)"
      >
        Clear AMD Cache…
      </button>
    </div>
    <DestructiveConfirmation
      v-if="model || cacheBytes"
      v-model="confirming"
      :title="clearingCache ? 'Clear AMD Cache' : 'Remove Separation Model'"
      :action="clearingCache ? 'Clear Cache' : 'Remove'"
      :disabled="busy"
      @confirm="confirmRemoval"
    >
      <template v-if="clearingCache">
        <p>Clear the AMD cache for the {{ label.toLowerCase() }} and free up {{ formatModelSize(cacheBytes ?? 0) }}?</p>
        <p>The model and existing stems won't change.</p>
      </template>
      <template v-else-if="model">
        <p>
          Remove the {{ label.toLowerCase() }}{{ model.located ? ' download' : '' }}{{ removedCache ? ' and its AMD cache' : '' }}
          now and free up {{ formatModelSize(model.removableBytes + removedCache) }}?
        </p>
        <p v-if="model.located">
          Your located copy and existing stems won't change.
        </p>
        <p v-else>
          Existing stems won't change. You can download the model again when you need it.
        </p>
      </template>
    </DestructiveConfirmation>
  </div>
</template>
