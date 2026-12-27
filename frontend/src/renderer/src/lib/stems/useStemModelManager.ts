import { computed, ref, watch } from 'vue'
import type { LocateStemModelResult, RemoveStemModelResult, StemGpuStatus, StemModelInfo, StemModelKind } from '@shared/types'
import { log } from '@/lib/log'
import { send as sendBridge } from '@/lib/bridgeService'
import { useStemSeparationState } from '@/lib/stemSeparationState'
import { MODEL_LABELS, MODEL_SOURCES } from './stemModelSources'
import { compilingModels, prepareStemModels } from './stemModelPreparation'
import { useStemQualityModels } from './useStemQualityModels'

// File operations take effect immediately, independently of the Preferences Save button.
const changing = ref<StemModelKind | null>(null)

export function useStemModelManager() {
  const gpu = ref<StemGpuStatus | null>(null)
  const gpuError = ref(false)
  const modelInfo = ref<StemModelInfo | null>(null)
  const cacheBytes = ref<Record<StemModelKind, number>>()
  const cacheError = ref(false)
  const error = ref<string | null>(null)
  const separation = useStemSeparationState()
  const quality = useStemQualityModels()
  const busy = computed(() => !!changing.value || quality.qualityBusy.value || !!separation.value || compilingModels.value)
  const models = computed(() => ({
    vocalPack: quality.vocalState.value,
    rhythmPack: quality.rhythmState.value,
    htdemucs: modelInfo.value
  }))

  async function refreshBackup(): Promise<void> {
    modelInfo.value = await window.silverdaw.getStemModelInfo()
  }

  let scan = 0
  async function refreshCache(): Promise<void> {
    const current = ++scan
    try {
      const bytes = await window.silverdaw.getStemCacheUsage()
      if (scan !== current) return
      cacheBytes.value = bytes
      cacheError.value = false
    } catch (err) {
      if (scan !== current) return
      log.warn('stems', `Could not measure AMD caches: ${String(err)}`)
      cacheBytes.value = undefined
      cacheError.value = true
    }
  }

  watch(compilingModels, running => { if (!running) void refreshCache() })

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
      await Promise.all([refreshGpu(), refreshBackup(), quality.refreshQuality(), refreshCache()])
    } catch (err) {
      log.warn('stems', `Could not check separation models: ${String(err)}`)
      error.value = 'Could not check installed separation models.'
    }
  }

  async function change(kind: StemModelKind, action: 'remove' | 'locate' | 'cache'): Promise<void> {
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
        result = action === 'cache'
          ? await window.silverdaw.removeStemModel(kind, 'cache')
          : await window.silverdaw.removeStemModel(kind)
        // Removal stops any running compiler. Recheck only the remaining graphs.
        prepareStemModels()
      }
      if (!result.ok) error.value = result.error
      else if (!sendBridge('STEM_MODEL_INVALIDATE', { kind })) {
        log.warn('stems', `Could not release the cached ${kind} session: engine disconnected`)
      }
      await Promise.all([kind === 'htdemucs' ? refreshBackup() : quality.refreshQuality(), refreshCache()])
    } catch (err) {
      log.warn('stems', `Could not ${action} ${kind}: ${String(err)}`)
      error.value = action === 'cache' ? 'Could not clear the AMD cache. Try again.' : `Could not ${action} the model. Try again.`
    } finally {
      changing.value = null
    }
  }

  return {
    ...quality,
    gpu,
    gpuError,
    models,
    cacheBytes,
    cacheError,
    busy,
    changing,
    error,
    refresh,
    locate: (kind: StemModelKind) => change(kind, 'locate'),
    clearCache: (kind: StemModelKind) => change(kind, 'cache'),
    remove: (kind: StemModelKind) => change(kind, 'remove')
  }
}
