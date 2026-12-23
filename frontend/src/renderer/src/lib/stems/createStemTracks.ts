// Orchestrates turning a separation into library items and (optionally) timeline
// tracks. Every stem is imported through the existing library-import flow (single
// source of truth — no parallel import logic) and inherits the source's analysis.
// Editing stays non-destructive: the source is never mutated.
//
// Placement depends on the registered job target:
//   • timeline separation (target.clipId set) — each stem also lands on its own
//     new track, aligned to the source clip's start.
//   • library separation (no clipId) — stems are imported to the library only;
//     adding them to the timeline is a manual step.
//
// Results arrive incrementally: the backend emits STEM_PARTIAL the moment each
// stem WAV is written (handled by `createTrackFromStem`), so the user sees each
// stem land while later stems are still separating. The final STEM_READY
// (`createTracksFromStems`) backfills any stem not already imported and reports
// the summary. A per-job set dedupes the two paths.

import { importAudioIntoLibrary } from '@/lib/importAudio'
import type { AudioImportFile } from '@/lib/audioImportPreparation'
import { parsePeaksCacheBuffer } from '@/lib/bridge/peaksCache'
import { basename } from '@/lib/project/projectPath'
import { placeStemClip, type StemPlacement } from './stemClipPlacement'
import { resolveLibraryItemMediaId, useLibraryStore, type LibraryItem } from '@/stores/libraryStore'
import { STEM_NAME_SEPARATOR } from '@/stores/libraryItemHelpers'
import { inheritSourceAnalysis } from '@/lib/library/inheritSourceAnalysis'
import { getProjectMedia } from '@/lib/library/projectMedia'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { log } from '@/lib/log'
import type {
  StemFile,
  StemName,
  StemPartialPayload,
  StemReadyPayload
} from '@shared/bridge-protocol'
import { setStemImportStatus, type StemSeparationTarget } from '@/lib/stemSeparationState'
import { STEM_LABELS } from './stemStageLabel'

interface StemJob {
  jobId: string
  target: StemSeparationTarget
  controller: AbortController
  sourceMediaId?: string
  requested: readonly StemName[]
  published: Map<StemName, StemFile>
  imported: Set<StemName>
  placements: Map<StemName, StemPlacement>
  pendingPlacements: Map<StemName, { audio: LibraryItem; name: string }>
  imports: Map<StemName, Promise<boolean>>
  sourceMetadata?: Promise<AudioMetadata | null>
}

const jobs = new Map<string, StemJob>()

/** Record where a job's stems should go before any result arrives. Called by the
 *  separation flow right after STEM_SEPARATE is dispatched. */
export function registerStemJob(jobId: string, target: StemSeparationTarget, requested: readonly StemName[]): void {
  const library = useLibraryStore()
  forgetStemJob(jobId)
  jobs.set(jobId, {
    jobId,
    target,
    controller: new AbortController(),
    sourceMediaId: resolveLibraryItemMediaId(library.getItem(target.sourceItemId), library.byId),
    requested,
    published: new Map(),
    imported: new Set<StemName>(),
    placements: new Map<StemName, StemPlacement>(),
    pendingPlacements: new Map(),
    imports: new Map<StemName, Promise<boolean>>()
  })
}

/** Forget a job's placement state without placing anything. Used when a job is
 *  abandoned (e.g. the backend restarted) so no stale registry entry lingers. */
export function forgetStemJob(jobId: string): void {
  jobs.get(jobId)?.controller.abort()
  jobs.delete(jobId)
}

async function openStemFile(stem: StemFile): Promise<AudioImportFile | null> {
  const { waveform, filePath, sampleRate, durationMs, channelCount } = stem
  if (waveform && sampleRate && durationMs && channelCount && waveform.peaksPerSecond > 0) {
    const buffer = await window.silverdaw.readPeaksCacheFile(waveform.cachePath, filePath)
      .catch((error: unknown) => {
        log.warn('stems', `Waveform unavailable, reading WAV: ${String(error)}`)
        return null
      })
    const parsed = parsePeaksCacheBuffer(buffer, waveform.peakCount, `stem=${stem.stem}`)
    if (parsed && parsed.channels.length === channelCount) {
      return {
        filePath,
        fileName: basename(filePath),
        waveform: {
          sampleRate, durationMs, channelCount,
          peaks: parsed.summary, channelPeaks: parsed.channels, peaksPerSecond: waveform.peaksPerSecond
        }
      }
    }
  }
  return window.silverdaw.readAudioFile(filePath)
}

