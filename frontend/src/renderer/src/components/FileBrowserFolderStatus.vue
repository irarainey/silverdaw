<script setup lang="ts">
import { computed } from 'vue'
import { fileAnalysisQueue } from '@/lib/library/fileAnalysis'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import BusySpinner from './BusySpinner.vue'

const props = defineProps<{ path: string }>()
const browser = useFileBrowserStore()
const indexing = computed(() => browser.indexLabel(props.path))
const progress = computed(() => fileAnalysisQueue.folderProgress(props.path))
const count = computed(() => browser.folderFileCounts[props.path])
const skipped = computed(() => browser.skippedFolders[props.path])
const scanWarning = computed(() => {
  const paths = skipped.value
  if (!paths || paths.includes(props.path)) return 'Unavailable'
  return paths.length === 1 ? '1 folder skipped' : `${paths.length.toLocaleString()} folders skipped`
})
</script>

<template>
  <template v-if="indexing !== null">
    <BusySpinner class="shrink-0 text-sky-400" />
    <span
      class="truncate text-[11px] tabular-nums text-zinc-500"
      role="status"
    >{{ indexing }}</span>
  </template>
  <template v-else-if="browser.unavailable[path] || skipped">
    <span
      class="shrink-0 text-[11px] text-amber-400"
      role="status"
      :title="skipped?.join('\n')"
    >{{ scanWarning }}</span>
    <button
      type="button"
      class="shrink-0 rounded border border-transparent px-1.5 py-0.5 text-[11px] text-zinc-400 outline-none hover:bg-zinc-800 hover:text-zinc-200 focus:border-sky-500"
      title="Scan this folder again"
      @click.stop="void browser.refresh(path)"
    >
      Retry
    </button>
  </template>
  <template v-if="indexing === null && progress?.pending">
    <span class="shrink-0 text-[11px] text-zinc-300">
      Analysing
      <span class="font-mono tabular-nums">{{ progress.completed.toLocaleString() }} of {{ progress.total.toLocaleString() }}</span>
    </span>
    <span
      class="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-zinc-700"
      role="progressbar"
      aria-label="BPM and key analysis"
      aria-valuemin="0"
      :aria-valuenow="progress.completed"
      :aria-valuemax="progress.total"
    >
      <span
        class="block h-full bg-sky-500"
        :style="{ width: `${100 * progress.completed / progress.total}%` }"
      />
    </span>
  </template>
  <span
    v-else-if="indexing === null && count !== undefined"
    class="shrink-0 font-mono text-[11px] tabular-nums text-zinc-400"
  >({{ count.toLocaleString() }})</span>
  <span
    v-if="progress?.failed"
    class="shrink-0 text-[11px] tabular-nums text-amber-300"
    role="status"
  >{{ progress.failed.toLocaleString() }} failed</span>
</template>
