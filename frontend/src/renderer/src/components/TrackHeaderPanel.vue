<script setup lang="ts">
// Track-header overlay aligned to the PixiJS timeline rows.

import { computed, watch } from 'vue'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { useProjectStore, isTrackSilenced } from '@/stores/projectStore'
import { useUiStore } from '@/stores/uiStore'
import { importAudioIntoTrack } from '@/lib/importAudio'
import {
  formatLinearAsDb,
  linearToTaperPosition,
  MAX_TRACK_DB,
  taperPositionToLinear
} from '@/lib/audio/db'
import { RULER_HEIGHT } from '@/lib/timeline/constants'
import { buildTrackRowLayout } from '@/lib/timeline/trackLayout'
import { makeLaneHeightOf } from '@/lib/automation/laneLayout'
import { sampleBreakpoints } from '@/lib/automation/breakpoints'
import { TRACK_PALETTE, type Track } from '@/stores/projectTypes'
import { useTransportStore } from '@/stores/transportStore'
import type { AutomationParamId } from '@shared/bridge-protocol'
import { useTrackHeaderEditing } from '@/lib/track/useTrackHeaderEditing'
import { useTrackPan } from '@/lib/track/useTrackPan'
import { useTrackResizeDrag } from '@/lib/track/useTrackResizeDrag'
import { useTrackReorderDrag } from '@/lib/track/useTrackReorderDrag'
import TrackMeter from '@/components/TrackMeter.vue'
import TrackAutomationLaneHeaders from '@/components/TrackAutomationLaneHeaders.vue'

withDefaults(defineProps<{ scrollY?: number; onWheel?: (e: WheelEvent) => void }>(), {
  scrollY: 0,
  onWheel: undefined
})
const emit = defineEmits<{ exportTrack: [trackId: string] }>()

const project = useProjectStore()
const midi = useMidiDeviceStore()
const lockedGainTrackId = computed(() =>
  midi.lockedControls.has('trackGain') ? project.selectedTrackId : null
)
const ui = useUiStore()

const headerWidth = computed(() => ui.trackHeaderWidth)

// Mirror the timeline row's selection outline on the header so the border is
// continuous across both: the selected track's own palette colour at 2px,
// matching the PixiJS stroke (`palette.border`, width 2). `drop` suppresses the
// edge that seams into an open automation lane so the outline stays unbroken.
function selectionBorderStyle(
  track: Track,
  drop?: 'top' | 'bottom'
): Record<string, string> | undefined {
  if (project.selectedTrackId !== track.id) return undefined
  const palette = TRACK_PALETTE[track.colorIndex % TRACK_PALETTE.length]!
  const style: Record<string, string> = { borderColor: palette.cssHex, borderWidth: '2px' }
  if (drop === 'bottom' && hasVisibleAutomationLanes(track.id)) style.borderBottomWidth = '0px'
  if (drop === 'top') style.borderTopWidth = '0px'
  return style
}

/** Tapered fader mapping keeps most travel in the audible attenuation range. */
function volumeToSliderPosition(volume: number): number {
  return linearToTaperPosition(volume, MAX_TRACK_DB)
}

/** Inverse of `volumeToSliderPosition`. */
function sliderPositionToVolume(position: number): number {
  return taperPositionToLinear(position, MAX_TRACK_DB)
}

function onImportClick(trackId: string): void {
  // Fire-and-forget; failures are logged inside the helper.
  void importAudioIntoTrack(trackId)
}

// ─── Inline rename + gain editing ───────────────────────────────────────────
const {
  editingTrackId,
  editingValue,
  editingGainTrackId,
  editingGainValue,
  setNameInputEl,
  setGainInputEl,
  startRename,
  commitRename,
  onRenameKeydown,
  volumeDbText,
  startGainEdit,
  commitGainEdit,
  onGainInput,
  onGainKeydown
} = useTrackHeaderEditing()

watch(lockedGainTrackId, id => {
  if (id && editingGainTrackId.value === id) editingGainTrackId.value = null
})

