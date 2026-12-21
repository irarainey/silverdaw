import type {
  EnsureStemModelResult,
  LocateStemModelResult,
  StemModelDownloadProgress,
  StemModelKind,
  StemModelState
} from '@shared/types'

export type { StemModelKind } from '@shared/types'

export const MODEL_LABELS: Record<StemModelKind, string> = {
  vocalPack: 'Vocal model',
  rhythmPack: 'Drums and bass model',
  htdemucs: 'Backup model'
}

export function formatModelSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const mb = bytes / (1024 * 1024)
  if (mb < 1024) return `${mb.toFixed(0)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export interface StemModelSource {
  readonly kind: StemModelKind
  getState(): Promise<StemModelState>
  locate(dir: string): Promise<LocateStemModelResult>
  ensure(): Promise<EnsureStemModelResult>
  onProgress(handler: (progress: StemModelDownloadProgress) => void): () => void
  cancel(): void
}

// Preferences and separation can attach to the same main-process download.
function shareModelDownload(source: StemModelSource): StemModelSource {
  let pending: Promise<EnsureStemModelResult> | null = null
  return {
    ...source,
    ensure: () => {
      if (pending) return pending
      const task = source.ensure().finally(() => {
        if (pending === task) pending = null
      })
      pending = task
      return task
    },
    cancel: () => {
      pending = null
      source.cancel()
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
