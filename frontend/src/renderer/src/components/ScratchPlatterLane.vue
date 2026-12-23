<script setup lang="ts">
import { computed } from 'vue'
import type { ScratchPattern } from '@shared/bridge-protocol'
import type { ScratchNotationEditor } from '@/lib/scratch/useScratchNotationEditor'
import type { NotationPointerInteraction } from '@/lib/scratch/scratchNotationPointer'
import { classifyPlatterLane } from '@/lib/scratch/scratchPatternEditing'
import { formatUsTime } from '@/lib/scratch/scratchControlHelpers'

const props = defineProps<{
  platter: ScratchPattern['platter']
  svgWidth: number
  laneHeight: number
  editor: ScratchNotationEditor
  pointerInteraction: NotationPointerInteraction
  toX(timeUs: number): number
  toY(turns: number): number
}>()

const POINT_RADIUS = 5

const segments = computed(() => classifyPlatterLane(props.platter))

function segmentColor(kind: string): string {
  if (kind === 'forward') return 'var(--color-sky-400)'
  if (kind === 'reverse') return 'var(--color-amber-400)'
  return 'var(--color-zinc-400)'
}
</script>

<template>
  <g>
    <!-- Platter lane background -->
    <rect
      x="0"
      y="0"
      :width="svgWidth"
      :height="laneHeight"
      fill="transparent"
      @dblclick="pointerInteraction.handleDoubleClick('platter', $event)"
    />

    <!-- Platter segment coloured lines -->
    <line
      v-for="(seg, segIdx) in segments"
      :key="`seg-${segIdx}`"
      :x1="toX(seg.startTimeUs)"
      :y1="toY(platter[seg.startIndex]!.turns)"
      :x2="toX(seg.endTimeUs)"
      :y2="toY(platter[seg.endIndex]!.turns)"
      :stroke="segmentColor(seg.kind)"
      stroke-width="2"
      pointer-events="none"
      stroke-linecap="round"
    />

    <!-- Platter keyframe points -->
    <circle
      v-for="(kf, i) in platter"
      :key="`p-${i}`"
      :cx="toX(kf.timeUs)"
      :cy="toY(kf.turns)"
      :r="POINT_RADIUS"
      fill="var(--color-zinc-200)"
      stroke="var(--color-zinc-500)"
      stroke-width="1.5"
      class="cursor-pointer outline-none"
      role="button"
      :aria-pressed="editor.selection.value?.lane === 'platter' && editor.selection.value.index === i"
      :aria-label="`Platter point ${i + 1}: ${formatUsTime(kf.timeUs)}, ${kf.turns.toFixed(3)} turns${kf.touched ? ', touched' : ''}`"
      :tabindex="0"
      @pointerdown="pointerInteraction.handlePointDown('platter', i, $event)"
      @contextmenu="pointerInteraction.handlePointContextMenu('platter', i, $event)"
      @focus="editor.selectKeyframe('platter', i)"
    />
  </g>
</template>
