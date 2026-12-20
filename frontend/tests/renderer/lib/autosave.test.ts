import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

import { clearAutosaveBucket, startAutosaveManager, stopAutosaveManager } from '@/lib/autosave'
import { log } from '@/lib/log'
import { useAppStore } from '@/stores/appStore'
import { useProjectStore } from '@/stores/projectStore'

// The e2e tier seeds autosave buckets and asserts how startup *reads* them
// (e2e/journeys/autosave-recovery.e2e.ts). This spec owns the other half — the
// writer that produces those buckets — because its guarantees are ordering and
// ownership rules that a real crash cannot be asked to reproduce on demand.

const PROJECT_ID = 'proj-1'

const resolveAutosaveDir = vi.fn((projectId: string) =>
  Promise.resolve({ dir: `/autosave/${projectId}`, filePath: `/autosave/${projectId}/autosave.silverdaw` })
)
const writeAutosaveManifest = vi.fn(
  (_manifest: { projectId: string; pending: boolean }) => Promise.resolve(true)
)
const clearAutosave = vi.fn(() => Promise.resolve(true))

/** Puts the stores in the one state that makes the manager tick immediately. */
function armAutosave(): ReturnType<typeof useProjectStore> {
  const project = useProjectStore()
  const app = useAppStore()
  app.autosaveEnabled = true
  project.projectId = PROJECT_ID
  project.projectName = 'My Mix'
  project.currentFilePath = 'C:\\Projects\\My Mix\\My Mix.silverdaw'
  project.isDirty = true
  return project
}

/** Lets the manager's immediate tick run to completion. */
async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0))
  await new Promise((r) => setTimeout(r, 0))
}