// ─── Pan slider (under the gain fader) ──────────────────────────────────────
const { panDisplay, onPanInput, onPanChange, onPanReset } = useTrackPan()

/** Pan value to show on the header slider/readout: the automation curve at the
 *  playhead when pan is automated (so it follows playback), else the static pan. */
function panValue(track: { pan?: number; automation?: { pan?: { timeMs: number; value: number }[] } }): number {
  const pts = track.automation?.pan
  if (Array.isArray(pts) && pts.length >= 2) return sampleBreakpoints(pts, transport.positionMs)
  return track.pan ?? 0
}

// Cache per-track row layout for template lookups.
const rowLayout = computed(() => buildTrackRowLayout(project.tracks, makeLaneHeightOf()))
const transport = useTransportStore()

function hasAutomation(trackId: string): boolean {
  const map = project.tracks.find((t) => t.id === trackId)?.automation
  if (!map) return false
  return Object.values(map).some((pts) => Array.isArray(pts) && pts.length >= 2)
}

/** True when a specific param already has a drawn curve on this track. */
function paramAutomated(trackId: string, pid: AutomationParamId): boolean {
  const pts = project.tracks.find((t) => t.id === trackId)?.automation?.[pid]
  return Array.isArray(pts) && pts.length >= 2
}

function visibleAutomationLanes(trackId: string) {
  return ui.automationLanes[trackId] ?? []
}

function hasVisibleAutomationLanes(trackId: string): boolean {
  return visibleAutomationLanes(trackId).length > 0
}

function isVisibleAutomationLane(trackId: string, paramId: AutomationParamId): boolean {
  return visibleAutomationLanes(trackId).some((lane) => lane.paramId === paramId)
}

/** Open a param's automation lane from a static control (Option A link). */
function automateParam(trackId: string, pid: AutomationParamId): void {
  project.selectTrack(trackId)
  ui.toggleTrackAutomationLane(trackId, pid)
}

// ─── Resize-handle drag ───────────────────────────────────────────────────
// Visual height of the resize-handle strip (template geometry).
const HANDLE_PX = 5

const { onHandlePointerDown } = useTrackResizeDrag()

// ─── Reorder drag ─────────────────────────────────────────────────────────
const { rowsHostEl, dropIndicatorIndex, reorderingTrackId, dropIndicatorTopPx, onGripPointerDown } =
  useTrackReorderDrag(rowLayout)

function onHeaderClick(track: { id: string }, ev: MouseEvent): void {
  // Ignore clicks on controls so selection never steals their gesture.
  const target = ev.target as HTMLElement | null
  if (
    target?.closest(
      'button, input, select, a, [role="slider"], .track-grip, .track-resize-handle, .track-volume-slider'
    )
  ) {
    return
  }
  project.selectTrack(track.id)
}

/** Solo click: a plain click toggles solo as before. When another track is soloed (so
 *  this button is in its blocked / disabled-look state), a Ctrl/Cmd-click switches the
 *  solo to THIS track — soloing it and unsoloing the other in one step — so you can jump
 *  the solo without unsoloing then re-soloing. A plain click while blocked is a no-op,
 *  preserving the one-solo-at-a-time behaviour. */
function onSoloClick(track: { id: string; soloed: boolean }, ev: MouseEvent): void {
  const blockedByOtherSolo = project.anySoloed && !track.soloed
  if (blockedByOtherSolo) {
    if (ev.ctrlKey || ev.metaKey) project.soloOnly(track.id)
    return
  }
  project.toggleSolo(track.id)
}

/** Toggle this track's FX panel, retargeting or collapsing as needed. */
function onToggleFx(track: { id: string }): void {
  if (isTrackFxShowing(track.id)) {
    project.setFxPanelOpen(false)
    return
  }
  project.selectTrack(track.id)
  project.setFxTab('track')
  project.setFxPanelOpen(true)
  ui.setLibraryPanelCollapsed(false)
}

/** True only when this track's FX rack is visibly open. */
function isTrackFxShowing(trackId: string): boolean {
  return (
    project.fxPanelOpen &&
    project.fxTab === 'track' &&
    project.selectedTrackId === trackId &&
    !ui.libraryPanelCollapsed
  )
}
</script>

