<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useUiStore } from '@/stores/uiStore'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import {
  fileColumnIds, fileColumns, MAX_FILE_COLUMN_WIDTH, type FileColumn
} from '@shared/fileBrowserColumns'
import FileBrowserAuditionBar from './FileBrowserAuditionBar.vue'

defineEmits<{
  (e: 'contextMenu', payload: { event: MouseEvent; path: string }): void
}>()

const browser = useFileBrowserStore()
const ui = useUiStore()
const scroller = ref<HTMLElement | null>(null)
const available = ref(0)
const minimum = fileColumnIds.reduce((sum, id) => sum + fileColumns[id].min, 0)
const shares: Partial<Record<FileColumn, number>> = { name: 0.4, artist: 0.15, album: 0.15, genre: 0.15, tags: 0.15 }

// Work out the automatic widths independently of overrides, so dragging a
// divider never moves the columns to its left.
const columns = computed(() => {
  const spare = Math.max(0, available.value - minimum)
  return fileColumnIds.map(id => {
    const { label, min } = fileColumns[id]
    const auto = min + Math.floor(spare * (shares[id] ?? 0))
    return { id, label, min, width: ui.fileBrowserColumnWidths[id] ?? Math.min(auto, MAX_FILE_COLUMN_WIDTH) }
  })
})
const layout = computed(() => ({
  '--file-columns': browser.roots.length ? columns.value.map(column => `${column.width}px`).join(' ') : '1fr auto',
  width: browser.roots.length ? `${columns.value.reduce((sum, column) => sum + column.width, 0)}px` : '100%'
}))

let observer: ResizeObserver | undefined
onMounted(() => {
  if (!scroller.value) return
  observer = new ResizeObserver(([entry]) => {
    if (entry) available.value = entry.contentRect.width
  })
  observer.observe(scroller.value)
})
onBeforeUnmount(() => observer?.disconnect())

function restoreScroll(): void {
  if (scroller.value) scroller.value.scrollTop = browser.scrollTop
}
defineExpose({ restoreScroll })

let drag: { pointer: number; id: FileColumn; x: number; width: number } | null = null

function startResize(event: PointerEvent, id: FileColumn, width: number): void {
  if (drag || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return
  event.currentTarget.setPointerCapture(event.pointerId)
  drag = { pointer: event.pointerId, id, x: event.clientX, width }
}

function resize(event: PointerEvent): void {
  if (drag?.pointer !== event.pointerId) return
  ui.setFileBrowserColumnWidth(drag.id, drag.width + event.clientX - drag.x)
}

function finishResize(event: PointerEvent): void {
  if (drag?.pointer === event.pointerId) drag = null
}
</script>

<template>
  <div
    ref="scroller"
    class="silverdaw-scroll min-h-0 flex-1 scroll-pt-16 overflow-auto pb-1"
    @scroll.passive="browser.setScrollTop(($event.currentTarget as HTMLElement).scrollTop)"
  >
    <div
      class="min-w-full"
      :style="layout"
    >
      <div class="sticky top-0 z-10 bg-zinc-900">
        <FileBrowserAuditionBar @context-menu="$emit('contextMenu', $event)" />
        <div
          v-if="browser.roots.length"
          class="file-browser-columns mb-1 h-6 select-none border-b border-zinc-800 text-[10px] font-semibold uppercase tracking-wide text-zinc-400"
        >
          <span
            v-for="{ id, label, min, width } in columns"
            :key="id"
            class="relative flex h-full items-center"
            :class="{
              'justify-end': id === 'bpm' || id === 'position' || id === 'length',
              'justify-center': id === 'actions'
            }"
          >
            {{ label }}
            <span
              class="absolute inset-y-0 right-0 flex w-2 touch-none cursor-col-resize items-center justify-center text-zinc-600 outline-none hover:text-sky-400 focus-visible:text-sky-400 active:text-sky-400"
              role="separator"
              tabindex="0"
              aria-orientation="vertical"
              :aria-label="`Resize ${label} column`"
              :aria-valuemin="min"
              :aria-valuemax="MAX_FILE_COLUMN_WIDTH"
              :aria-valuenow="width"
              title="Drag to resize. Double-click to restore automatic width."
              @pointerdown.prevent="startResize($event, id, width)"
              @pointermove="resize"
              @lostpointercapture="finishResize"
              @pointercancel="finishResize"
              @pointerup="finishResize"
              @dblclick="ui.setFileBrowserColumnWidth(id, null)"
              @keydown.left.prevent.stop="ui.setFileBrowserColumnWidth(id, width - 8)"
              @keydown.right.prevent.stop="ui.setFileBrowserColumnWidth(id, width + 8)"
            >
              <span class="h-3.5 w-px bg-current" />
            </span>
          </span>
        </div>
      </div>
      <slot />
    </div>
  </div>
</template>
