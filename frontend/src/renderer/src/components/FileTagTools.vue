<script setup lang="ts">
import { computed } from 'vue'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { useFileTagStore } from '@/stores/fileTagStore'
import { distinctFiles } from '@/lib/library/fileTagEditing'
import FileTagDialog from './FileTagDialog.vue'

const browser = useFileBrowserStore()
const tags = useFileTagStore()
const selection = computed(() => !browser.selection.size ? [] : distinctFiles(browser.rows
  .filter(row => row.kind === 'file' && browser.selection.has(row.path)).map(row => row.path)))
const tools = [
  { mode: 'edit', label: 'Edit Tags…', icon: 'M3 3h9l9 9-9 9-9-9z M8 8h.1' },
  { mode: 'manage', label: 'Manage Tags…', icon: 'M3 6h18M3 12h18M3 18h18M8 4v4M16 10v4M10 16v4' }
] as const
</script>

<template>
  <button
    v-for="tool in tools"
    :key="tool.mode"
    type="button"
    class="flex size-7 shrink-0 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-300 outline-none hover:bg-zinc-700 focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
    :aria-label="tool.label"
    :title="tool.label"
    :disabled="tool.mode === 'edit' && !selection.length"
    @click="tags.open(tool.mode, tool.mode === 'manage' ? [] : selection)"
  >
    <svg
      viewBox="0 0 24 24"
      class="size-4"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path :d="tool.icon" />
    </svg>
  </button>
  <FileTagDialog
    v-if="tags.dialog"
    :dialog="tags.dialog"
  />
</template>
