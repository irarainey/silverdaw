import { computed, ref } from 'vue'
import type { LocateStemModelResult, RemoveStemModelResult, StemGpuStatus, StemModelInfo, StemModelKind } from '@shared/types'
import { log } from '@/lib/log'
import { send as sendBridge } from '@/lib/bridgeService'
import { useStemSeparationState } from '@/lib/stemSeparationState'
import { MODEL_LABELS, MODEL_SOURCES } from './stemModelSources'
import { prepareStemModels } from './stemModelPreparation'
import { useStemQualityModels } from './useStemQualityModels'

// File operations take effect immediately, independently of the Preferences Save button.
const changing = ref<StemModelKind | null>(null)

export function useStemModelManager() {
  const gpu = ref<StemGpuStatus | null>(null)
  const gpuError = ref(false)
  const modelInfo = ref<StemModelInfo | null>(null)
  const error = ref<string | null>(null)
  const separation = useStemSeparationState()
  const quality = useStemQualityModels()
  const busy = computed(() => !!changing.value || quality.qualityBusy.value || !!separation.value)
  const models = computed(() => ({
    vocalPack: quality.vocalState.value,
    rhythmPack: quality.rhythmState.value,
    htdemucs: modelInfo.value
  }))

  async function refreshBackup(): Promise<void> {
    modelInfo.value = await window.silverdaw.getStemModelInfo()
  }

  async function refreshGpu(): Promise<void> {
    gpuError.value = false
    try {
      gpu.value = await window.silverdaw.getStemGpuStatus()
    } catch (err) {
      log.warn('stems', `Could not check GPU: ${String(err)}`)
      gpuError.value = true
    }
  }

  async function refresh(): Promise<void> {
    try {
      await Promise.all([refreshGpu(), refreshBackup(), quality.refreshQuality()])
    } catch (err) {
      log.warn('stems', `Could not check separation models: ${String(err)}`)
      error.value = 'Could not check installed separation models.'
    }
  }

  async function change(kind: StemModelKind, action: 'remove' | 'locate'): Promise<void> {
    if (busy.value) return
    changing.value = kind
    error.value = null
    quality.qualityError.value = null
    try {
      let result: LocateStemModelResult | RemoveStemModelResult
      if (action === 'locate') {
        const dir = await window.silverdaw.chooseDirectory({
          title: `Locate ${MODEL_LABELS[kind].toLowerCase()} folder`,
          defaultPath: kind === 'htdemucs' ? modelInfo.value?.directory : undefined
        })
        if (!dir) return
        result = await MODEL_SOURCES[kind].locate(dir)
      } else {
        result = await window.silverdaw.removeStemModel(kind)
        // Removal stops any running compiler. Recheck only the remaining graphs.
        prepareStemModels()
      }
      if (!result.ok) error.value = result.error
      else if (!sendBridge('STEM_MODEL_INVALIDATE', { kind })) {
        log.warn('stems', `Could not release the cached ${kind} session: engine disconnected`)
      }
      if (kind === 'htdemucs') await refreshBackup()
      else await quality.refreshQuality()
    } catch (err) {
      log.warn('stems', `Could not ${action} ${kind}: ${String(err)}`)
      error.value = `Could not ${action} the model. Try again.`
    } finally {
      changing.value = null
    }
  }

  return {
    ...quality,
    gpu,
    gpuError,
    models,
    busy,
    changing,
    error,
    refresh,
    locate: (kind: StemModelKind) => change(kind, 'locate'),
    remove: (kind: StemModelKind) => change(kind, 'remove')
  }
}
