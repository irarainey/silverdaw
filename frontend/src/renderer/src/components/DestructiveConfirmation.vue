<script setup lang="ts">
import { nextTick, ref, useId, watch } from 'vue'
import { useFocusTrap } from '@/lib/useFocusTrap'
import BusySpinner from './BusySpinner.vue'

const props = defineProps<{ title: string; action: string; disabled?: boolean; busy?: boolean }>()
const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ confirm: [] }>()
const id = useId()
const dialog = ref<HTMLDivElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
useFocusTrap(dialog, open)
watch(open, async (visible) => {
  if (!visible) return
  await nextTick()
  cancelButton.value?.focus()
})
watch(() => props.busy, (busy) => {
  if (busy) dialog.value?.focus()
})

function cancel(): void {
  if (!props.busy) open.value = false
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="dialog"
      class="dialog-backdrop z-1200 outline-none"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="`${id}-title`"
      :aria-describedby="`${id}-description`"
      :aria-busy="busy"
      tabindex="-1"
      @keydown.esc.stop.prevent="cancel"
    >
      <div class="dialog-card w-[min(420px,90vw)]">
        <div class="dialog-header">
          <h2
            :id="`${id}-title`"
            class="dialog-title"
          >
            {{ title }}
          </h2>
        </div>
        <div
          :id="`${id}-description`"
          class="dialog-body space-y-2 text-zinc-300"
        >
          <slot />
        </div>
        <div class="dialog-footer">
          <button
            ref="cancelButton"
            type="button"
            class="dialog-btn-cancel outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="busy"
            @click="cancel"
          >
            Cancel
          </button>
          <button
            type="button"
            :disabled="disabled || busy"
            class="dialog-btn-destructive inline-flex items-center gap-2 outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
            @click="emit('confirm')"
          >
            <BusySpinner v-if="busy" />
            {{ action }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
