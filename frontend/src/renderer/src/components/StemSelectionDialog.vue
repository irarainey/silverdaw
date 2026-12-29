<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import StemCleanupSection from '@/components/StemCleanupSection.vue'
import StemProviderBadge from '@/components/StemProviderBadge.vue'
import { preparationMessage, stemModelsReady } from '@/lib/stems/stemProviderStatus'
import RhythmModelUpdate from '@/components/RhythmModelUpdate.vue'
import {
  useStemSelection,
  checkRhythmUpgrade,
  toggleStemSelection,
  toggleStemDereverb,
  setStemDereverbStrength,
  setStemQuality,
  confirmStemSelection,
  cancelStemSelection
} from '@/lib/stems/stemSeparationFlow'
import type { StemName, StemQuality } from '@shared/bridge-protocol'
import type { StemModelState } from '@shared/types'

const selection = useStemSelection()
const upgrade = ref<StemModelState>()
const upgradeRhythm = ref(false)
const rhythmSelected = computed(() => {
  const stems = selection.value?.selected
  return stems?.drums || stems?.bass || stems?.other
})
watch(rhythmSelected, selected => {
  if (!selected) upgradeRhythm.value = false
})
watch(() => stemModelsReady.value && selection.value?.jobId, async (jobId, _, onCleanup) => {
  upgrade.value = undefined
  upgradeRhythm.value = false
  if (!jobId) return
  let current = true
  onCleanup(() => { current = false })
  const offer = await checkRhythmUpgrade()
  if (current) upgrade.value = offer
}, { immediate: true })

const STEM_ROWS: ReadonlyArray<{ stem: StemName; label: string }> = [
  { stem: 'vocals', label: 'Vocals' },
  { stem: 'drums', label: 'Drums' },
  { stem: 'bass', label: 'Bass' },
  { stem: 'other', label: 'Other' }
]

const QUALITY_OPTIONS: ReadonlyArray<{ value: StemQuality; label: string; hint: string }> = [
  { value: 'fast', label: 'Fast', hint: 'Quicker, with slightly rougher results' },
  { value: 'balanced', label: 'Balanced', hint: 'A mix of speed and quality' },
  { value: 'best', label: 'Best', hint: 'Cleanest results, but takes longer' }
]

const canStart = computed(() =>
  stemModelsReady.value && STEM_ROWS.some((row) => selection.value?.selected[row.stem])
)

function onStart(): void {
  void confirmStemSelection(upgradeRhythm.value)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="selection"
      class="dialog-backdrop z-1200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stem-selection-title"
      aria-describedby="stem-selection-source"
    >
      <div
        tabindex="-1"
        class="dialog-card w-[min(440px,88vw)]"
      >
        <div class="dialog-header">
          <div class="flex items-center justify-between gap-2">
            <h1
              id="stem-selection-title"
              class="dialog-title"
            >
              Separate Stems
            </h1>
            <StemProviderBadge />
          </div>
          <p
            id="stem-selection-source"
            class="mt-1 truncate text-xs text-zinc-400"
            :title="selection.target.sourceName"
          >
            {{ selection.target.sourceName }}
          </p>
        </div>

        <div class="dialog-body space-y-4 text-xs [&_label]:select-none">
          <p
            v-if="preparationMessage"
            role="status"
            class="text-xs text-zinc-300"
          >
            {{ preparationMessage }}
          </p>
          <fieldset>
            <legend class="dialog-section-title mb-1.5">
              Stems to extract
            </legend>
            <div class="radio-group radio-group-inline">
              <label
                v-for="row in STEM_ROWS"
                :key="row.stem"
              >
                <input
                  type="checkbox"
                  class="h-4 w-4 shrink-0 cursor-pointer accent-sky-500"
                  :checked="selection.selected[row.stem]"
                  @change="toggleStemSelection(row.stem)"
                >
                {{ row.label }}
              </label>
            </div>
          </fieldset>

          <RhythmModelUpdate
            v-if="upgrade"
            v-slot="{ size }"
            :model="upgrade"
          >
            <label
              v-if="rhythmSelected"
              class="flex cursor-pointer items-center gap-2"
            >
              <input
                v-model="upgradeRhythm"
                type="checkbox"
                class="h-4 w-4 accent-sky-500"
              >
              Download and use the smaller model ({{ size }})
            </label>
            <p
              v-else
              class="text-[11px] text-zinc-300"
            >
              Select Drums, Bass or Other to update here, or go to Preferences ▸ Stems.
            </p>
          </RhythmModelUpdate>

          <div>
            <h2 class="dialog-section-title mb-1.5">
              Quality
            </h2>
            <div
              class="radio-group"
              role="radiogroup"
              aria-label="Separation quality"
            >
              <label
                v-for="opt in QUALITY_OPTIONS"
                :key="opt.value"
              >
                <input
                  type="radio"
                  name="stem-quality"
                  :aria-label="opt.label"
                  :aria-describedby="`stem-quality-${opt.value}`"
                  :value="opt.value"
                  :checked="selection.quality === opt.value"
                  @change="setStemQuality(opt.value)"
                >
                <span class="w-16 shrink-0 font-medium">{{ opt.label }}</span>
                <span
                  :id="`stem-quality-${opt.value}`"
                  class="text-zinc-400"
                >{{ opt.hint }}</span>
              </label>
            </div>
          </div>

          <div>
            <h2 class="dialog-section-title mb-1.5">
              Vocal cleanup
            </h2>
            <StemCleanupSection
              checkbox-label="Remove Reverb &amp; Echo"
              :description="selection.selected.vocals ? 'For this separation only' : 'Select Vocals first'"
              radio-name="stem-dereverb-strength"
              strength-label="Reverb removal strength"
              :disabled="!selection.selected.vocals"
              :enabled="selection.selected.vocals && selection.dereverb"
              :strength="selection.dereverbStrength"
              @update:enabled="toggleStemDereverb"
              @update:strength="setStemDereverbStrength"
            />
          </div>
        </div>

        <div class="dialog-footer">
          <button
            type="button"
            class="dialog-btn-cancel"
            @click="cancelStemSelection"
          >
            Cancel
          </button>
          <button
            type="button"
            class="dialog-btn-primary"
            :disabled="!canStart"
            @click="onStart"
          >
            Start
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
