<script setup lang="ts">
// The backend (audio engine) connection is intentionally NOT shown here:
// the front/back split is an implementation detail the user shouldn't have
// to reason about. Engine availability is handled invisibly by automatic
// recovery, and only surfaces as a friendly overlay when action is needed.

import { computed } from 'vue'
import BusySpinner from '@/components/BusySpinner.vue'
import { compilingModels } from '@/lib/stems/stemModelPreparation'
import { useProjectStore } from '@/stores/projectStore'
import { useUiStore } from '@/stores/uiStore'
import { SNAP_GRIDS, SNAP_GRID_LABELS, toSnapGrid } from '@shared/snapGrid'
import { useTimelineZoomEditor } from '@/lib/timeline/useTimelineZoomEditor'
import {
  DEFAULT_PX_PER_SECOND,
  MAX_PX_PER_SECOND,
  MIN_PX_PER_SECOND
} from '@/lib/timeline/constants'

const project = useProjectStore()
const ui = useUiStore()

// A dense native select fits the 24px-tall status bar better than a radio group.
//
// The select is driven by :value/@change rather than v-model so it can hand
// focus straight back to the timeline. A select keeps focus after a choice is
// made, and a focused select swallows the global shortcuts, so leaving it
// focused would silently break the keyboard until the user clicked away.
function onSnapGridChange(e: Event): void {
  const el = e.target as HTMLSelectElement
  ui.setSnapGrid(toSnapGrid(el.value))
  el.blur()
}

// Timeline zoom expressed as a percentage of the default (100 px/s = 100%).
// Shown to the nearest whole percent; tooltip carries the raw px/sec. Sub-1%
// zooms (Ctrl+F fitting a long project to the window) keep one decimal so the
// readout doesn't round up to a misleading 0%.
const { zoomPercent, editing, draftPercent, inputEl, beginEdit, commitEdit, cancelEdit } =
  useTimelineZoomEditor()
const displayZoomPercent = computed(() => {
  const percent = zoomPercent.value
  return percent >= 1 ? Math.round(percent) : Math.round(percent * 10) / 10
})
const zoomTooltip = computed(() => `Timeline zoom — ${ui.zoomPxPerSecond.toFixed(1)} px/s (100% = ${DEFAULT_PX_PER_SECOND} px/s)`)

// Disable the step buttons at the geometry-clamped extremes so they don't look
// active when they can't move further.
const canZoomOut = computed(() => ui.zoomPxPerSecond > MIN_PX_PER_SECOND)
const canZoomIn = computed(() => ui.zoomPxPerSecond < MAX_PX_PER_SECOND)

function zoomOut(): void {
  ui.requestTimelineZoom('out')
}

function zoomIn(): void {
  ui.requestTimelineZoom('in')
}

</script>

<template>
  <footer
    class="flex h-6 w-full select-none items-center justify-between border-t border-zinc-800 bg-zinc-900 px-3 text-xs text-zinc-400"
  >
    <div class="flex items-center gap-2">
      <!-- Timeline zoom: magnifying-glass icon, then −/percent/+ controls. -->
      <span
        class="flex items-center gap-1"
        :title="zoomTooltip"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="mr-0.5 h-3.5 w-3.5"
          aria-hidden="true"
        >
          <circle
            cx="11"
            cy="11"
            r="7"
          />
          <path d="M21 21l-4.3-4.3" />
        </svg>
        <button
          type="button"
          data-borderless-button="true"
          class="flex h-4 w-4 items-center justify-center text-zinc-400 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          title="Zoom out"
          :disabled="!canZoomOut"
          @click="zoomOut"
        >
          <span class="text-sm leading-none">−</span>
        </button>
        <input
          v-if="editing"
          ref="inputEl"
          v-model="draftPercent"
          type="text"
          inputmode="decimal"
          class="w-16 rounded border border-zinc-700 bg-zinc-950 px-1 py-px text-right font-mono text-xs tabular-nums text-zinc-100 outline-none focus:border-sky-500"
          @keydown.enter.prevent="commitEdit"
          @keydown.esc.prevent="cancelEdit"
          @blur="commitEdit"
        >
        <span
          v-else
          class="cursor-text font-mono tabular-nums text-zinc-300 hover:text-zinc-100"
          title="Double-click to set the zoom level"
          @dblclick="beginEdit"
        >{{ displayZoomPercent }}%</span>
        <button
          type="button"
          data-borderless-button="true"
          class="flex h-4 w-4 items-center justify-center text-zinc-400 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          title="Zoom in"
          :disabled="!canZoomIn"
          @click="zoomIn"
        >
          <span class="text-sm leading-none">+</span>
        </button>
      </span>

      <!-- Snap grid: drives both the drawn grid density and all timeline snapping.
           A grid glyph replaces a text label to match the zoom control beside it;
           the select keeps an aria-label so the control is still named. -->
      <span
        class="flex items-center gap-1"
        title="Timeline snap grid — the interval clips, markers, the playhead and ranges snap to"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="mr-0.5 h-3.5 w-3.5"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="3"
            width="18"
            height="18"
            rx="2"
          />
          <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
        </svg>
        <select
          id="snap-grid"
          class="app-select app-select-dense"
          :value="ui.snapGrid"
          aria-label="Timeline snap grid"
          @change="onSnapGridChange"
          @keyup.esc="($event.target as HTMLSelectElement).blur()"
        >
          <option
            v-for="grid in SNAP_GRIDS"
            :key="grid"
            :value="grid"
          >
            {{ SNAP_GRID_LABELS[grid] }}
          </option>
        </select>
      </span>
    </div>

    <span
      role="status"
      class="flex items-center gap-4 text-zinc-300"
    >
      <span
        v-if="compilingModels"
        class="flex items-center gap-2"
      >
        <BusySpinner /> Compiling stem models…
      </span>
      <span v-if="project.selectedClipCount > 1">
        <span class="font-mono tabular-nums">{{ project.selectedClipCount }}</span> clips selected
      </span>
    </span>
  </footer>
</template>
