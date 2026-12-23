<script setup lang="ts">
import { onMounted } from 'vue'
import { useStemModelManager } from '@/lib/stems/useStemModelManager'
import StemModelRow from '@/components/StemModelRow.vue'
import StemGpuProvider from '@/components/StemGpuProvider.vue'
import StemCleanupSection from '@/components/StemCleanupSection.vue'
import type { StemEnhanceStrength } from '@shared/bridge-protocol'

const useGpu = defineModel<boolean>('useGpuForStems', { required: true })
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
  <section class="space-y-6">
    <div>
      <h2 class="mb-2 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
        Separation models
      </h2>
      <p class="mb-2 text-zinc-500">
        Silverdaw downloads only the models your selected stems need. Remove
        downloads to free up space, or locate a model you already have.
      </p>

      <div
        v-if="models.vocalPack && models.rhythmPack"
        class="mb-2 flex items-center gap-2"
      >
        <span class="text-[11px] text-zinc-400">Vocal and rhythm models</span>
        <span
          class="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase"
          :class="
            qualityInstalled
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-amber-500/15 text-amber-300'
          "
        >{{ qualityInstalled ? 'Installed' : qualityPartlyInstalled ? 'Partly installed' : 'Not downloaded' }}</span>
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

      <div class="mt-3 space-y-1.5 border-t border-zinc-800 pt-3">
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
          This lower-quality model is downloaded when needed for Other without
          all four stems, or when enabled below. Failed separations do not switch
          models automatically.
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
            Load installed models in the background to reduce the wait after
            you click Start. Turn this off to use less memory while choosing stems.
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
            Forces the lower-quality backup for every stem even when the RoFormer
            models above are installed (for example, for faster separation or
            troubleshooting). Off by default.
          </span>
        </span>
      </label>
    </div>

    <StemCleanupSection
      v-model:enabled="enhanceVocals"
      v-model:strength="vocalEnhanceStrength"
      title="Vocal cleanup"
      checkbox-label="Clean up the vocal stem after separation"
      description="Trims low-frequency rumble and quiet bleed between phrases. Vocals only; off by default."
      radio-name="vocal-enhance-strength"
      :options="STRENGTH_OPTIONS"
    />

    <StemCleanupSection
      v-model:enabled="enhanceDrums"
      v-model:strength="drumEnhanceStrength"
      title="Drum cleanup"
      checkbox-label="Clean up the drum stem after separation"
      description="Trims rumble and bleed between hits and sharpens each hit's attack. Drums only; off by default."
      radio-name="drum-enhance-strength"
      :options="STRENGTH_OPTIONS"
    />

    <StemCleanupSection
      v-model:enabled="enhanceBass"
      v-model:strength="bassEnhanceStrength"
      title="Bass cleanup"
      checkbox-label="Clean up the bass stem after separation"
      description="Trims sub rumble and bleed between notes and adds harmonics for small speakers. Bass only; off by default."
      radio-name="bass-enhance-strength"
      :options="STRENGTH_OPTIONS"
    />

    <StemCleanupSection
      v-model:enabled="enhanceOther"
      v-model:strength="otherEnhanceStrength"
      title="Other cleanup"
      checkbox-label="Clean up the other (residual) stem after separation"
      description="Eases residual noise and bleed and gently widens the stereo image. Residual stem only; off by default."
      radio-name="other-enhance-strength"
      :options="STRENGTH_OPTIONS"
    />

    <div>
      <h2 class="mb-2 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
        Hardware acceleration (experimental)
      </h2>
      <label
        class="flex items-start gap-3"
        :class="gpu.available ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'"
      >
        <input
          v-model="useGpu"
          type="checkbox"
          :disabled="!gpu.available"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500 disabled:cursor-not-allowed"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">Use GPU acceleration for stem separation</span>
          <span class="mt-0.5 block text-zinc-500">
            <template v-if="gpu.available">
              Detected graphics:
              <span class="text-zinc-400">{{ gpu.name ?? 'compatible adapter' }}</span>.
              Off uses only the CPU. When enabled, Silverdaw tries your installed
              Windows ML GPU provider first, then DirectML, then the CPU.
              All three use the same models.
              <span class="mt-1 block text-amber-400/90">
                Experimental. Best on dedicated graphics cards; integrated GPUs
                may be slower. If separation fails or the display resets, turn
                this off and use the CPU.
              </span>
            </template>
            <template v-else>
              No compatible GPU was detected, so separation runs on the CPU.
            </template>
          </span>
        </span>
      </label>
      <StemGpuProvider
        v-if="gpu.available"
        :busy="busy"
      />
    </div>
  </section>
</template>
