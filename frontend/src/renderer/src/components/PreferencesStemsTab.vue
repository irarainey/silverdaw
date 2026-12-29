<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { formatModelSize } from '@/lib/stems/stemModelSources'
import { effectiveStemMethod } from '@/lib/stems/stemProviderStatus'
import { useStemModelManager } from '@/lib/stems/useStemModelManager'
import StemModelRow from '@/components/StemModelRow.vue'
import RhythmModelUpdate from '@/components/RhythmModelUpdate.vue'
import StemMethodPicker from '@/components/StemMethodPicker.vue'
import StemCleanupSection from '@/components/StemCleanupSection.vue'
import type { StemEnhanceStrength, StemMethod, StemProviderName } from '@shared/bridge-protocol'
import { StemGpuPaceSchema, type StemGpuPace } from '@shared/bridge/stemProviders'

const emit = defineEmits<{ installing: [name: StemProviderName, cancelled?: boolean] }>()
const stemMethod = defineModel<StemMethod>('stemMethod', { required: true })
const gpuPace = defineModel<StemGpuPace>('gpuPace', { required: true })
const paces = StemGpuPaceSchema.options
const paceLabels: Record<StemGpuPace, string> = { gentle: 'Gentle', moderate: 'Moderate', full: 'Full' }
const paceIndex = computed({
  get: () => paces.indexOf(gpuPace.value),
  set: (index: number) => { gpuPace.value = paces[index] ?? 'full' }
})
const useBackupModel = defineModel<boolean>('useBackupModel', { required: true })
const effectiveMethod = computed({
  get: () => effectiveStemMethod(stemMethod.value, useBackupModel.value),
  set: (method: StemMethod) => { stemMethod.value = method }
})
const enhanceVocals = defineModel<boolean>('enhanceVocals', { required: true })
const vocalEnhanceStrength = defineModel<StemEnhanceStrength>('vocalEnhanceStrength', {
  required: true
})
const enhanceDrums = defineModel<boolean>('enhanceDrums', { required: true })
const drumEnhanceStrength = defineModel<StemEnhanceStrength>('drumEnhanceStrength', {
  required: true
})
const enhanceBass = defineModel<boolean>('enhanceBass', { required: true })
const bassEnhanceStrength = defineModel<StemEnhanceStrength>('bassEnhanceStrength', {
  required: true
})
const enhanceOther = defineModel<boolean>('enhanceOther', { required: true })
const otherEnhanceStrength = defineModel<StemEnhanceStrength>('otherEnhanceStrength', {
  required: true
})

const {
  gpu,
  gpuError,
  models,
  cacheBytes,
  cacheError,
  clearCache,
  busy,
  changing,
  error,
  refresh,
  locate,
  remove,
  upgradeRhythm,
  qualityBusy,
  qualityPercent,
  qualityError,
  qualityInstalled,
  qualityPartlyInstalled,
  downloadQualityModels,
  cancelQualityDownload
} = useStemModelManager()

const downloadLabel = computed(() => {
  const { vocalPack, rhythmPack } = models.value
  if (qualityPartlyInstalled.value) return 'Download Remaining Model'
  if (!vocalPack || !rhythmPack) return 'Download Models'
  const remaining = vocalPack.totalBytes - vocalPack.presentBytes + rhythmPack.totalBytes - rhythmPack.presentBytes
  return `Download Models (${formatModelSize(remaining)})`
})

onMounted(refresh)
</script>

