<script setup lang="ts">
import { onMounted } from 'vue'
import { useStemModelManager } from '@/lib/stems/useStemModelManager'
import BusySpinner from '@/components/BusySpinner.vue'
import StemModelRow from '@/components/StemModelRow.vue'
import StemGpuProvider from '@/components/StemGpuProvider.vue'
import StemCleanupSection from '@/components/StemCleanupSection.vue'
import type { StemEnhanceStrength, StemGpuPreference } from '@shared/bridge-protocol'

const useGpu = defineModel<boolean>('useGpuForStems', { required: true })
const gpuProvider = defineModel<StemGpuPreference>('gpuProvider', { required: true })
const preloadModels = defineModel<boolean>('preloadModels', { required: true })
const useBackupModel = defineModel<boolean>('useBackupModel', { required: true })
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

interface StrengthOption {
  readonly value: StemEnhanceStrength
  readonly label: string
  readonly hint: string
}

// One shared intensity scale for all four stems; each section's intro already
// explains what its cleanup does, so the options only convey how strong it is.
const STRENGTH_OPTIONS: ReadonlyArray<StrengthOption> = [
  { value: 'light', label: 'Light', hint: 'Gentlest cleanup' },
  { value: 'medium', label: 'Medium', hint: 'Balanced cleanup' },
  { value: 'strong', label: 'Strong', hint: 'Strongest cleanup' }
]

const {
  gpu,
  gpuError,
  models,
  busy,
  changing,
  error,
  refresh,
  locate,
  remove,
  qualityBusy,
  qualityPercent,
  qualityError,
  qualityInstalled,
  qualityPartlyInstalled,
  downloadQualityModels,
  cancelQualityDownload
} = useStemModelManager()

onMounted(refresh)
</script>

<template>
  <section class="space-y-5">
    <StemGpuProvider
      v-if="gpu"
      v-model:enabled="useGpu"
      v-model:provider="gpuProvider"
      :gpu="gpu"
      :busy="busy"
    />
    <p
      v-else-if="gpuError"
      role="alert"
      class="text-red-400"
    >
      Could not check your GPU. Reopen Preferences to try again.
    </p>
    <p
      v-else
      class="flex items-center gap-2 text-zinc-400"
      role="status"
    >
      <BusySpinner /> Checking your GPU…
    </p>

    <div class="border-t border-zinc-800 pt-5">
      <h2 class="mb-2 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
        Separation models
      </h2>
      <p class="mb-2 text-zinc-500">
        Silverdaw downloads missing models when needed. Use Locate to choose your own copy.
      </p>

      <div
        v-if="models.vocalPack && models.rhythmPack && (!qualityInstalled || qualityBusy)"
        class="mb-2 flex items-center gap-2"
      >
        <span class="text-[11px] text-zinc-400">Vocal and rhythm models</span>
        <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300 uppercase">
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
          {{ qualityPartlyInstalled ? 'Download Remaining Model' : 'Download Models (~1 GB)' }}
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
        <StemModelRow
          v-for="(model, kind) in models"
          :key="kind"
          :kind="kind"
          :model="model"
          :busy="busy"
          :aria-busy="changing === kind"
          @remove="remove(kind)"
          @locate="locate(kind)"
        />
        <p class="text-[11px] text-zinc-500">
          The backup model is needed when you choose Other without all four stems.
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
          v-model="preloadModels"
          type="checkbox"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">
            Preload models when choosing stems
          </span>
          <span class="mt-0.5 block text-zinc-500">
            Start faster by using more memory while you choose stems.
          </span>
        </span>
      </label>

      <label class="mt-4 flex cursor-pointer items-start gap-3">
        <input
          v-model="useBackupModel"
          type="checkbox"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">
            Always use the backup model
          </span>
          <span class="mt-0.5 block text-zinc-500">
            Use the lower-quality model for every stem, even if the others are installed.
          </span>
        </span>
      </label>
    </div>

    <div class="space-y-3 border-t border-zinc-800 pt-5">
      <h2 class="text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
        Cleanup after separation
      </h2>
      <StemCleanupSection
        v-model:enabled="enhanceVocals"
        v-model:strength="vocalEnhanceStrength"
        checkbox-label="Vocals"
        description="Reduce rumble and background sound between phrases."
        radio-name="vocal-enhance-strength"
        :options="STRENGTH_OPTIONS"
      />

      <StemCleanupSection
        v-model:enabled="enhanceDrums"
        v-model:strength="drumEnhanceStrength"
        checkbox-label="Drums"
        description="Sharpen each hit and reduce noise between hits."
        radio-name="drum-enhance-strength"
        :options="STRENGTH_OPTIONS"
      />

      <StemCleanupSection
        v-model:enabled="enhanceBass"
        v-model:strength="bassEnhanceStrength"
        checkbox-label="Bass"
        description="Reduce rumble and help bass stand out on small speakers."
        radio-name="bass-enhance-strength"
        :options="STRENGTH_OPTIONS"
      />

      <StemCleanupSection
        v-model:enabled="enhanceOther"
        v-model:strength="otherEnhanceStrength"
        checkbox-label="Other"
        description="Reduce background noise and gently widen the stereo image."
        radio-name="other-enhance-strength"
        :options="STRENGTH_OPTIONS"
      />
    </div>
  </section>
</template>
