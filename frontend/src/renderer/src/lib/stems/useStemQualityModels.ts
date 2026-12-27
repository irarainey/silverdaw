import { computed, ref } from 'vue'
import { log } from '@/lib/log'
import { MODEL_SOURCES, replacementDownload } from './stemModelSources'
import {
  startDownloadRun,
  type DownloadRunHandle,
  type DownloadSource
} from './stemModelDownloadRunner'
import type { EnsureStemModelResult, StemModelState } from '@shared/types'

// Downloads belong to the renderer session, not a mounted Preferences tab.
const vocalState = ref<StemModelState | null>(null)
const rhythmState = ref<StemModelState | null>(null)
const qualityBusy = ref(false)
const qualityPercent = ref(0)
const qualityError = ref<string | null>(null)
const qualityInstalled = computed(() => !!vocalState.value?.installed && !!rhythmState.value?.installed)
const qualityPartlyInstalled = computed(
  () => !!vocalState.value?.installed !== !!rhythmState.value?.installed
)
let activeDownload: DownloadRunHandle | null = null
let cancelRequested = false
let refreshId = 0

async function refreshQuality(): Promise<void> {
  const id = ++refreshId
  try {
    const [vocal, rhythm] = await Promise.all([
      MODEL_SOURCES.vocalPack.getState(),
      MODEL_SOURCES.rhythmPack.getState()
    ])
    if (id !== refreshId) return
    vocalState.value = vocal
    rhythmState.value = rhythm
  } catch (error) {
    log.warn('stems', `Could not check quality models: ${String(error)}`)
    if (id === refreshId) qualityError.value = 'Could not check installed separation models.'
  }
}

async function downloadModels(mode: 'missing' | 'upgradeRhythm'): Promise<boolean> {
  if (qualityBusy.value) return false
  qualityBusy.value = true
  qualityError.value = null
  qualityPercent.value = 0
  cancelRequested = false
  const pending: Promise<EnsureStemModelResult>[] = []
  try {
    const sources = mode === 'upgradeRhythm'
      ? [MODEL_SOURCES.rhythmPack]
      : [MODEL_SOURCES.vocalPack, MODEL_SOURCES.rhythmPack]
    const states = await Promise.all(sources.map((source) => source.getState()))
    if (cancelRequested) return false
    if (mode === 'upgradeRhythm') {
      const replacement = states[0] && replacementDownload(states[0])
      if (!replacement) return false
      states[0] = replacement
    }
    const total = Math.max(
      1,
      states.reduce((sum, state) => sum + state.totalBytes, 0)
    )
    const installedBytes = states.reduce(
      (sum, state) => sum + (state.installed ? state.totalBytes : 0),
      0
    )
    qualityPercent.value = Math.min(
      100,
      Math.round((states.reduce((sum, state) => sum + state.presentBytes, 0) / total) * 100)
    )
    const downloads: DownloadSource[] = sources.flatMap((source, index) => {
      const state = states[index]
      if (!state || state.installed) return []
      const download = source.download(state)
      return [
        {
          ...download,
          ensure: () => {
            const task = download.ensure()
            pending.push(task)
            return task
          }
        }
      ]
    })
    const { handle, done } = startDownloadRun(
      downloads,
      (progress) => {
        qualityPercent.value = Math.min(
          100,
          Math.round(((installedBytes + progress.receivedBytes) / total) * 100)
        )
      },
      1
    )
    activeDownload = handle
    const result = await done
    if (result.outcome === 'error') {
      qualityError.value = result.error
      log.warn('stems', `Quality model download failed: ${result.error}`)
    } else if (result.outcome === 'success') {
      qualityPercent.value = 100
      return true
    }
  } catch (error) {
    qualityError.value = error instanceof Error ? error.message : String(error)
    log.warn('stems', `Quality model download failed: ${qualityError.value}`)
  } finally {
    // Keep ownership until main acknowledges cancellation, so a retry cannot race it.
    await Promise.allSettled(pending)
    activeDownload = null
    await refreshQuality()
    qualityBusy.value = false
  }
  return false
}

function cancelQualityDownload(): void {
  cancelRequested = true
  activeDownload?.cancel()
}

export function useStemQualityModels() {
  return {
    vocalState,
    rhythmState,
    qualityBusy,
    qualityPercent,
    qualityError,
    qualityInstalled,
    qualityPartlyInstalled,
    refreshQuality,
    downloadQualityModels: () => downloadModels('missing'),
    upgradeRhythmModel: () => downloadModels('upgradeRhythm'),
    cancelQualityDownload
  }
}