describe('autosave writer', () => {
  // The manager resolves its stores from the pinia it is handed, so the spec must
  // arm that same instance — arming the active one and passing a fresh one would
  // leave every assertion vacuously green.
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    resolveAutosaveDir.mockClear()
    writeAutosaveManifest.mockClear()
    clearAutosave.mockClear()
    // @ts-expect-error — minimal preload surface for the autosave writer.
    globalThis.window = { silverdaw: { resolveAutosaveDir, writeAutosaveManifest, clearAutosave } }
  })

  afterEach(() => {
    stopAutosaveManager()
    // @ts-expect-error — tear down the injected global.
    delete globalThis.window
  })

  it('publishes the completed manifest only after the snapshot succeeds', async () => {
    const project = armAutosave()
    const autosaveAndWait = vi.fn(() => Promise.resolve({ ok: true }))
    project.autosaveAndWait = autosaveAndWait

    startAutosaveManager(pinia)
    await flush()

    expect(writeAutosaveManifest).toHaveBeenCalledTimes(1)
    expect(writeAutosaveManifest.mock.calls[0]![0]).toMatchObject({ pending: false })
    const saveOrder = autosaveAndWait.mock.invocationCallOrder[0]!
    const manifestOrder = writeAutosaveManifest.mock.invocationCallOrder[0]!
    expect(saveOrder).toBeLessThan(manifestOrder)
  })

  it('does not publish a manifest when the engine fails to write the snapshot', async () => {
    const project = armAutosave()
    project.autosaveAndWait = vi.fn(() => Promise.resolve({ ok: false, error: 'engine gone' }))

    startAutosaveManager(pinia)
    await flush()

    expect(writeAutosaveManifest).not.toHaveBeenCalled()
  })

  it('reports a failed manifest confirmation instead of claiming the tick succeeded', async () => {
    const project = armAutosave()
    project.autosaveAndWait = vi.fn(() => Promise.resolve({ ok: true }))
    vi.clearAllMocks()
    writeAutosaveManifest.mockResolvedValueOnce(false)

    startAutosaveManager(pinia)
    await flush()

    expect(log.warn).toHaveBeenCalledWith(
      'autosave',
      expect.stringContaining('writeAutosaveManifest(confirmed) failed')
    )
    expect(log.debug).not.toHaveBeenCalledWith('autosave', expect.stringContaining('tick ok'))
  })

  it('does not confirm a bucket the project no longer owns', async () => {
    const project = armAutosave()
    // The user opens a different project while the write is in flight. Confirming now
    // would advertise the new project's data under the old project's identity, and
    // recovery would later offer it as the old project.
    project.autosaveAndWait = vi.fn(async () => {
      project.projectId = 'proj-2'
      return { ok: true }
    })

    startAutosaveManager(pinia)
    await flush()

    // Swapping the project re-arms the timer, so a tick for the *new* project is
    // expected and fine. The guarantee is narrower and is the one that matters:
    // nothing ever confirms a bucket under the old project's identity, because
    // recovery would then offer the new project's data as the old project's.
    const oldProjectManifests = writeAutosaveManifest.mock.calls.filter(
      ([manifest]) => manifest.projectId === PROJECT_ID
    )
    expect(oldProjectManifests).toHaveLength(0)
  })

  it('does not send a stale write when the project changes during directory lookup', async () => {
    const project = armAutosave()
    project.autosaveAndWait = vi.fn(async () => ({ ok: true }))
    startAutosaveManager(pinia)
    expect(resolveAutosaveDir).toHaveBeenCalledWith(PROJECT_ID)
    project.projectId = 'proj-2'
    await flush()

    expect(project.autosaveAndWait).toHaveBeenCalledTimes(1)
    expect(project.autosaveAndWait).toHaveBeenCalledWith('/autosave/proj-2/autosave.silverdaw')
  })

  it('cancels a pending directory lookup when discarding the dirty project', async () => {
    const project = armAutosave()
    project.autosaveAndWait = vi.fn(async () => ({ ok: true }))
    startAutosaveManager(pinia)
    await expect(clearAutosaveBucket(PROJECT_ID)).resolves.toBe(true)
    await flush()

    expect(clearAutosave).toHaveBeenCalledWith(PROJECT_ID)
    expect(project.autosaveAndWait).not.toHaveBeenCalled()
    expect(writeAutosaveManifest).not.toHaveBeenCalled()
  })

  it('drains an outstanding snapshot without publishing it after discard', async () => {
    const project = armAutosave()
    let finish!: () => void
    project.autosaveAndWait = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => {
      finish = () => resolve({ ok: true })
    }))
    startAutosaveManager(pinia)
    await flush()
    const clearing = clearAutosaveBucket(PROJECT_ID)
    expect(clearAutosave).not.toHaveBeenCalled()
    finish()
    await expect(clearing).resolves.toBe(true)
    expect(writeAutosaveManifest).not.toHaveBeenCalled()
    expect(clearAutosave).toHaveBeenCalledTimes(1)
  })

  it('waits for an already publishing manifest before removing its bucket', async () => {
    const project = armAutosave()
    project.autosaveAndWait = vi.fn(async () => ({ ok: true }))
    let finish!: () => void
    writeAutosaveManifest.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      finish = () => resolve(true)
    }))
    startAutosaveManager(pinia)
    await flush()
    const clearing = clearAutosaveBucket(PROJECT_ID)
    expect(clearAutosave).not.toHaveBeenCalled()
    finish()
    await expect(clearing).resolves.toBe(true)
    expect(clearAutosave).toHaveBeenCalledTimes(1)
  })

  it('takes an immediate snapshot of a fresh edit once the previous save finishes cleanup', async () => {
    const project = armAutosave()
    project.isDirty = false
    project.autosaveAndWait = vi.fn(async () => ({ ok: true }))
    let finish!: () => void
    clearAutosave.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      finish = () => resolve(true)
    }))
    startAutosaveManager(pinia)
    const cleanup = clearAutosaveBucket(PROJECT_ID)
    project.isDirty = true
    await flush()
    expect(project.autosaveAndWait).not.toHaveBeenCalled()
    finish()
    await cleanup
    await flush()
    expect(writeAutosaveManifest).toHaveBeenCalledTimes(1)
  })

  it('does not write while engine recovery is in flight', async () => {
    const project = armAutosave()
    project.recoveryInFlight = true
    project.autosaveAndWait = vi.fn(() => Promise.resolve({ ok: true }))

    startAutosaveManager(pinia)
    await flush()

    // Renderer and engine identities are transient mid-recovery, so a snapshot taken
    // now could be attributed to the wrong project.
    expect(writeAutosaveManifest).not.toHaveBeenCalled()
    expect(project.autosaveAndWait).not.toHaveBeenCalled()
  })
})
