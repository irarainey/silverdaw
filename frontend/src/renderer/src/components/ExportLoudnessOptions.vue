<script setup lang="ts">
import { useId } from 'vue'
import type { LoudnessPreset } from '@/lib/export/useExportMixdownForm'
import ExportNumberField from './ExportNumberField.vue'

const id = useId()
const loudnessPreset = defineModel<LoudnessPreset>('loudnessPreset', { required: true })
const customTargetText = defineModel<string>('customTargetText', { required: true })
const customCeilingText = defineModel<string>('customCeilingText', { required: true })

defineProps<Readonly<{
  loudnessAvailable: boolean
  customLoudnessActive: boolean
  customTargetValid: boolean
  customCeilingValid: boolean
}>>()
</script>

<template>
  <section
    class="mb-5"
    :title="loudnessAvailable ? '' : 'Loudness analysis requires 44.1 or 48 kHz output.'"
  >
    <label
      :for="id"
      class="mb-1 block text-[11px] uppercase tracking-wide text-zinc-500"
    >
      Loudness
    </label>
    <select
      :id="id"
      v-model="loudnessPreset"
      :disabled="!loudnessAvailable"
      class="app-select w-full"
    >
      <option value="off">
        None &ndash; export as-is
      </option>
      <option value="streaming-14">
        Streaming &minus;14 LUFS (Spotify, YouTube, SoundCloud, Tidal, Amazon)
      </option>
      <option value="apple-16">
        Apple Music &minus;16 LUFS
      </option>
      <option value="broadcast-23">
        EBU R128 / AES Broadcast &minus;23 LUFS
      </option>
      <option value="analyze">
        Analyse only (measure, no gain change)
      </option>
      <option value="custom">
        Custom target&hellip;
      </option>
    </select>
    <div class="flex flex-col gap-1.5 text-xs">
      <div
        v-if="customLoudnessActive"
        class="mt-2 flex flex-wrap items-center gap-3"
      >
        <div class="flex items-center gap-1.5">
          <label
            :for="`${id}-target`"
            class="text-zinc-400"
          >Target LUFS</label>
          <ExportNumberField
            v-model="customTargetText"
            :input-id="`${id}-target`"
            step-label="target LUFS"
            :step="0.1"
            :min="-30"
            :max="-6"
            :invalid="!customTargetValid"
            :described-by="`${id}-range`"
            class="w-20"
          />
        </div>
        <div class="flex items-center gap-1.5">
          <label
            :for="`${id}-ceiling`"
            class="text-zinc-400"
          >Ceiling dBTP</label>
          <ExportNumberField
            v-model="customCeilingText"
            :input-id="`${id}-ceiling`"
            step-label="ceiling dBTP"
            :step="0.1"
            :min="-9"
            :max="0"
            :invalid="!customCeilingValid"
            :described-by="`${id}-range`"
            class="w-20"
          />
        </div>
        <span
          :id="`${id}-range`"
          class="text-[10px] text-zinc-500"
        >
          Range: target [-30, -6] LUFS, ceiling [-9, 0] dBTP.
        </span>
      </div>
    </div>
  </section>
</template>
