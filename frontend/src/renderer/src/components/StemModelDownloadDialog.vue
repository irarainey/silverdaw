<script setup lang="ts">
import { computed } from 'vue'
import StemProviderBadge from '@/components/StemProviderBadge.vue'
import { formatModelSize, MODEL_LABELS } from '@/lib/stems/stemModelSources'
import {
  useStemModelFlow,
  confirmModelDownload,
  cancelModelFlow
} from '@/lib/stems/stemSeparationFlow'

const flow = useStemModelFlow()

const visible = computed(() => flow.value !== null)
const phase = computed(() => flow.value?.phase ?? 'confirm')
const percent = computed(() => {
  const f = flow.value
  if (!f || f.totalBytes <= 0) return 0
  return Math.min(100, Math.round((f.receivedBytes / f.totalBytes) * 100))
})

const totalLabel = computed(() => formatModelSize(flow.value?.totalBytes ?? 0))
const receivedLabel = computed(() => formatModelSize(flow.value?.receivedBytes ?? 0))
const remainingLabel = computed(() =>
  formatModelSize(flow.value ? flow.value.totalBytes - flow.value.receivedBytes : 0)
)
const currentFileName = computed(() => flow.value?.fileName ?? '')
const errorText = computed(() => flow.value?.error ?? '')

function onConfirm(): void {
  void confirmModelDownload()
}

function onCancel(): void {
  cancelModelFlow()
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="dialog-backdrop z-1200"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="stem-model-title"
    >
      <div
        tabindex="-1"
        class="dialog-card w-[min(460px,90vw)]"
      >
        <div class="dialog-header">
          <div class="flex items-center justify-between gap-2">
            <h1
              id="stem-model-title"
              class="dialog-title"
            >
              Stem Separation Models
            </h1>
            <StemProviderBadge />
          </div>
        </div>

        <div class="dialog-body flex flex-col gap-3">
          <template v-if="phase === 'confirm'">
            <p class="text-sm text-zinc-300">
              Download {{ remainingLabel }} to separate the selected stems?
            </p>
            <ul class="list-inside list-disc text-zinc-200">
              <li
                v-for="kind in flow?.models"
                :key="kind"
              >
                {{ MODEL_LABELS[kind] }}
              </li>
            </ul>
            <p
              v-if="flow?.models.includes('htdemucs')"
              class="text-sm text-zinc-300"
            >
              You chose the alternate model in Preferences ▸ Stems. It’s slower and experimental,
              and doesn’t use Windows ML. Turn it off to use the vocal and rhythm models instead.
            </p>
            <p
              v-else-if="flow?.calculatesOther"
              class="text-sm text-zinc-300"
            >
              Other is what’s left after the vocal and rhythm models remove vocals, drums and bass.
              Silverdaw saves only the stems you select.
            </p>
            <p class="text-xs text-zinc-400">
              Silverdaw keeps these files on your computer until you remove them in Preferences.
            </p>
          </template>

          <template v-else-if="phase === 'downloading'">
            <div class="flex items-baseline justify-between gap-3">
              <span class="progress-stage">Downloading models…</span>
              <span class="font-mono text-xs tabular-nums text-zinc-400">{{ percent }}%</span>
            </div>
            <div
              class="h-2 w-full overflow-hidden rounded bg-zinc-800"
              role="progressbar"
              :aria-valuenow="percent"
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <div
                class="h-full bg-sky-500 transition-[width] duration-150 ease-out"
                :style="{ width: `${percent}%` }"
              />
            </div>
            <div class="flex items-baseline justify-between gap-3">
              <span
                class="truncate font-mono text-[10px] text-zinc-500"
                :title="currentFileName"
              >
                {{ currentFileName }}
              </span>
              <span class="shrink-0 font-mono text-[10px] tabular-nums text-zinc-500">
                {{ receivedLabel }} / {{ totalLabel }}
              </span>
            </div>
          </template>

          <template v-else>
            <p class="text-sm text-red-400">
              The models download failed: {{ errorText }}
            </p>
          </template>
        </div>

        <div class="dialog-footer">
          <template v-if="phase === 'confirm'">
            <button
              type="button"
              class="dialog-btn-cancel"
              @click="onCancel"
            >
              Cancel
            </button>
            <button
              type="button"
              class="dialog-btn-primary"
              @click="onConfirm"
            >
              Download
            </button>
          </template>
          <template v-else-if="phase === 'downloading'">
            <button
              type="button"
              class="dialog-btn-cancel"
              @click="onCancel"
            >
              Cancel
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="dialog-btn-primary"
              @click="onCancel"
            >
              Close
            </button>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>
