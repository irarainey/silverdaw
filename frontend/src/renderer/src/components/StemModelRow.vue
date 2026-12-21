<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { StemModelKind, StemModelState } from '@shared/types'
import { formatModelSize, MODEL_LABELS } from '@/lib/stems/stemModelSources'

const props = defineProps<{ kind: StemModelKind; model: StemModelState | null; busy: boolean }>()
const emit = defineEmits<{ locate: []; remove: [] }>()
const confirming = defineModel<StemModelKind | null>('confirming', { required: true })
const removeButton = ref<HTMLButtonElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const label = computed(() => MODEL_LABELS[props.kind])
const status = computed(() => {
  const model = props.model
  if (!model) return 'Checking…'
  if (model.installed) return model.located ? 'Located' : 'Installed'
  return model.presentBytes > 0 ? 'Incomplete' : 'Not installed'
})

async function showConfirmation(show: boolean): Promise<void> {
  confirming.value = show ? props.kind : null
  await nextTick()
  const button = show ? cancelButton : removeButton
  button.value?.focus()
}

function confirmRemoval(): void {
  confirming.value = null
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
        v-if="model && !model.located && model.presentBytes > 0"
        ref="removeButton"
        type="button"
        :disabled="busy || !!confirming"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="showConfirmation(true)"
      >
        Remove…
      </button>
      <button
        type="button"
        :disabled="busy || !!confirming"
        class="dialog-btn-cancel px-2 py-1 text-[11px] outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="emit('locate')"
      >
        Locate…
      </button>
    </div>
    <div
      v-if="confirming === kind && model"
      class="mt-2 flex items-center gap-2 rounded bg-zinc-950/40 p-2"
      @keydown.esc.stop.prevent="showConfirmation(false)"
    >
      <p class="mr-auto text-zinc-300">
        Remove the {{ label.toLowerCase() }} now ({{ formatModelSize(model.presentBytes) }})?
        You can download it again. Existing stems won't change.
      </p>
      <button
        ref="cancelButton"
        type="button"
        class="dialog-btn-cancel outline-none focus:border-sky-500"
        @click="showConfirmation(false)"
      >
        Cancel
      </button>
      <button
        type="button"
        :disabled="busy"
        class="dialog-btn-destructive outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        @click="confirmRemoval"
      >
        Remove
      </button>
    </div>
  </div>
</template>
