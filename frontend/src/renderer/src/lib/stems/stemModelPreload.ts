import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { automaticDirectML, stemModelsReady } from './stemModelPreparation'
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
  const gpuProvider: StemPrefsDto['gpuProvider'] = prefs.gpuProvider === 'auto' && automaticDirectML.value
    ? 'directml' : prefs.gpuProvider
  return {
    useGpu,
    gpuProvider: useGpu ? gpuProvider : undefined,
    ...(useGpu && prefs.gpuPace !== 'full' ? { gpuPace: prefs.gpuPace } : {}),
    roformerModelPath: vocals || undefined,
    rhythmModelPath: rhythm || undefined
  }
}

/** Extend the same picker request when a rhythm pass becomes useful. */
export function startStemPreload(jobId: string) {
  const started = performance.now()
  const prefs = window.silverdaw.getStemPrefs()
  let picking = true
  let sent = false
  let sentRhythm = false
  let rhythmSelected = false
  let installed: StemPreloadPayload | undefined
  let resolving: ReturnType<typeof resolveStemRuntime> | undefined

  function warmFirstPass(): void {
    if (!picking || !installed || !stemModelsReady.value) return
    const models = { ...installed }
    // Drums and bass also start with vocal removal when the vocal pack is installed.
    if (models.useGpu && !rhythmSelected) delete models.rhythmModelPath
    if (sent && (sentRhythm || !models.rhythmModelPath)) return
    const count = [models.roformerModelPath, models.rhythmModelPath, models.modelDir].filter(Boolean).length
    if (!count) return
    const accepted = sendBridge('STEM_PRELOAD', models)
    if (accepted) {
      sent = true
      sentRhythm = !!models.rhythmModelPath
    }
    log.info('stem-perf', `preload job=${jobId} models=${count} sent=${accepted} elapsedMs=${(performance.now() - started).toFixed(1)}`)
  }

  void prefs.then(async (settings) => {
    if (!picking || !settings.preloadModels) return
    resolving = resolveStemRuntime(settings)
    const models: StemPreloadPayload = { jobId, ...(await resolving) }
    resolving = undefined
    if (!picking) return
    if (settings.useBackupModel) {
      if (!(await window.silverdaw.getStemModelState()).installed || !picking) return
      models.modelDir = await window.silverdaw.getStemModelDir()
    } else if (!models.roformerModelPath && !models.rhythmModelPath) return
    installed = models
    warmFirstPass()
  }).catch((err) => {
    resolving = undefined
    log.warn('stems', `preload unavailable job=${jobId}: ${String(err)}`)
  })
  return {
    jobId,
    selectRhythm(selected: boolean) {
      rhythmSelected = selected
      warmFirstPass()
    },
    confirm() {
      picking = false
      // Share a lookup still in flight, not paths from a previous file check.
      return { prefs, resolving }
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