<template>
  <!--
      `inset-y-0` makes the container span the full timeline height so the
      track-row contents stay aligned with the PixiJS-drawn rows. The vertical
      divider line that visually separates the column from the waveform area
      is drawn by PixiJS (see `drawHeaderDivider` in TimelineView.vue) so the
      playhead can render *above* it \u2014 an HTML `border-r` here would always
      sit on top of the canvas and cover the playhead at t=0.
    -->
  <div
    class="pointer-events-none absolute inset-y-0 left-0 select-none"
    :style="{ width: headerWidth + 'px' }"
    @wheel="onWheel"
  >
    <!-- Add-track strip aligned with the ruler row. -->
    <button
      type="button"
      data-borderless-button="true"
      class="pointer-events-auto absolute left-0 right-0 top-0 flex items-center justify-center gap-1.5 bg-zinc-900 text-[11px] font-medium uppercase tracking-wide text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
      :style="{ height: RULER_HEIGHT + 'px' }"
      title="Add a new track"
      @click="project.addTrack()"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
        class="h-3.5 w-3.5"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
      Add Track
    </button>

    <!-- Clip rows below the ruler; inner div mirrors Pixi scroll offset. -->
    <div
      ref="rowsHostEl"
      class="absolute left-0 right-0 overflow-hidden"
      :style="{ top: RULER_HEIGHT + 'px', bottom: '0px' }"
    >
      <div :style="{ transform: 'translateY(' + (-scrollY) + 'px)' }">
        <div
          v-for="(track, i) in project.tracks"
          :key="track.id"
          class="pointer-events-auto absolute flex flex-col gap-1.5 rounded border border-zinc-700 px-2 py-1.5 text-xs"
          :class="{
            'opacity-50': isTrackSilenced(track, project.anySoloed),
            'ring-1 ring-inset ring-sky-500/60': track.soloed,
            'opacity-30': reorderingTrackId === track.id,
            'bg-zinc-800/40': project.selectedTrackId === track.id,
            'rounded-b-none border-b-0': hasVisibleAutomationLanes(track.id)
          }"
          :style="[{
            top: ((rowLayout[i]?.top ?? 0) - RULER_HEIGHT) + 'px',
            height: (rowLayout[i]?.clipHeight ?? 0) + 'px',
            width: headerWidth + 'px'
          }, selectionBorderStyle(track, 'bottom')]"
          @click="onHeaderClick(track, $event)"
        >
          <!-- Top row: reorder grip + name. -->
          <div class="flex items-start gap-1">
            <div
              class="track-grip flex h-4 w-3 shrink-0 cursor-grab items-center justify-center text-zinc-500 hover:text-zinc-200 active:cursor-grabbing"
              title="Drag to reorder"
              @pointerdown="onGripPointerDown(track, $event)"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 8 12"
                fill="currentColor"
                aria-hidden="true"
                class="h-3 w-2"
              >
                <circle
                  cx="2"
                  cy="2"
                  r="1"
                />
                <circle
                  cx="6"
                  cy="2"
                  r="1"
                />
                <circle
                  cx="2"
                  cy="6"
                  r="1"
                />
                <circle
                  cx="6"
                  cy="6"
                  r="1"
                />
                <circle
                  cx="2"
                  cy="10"
                  r="1"
                />
                <circle
                  cx="6"
                  cy="10"
                  r="1"
                />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <input
                v-if="editingTrackId === track.id"
                :ref="setNameInputEl"
                v-model="editingValue"
                type="text"
                spellcheck="false"
                aria-label="Track name"
                class="inline-rename w-full text-xs"
                @blur="commitRename(track.id)"
                @keydown="(e) => onRenameKeydown(e, track.id)"
              >
              <div
                v-else
                class="truncate font-medium text-zinc-100"
                :title="track.name + ' \u2014 click to rename'"
                @click="startRename(track.id, track.name)"
              >
                {{ track.name }}
              </div>
            </div>
          </div>

          <!-- Middle: volume slider + matching meter, with pan below. -->
          <div class="mt-2.5 flex flex-col gap-1.5">
            <div class="flex items-center gap-2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3.5 w-3.5 shrink-0 text-zinc-500"
                aria-hidden="true"
              >
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  :value="volumeToSliderPosition(track.volume)"
                  :disabled="lockedGainTrackId === track.id"
                  :title="lockedGainTrackId === track.id ? 'Controlled by MIDI' : 'Volume ' + formatLinearAsDb(track.volume, { unit: true })"
                  class="track-volume h-1 w-full cursor-pointer appearance-none rounded-full bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
                  @input="(e) => project.setTrackVolumeLocal(track.id, sliderPositionToVolume(Number((e.target as HTMLInputElement).value)))"
                  @change="(e) => project.setTrackVolume(track.id, sliderPositionToVolume(Number((e.target as HTMLInputElement).value)))"
                >
                <TrackMeter
                  :track-id="track.id"
                  :width="120"
                  :height="6"
                />
              </div>
              <input
                v-if="editingGainTrackId === track.id"
                :ref="setGainInputEl"
                v-model="editingGainValue"
                type="text"
                inputmode="text"
                spellcheck="false"
                autocomplete="off"
                aria-label="Track volume (dB)"
                class="app-input numeric-field h-auto w-10 shrink-0 px-0.5 py-px text-[10px] leading-none"
                @input="onGainInput"
                @blur="commitGainEdit(track.id)"
                @keydown="(e) => onGainKeydown(e, track.id)"
              >
              <button
                v-else
                type="button"
                data-borderless-button="true"
                :disabled="lockedGainTrackId === track.id"
                class="w-10 shrink-0 cursor-text appearance-none border-0 bg-transparent p-0 text-right font-mono text-[10px] tabular-nums text-zinc-500 outline-none hover:text-zinc-200 focus-visible:text-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
                :title="lockedGainTrackId === track.id ? 'Controlled by MIDI' : `Volume ${formatLinearAsDb(track.volume, { unit: true })} — double-click to type a dB value (e.g. -3, +1.5, -inf)`"
                @dblclick.stop="startGainEdit(track.id, track.volume)"
              >
                {{ volumeDbText(track.volume) }}
              </button>
            </div>

            <!-- Pan: bipolar slider directly under the gain fader. -->
            <div class="flex items-center gap-2">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3.5 w-3.5 shrink-0 text-zinc-500"
                aria-hidden="true"
              >
                <path d="M8 7l-4 5 4 5M16 7l4 5-4 5" />
              </svg>
              <input
                v-slider-detent="0"
                type="range"
                min="-1"
                max="1"
                step="0.01"
                :value="panValue(track)"
                :title="paramAutomated(track.id, 'pan') ? 'Automated over the timeline — edit the lane to change pan' : ('Pan ' + panDisplay(track.pan) + ' — double-click to centre')"
                aria-label="Track pan"
                class="track-pan h-1 min-w-0 flex-1 appearance-none rounded-full bg-zinc-700"
                :class="paramAutomated(track.id, 'pan') ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'"
                :disabled="paramAutomated(track.id, 'pan')"
                @input="(e) => onPanInput(track.id, Number((e.target as HTMLInputElement).value))"
                @change="(e) => onPanChange(track.id, Number((e.target as HTMLInputElement).value))"
                @dblclick.stop="onPanReset(track.id)"
              >
              <span class="w-10 shrink-0 text-right font-mono text-[10px] tabular-nums text-zinc-500">
                {{ panDisplay(panValue(track)) }}
              </span>
              <button
                type="button"
                class="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[8px] font-bold leading-none transition-colors"
                :class="paramAutomated(track.id, 'pan')
                  ? 'border-sky-400 bg-sky-500 text-zinc-950'
                  : isVisibleAutomationLane(track.id, 'pan')
                    ? 'border-sky-500 bg-zinc-800 text-sky-300'
                    : 'border-zinc-600 bg-zinc-800 text-zinc-400 hover:border-sky-500 hover:text-sky-300'"
                :title="isVisibleAutomationLane(track.id, 'pan') ? 'Editing pan automation lane' : 'Automate pan over the timeline'"
                aria-label="Automate pan"
                @click="automateParam(track.id, 'pan')"
              >
                A
              </button>
            </div>
          </div>

          <div class="mt-auto flex items-center gap-1 pt-2.5">
            <button
              type="button"
              class="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-400 transition-colors hover:border-red-500 hover:bg-red-600 hover:text-white"
              title="Remove track"
              @click="project.removeTrack(track.id)"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
                stroke-linecap="round"
                class="h-3.5 w-3.5"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>

            <!-- Import is disabled once the track already has a clip. -->
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-400 transition-colors hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              :title="track.clipIds.length > 0 ? 'Track already has a clip' : 'Import audio file...'"
              :disabled="track.clipIds.length > 0"
              @click="onImportClick(track.id)"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3.5 w-3.5"
              >
                <path d="M9 18V5l12-2v13" />
                <circle
                  cx="6"
                  cy="18"
                  r="3"
                />
                <circle
                  cx="18"
                  cy="16"
                  r="3"
                />
              </svg>
            </button>

            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border text-[11px] font-bold transition-colors disabled:cursor-not-allowed"
              :class="isTrackSilenced(track, project.anySoloed)
                ? 'border-amber-400 bg-amber-500 text-zinc-950 hover:bg-amber-400'
                : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100'
              "
              :title="project.anySoloed && !track.soloed ? 'Muted by solo on another track' : (track.muted ? 'Unmute' : 'Mute')"
              :disabled="project.anySoloed && !track.soloed"
              @click="project.toggleMute(track.id)"
            >
              M
            </button>
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border text-[11px] font-bold transition-colors"
              :class="track.soloed
                ? 'border-sky-400 bg-sky-500 text-zinc-950 hover:bg-sky-400'
                : (project.anySoloed
                  ? 'border-zinc-800 bg-zinc-800 text-zinc-600 hover:border-zinc-600 hover:text-zinc-300'
                  : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100')
              "
              :title="project.anySoloed && !track.soloed ? 'Another track is soloed — Ctrl-click to solo this one instead' : (track.soloed ? 'Unsolo' : 'Solo')"
              @click="onSoloClick(track, $event)"
            >
              S
            </button>
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border text-[11px] font-bold transition-colors"
              :class="isTrackFxShowing(track.id)
                ? 'border-sky-400 bg-sky-500 text-zinc-950 hover:bg-sky-400'
                : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100'
              "
              :title="isTrackFxShowing(track.id) ? 'Hide track effects' : 'Show track effects'"
              :aria-pressed="isTrackFxShowing(track.id)"
              @click="onToggleFx(track)"
            >
              Fx
            </button>
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border text-[11px] font-bold transition-colors"
              :class="hasVisibleAutomationLanes(track.id)
                ? 'border-sky-400 bg-sky-500 text-zinc-950 hover:bg-sky-400'
                : hasAutomation(track.id)
                  ? 'border-sky-700 bg-sky-900/50 text-sky-300 hover:border-sky-500 hover:bg-sky-800'
                  : 'border-zinc-700 bg-zinc-800 text-zinc-400 hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100'
              "
              :title="hasVisibleAutomationLanes(track.id) ? 'Hide automation lanes' : hasAutomation(track.id) ? 'Show automation lane (has automation)' : 'Show automation lane'"
              aria-label="Toggle track automation lane"
              :aria-pressed="hasVisibleAutomationLanes(track.id)"
              @click="ui.toggleTrackAutomationLanes(track.id)"
            >
              A
            </button>
            <button
              type="button"
              class="flex h-6 w-6 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-400 transition-colors hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              title="Export this track…"
              :aria-label="`Export ${track.name}…`"
              :disabled="!transport.bridgeReady"
              @click="emit('exportTrack', track.id)"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-3.5 w-3.5"
                aria-hidden="true"
              >
                <path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5" />
              </svg>
            </button>
          </div>
        </div>

        <TrackAutomationLaneHeaders
          v-for="(track, i) in project.tracks"
          :key="'lanes-' + track.id"
          :track="track"
          :row="rowLayout[i]"
          :header-width="headerWidth"
        />

        <!-- Bottom edge resizes the clip area when automation is closed. -->
        <div
          v-for="(track, i) in project.tracks"
          v-show="!hasVisibleAutomationLanes(track.id)"
          :key="'rh-' + track.id"
          class="track-resize-handle pointer-events-auto absolute left-0"
          :style="{
            top: (((rowLayout[i]?.top ?? 0) + (rowLayout[i]?.height ?? 0)) - RULER_HEIGHT - Math.floor(HANDLE_PX / 2)) + 'px',
            height: HANDLE_PX + 'px',
            width: headerWidth + 'px'
          }"
          :title="'Drag to resize track — ' + Math.round(rowLayout[i]?.height ?? 0) + 'px'"
          @pointerdown="onHandlePointerDown(track, $event)"
        />
        <!-- Drop indicator for the current reorder slot. -->
        <div
          v-if="dropIndicatorIndex !== null"
          class="track-drop-indicator pointer-events-none absolute left-0"
          :style="{
            top: dropIndicatorTopPx + 'px',
            width: headerWidth + 'px'
          }"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Compact range slider fitted to the zinc chrome. */
