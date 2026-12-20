// Background autosave writer: ticks while enabled, dirty, and assigned a projectId.
// Publishes a completed manifest only after the backend's atomic project write
// succeeds, preserving the previous recoverable snapshot during a new tick.
// Startup recovery reads buckets elsewhere; this module owns writes and cleanup.

import type { Pinia } from 'pinia'
import { watch, type WatchStopHandle } from 'vue'
import { useProjectStore } from '@/stores/projectStore'
import { useAppStore } from '@/stores/appStore'
import { log } from '@/lib/log'

let started = false
let timerId: ReturnType<typeof setInterval> | null = null
let stopWatchers: Array<WatchStopHandle> = []
let pinia: Pinia | null = null
let generation = 0
const writes = new Map<string, Promise<void>>()
const cleanups = new Map<string, Promise<boolean>>()

/** Minimum tick interval, even if preferences bypass main's clamp. */
const MIN_TICK_MS = 5000

function clearTimer(): void {
  generation++
  if (timerId !== null) {
    clearInterval(timerId)
    timerId = null
  }
}

async function performTick(immediate: boolean): Promise<void> {
  if (!pinia) return
  const project = useProjectStore(pinia)
  // Recovery makes renderer/engine identity transient; never write then.
  if (project.recoveryInFlight) {
    log.debug('autosave', 'tick skipped — engine recovery in flight')
    return
  }
  if (!project.isDirty) return
  const projectId = project.projectId
  if (!projectId) return
  const sessionId = project.projectSessionId
  const tickGeneration = generation
  const isCurrent = (): boolean =>
    generation === tickGeneration &&
    project.projectId === projectId &&
    project.projectSessionId === sessionId &&
    project.isDirty &&
    !project.recoveryInFlight

  // A fresh edit just after Save still needs its first snapshot once cleanup finishes.
  const pending = cleanups.get(projectId) ?? writes.get(projectId)
  if (pending) {
    if (!immediate) return
    await pending
    if (!isCurrent()) return
  }

  // Main owns autosave paths so the renderer cannot escape the bucket root.
  const dirInfo = await window.silverdaw.resolveAutosaveDir(projectId)
  if (!isCurrent() || writes.has(projectId)) return
  if (!dirInfo) {
    log.warn('autosave', `resolveAutosaveDir failed for ${projectId}`)
    return
  }

  const write = writeSnapshot(project, projectId, dirInfo.filePath, isCurrent)
  writes.set(projectId, write)
  try {
    await write
  } finally {
    writes.delete(projectId)
  }
}

async function writeSnapshot(
  project: ReturnType<typeof useProjectStore>,
  projectId: string,
  filePath: string,
  isCurrent: () => boolean
): Promise<void> {
  const originalPath = project.currentFilePath
  const projectName = project.projectName
  const result = await project.autosaveAndWait(filePath)
  if (!result.ok) {
    log.warn('autosave', `PROJECT_AUTOSAVE failed: ${result.error ?? 'unknown'}`)
    return
  }

  // Confirm only if the same project still owns the bucket.
  if (!isCurrent()) {
    log.debug('autosave', `discarding stale manifest update for ${projectId}`)
    return
  }
  const confirmed = await window.silverdaw.writeAutosaveManifest({
    projectId,
    originalPath,
    projectName,
    savedAtIso: new Date().toISOString(),
    pending: false
  })
  if (!confirmed) {
    log.warn('autosave', `writeAutosaveManifest(confirmed) failed for ${projectId}`)
    return
  }
  log.debug('autosave', `tick ok project=${projectId} path=${filePath}`)
}

function tick(immediate = false): void {
  void performTick(immediate).catch((err: unknown) => log.warn('autosave', `tick failed: ${String(err)}`))
}

function restartTimer(): void {
  clearTimer()
  if (!pinia) return
  const app = useAppStore(pinia)
  const project = useProjectStore(pinia)
  if (!app.autosaveEnabled) return
  if (!project.isDirty) return
  if (!project.projectId) return
  const intervalMs = Math.max(MIN_TICK_MS, app.autosaveIntervalSeconds * 1000)
  // Tick immediately so newly dirty projects get a prompt first snapshot.
  tick(true)
  timerId = setInterval(tick, intervalMs)
  log.debug('autosave', `started timer intervalMs=${intervalMs}`)
}

/** Start the autosave manager; subsequent calls are no-ops. */
export function startAutosaveManager(piniaInstance: Pinia): void {
  if (started) return
  started = true
  pinia = piniaInstance
  const project = useProjectStore(pinia)
  const app = useAppStore(pinia)

  // These inputs independently determine whether the timer runs.
  stopWatchers.push(
    watch(
      () => [
        project.isDirty,
        project.projectId,
        project.projectSessionId,
        project.recoveryInFlight,
        app.autosaveEnabled,
        app.autosaveIntervalSeconds
      ],
      restartTimer,
      { immediate: true }
    )
  )

  // Clean up the previous project bucket after safe project transitions.
  stopWatchers.push(
    watch(
      () => project.previousProjectId,
      (oldId) => {
        if (!oldId) return
        if (oldId === project.projectId) return
        // Recovery preserves all buckets; the empty reconnect can rotate ids.
        if (project.recoveryInFlight) {
          project.previousProjectId = null
          return
        }
        void clearAutosaveBucket(oldId).then((ok) => {
          if (ok) log.debug('autosave', `cleared previous bucket ${oldId}`)
        })
        project.previousProjectId = null
      }
    )
  )
}

/** Invalidate unresolved ticks, then drain any engine write or manifest IPC before deletion. */
export async function clearAutosaveBucket(projectId: string | null): Promise<boolean> {
  if (!projectId) return true
  const existing = cleanups.get(projectId)
  if (existing) return existing
  if (pinia && useProjectStore(pinia).projectId === projectId) generation++
  const cleanup = removeBucket(projectId)
  cleanups.set(projectId, cleanup)
  try {
    return await cleanup
  } finally {
    cleanups.delete(projectId)
  }
}

async function removeBucket(projectId: string): Promise<boolean> {
  const write = writes.get(projectId)
  if (write) {
    // A rejected IPC has finished too; it must not prevent the requested cleanup.
    await write.catch((err: unknown) => log.warn('autosave', `write failed before cleanup: ${String(err)}`))
  }
  try {
    const cleared = await window.silverdaw.clearAutosave(projectId)
    if (!cleared) log.warn('autosave', `could not clear bucket ${projectId}`)
    return cleared
  } catch (err) {
    log.warn('autosave', `could not clear bucket ${projectId}: ${String(err)}`)
    return false
  }
}

/** Tear down the autosave manager. */
export function stopAutosaveManager(): void {
  clearTimer()
  for (const stop of stopWatchers) stop()
  stopWatchers = []
  started = false
  pinia = null
}
