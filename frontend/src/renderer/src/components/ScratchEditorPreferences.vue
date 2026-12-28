<script setup lang="ts">
import type { ScratchCrossfaderCutKeyDto, ScratchRealismLevelDto } from '@shared/types'

const scratchRealismLevel = defineModel<ScratchRealismLevelDto>('scratchRealismLevel', {
  required: true
})
const scratchCrossfaderCutKey = defineModel<ScratchCrossfaderCutKeyDto>('scratchCrossfaderCutKey', {
  required: true
})
</script>

<template>
  <div class="border-t border-zinc-800 pt-4">
    <h2 class="dialog-section-title mb-2">
      Scratch sound
    </h2>
    <p class="mb-3 text-zinc-500">
      Adds held-platter softening and low-level groove texture in the Scratch Editor,
      whether you use the on-screen deck or a controller.
    </p>
    <div
      class="radio-group"
      role="radiogroup"
      aria-label="Scratch sound"
    >
      <label>
        <input
          v-model="scratchRealismLevel"
          type="radio"
          name="scratch-realism-level"
          value="off"
        >
        <span class="min-w-0 flex-1 truncate leading-tight">
          <span class="font-medium text-zinc-200">Off</span>
          <span class="text-zinc-500"> — No added softening or texture</span>
        </span>
      </label>
      <label>
        <input
          v-model="scratchRealismLevel"
          type="radio"
          name="scratch-realism-level"
          value="medium"
        >
        <span class="min-w-0 flex-1 truncate leading-tight">
          <span class="font-medium text-zinc-200">Medium</span>
          <span class="text-zinc-500"> — Subtle held-platter character</span>
        </span>
      </label>
      <label>
        <input
          v-model="scratchRealismLevel"
          type="radio"
          name="scratch-realism-level"
          value="high"
        >
        <span class="min-w-0 flex-1 truncate leading-tight">
          <span class="font-medium text-zinc-200">High</span>
          <span class="text-zinc-500"> — Stronger vinyl character</span>
        </span>
      </label>
    </div>
    <p class="mt-2 text-zinc-400">
      To change how far the jog wheel moves the audio, go to Preferences → MIDI.
    </p>
  </div>

  <div class="border-t border-zinc-800 pt-4">
    <h2 class="dialog-section-title mb-2">
      Scratch crossfader cut
    </h2>
    <p class="mb-3 text-zinc-500">
      In the Scratch Editor a single key acts as the crossfader cut. Holding it
      opens the fader (deck audible); releasing it closes the fader. Pick
      the key that suits your scratching hand.
    </p>
    <div
      class="radio-group"
      role="radiogroup"
      aria-label="Scratch crossfader cut"
    >
      <label>
        <input
          v-model="scratchCrossfaderCutKey"
          type="radio"
          name="scratch-crossfader-cut-key"
          value="KeyZ"
        >
        <span class="min-w-0 flex-1 truncate leading-tight">
          <span class="font-medium text-zinc-200">Z</span>
          <span class="text-zinc-500"> — For right-handed scratching</span>
        </span>
      </label>
      <label>
        <input
          v-model="scratchCrossfaderCutKey"
          type="radio"
          name="scratch-crossfader-cut-key"
          value="KeyM"
        >
        <span class="min-w-0 flex-1 truncate leading-tight">
          <span class="font-medium text-zinc-200">M</span>
          <span class="text-zinc-500"> — For left-handed scratching</span>
        </span>
      </label>
    </div>
  </div>
</template>