<template>
  <section class="space-y-5">
    <StemMethodPicker
      v-model="effectiveMethod"
      :alternate="useBackupModel"
      :gpu="gpu"
      :gpu-error="gpuError"
      :busy="busy"
      @installing="(name, cancelled) => emit('installing', name, cancelled)"
    />
    <div v-if="gpu?.available && effectiveMethod !== 'cpu'">
      <div class="flex items-center gap-3">
        <label
          for="stem-gpu-pace"
          class="field-label"
        >GPU pace</label>
        <input
          id="stem-gpu-pace"
          v-model.number="paceIndex"
          type="range"
          min="0"
          :max="paces.length - 1"
          :aria-valuetext="paceLabels[gpuPace]"
          aria-describedby="stem-gpu-pace-help"
          class="min-w-0 flex-1 cursor-pointer rounded border border-transparent accent-sky-500 outline-none focus:border-sky-500"
        >
        <span class="w-16 text-right text-zinc-200">{{ paceLabels[gpuPace] }}</span>
      </div>
      <p
        id="stem-gpu-pace-help"
        class="mt-1 text-zinc-400"
      >
        Lower the pace to give other apps more time between GPU tasks. Separation takes longer without changing sound quality.
      </p>
    </div>

    <div class="border-t border-zinc-800 pt-5">
      <h2 class="dialog-section-title mb-2">
        Separation models
      </h2>
      <p class="mb-2 text-zinc-500">
        Download Models installs the vocal model and the rhythm model for drums and bass.
        Use Locate to choose your own copy.
      </p>

      <RhythmModelUpdate
        v-if="models.rhythmPack && !qualityBusy"
        v-slot="{ size }"
        :model="models.rhythmPack"
        class="mb-2"
      >
        <button
          type="button"
          class="dialog-btn-primary py-1 text-[11px] outline-none focus:border-sky-400"
          :disabled="busy"
          @click="upgradeRhythm"
        >
          Download Smaller Model ({{ size }})
        </button>
      </RhythmModelUpdate>

      <div
        v-if="models.vocalPack && models.rhythmPack && (!qualityInstalled || qualityBusy)"
        class="mb-2 flex items-center gap-2"
      >
        <span class="text-[11px] text-zinc-400">Vocal and rhythm models</span>
        <span
          v-if="!qualityBusy"
          class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300 uppercase"
        >
          {{ qualityPartlyInstalled ? 'Partly installed' : 'Not downloaded' }}
        </span>
        <button
          v-if="qualityBusy"
          type="button"
          class="dialog-btn-cancel ml-auto py-1 text-[11px] outline-none focus:border-sky-500"
          @click="cancelQualityDownload"
        >
          Cancel Download
        </button>
        <button
          v-else-if="!qualityInstalled"
          type="button"
          :disabled="busy"
          class="dialog-btn-primary ml-auto py-1 text-[11px] outline-none focus:border-sky-400"
          @click="downloadQualityModels"
        >
          {{ downloadLabel }}
        </button>
      </div>

      <div
        v-if="qualityBusy"
        class="mb-3"
      >
        <div class="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
          <span>Downloading models…</span>
          <span>{{ qualityPercent }}%</span>
        </div>
        <div class="h-1.5 overflow-hidden rounded bg-zinc-800">
          <div
            class="h-full bg-sky-500 transition-[width] duration-200"
            :style="{ width: `${qualityPercent}%` }"
          />
        </div>
      </div>

      <p
        v-if="qualityError"
        class="mb-2 text-[11px] text-red-400"
      >
        {{ qualityError }}
      </p>

      <div class="mt-3 space-y-1.5">
        <div class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-12 gap-y-1.5">
          <StemModelRow
            v-for="(model, kind) in models"
            :key="kind"
            :kind="kind"
            :model="model"
            :cache-bytes="cacheBytes?.[kind]"
            :busy="busy"
            :aria-busy="changing === kind"
            @remove="remove(kind)"
            @clear-cache="clearCache(kind)"
            @locate="locate(kind)"
          />
        </div>
        <p class="text-[11px] text-zinc-500">
          To get Other, Silverdaw uses both default models to remove vocals, drums and bass
          from the mix. Only the stems you select are saved.
        </p>
        <p
          v-if="cacheError"
          role="alert"
          class="text-[11px] text-amber-300"
        >
          Could not check AMD cache sizes. Reopen Preferences to try again.
        </p>
        <p
          v-if="error"
          role="alert"
          class="text-[11px] text-red-400"
        >
          {{ error }}
        </p>
      </div>

      <label class="mt-4 flex cursor-pointer items-start gap-3">
        <input
          v-model="useBackupModel"
          type="checkbox"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">
            Always use the single alternate four-stem model
          </span>
          <span class="mt-0.5 block text-zinc-500">
            This experimental model is slower than the vocal and rhythm models.
            It uses the CPU instead of Windows ML. You can still select DirectML.
          </span>
        </span>
      </label>
    </div>

    <div class="space-y-3 border-t border-zinc-800 pt-5">
      <h2 class="dialog-section-title">
        Cleanup after separation
      </h2>
      <StemCleanupSection
        v-model:enabled="enhanceVocals"
        v-model:strength="vocalEnhanceStrength"
        checkbox-label="Vocals"
        description="Reduce rumble and background sound between phrases."
        radio-name="vocal-enhance-strength"
      />

      <StemCleanupSection
        v-model:enabled="enhanceDrums"
        v-model:strength="drumEnhanceStrength"
        checkbox-label="Drums"
        description="Sharpen each hit and reduce noise between hits."
        radio-name="drum-enhance-strength"
      />

      <StemCleanupSection
        v-model:enabled="enhanceBass"
        v-model:strength="bassEnhanceStrength"
        checkbox-label="Bass"
        description="Reduce rumble and help bass stand out on small speakers."
        radio-name="bass-enhance-strength"
      />

      <StemCleanupSection
        v-model:enabled="enhanceOther"
        v-model:strength="otherEnhanceStrength"
        checkbox-label="Other"
        description="Reduce background noise and gently widen the stereo image."
        radio-name="other-enhance-strength"
      />
    </div>
  </section>
</template>
