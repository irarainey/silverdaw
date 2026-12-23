<script setup lang="ts">
import { computed, ref } from 'vue'
import type { StemModelKind, StemModelState } from '@shared/types'
import { formatModelSize, MODEL_LABELS } from '@/lib/stems/stemModelSources'
import DestructiveConfirmation from './DestructiveConfirmation.vue'

const props = defineProps<{ kind: StemModelKind; model: StemModelState | null; busy: boolean }>()
const emit = defineEmits<{ locate: []; remove: [] }>()
const confirming = ref(false)

const label = computed(() => MODEL_LABELS[props.kind])
const status = computed(() => {
  const model = props.model
  if (!model) return 'Checking…'
  if (model.installed) return model.located ? 'Located' : 'Installed'
  return model.presentBytes > 0 || model.removableBytes > 0 ? 'Incomplete' : 'Not installed'
})

function confirmRemoval(): void {
  confirming.value = false
  emit('remove')
}
</script>

<template>
  <div
    role="group"
    :aria-label="label"
    class="text-[11px]"
  >
    <div class="flex items-center gap-2">
      <span class="w-32 shrink-0 text-zinc-300">{{ label }}</span>
      <span
        class="mr-auto rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
        :class="model?.installed ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-700/40 text-zinc-400'"
      >{{ status }}</span>
      <button
        v-if="model && model.removableBytes > 0"
        type="button"
        :disabled="busy"
        aria-haspopup="dialog"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="confirming = true"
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
    <DestructiveConfirmation
      v-if="model"
      v-model="confirming"
      title="Remove Separation Model"
      action="Remove"
      :disabled="busy"
      @confirm="confirmRemoval"
    >
      <p>Remove the {{ label.toLowerCase() }}{{ model.located ? ' download' : '' }} now and free up {{ formatModelSize(model.removableBytes) }}?</p>
      <p v-if="model.located">
        Your located copy and existing stems won't change.
      </p>
      <p v-else>
        Existing stems won't change. You can download the model again when you need it.
      </p>
    </DestructiveConfirmation>
  </div>
</template>
