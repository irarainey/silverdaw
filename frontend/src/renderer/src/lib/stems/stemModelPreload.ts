import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { stemModelsReady } from './stemModelPreparation'
import { isWindowsMLProvider } from './stemProviderStatus'
import type { StemPreloadPayload } from '@shared/bridge-protocol'
import type { StemPrefsDto } from '@shared/types'

/** Resolve installed packs and the effective provider without starting a download. */
export async function resolveStemRuntime(prefs: StemPrefsDto) {
  const [gpu, vocals, rhythm] = await Promise.all([
    window.silverdaw.getStemGpuStatus().catch((err) => {
      log.warn('stems', `getStemGpuStatus failed: ${String(err)}`)
      return { available: false }
    }),
    prefs.useBackupModel ? '' : window.silverdaw.getVocalPackPath(),
    prefs.useBackupModel ? '' : window.silverdaw.getRhythmPackPath()
  ])
  if (prefs.useGpu && !gpu.available && isWindowsMLProvider(prefs.gpuProvider)) {
    throw new Error('The selected Windows ML GPU is unavailable.')
  }
  const useGpu = prefs.useGpu && gpu.available
  return {
    useGpu,
    gpuProvider: useGpu ? prefs.gpuProvider : undefined,
    roformerModelPath: vocals || undefined,
    rhythmModelPath: rhythm || undefined
  }
}

/** One speculative request per picker. Confirmation still checks the selected files. */
export function startStemPreload(jobId: string) {
  const started = performance.now()
  const prefs = window.silverdaw.getStemPrefs()
  let picking = true
  let sent = false
  void prefs.then(async (settings) => {
    if (!picking || !settings.preloadModels) return
    const models: StemPreloadPayload = { jobId, ...(await resolveStemRuntime(settings)) }
    if (!picking) return
    if (settings.useBackupModel) {
      if (!(await window.silverdaw.getStemModelState()).installed || !picking) return
      models.modelDir = await window.silverdaw.getStemModelDir()
    } else if (!models.roformerModelPath && !models.rhythmModelPath) return
    if (!picking || !stemModelsReady.value) return
    sent = sendBridge('STEM_PRELOAD', models)
    const count = [models.roformerModelPath, models.rhythmModelPath, models.modelDir].filter(Boolean).length
    log.info('stem-perf', `preload job=${jobId} models=${count} sent=${sent} elapsedMs=${(performance.now() - started).toFixed(1)}`)
  }).catch((err) => {
    log.warn('stems', `preload unavailable job=${jobId}: ${String(err)}`)
  })
  return {
    jobId,
    confirm() {
      picking = false
      return prefs
    },
    release() {
      picking = false
      if (sent && !sendBridge('STEM_PRELOAD_CANCEL', { jobId })) {
        log.warn('stems', `could not cancel preload job=${jobId}`)
      }
      sent = false
    }
  }
}
