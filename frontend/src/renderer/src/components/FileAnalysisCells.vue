<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { analysisRows, fileAnalysisQueue, loadAnalysisRow } from '@/lib/library/fileAnalysis'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import BusySpinner from './BusySpinner.vue'

const props = defineProps<{ path: string; epoch: number }>()
const browser = useFileBrowserStore()
const cells = ref<HTMLElement | null>(null)
const visible = ref(false)
const row = computed(() => analysisRows.get(props.path.toLowerCase()))
const bpm = computed(() => row.value?.bpm ? row.value.bpm.toFixed(2) : 'Unknown')
let observer: IntersectionObserver | undefined

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => { visible.value = !!entry?.isIntersecting })
  if (cells.value) observer.observe(cells.value)
})
onBeforeUnmount(() => observer?.disconnect())
watch([visible, () => props.path, () => props.epoch, () => browser.needsAnalysisFilter], () => {
  // A musical filter already reads every indexed file, including off-screen rows.
  if (visible.value && !browser.needsAnalysisFilter) void loadAnalysisRow(props.path)
})
</script>

<template>
  <span
    ref="cells"
    class="file-analysis text-zinc-400"
  >
    <template v-if="row?.state === 'done'">
      <span
        class="truncate font-mono"
        :aria-label="`Key: ${row.key ?? 'Unknown'}`"
      >{{ row.key ?? 'Unknown' }}</span>
      <span
        class="truncate text-right font-mono tabular-nums"
        :aria-label="`BPM: ${bpm}`"
        :aria-description="row.variableTempo ? 'Tempo varies across the file. The BPM shown is an average.' : undefined"
      ><span
        v-if="row.variableTempo"
        class="text-amber-300"
      >~</span>{{ bpm }}</span>
    </template>
    <button
      v-else-if="row?.state === 'failed'"
      type="button"
      class="col-span-2 rounded border border-transparent text-amber-300 outline-none hover:text-amber-200 focus:border-sky-500"
      :title="row.error ?? 'Analysis failed. Try again.'"
      @click.stop="fileAnalysisQueue.enqueue([props.path])"
      @dblclick.stop
    >Retry Analysis</button>
    <span
      v-else-if="row?.state === 'running' || row?.state === 'queued'"
      class="col-span-2 flex items-center gap-2"
    ><BusySpinner /> {{ row.state === 'queued' ? 'Queued' : 'Analysing…' }}</span>
  </span>
</template>
