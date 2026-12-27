// Main owns model downloads and removal. Only resolved paths reach the backend.

import { app, ipcMain, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { IPC } from '../../shared/ipc-channels'
import { logMain } from '../log'
import type {
  EnsureStemModelResult,
  LocateStemModelResult,
  RemoveStemModelResult,
  StemModelInfo,
  StemModelKind,
  StemGpuStatus,
  StemModelState
} from '../../shared/types'
import { HTDEMUCS_FT_MANIFEST, type ModelManifest } from '../stems/htdemucsModel'
import { MEL_BAND_ROFORMER_MANIFEST, ROFORMER_CORE_FILENAME } from '../stems/melBandRoformerModel'
import { BS_ROFORMER_RHYTHM_MANIFEST, RHYTHM_CORE_FILENAME } from '../stems/bsRoformerRhythmModel'
import { ModelStore, ModelDownloadError } from '../stems/modelStore'
import { detectGpuFromInfo } from '../stems/gpuDetect'
import { sanitiseStemModelDir, getManagedModelsRoot } from '../preferences'
import type { PrefsService } from '../prefsService'
import type { StemModelPreparation } from '../stems/stemModelPreparation'
import { modelGraphs } from '../stems/stemGpuStorage'

export interface StemHandlersContext {
  getMainWindow(): BrowserWindow | null
  prefs: PrefsService
  preparation?: StemModelPreparation
}

// One-time, best-effort move of app-managed model downloads from the legacy
// userData/models location to the current managed root.
// Per-manifest subfolders are moved individually and skipped when the
// destination already exists; any failure is swallowed so a migration hiccup
// never blocks stem handler registration (the model simply re-downloads).
function migrateLegacyManagedModels(): void {
  const legacyRoot = join(app.getPath('userData'), 'models')
  const newRoot = getManagedModelsRoot()
  if (legacyRoot === newRoot || !existsSync(legacyRoot)) return
  try {
    mkdirSync(newRoot, { recursive: true })
    for (const entry of readdirSync(legacyRoot)) {
      const to = join(newRoot, entry)
      if (existsSync(to)) continue
      try {
        renameSync(join(legacyRoot, entry), to)
      } catch {
        // Cross-volume or locked file: leave the legacy copy; model re-downloads.
      }
    }
  } catch {
    // Never block registration on migration.
  }
}

interface ModelChannels {
  state: string
  locate: string
  ensure: string
  progress: string
  cancel: string
}

interface ModelTransfer {
  receivedBytes: number
  files: Set<number>
  signal: AbortSignal
}

type ModelActionResult = StemModelState | string | { ok: boolean }

function modelOutcome(result: ModelActionResult): string {
  if (typeof result === 'string') return result ? 'found' : 'missing'
  if ('ok' in result) return result.ok ? 'complete' : 'failed'
  return `${result.installed ? 'installed' : 'missing'} presentBytes=${result.presentBytes}`
}

function timedModelAction<Args extends unknown[], T extends ModelActionResult>(
  manifest: ModelManifest,
  action: string,
  run: (trace: { transfer?: ModelTransfer }, ...args: Args) => Promise<T>
): (...args: Args) => Promise<T> {
  return async (...args) => {
    const started = performance.now()
    const trace: { transfer?: ModelTransfer } = {}
    const fields = `model action=${action} model=${manifest.id} files=${manifest.files.length} totalBytes=${manifest.totalBytes}`
    logMain('INFO ', 'stem-perf', `${fields} outcome=start`)
    let outcome = 'failed'
    try {
      const result = await run(trace, ...args)
      outcome = modelOutcome(result)
      return result
    } finally {
      const { transfer } = trace
      if (transfer?.signal.aborted) outcome = 'cancelled'
      const counts = transfer ? ` filesStarted=${transfer.files.size} receivedBytes=${transfer.receivedBytes}` : ''
      logMain('INFO ', 'stem-perf', `${fields} outcome=${outcome}${counts} durationMs=${(performance.now() - started).toFixed(1)}`)
    }
  }
}

function registerModel(
  ctx: StemHandlersContext,
  root: string,
  manifest: ModelManifest,
  pathKey: 'stemModelDir' | 'vocalPackDir' | 'rhythmPackDir',
  channels: ModelChannels
) {
  const { prefs } = ctx
  const managed = new ModelStore({ manifest, modelDir: join(root, manifest.id) })
  const graphs = modelGraphs(manifest)
  const override = (): string | undefined => sanitiseStemModelDir(prefs.get().paths[pathKey])
  let download: { controller: AbortController; settled: Promise<void> } | null = null
  let changing = false

  // Downloads always target the managed folder. An incomplete override cannot
  // contribute files to that download, nor should it hide a usable local copy.
  async function resolveModel(dir = override()) {
    if (dir) {
      const located = new ModelStore({ manifest, modelDir: dir })
      const state = await located.reconcileInstallState()
      if (state.installed) return { store: located, state }
    }
    return { store: managed, state: await managed.reconcileInstallState() }
  }

  const getInfo = timedModelAction(manifest, 'check', async (): Promise<StemModelInfo> => {
    const dir = override()
    const { store, state } = await resolveModel(dir)
    return {
      directory: store.directory,
      installed: state.installed,
      located: store !== managed,
      presentBytes: state.presentBytes,
      removableBytes: await managed.removableBytesBeside(dir),
      totalBytes: state.totalBytes,
      fileCount: state.files.length
    }
  })
  ipcMain.handle(channels.state, async (): Promise<StemModelState> => {
    const { directory: _directory, ...state } = await getInfo()
    return state
  })

  const corePath = timedModelAction(manifest, 'resolve', async (_trace, filename: string): Promise<string> => {
    const { store, state } = await resolveModel()
    return state.installed ? join(store.directory, filename) : ''
  })

  const locate = timedModelAction(manifest, 'locate', async (_trace, dir: unknown): Promise<LocateStemModelResult> => {
    const candidate = sanitiseStemModelDir(dir)
    if (!candidate) return { ok: false, error: 'No folder was selected.' }
    if (changing || download) return { ok: false, error: 'The model is busy. Try again later.' }
    changing = true
    try {
      await managed.adoptDirectory(candidate)
      prefs.get().paths[pathKey] = candidate
      prefs.flushSaveSync()
      return { ok: true, directory: candidate }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      changing = false
    }
  })
  ipcMain.handle(channels.locate, (_evt, dir: unknown) => locate(dir))

  const ensure = timedModelAction(manifest, 'download', async (trace): Promise<EnsureStemModelResult> => {
    if (download && !download.controller.signal.aborted) {
      return { ok: false, error: 'A model download is already in progress.' }
    }
    if (changing) return { ok: false, error: 'The model is busy. Try again later.' }
    const previous = download
    const controller = new AbortController()
    let finish!: () => void
    download = { controller, settled: new Promise<void>((resolve) => { finish = resolve }) }
    const transfer = { receivedBytes: 0, files: new Set<number>(), signal: controller.signal }
    trace.transfer = transfer
    try {
      // Reserve the retry now, but don't touch the previous transfer's partial files.
      if (previous) await previous.settled
      if (controller.signal.aborted) return { ok: false, error: 'Cancelled' }
      await managed.ensureDownloaded((progress) => {
        if (controller.signal.aborted) return
        transfer.receivedBytes = progress.receivedBytes
        transfer.files.add(progress.fileIndex)
        const win = ctx.getMainWindow()
        if (win && !win.isDestroyed()) win.webContents.send(channels.progress, progress)
      }, controller.signal)
      if (prefs.get().paths[pathKey] !== undefined) {
        prefs.get().paths[pathKey] = undefined
        prefs.flushSaveSync()
      }
      return { ok: true }
    } catch (err) {
      if (err instanceof ModelDownloadError) {
        return { ok: false, error: err.message, fileName: err.fileName }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      if (download.controller === controller) download = null
      finish()
    }
  })
  ipcMain.handle(channels.ensure, ensure)
  ipcMain.on(channels.cancel, () => download?.controller.abort())

  const remove = timedModelAction(manifest, 'remove', async (_trace, cacheOnly: boolean): Promise<RemoveStemModelResult> => {
    if (download || changing) return { ok: false, error: 'The model is busy. Try again later.' }
    changing = true
    try {
      if (cacheOnly) {
        if (!ctx.preparation) return { ok: false, error: 'AMD cache management is unavailable.' }
        await ctx.preparation.remove(graphs)
        return { ok: true }
      }
      const located = override()
      if (located && !(await managed.removableBytesBeside(located))) {
        return { ok: false, error: 'Silverdaw cannot remove a model you located.' }
      }
      if (!located || (await resolveModel(located)).store === managed) await ctx.preparation?.remove(graphs)
      await ModelStore.removeDownload(root, manifest)
      return { ok: true }
    } catch (err) {
      logMain('WARN ', 'stems', `Could not remove ${manifest.id}`, err)
      if (cacheOnly) return { ok: false, error: 'Could not clear the AMD cache. Check the folder permissions and try again.' }
      return { ok: false, error: 'Could not remove the model. Check the folder permissions and try again.' }
    } finally {
      changing = false
    }
  })

  const effectiveDir = async (): Promise<string> => (await resolveModel()).store.directory
  const installedGraphs = async (): Promise<string[]> => {
    const { store, state } = await resolveModel()
    return state.installed ? graphs.map(name => join(store.directory, name)) : []
  }
  const cacheBytes = () => ctx.preparation?.storage.bytes(graphs) ?? 0
  return { getInfo, effectiveDir, corePath, remove, installedGraphs, cacheBytes }
}

export function registerStemHandlers(ctx: StemHandlersContext): void {
  // App-managed download root (one subfolder per model manifest id). Best-effort
  // migrated once from the legacy userData/models location so existing downloads
  // aren't lost when the default moves to the discoverable Silverdaw folder.
  migrateLegacyManagedModels()
  const modelsRoot = getManagedModelsRoot()
  const channels = IPC.stems
  const models = {
    htdemucs: registerModel(ctx, modelsRoot, HTDEMUCS_FT_MANIFEST, 'stemModelDir', {
      state: channels.getModelState,
      locate: channels.locateModel,
      ensure: channels.ensureModel,
      progress: channels.modelDownloadProgress,
      cancel: channels.cancelModelDownload
    }),
    vocalPack: registerModel(ctx, modelsRoot, MEL_BAND_ROFORMER_MANIFEST, 'vocalPackDir', {
      state: channels.getVocalPackState,
      locate: channels.locateVocalPack,
      ensure: channels.ensureVocalPack,
      progress: channels.vocalPackDownloadProgress,
      cancel: channels.cancelVocalPackDownload
    }),
    rhythmPack: registerModel(ctx, modelsRoot, BS_ROFORMER_RHYTHM_MANIFEST, 'rhythmPackDir', {
      state: channels.getRhythmPackState,
      locate: channels.locateRhythmPack,
      ensure: channels.ensureRhythmPack,
      progress: channels.rhythmPackDownloadProgress,
      cancel: channels.cancelRhythmPackDownload
    })
  } satisfies Record<StemModelKind, ReturnType<typeof registerModel>>

  ipcMain.handle(channels.prepareModels, async (_event, allowCompile: unknown) => {
    const { preparation } = ctx
    const { useGpu, gpuProvider } = ctx.prefs.get().stems
    if (!preparation) return false
    if (!useGpu || (gpuProvider !== 'auto' && gpuProvider !== 'AMDGPUExecutionProvider')) {
      preparation.stop()
      return true
    }
    return preparation.prepareInstalled(gpuProvider, Promise.all(
      Object.values(models).map(model => model.installedGraphs())
    ), allowCompile === true && gpuProvider === 'AMDGPUExecutionProvider')
  })
  ipcMain.on(channels.cancelPreparation, () => ctx.preparation?.stop())
  ipcMain.handle(channels.cacheUsage, async (): Promise<Record<StemModelKind, number>> => {
    const [vocalPack, rhythmPack, htdemucs] = await Promise.all([
      models.vocalPack.cacheBytes(), models.rhythmPack.cacheBytes(), models.htdemucs.cacheBytes()
    ])
    return { vocalPack, rhythmPack, htdemucs }
  })
  ipcMain.handle(channels.removeModel, async (_evt, kind: unknown, target: unknown = 'download'): Promise<RemoveStemModelResult> => {
    if (kind !== 'htdemucs' && kind !== 'vocalPack' && kind !== 'rhythmPack') {
      return { ok: false, error: 'Unknown separation model.' }
    }
    if (target !== 'download' && target !== 'cache') return { ok: false, error: 'Unknown removal request.' }
    return models[kind].remove(target === 'cache')
  })
  ipcMain.handle(channels.getModelDir, models.htdemucs.effectiveDir)
  ipcMain.handle(channels.getModelInfo, models.htdemucs.getInfo)
  ipcMain.handle(channels.getVocalPackPath, () => models.vocalPack.corePath(ROFORMER_CORE_FILENAME))
  ipcMain.handle(channels.getRhythmPackPath, () => models.rhythmPack.corePath(RHYTHM_CORE_FILENAME))

  ipcMain.handle(channels.getGpuStatus, async (): Promise<StemGpuStatus> => {
    const started = performance.now()
    try {
      // Deliberately 'basic', not 'complete'. The 'complete' query forces the GPU
      // process to build a GL context and gather renderer strings, which crashes
      // that process on some drivers in packaged (installed) builds — a native
      // crash a JS try/catch cannot contain, taking the whole app down when the
      // Stems tab opens. 'basic' returns the vendorId our detector needs to answer
      // "is there a real GPU?" and read deviceString without touching the GL path.
      const info = await app.getGPUInfo('basic')
      const status = detectGpuFromInfo(info)
      const devices = (info as { gpuDevice?: unknown }).gpuDevice
      logMain(
        'INFO ',
        'stems',
        `GPU probe: available=${status.available} name=${status.names.join(', ') || '-'} count=${Array.isArray(devices) ? devices.length : 0} ` +
          `durationMs=${(performance.now() - started).toFixed(1)} devices=${JSON.stringify(devices ?? [])}`
      )
      return status
    } catch (err) {
      logMain('WARN ', 'stems', `GPU probe failed durationMs=${(performance.now() - started).toFixed(1)}`, err)
      return { available: false, names: [] }
    }
  })
}