.track-volume {
  outline: none;
}

.track-volume::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--color-zinc-200);
  border: 1px solid var(--color-zinc-500);
  cursor: pointer;
  margin-top: -5px;
}

.track-volume::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--color-zinc-200);
  border: 1px solid var(--color-zinc-500);
  cursor: pointer;
}

.track-volume::-webkit-slider-runnable-track {
  height: 3px;
  border-radius: 9999px;
  background: var(--color-zinc-700);
}

.track-volume::-moz-range-track {
  height: 3px;
  border-radius: 9999px;
  background: var(--color-zinc-700);
}

/* Pan slider: same thumb as the volume fader, with a subtle centre detent on the
   track so 0 (centre) reads at a glance. */
.track-pan {
  outline: none;
}

.track-pan::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--color-zinc-200);
  border: 1px solid var(--color-zinc-500);
  cursor: pointer;
  margin-top: -5px;
}

.track-pan::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  background: var(--color-zinc-200);
  border: 1px solid var(--color-zinc-500);
  cursor: pointer;
}

.track-pan::-webkit-slider-runnable-track {
  height: 3px;
  border-radius: 9999px;
  /* Flat zinc track with a 1px centre tick. */
  background:
    linear-gradient(var(--color-zinc-500), var(--color-zinc-500)) 50% / 1px 100% no-repeat,
    var(--color-zinc-700);
}

