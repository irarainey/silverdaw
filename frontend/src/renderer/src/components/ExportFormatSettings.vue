<script setup lang="ts">
import { useId } from 'vue'
import { formatSampleRate, PROJECT_SAMPLE_RATES } from '@/lib/audio/sampleRate'
import { exportBitrates, type ExportBitDepth, type ExportFormat } from '@shared/bridge-protocol'

type ExportSampleRate = typeof PROJECT_SAMPLE_RATES[number]
type ExportBitrate = typeof exportBitrates[number]
const id = useId()

const format = defineModel<ExportFormat>('format', { required: true })
const sampleRate = defineModel<ExportSampleRate>('sampleRate', { required: true })
const bitrate = defineModel<ExportBitrate>('bitrate', { required: true })
const bitDepth = defineModel<ExportBitDepth>('bitDepth', { required: true })
const dither = defineModel<boolean>('dither')

defineProps<Readonly<{
  effectiveProjectRate?: ExportSampleRate
  availableBitDepths: readonly ExportBitDepth[]
  ditherApplies?: boolean
}>>()
</script>

<template>
  <section
    class="grid gap-3"
    :class="$slots.default ? 'grid-cols-[repeat(3,minmax(0,1fr))_5rem]' : 'mb-5 grid-cols-3'"
  >
    <div>
      <label
        :for="`${id}-format`"
        class="field-label mb-1 block"
      >
        Format
      </label>
      <select
        :id="`${id}-format`"
        v-model="format"
        class="app-select w-full"
      >
        <option value="wav">
          WAV (PCM / float)
        </option>
        <option value="flac">
          FLAC (lossless)
        </option>
        <option value="aiff">
          AIFF (lossless)
        </option>
        <option value="mp3">
          MP3 (lossy, 16-bit)
        </option>
      </select>
    </div>
    <div>
      <label
        :for="`${id}-rate`"
        class="field-label mb-1 block"
      >
        Sample rate
      </label>
      <select
        :id="`${id}-rate`"
        v-model.number="sampleRate"
        class="app-select w-full"
      >
        <option
          v-for="rate in PROJECT_SAMPLE_RATES"
          :key="rate"
          :value="rate"
        >
          {{ formatSampleRate(rate) }}
        </option>
      </select>
      <p
        v-if="effectiveProjectRate"
        class="field-help mt-1"
      >
        Project rate: {{ formatSampleRate(effectiveProjectRate) }}
      </p>
    </div>
    <div v-if="format === 'mp3'">
      <label
        :for="`${id}-bitrate`"
        class="field-label mb-1 block"
      >
        Bitrate
      </label>
      <select
        :id="`${id}-bitrate`"
        v-model.number="bitrate"
        class="app-select w-full"
      >
        <option
          v-for="kbps in exportBitrates"
          :key="kbps"
          :value="kbps"
        >
          {{ kbps }} kbps
        </option>
      </select>
    </div>
    <div v-else>
      <label
        :for="`${id}-depth`"
        class="field-label mb-1 block"
      >
        Bit depth
      </label>
      <select
        :id="`${id}-depth`"
        v-model.number="bitDepth"
        class="app-select w-full"
      >
        <option
          v-for="bd in availableBitDepths"
          :key="bd"
          :value="bd"
        >
          {{ bd }}-bit{{ bd === 32 && format === 'wav' ? ' float' : '' }}
        </option>
      </select>
      <label
        v-if="ditherApplies"
        class="mt-1 flex cursor-pointer items-center gap-1.5"
        title="        TPDF dither randomises the quantisation error to remove harmonic distortion at 16-bit. Recommended on."
      >
        <input
          v-model="dither"
          type="checkbox"
          class="accent-sky-500"
        >
        <span class="text-xs text-zinc-300">Dither</span>
      </label>
    </div>
    <slot />
  </section>
</template>