async function placeImportedStem(job: StemJob, stem: StemName, audio: LibraryItem, name: string): Promise<void> {
  const { jobId, target, controller: { signal } } = job
  const fields = `job=${jobId} stem=${stem} requested=${job.requested.length}`
  const started = performance.now()
  try {
    const result = await placeStemClip(target, audio, STEM_LABELS[stem], name, signal)
    job.placements.set(stem, result)
    if (signal.aborted) return
    if (result.status === 'unconfirmed') {
      result.onConfirmed = (ok) => {
        log.info('stem-perf', `late-placement ${fields} placed=${ok} durationMs=${(performance.now() - started).toFixed(1)}`)
        setStemImportStatus(jobId, stem, ok ? 'placed' : 'library')
      }
    }
    if (result.status === 'failed') log.error('stems', `Could not place ${stem} on the timeline`)
    setStemImportStatus(jobId, stem, result.status === 'failed' ? 'library' : result.status)
  } catch (error) {
    log.error('stems', `Could not place ${stem}: ${String(error)}`)
    if (!signal.aborted) setStemImportStatus(jobId, stem, 'library')
  } finally {
    log.info('stem-perf', `placement ${fields} durationMs=${(performance.now() - started).toFixed(1)}`)
  }
}

// Only track creation is ordered. File reads, library imports and engine acknowledgements can overlap.
async function flushPlacements(job: StemJob, final = false): Promise<void> {
  const started: Promise<void>[] = []
  for (const stem of job.requested) {
    if (job.controller.signal.aborted || (!final && !job.imported.has(stem))) break
    const pending = job.pendingPlacements.get(stem)
    if (!pending) continue
    job.pendingPlacements.delete(stem)
    started.push(placeImportedStem(job, stem, pending.audio, pending.name))
  }
  await Promise.all(started)
}

