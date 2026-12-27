<script setup lang="ts">
import { watch } from 'vue'
import { useFileTagStore } from '@/stores/fileTagStore'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'

const tags = useFileTagStore()
const browser = useFileBrowserStore()
watch([() => Object.keys(browser.indexing).length ? null : browser.indexedFiles, () => tags.retry],
  ([files], _, onCleanup) => {
    if (!files) {
      tags.choices.clear()
      return
    }
    let cancelled = false
    onCleanup(() => { cancelled = true })
    void tags.load(files, () => cancelled)
  }, { immediate: true })
const buttonClass = 'rounded border border-transparent px-1 text-sky-400 outline-none hover:bg-zinc-800 focus:border-sky-500'
</script>

<template>
  <div
    v-if="tags.failed || tags.incomplete || tags.undoCount !== null || (!tags.dialog && tags.error)"
    class="flex shrink-0 items-center gap-1 border-b border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-300"
    role="status"
  >
    <template v-if="tags.failed || tags.incomplete">
      <span class="text-amber-300">Could not load {{ tags.incomplete ? 'some ' : '' }}personal tags.</span>
      <button
        type="button"
        :class="buttonClass"
        @click="tags.retry++"
      >
        Retry
      </button>
    </template>
    <span
      v-if="!tags.dialog && tags.error"
      class="text-amber-300"
    >{{ tags.error }}</span>
    <template v-if="tags.undoCount !== null">
      Tags updated on {{ tags.undoCount }} {{ tags.undoCount === 1 ? 'file' : 'files' }} ·
      <button
        type="button"
        :class="buttonClass"
        :disabled="tags.saving"
        @click="tags.undo(browser)"
      >
        Undo
      </button>
    </template>
  </div>
</template>
