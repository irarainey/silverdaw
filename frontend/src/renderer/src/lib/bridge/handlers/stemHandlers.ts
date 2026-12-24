// Stem-separation inbound handlers: progress, completion, and failure.
//
// Mirrors the mixdown handlers — updates the reactive separation state that the
// progress dialog binds to and surfaces user-facing notifications. The new
// tracks for each ready stem are created by the UI orchestration layer, which
// reuses the existing library-import / track-add flows (single source of truth).

import {
  applyStemProgress,
  finishStemSeparation,
  logStemAction,
  markStemSeparationFinalizing,
  showStemSeparationFailure,
  snapshotStemSeparationState
} from '@/lib/stemSeparationState'
import { createTracksFromStems, createTrackFromStem, finishPublishedStems, forgetStemJob } from '@/lib/stems/createStemTracks'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { log } from '@/lib/log'
import type { BridgeInboundHandlers } from '@/lib/bridge/handlerTypes'
import { stemProviderStatus } from '@/lib/stems/stemProviderStatus'
import { prepareStemModels } from '@/lib/stems/stemModelPreparation'

const FINALISING_PAINT_TIMEOUT_MS = 100

// A minimised window can stop delivering frames even after one has been requested.
function nextPaint(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function' || globalThis.document?.hidden) return Promise.resolve()
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame)
      resolve()
    }, FINALISING_PAINT_TIMEOUT_MS)
    const frame = requestAnimationFrame(() => {
      clearTimeout(timeout)
      resolve()
    })
  })
}

export const stemBridgeHandlers: BridgeInboundHandlers<
  'STEM_PROVIDER_STATUS' | 'STEM_PROGRESS' | 'STEM_PARTIAL' | 'STEM_READY' | 'STEM_FAILED'
> = {
  STEM_PROVIDER_STATUS: (payload) => {
    const installing = stemProviderStatus.value?.downloading
    stemProviderStatus.value = payload
    if (installing && payload.providers.some(row => row.name === installing && row.installed)) {
      prepareStemModels()
    }
  },

  STEM_PROGRESS: (payload) => {
    applyStemProgress(payload)
  },

  STEM_PARTIAL: (payload) => {
    const tracked = snapshotStemSeparationState()
    if (tracked?.jobId !== payload.jobId) return
    logStemAction(tracked, `partial stem=${payload.stem}`)
    // Fire-and-forget: place this one stem's track now for live feedback.
    void createTrackFromStem(payload)
  },

  STEM_READY: async (payload) => {
    const tracked = snapshotStemSeparationState()
    if (tracked?.jobId !== payload.jobId) return
    logStemAction(tracked, `ready files=${payload.stems.length} stems=${payload.stems.map((s) => s.stem).join(',')}`)
    // Let the finalising state paint before the remaining imports.
    markStemSeparationFinalizing(payload.jobId)
    await nextPaint()
    if (snapshotStemSeparationState()?.jobId !== payload.jobId) return
    try {
      await createTracksFromStems(payload)
    } finally {
      finishStemSeparation(payload.jobId)
    }
  },

  STEM_FAILED: async (payload) => {
    if (snapshotStemSeparationState()?.jobId !== payload.jobId) {
      forgetStemJob(payload.jobId)
      return
    }
    try {
      await finishPublishedStems(payload.jobId)
    } catch (error) {
      forgetStemJob(payload.jobId)
      log.error('stems', `Could not finish published imports jobId=${payload.jobId}: ${String(error)}`)
      if (snapshotStemSeparationState()?.jobId === payload.jobId) {
        useNotificationsStore().pushError('Could not finish importing the separated stems. Check the stems folder.')
      }
    }
    const tracked = snapshotStemSeparationState()
    if (tracked?.jobId !== payload.jobId) return
    finishStemSeparation(payload.jobId, payload.code)
    if (payload.code === 'cancelled') {
      useNotificationsStore().pushInfo('Stem separation cancelled')
      log.info('stems', `cancelled jobId=${payload.jobId}`)
    } else {
      if (!tracked.closeRequest?.confirmed) showStemSeparationFailure(payload.error)
      log.error('stems', `failed jobId=${payload.jobId} code=${payload.code} error=${payload.error}`)
    }
  }
}
