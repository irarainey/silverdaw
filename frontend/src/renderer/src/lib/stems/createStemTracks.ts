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
import { resolveLibraryItemMediaId, useLibraryStore } from '@/stores/libraryStore'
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
  imported: Set<StemName>
  placements: Map<StemName, StemPlacement>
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
    imported: new Set<StemName>(),
    placements: new Map<StemName, StemPlacement>(),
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

/** Import a single stem into the library (and, for timeline jobs, place it on a
 *  new track). Returns true when the stem was imported. */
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
    const label = STEM_LABELS[stem]
    const name = `${label} ${STEM_NAME_SEPARATOR} ${target.sourceName}`
    finishStep('library-import')
    delegatedImport = true
    const itemId = await importAudioIntoLibrary(opened, {
      signal,
      attribution: stemFile.attribution,
      kind: 'stem',
      // Name mirrors the stem's track name ("<part> — <source>") so the library
      // item reads as a distinct, source-tagged file. The leading part (before
      // the first " — ") is what the info dialog extracts as the stem type.
      name,
      derivedFrom: {
        sourceItemId: target.sourceItemId,
        sourceClipId: target.clipId,
        // The separation extracted [inMs, …) of the source, so the stem WAV begins
        // at source-time `inMs`. Recording it here (a) lets the backend shift the
        // inherited beat grid onto the stem's timeline and (b) keeps provenance
        // accurate. Stem clip placement still uses inMs 0 (only library-clips read
        // this for placement), so the stem plays from its own start.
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

    if (target.clipId !== undefined) {
      finishStep('placement')
      const placementStarted = started
      const result = await placeStemClip(target, audio, label, name, signal)
      job.placements.set(stem, result)
      if (result.status === 'unconfirmed') {
        const { jobId } = job
        result.onConfirmed = (ok) => {
          log.info('stem-perf', `late-placement ${fields} placed=${ok} durationMs=${(performance.now() - placementStarted).toFixed(1)}`)
          setStemImportStatus(jobId, stem, ok ? 'placed' : 'library')
        }
      }
      if (result.status === 'failed' && !signal.aborted) log.error('stems', `Could not place ${stem} on the timeline`)
    }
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
  const tracked = performStemImport(job, stemFile).then((imported) => {
    job.imports.delete(stemFile.stem)
    const placement = job.placements.get(stemFile.stem)?.status
    log.info(
      'stem-perf',
      `import ${fields} imported=${imported} placement=${placement ?? 'none'} aborted=${job.controller.signal.aborted} ` +
        `count=${job.imported.size} durationMs=${(performance.now() - started).toFixed(1)}`
    )
    if (!job.controller.signal.aborted) {
      const status = placement === 'placed' || placement === 'unconfirmed' ? placement : 'library'
      setStemImportStatus(job.jobId, stemFile.stem, imported ? status : 'retry')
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
  useLibraryStore().beginImportBatch(1)
  await startStemImport(job, payload, 'partial')
}

/** Final pass on STEM_READY: import any stem not already added incrementally, then
 *  report the per-job summary and forget the job's state. */
export async function createTracksFromStems(payload: StemReadyPayload): Promise<void> {
  const job = jobs.get(payload.jobId)
  if (!job) return
  const started = performance.now()
  const library = useLibraryStore()
  const notifications = useNotificationsStore()

  const inFlightAtReady = job.imports.size
  await Promise.all(job.imports.values())
  if (job.controller.signal.aborted) return

  // A failed partial import is eligible for the final ready payload's one retry.
  const files = new Map(payload.stems.map((file) => [file.stem, file]))
  const pending = [...files.values()].filter(({ stem }) => !job.imported.has(stem))
  if (pending.length > 0) library.beginImportBatch(pending.length)
  // Drain every reserved slot, including unread files if the job is abandoned.
  for (const stemFile of pending) {
    await startStemImport(job, stemFile, 'ready')
  }
  if (job.controller.signal.aborted) return

  const onTimeline = job.target.clipId !== undefined
  const placements = [...job.placements.values()]
  const created = onTimeline ? placements.filter((p) => p.status === 'placed').length : job.imported.size
  const failed = job.requested.filter((stem) => !job.imported.has(stem))
  const unplaced = onTimeline
    ? [...job.imported].filter((stem) => (job.placements.get(stem)?.status ?? 'failed') === 'failed')
    : []
  const sourceName = job.target.sourceName
  jobs.delete(payload.jobId)
  log.info(
    'stem-perf',
    `ready-imports job=${payload.jobId} missing=${pending.length} awaited=${inFlightAtReady} ` +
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
