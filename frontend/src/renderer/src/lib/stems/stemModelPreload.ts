import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { stemModelsReady, windowsMLPackage } from './stemProviderStatus'
import type { StemName, StemPreloadPayload } from '@shared/bridge-protocol'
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
  if (prefs.useGpu && !gpu.available && windowsMLPackage(prefs.gpuProvider)) {
    throw new Error('The selected Windows ML GPU is unavailable.')
  }
  const useGpu = prefs.useGpu && gpu.available
  return {
    useGpu,
    gpuProvider: useGpu ? prefs.gpuProvider : undefined,
    ...(useGpu && prefs.gpuPace !== 'full' ? { gpuPace: prefs.gpuPace } : {}),
    roformerModelPath: vocals || undefined,
    rhythmModelPath: rhythm || undefined
  }
}

/** Keep a single picker job in sync with the models its current selection needs. */
export function startStemPreload(jobId: string) {
  const prefs = window.silverdaw.getStemPrefs()
  let picking = true
  let revision = 0
  let sent: StemPreloadPayload | undefined
  let runtime: Awaited<ReturnType<typeof resolveStemRuntime>> | undefined
  let resolving: ReturnType<typeof resolveStemRuntime> | undefined

  function cancel(): void {
    if (sent && !sendBridge('STEM_PRELOAD_CANCEL', { jobId })) {
      log.warn('stems', `could not cancel preload job=${jobId}`)
    }
    sent = undefined
  }

  async function update(stems: StemName[], current: number): Promise<void> {
    const first = stems[0]
    if (!first) return cancel()
    const active = () => picking && current === revision && stemModelsReady.value
    const settings = await prefs
    if (!active()) return
    if (!runtime) {
      resolving ??= resolveStemRuntime(settings).finally(() => { resolving = undefined })
      runtime = await resolving
      if (!active()) return
    }
    const { roformerModelPath, rhythmModelPath, ...provider } = runtime
    const models: StemPreloadPayload = { jobId, ...provider }
    if (settings.useBackupModel || first === 'other') {
      if (sent?.stems?.[0] === first) return
      cancel()
      if (!(await window.silverdaw.getStemModelState()).installed || !active()) return
      models.modelDir = await window.silverdaw.getStemModelDir()
      if (!active()) return
      models.stems = [first]
    } else {
      if (stems.includes('drums') || stems.includes('bass')) models.rhythmModelPath = rhythmModelPath
      // Rhythm removes vocals first if the vocal pack is available.
      if (stems.includes('vocals') || models.rhythmModelPath) models.roformerModelPath = roformerModelPath
      if (!models.roformerModelPath && !models.rhythmModelPath) return cancel()
      if (sent?.roformerModelPath === models.roformerModelPath && sent?.rhythmModelPath === models.rhythmModelPath) return
    }
    if (sendBridge('STEM_PRELOAD', models)) sent = models
  }

  void prefs.catch(err => log.warn('stems', `Could not read picker preferences: ${String(err)}`))
  return {
    jobId,
    prefs,
    select(stems: StemName[]) {
      ++revision
      void update(stems, revision).catch(err => {
        log.warn('stems', `preload unavailable job=${jobId}: ${String(err)}`)
      })
    },
    confirm() {
      picking = false
      // Share a lookup still in flight, not paths from a previous file check.
      return { prefs, resolving }
    },
    release() {
      picking = false
      cancel()
    }
  }
}
