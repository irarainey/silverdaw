import { send as sendBridge } from '@/lib/bridgeService'
import { log } from '@/lib/log'
import { effectiveStemMethod, GPU_PROVIDER_LABELS, stemModelsReady, windowsMLPackage } from './stemProviderStatus'
import { requiredModelKinds } from './stemModelSources'
import type { StemName, StemPreloadPayload, StemRuntime } from '@shared/bridge-protocol'
import type { StemPrefsDto } from '@shared/types'

export class StemGpuUnavailableError extends Error {}

/** Resolve installed packs and the effective provider without starting a download. */
export async function resolveStemRuntime(prefs: StemPrefsDto, stems: readonly StemName[]): Promise<StemRuntime> {
  const method = effectiveStemMethod(prefs.useGpu ? prefs.gpuProvider : 'cpu', prefs.useBackupModel)
  const kinds = requiredModelKinds(stems, prefs.useBackupModel)
  const [gpu, modelDir, vocals, rhythm] = await Promise.all([
    window.silverdaw.getStemGpuStatus().catch((err) => {
      log.warn('stems', `getStemGpuStatus failed: ${String(err)}`)
      return { available: false }
    }),
    prefs.useBackupModel ? window.silverdaw.getStemModelDir() : undefined,
    prefs.useBackupModel ? undefined : window.silverdaw.getVocalPackPath().catch((err) => {
      if (kinds.includes('vocalPack')) throw err
      log.warn('stems', `Skipping optional vocal removal: ${String(err)}`)
      return undefined
    }),
    kinds.includes('rhythmPack') ? window.silverdaw.getRhythmPackPath() : undefined
  ])
  if (!gpu.available && windowsMLPackage(method)) {
    throw new StemGpuUnavailableError(
      `The GPU for ${GPU_PROVIDER_LABELS[method]} is unavailable. In Preferences > Stems, choose CPU or DirectML if available.`
    )
  }
  const useGpu = method !== 'cpu' && gpu.available
  const provider = {
    useGpu,
    gpuProvider: useGpu ? method : undefined,
    ...(useGpu && prefs.gpuPace !== 'full' ? { gpuPace: prefs.gpuPace } : {})
  }
  if (prefs.useBackupModel) return { ...provider, useBackupModel: true, modelDir: modelDir ?? '' }
  return {
    ...provider,
    roformerModelPath: vocals && (rhythm || kinds.includes('vocalPack')) ? vocals : undefined,
    rhythmModelPath: rhythm || undefined
  }
}

/** Keep a single picker job in sync with the models its current selection needs. */
export function startStemPreload(jobId: string) {
  const prefs = window.silverdaw.getStemPrefs()
  let picking = true
  let revision = 0
  let sent: StemPreloadPayload | undefined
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
    if (settings.useBackupModel) {
      if (sent?.stems?.[0] === first) return
      cancel()
    }
    resolving = resolveStemRuntime(settings, stems).finally(() => {
      if (current === revision) resolving = undefined
    })
    const runtime = await resolving
    if (!active()) return
    const models: StemPreloadPayload = { jobId, ...runtime }
    if (models.useBackupModel) {
      if (!models.modelDir) return
      models.stems = [first]
    } else {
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
      resolving = undefined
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