/** Import a stem and queue its timeline placement, if requested. */
async function performStemImport(
  job: StemJob,
  stemFile: StemFile
): Promise<boolean> {
  const { stem, filePath } = stemFile
  const { signal } = job.controller
  const library = useLibraryStore()
  const fields = `job=${job.jobId} stem=${stem} requested=${job.requested.length}`
  let step = 'read'
  let started = performance.now()
  const finishStep = (next?: string): void => {
    const now = performance.now()
    log.info('stem-perf', `${step} ${fields} durationMs=${(now - started).toFixed(1)}`)
    if (next) step = next
    started = now
  }
  // The caller reserved one batch slot per stem. `importAudioIntoLibrary` notes
  // its own completion, so balance the slot ourselves only when we bail out
  // before delegating to it (otherwise the import-progress counter never resets).
  let delegatedImport = false
  try {
    if (signal.aborted) return false
    const { target } = job
    const sourceItem = library.getItem(target.sourceItemId)

    if (!job.sourceMetadata) {
      job.sourceMetadata = job.sourceMediaId
        ? getProjectMedia(job.sourceMediaId)
        : Promise.resolve(null)
    }
    const [opened, sourceMetadata] = await Promise.all([
      openStemFile(stemFile),
      job.sourceMetadata
    ])
    if (signal.aborted) return false
    if (!opened) {
      log.error('stems', `could not read stem file ${filePath}`)
      return false
    }
    const name = `${STEM_LABELS[stem]} ${STEM_NAME_SEPARATOR} ${target.sourceName}`
    finishStep('library-import')
    delegatedImport = true
    const itemId = await importAudioIntoLibrary(opened, {
      signal,
      attribution: stemFile.attribution,
      kind: 'stem',
      name,
      derivedFrom: {
        sourceItemId: target.sourceItemId,
        sourceClipId: target.clipId,
        // WAV sample zero corresponds to this offset in the source beat grid.
        inMs: target.sourceInMs ?? 0,
        durationMs: 0
      },
      generatedAudio:
        stemFile.sampleRate !== undefined &&
        stemFile.durationMs !== undefined &&
        stemFile.channelCount !== undefined
          ? {
              sampleRate: stemFile.sampleRate,
              durationMs: stemFile.durationMs,
              channelCount: stemFile.channelCount
            }
          : undefined,
      inheritedMetadata: sourceMetadata,
      inheritedMediaId: job.sourceMediaId
    })
    if (signal.aborted || !itemId) {
      return false
    }
    const audio = library.getItem(itemId)
    if (!audio) {
      return false
    }
    job.imported.add(stem)
    inheritSourceAnalysis(library, itemId, sourceItem, (target.sourceInMs ?? 0) / 1000)

    if (target.clipId !== undefined) job.pendingPlacements.set(stem, { audio, name })
    return true
  } catch (err) {
    log.error('stems', `failed to import stem ${stem}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  } finally {
    finishStep()
    if (!delegatedImport) library.noteImportFinished()
  }
}

function startStemImport(job: StemJob, stemFile: StemFile, source: 'partial' | 'ready'): Promise<boolean> {
  const existing = job.imports.get(stemFile.stem)
  if (existing) return existing
  if (job.imported.has(stemFile.stem)) return Promise.resolve(false)

  const started = performance.now()
  const fields = `job=${job.jobId} stem=${stemFile.stem} source=${source} requested=${job.requested.length}`
  log.info('stem-perf', `import-start ${fields} inFlight=${job.imports.size + 1}`)
  setStemImportStatus(job.jobId, stemFile.stem, 'adding')
  const tracked = performStemImport(job, stemFile).then(async (imported) => {
    if (imported && job.target.clipId !== undefined) await flushPlacements(job)
    job.imports.delete(stemFile.stem)
    const placement = job.placements.get(stemFile.stem)?.status
    log.info(
      'stem-perf',
      `import ${fields} imported=${imported} placement=${placement ?? 'none'} aborted=${job.controller.signal.aborted} ` +
        `count=${job.imported.size} durationMs=${(performance.now() - started).toFixed(1)}`
    )
    if (!job.controller.signal.aborted && (!imported || job.target.clipId === undefined)) {
      setStemImportStatus(job.jobId, stemFile.stem, imported ? 'library' : 'retry')
    }
    return imported
  })
  job.imports.set(stemFile.stem, tracked)
  return tracked
}

/** Incremental: import one stem as soon as the backend reports it written, so the
 *  user sees results appear while the remaining stems are still separating. */
export async function createTrackFromStem(payload: StemPartialPayload): Promise<void> {
  const job = jobs.get(payload.jobId)
  if (!job || job.imported.has(payload.stem) || job.imports.has(payload.stem)) return
  job.published.set(payload.stem, payload)
  useLibraryStore().beginImportBatch(1)
  await startStemImport(job, payload, 'partial')
}

/** Cancel and failure leave published WAVs on disk, but send no final file list. */
export async function finishPublishedStems(jobId: string): Promise<void> {
  const job = jobs.get(jobId)
  if (!job) return
  if (!job.published.size) {
    jobs.delete(jobId)
    return
  }
  await finishImports(job, job.requested.filter((stem) => job.published.has(stem)))
}

export async function createTracksFromStems(payload: StemReadyPayload): Promise<void> {
  const job = jobs.get(payload.jobId)
  if (!job) return
  for (const file of payload.stems) job.published.set(file.stem, file)
  await finishImports(job, job.requested)
}

async function finishImports(job: StemJob, expected: readonly StemName[]): Promise<void> {
  const started = performance.now()
  const library = useLibraryStore()
  const notifications = useNotificationsStore()

  const inFlightAtReady = job.imports.size
  await Promise.all(job.imports.values())
  if (job.controller.signal.aborted) return

  // Retry a failed partial once, even if separation stopped before STEM_READY.
  const pending = [...job.published.values()].filter(({ stem }) => !job.imported.has(stem))
  if (pending.length > 0) library.beginImportBatch(pending.length)
  // Drain every reserved slot, including unread files if the job is abandoned.
  for (const stemFile of pending) {
    await startStemImport(job, stemFile, 'ready')
  }
  // A missing or twice-failed earlier stem must not block the remaining tracks.
  await flushPlacements(job, true)
  if (job.controller.signal.aborted) return

  const onTimeline = job.target.clipId !== undefined
  const placements = [...job.placements.values()]
  const created = onTimeline ? placements.filter((p) => p.status === 'placed').length : job.imported.size
  const failed = expected.filter((stem) => !job.imported.has(stem))
  const unplaced = onTimeline
    ? [...job.imported].filter((stem) => (job.placements.get(stem)?.status ?? 'failed') === 'failed')
    : []
  const sourceName = job.target.sourceName
  jobs.delete(job.jobId)
  log.info(
    'stem-perf',
    `ready-imports job=${job.jobId} missing=${pending.length} awaited=${inFlightAtReady} ` +
      `requested=${job.requested.length} imported=${job.imported.size} created=${created} ` +
      `failed=${failed.length} unplaced=${unplaced.length} unconfirmed=${placements.filter((p) => p.status === 'unconfirmed').length} ` +
      `durationMs=${(performance.now() - started).toFixed(1)}`
  )
  const summary = onTimeline
    ? `Added ${created} stem ${created === 1 ? 'track' : 'tracks'} from ${sourceName}`
    : `Extracted ${created} ${created === 1 ? 'stem' : 'stems'} from ${sourceName} to the library`
  if (failed.length || unplaced.length) {
    const labels = (stems: StemName[]): string => stems.map((stem) => STEM_LABELS[stem]).join(', ')
    const failure = unplaced.length
      ? `Could not add stem tracks from ${sourceName}`
      : `Could not create stems from ${sourceName}`
    const details = [created ? summary : failure]
    if (failed.length) details.push(`Could not import: ${labels(failed)}`)
    if (unplaced.length) details.push(`In the library but not placed on tracks: ${labels(unplaced)}`)
    notifications.pushError(details.join('. '))
  } else if (created > 0) {
    notifications.pushInfo(summary)
  } else if (!placements.some((p) => p.status === 'unconfirmed')) {
    notifications.pushError(`Could not create stems from ${sourceName}`)
  }
}