.track-pan::-moz-range-track {
  height: 3px;
  border-radius: 9999px;
  background:
    linear-gradient(var(--color-zinc-500), var(--color-zinc-500)) 50% / 1px 100% no-repeat,
    var(--color-zinc-700);
}

/* Invisible until hover/drag so row chrome stays clean. */
.track-resize-handle {
  cursor: ns-resize;
  background: transparent;
  z-index: 5;
}
.track-resize-handle:hover {
  background: color-mix(in srgb, var(--color-zinc-500) 45%, transparent);
}
.track-resize-handle:active {
  background: color-mix(in srgb, var(--color-zinc-100) 60%, transparent);
}

/* Thin persistent divider marks the track-header resize edge. */
.track-header-resize-handle {
  background: linear-gradient(
    to bottom,
    transparent 2px,
    color-mix(in srgb, var(--color-zinc-600) 85%, transparent) 2px 3px,
    transparent 3px
  );
}
.track-header-resize-handle:hover {
  background: linear-gradient(
    to bottom,
    transparent 1px,
    color-mix(in srgb, var(--color-sky-400) 75%, transparent) 1px 4px,
    transparent 4px
  );
}

/* Drop indicator for the current reorder slot. */
.track-drop-indicator {
  height: 2px;
  background: var(--color-emerald-500);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-emerald-500) 35%, transparent);
  z-index: 10;
}
</style>
