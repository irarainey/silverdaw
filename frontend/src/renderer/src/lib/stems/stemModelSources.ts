import type {
  EnsureStemModelResult,
  LocateStemModelResult,
  StemModelDownloadProgress,
  StemModelKind,
  StemModelState
} from '@shared/types'
import type { DownloadSource } from './stemModelDownloadRunner'
import { prepareStemModels } from './stemModelPreparation'

export type { StemModelKind } from '@shared/types'

export const MODEL_LABELS: Record<StemModelKind, string> = {
  vocalPack: 'Vocal model',
  rhythmPack: 'Drums and bass model',
  htdemucs: 'Backup model'
}

export function formatModelSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  if (mb < 1024) return `${mb.toFixed(0)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export interface StemModelSource {
  readonly kind: StemModelKind
  getState(): Promise<StemModelState>
  locate(dir: string): Promise<LocateStemModelResult>
  download(state: Pick<StemModelState, 'totalBytes' | 'presentBytes'>): DownloadSource
}

interface ModelIpc extends Omit<StemModelSource, 'download'> {
  ensure(): Promise<EnsureStemModelResult>
  onProgress(handler: (progress: StemModelDownloadProgress) => void): () => void
  cancel(): void
}

interface Transfer {
  listeners: Set<(progress: StemModelDownloadProgress) => void>
  latest?: StemModelDownloadProgress
  unsubscribe?: () => void
  result?: Promise<EnsureStemModelResult>
}

function shareModelDownload(source: ModelIpc): StemModelSource {
  let pending: Transfer | null = null

  function dispose(transfer: Transfer): void {
    if (pending !== transfer) return
    pending = null
    transfer.unsubscribe?.()
  }

  async function run(transfer: Transfer): Promise<EnsureStemModelResult> {
    try {
      transfer.unsubscribe = source.onProgress((progress) => {
        if (pending !== transfer) return
        if (transfer.latest && progress.receivedBytes <= transfer.latest.receivedBytes) return
        transfer.latest = progress
        for (const listener of transfer.listeners) listener(progress)
      })
      const result = await source.ensure()
      if (result.ok) prepareStemModels()
      return result
    } finally {
      dispose(transfer)
    }
  }

  return {
    kind: source.kind,
    getState: source.getState,
    async locate(dir) {
      const result = await source.locate(dir)
      if (result.ok) prepareStemModels()
      return result
    },
    download({ totalBytes, presentBytes }) {
      let notify: ((progress: StemModelDownloadProgress) => void) | undefined
      const listener = (progress: StemModelDownloadProgress): void => notify?.(progress)
      let owned: Transfer | undefined
      let detach: (() => void) | undefined
      function reserve(): Transfer {
        if (owned) return owned
        pending ??= { listeners: new Set() }
        owned = pending
        owned.listeners.add(listener)
        return owned
      }
      return {
        totalBytes,
        presentBytes,
        reserve,
        onProgress(handler) {
          notify = handler
          return () => { notify = undefined }
        },
        ensure() {
          const transfer = reserve()
          const detached = new Promise<EnsureStemModelResult>((resolve) => {
            detach = () => resolve({ ok: false, error: 'Cancelled' })
          })
          if (transfer.latest) listener(transfer.latest)
          transfer.result ??= run(transfer)
          return Promise.race([transfer.result, detached])
        },
        cancel() {
          if (!owned || !owned.listeners.delete(listener)) return
          if (owned.listeners.size || pending !== owned) {
            detach?.()
            return
          }
          dispose(owned)
          if (owned.result) source.cancel()
        }
      }
    }
  }
}

export const MODEL_SOURCES: Readonly<Record<StemModelKind, StemModelSource>> = {
  vocalPack: shareModelDownload({
    kind: 'vocalPack',
    getState: () => window.silverdaw.getVocalPackState(),
    locate: (dir) => window.silverdaw.locateVocalPack(dir),
    ensure: () => window.silverdaw.ensureVocalPack(),
    onProgress: (handler) => window.silverdaw.onVocalPackDownloadProgress(handler),
    cancel: () => window.silverdaw.cancelVocalPackDownload()
  }),
  rhythmPack: shareModelDownload({
    kind: 'rhythmPack',
    getState: () => window.silverdaw.getRhythmPackState(),
    locate: (dir) => window.silverdaw.locateRhythmPack(dir),
    ensure: () => window.silverdaw.ensureRhythmPack(),
    onProgress: (handler) => window.silverdaw.onRhythmPackDownloadProgress(handler),
    cancel: () => window.silverdaw.cancelRhythmPackDownload()
  }),
  htdemucs: shareModelDownload({
    kind: 'htdemucs',
    getState: () => window.silverdaw.getStemModelState(),
    locate: (dir) => window.silverdaw.locateStemModel(dir),
    ensure: () => window.silverdaw.ensureStemModel(),
    onProgress: (handler) => window.silverdaw.onStemModelDownloadProgress(handler),
    cancel: () => window.silverdaw.cancelStemModelDownload()
  })
}
