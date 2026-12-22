import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { useAppMenuActions, type AppMenuActionsDeps } from '@/lib/app/useAppMenuActions'
import {
  beginStemSeparation,
  dismissStemClose,
  finishStemSeparation,
  markStemSeparationFinalizing,
  snapshotStemSeparationState
} from '@/lib/stemSeparationState'
import type { DiagnosticLogsResult } from '@shared/types'

const sendBridge = vi.fn()
vi.mock('@/lib/bridgeService', () => ({
  send: (...args: unknown[]) => sendBridge(...args)
}))
vi.mock('@/lib/log', () => ({
  flushLogBatch: vi.fn(async () => {}),
  log: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('@/stores/projectStore', () => ({
  // Effective duration ignores warp for these tests.
  effectiveClipDurationMs: (clip: { durationMs: number }) => clip.durationMs
}))
vi.mock('@/lib/timeline/zoomPresets', () => ({
  isZoomPresetAction: (a: string) => a.startsWith('view.zoomPreset:'),
  parseZoomPresetAction: (a: string) => Number.parseInt(a.split(':')[1] ?? '', 10) || null
}))
const openAndImportAudioFilesIntoLibrary = vi.fn()
vi.mock('@/lib/importAudio', () => ({
  openAndImportAudioFilesIntoLibrary: (...args: unknown[]) => openAndImportAudioFilesIntoLibrary(...args)
}))

const menuAction = vi.fn()
const clearRecentProjects = vi.fn()
const chooseProjectOpen = vi.fn()
const chooseProjectSaveAs = vi.fn()
const prepareProjectOpen = vi.fn()
const sendDiagnostics = vi.fn<() => Promise<DiagnosticLogsResult>>()

function makeDeps(overrides: { bridgeReady?: boolean; modalOpen?: boolean } = {}): {
  deps: AppMenuActionsDeps
  stores: {
    project: Record<string, ReturnType<typeof vi.fn> | unknown>
    transport: Record<string, unknown>
    ui: Record<string, ReturnType<typeof vi.fn>>
    library: Record<string, unknown>
    notifications: Record<string, ReturnType<typeof vi.fn>>
    appStore: Record<string, unknown>
  }
  refs: {
    aboutOpen: ReturnType<typeof ref<boolean>>
    preferencesOpen: ReturnType<typeof ref<boolean>>
    projectPropertiesOpen: ReturnType<typeof ref<boolean>>
    projectImportOpen: ReturnType<typeof ref<boolean>>
    exportMixdownOpen: ReturnType<typeof ref<boolean>>
    diagnosticsBusy: ReturnType<typeof ref<boolean>>
  }
  guard: ReturnType<typeof vi.fn>
  openRecentPath: ReturnType<typeof vi.fn>
} {
  const stores = {
    project: {
      currentFilePath: null as string | null,
      projectName: 'Untitled',
      selectedClipId: null as string | null,
      selectedClipIds: new Set<string>(),
      deleteSelectedClips: vi.fn(),
      duplicateSelectedClips: vi.fn(),
      selectedTrackId: null as string | null,
      durationMs: 10_000,
      clips: {} as Record<string, unknown>,
      tracks: [] as { id: string; clipIds: string[] }[],
      addTrack: vi.fn(),
      requestNewProject: vi.fn(),
      requestLoad: vi.fn(),
      requestUndo: vi.fn(),
      requestRedo: vi.fn(),
      cutSelectedClip: vi.fn(),
      copySelectedClip: vi.fn(),
      pasteClipAtPlayhead: vi.fn(),
      duplicateClip: vi.fn(),
      removeClip: vi.fn(),
      splitClipAt: vi.fn(),
      setProjectLengthMs: vi.fn(),
      clearAllMarkers: vi.fn(() => 0),
      saveAndWait: vi.fn(() => Promise.resolve({ ok: true }))
    },
    transport: { bridgeReady: overrides.bridgeReady ?? true, positionMs: 0 },
    ui: {
      requestTimelineZoom: vi.fn(),
      requestTimelineZoomTo: vi.fn(),
      toggleLibraryPanelCollapsed: vi.fn(),
      clampTimelineSelectionToDuration: vi.fn(() => false),
      persistTimelineSelectionView: vi.fn()
    },
    library: { byId: {} as Record<string, unknown> },
    notifications: { pushError: vi.fn(), pushInfo: vi.fn() },
    appStore: {
      recentProjects: [] as { path: string; name: string }[],
      finishProjectAction: vi.fn(),
      refreshRecentProjects: vi.fn()
    }
  }
  const refs = {
    aboutOpen: ref(false),
    preferencesOpen: ref(false),
    projectPropertiesOpen: ref(false),
    projectImportOpen: ref(false),
    exportMixdownOpen: ref(false),
    diagnosticsBusy: ref(false)
  }
  const guard = vi.fn((proceed: () => void) => proceed())
  const openRecentPath = vi.fn()

  const deps = {
    project: stores.project,
    transport: stores.transport,
    ui: stores.ui,
    library: stores.library,
    notifications: stores.notifications,
    appStore: stores.appStore,
    aboutOpen: refs.aboutOpen,
    preferencesOpen: refs.preferencesOpen,
    projectPropertiesOpen: refs.projectPropertiesOpen,
    sampleReportOpen: ref(false),
    projectImportOpen: refs.projectImportOpen,
    exportMixdownOpen: refs.exportMixdownOpen,
    openExportTracks: vi.fn(),
    diagnosticsBusy: refs.diagnosticsBusy,
    guardAgainstUnsavedChanges: guard,
    whenEngineReady: (run: () => void) => run(),
    isModalOpen: () => overrides.modalOpen === true,
    openRecentPath
  } as unknown as AppMenuActionsDeps

  return { deps, stores, refs, guard, openRecentPath }
}

beforeEach(() => {
  sendBridge.mockClear()
  menuAction.mockClear()
  chooseProjectOpen.mockReset()
  chooseProjectSaveAs.mockReset()
  prepareProjectOpen.mockReset()
  clearRecentProjects.mockClear()
  sendDiagnostics.mockReset()
  sendDiagnostics.mockResolvedValue({ ok: true, path: 'C:\\logs\\diagnostics.zip', zipped: true })
  ;(globalThis as unknown as { window: unknown }).window = {
    silverdaw: {
      menuAction,
      clearRecentProjects,
      chooseProjectOpen,
      chooseProjectSaveAs,
      prepareProjectOpen,
      sendDiagnostics,
      refreshRecentProjects: vi.fn()
    }
  }
})

describe('useAppMenuActions — handleMenuAction', () => {
  it('unlocks the project picker if the engine cannot accept New Project', () => {
    const { deps } = makeDeps()
    vi.mocked(deps.project.requestNewProject).mockReturnValue(false)
    useAppMenuActions(deps).handleMenuAction('file.newProject')
    expect(deps.appStore.finishProjectAction).toHaveBeenCalledOnce()
    expect(deps.notifications.pushError).toHaveBeenCalledOnce()
  })

  it('opens the About dialog even before the bridge is ready', () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('help.about')
    expect(h.refs.aboutOpen.value).toBe(true)
  })

  it('opens Preferences before the bridge is ready', () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.preferences')
    expect(h.refs.preferencesOpen.value).toBe(true)
  })

  it('sends diagnostics and toggles the busy spinner, even before the bridge is ready', async () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('help.sendDiagnostics')
    expect(h.refs.diagnosticsBusy.value).toBe(true)
    await vi.waitFor(() => expect(sendDiagnostics).toHaveBeenCalledTimes(1))
    // Let the resolved promise's finally() clear the spinner.
    await vi.waitFor(() => expect(h.refs.diagnosticsBusy.value).toBe(false))
    expect(h.refs.diagnosticsBusy.value).toBe(false)
    expect(h.stores.notifications.pushInfo).toHaveBeenCalledWith(
      expect.stringContaining('Attach the ZIP')
    )
  })

  it('ignores a second diagnostics request while one is already running', async () => {
    const h = makeDeps({ bridgeReady: true })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('help.sendDiagnostics')
    handleMenuAction('help.sendDiagnostics')
    await vi.waitFor(() => expect(sendDiagnostics).toHaveBeenCalledTimes(1))
  })

  it('surfaces diagnostics failures and clears the spinner', async () => {
    sendDiagnostics.mockResolvedValue({ ok: false, error: 'No logs could be copied.' })
    const h = makeDeps()
    useAppMenuActions(h.deps).handleMenuAction('help.sendDiagnostics')
    await vi.waitFor(() => expect(h.refs.diagnosticsBusy.value).toBe(false))
    expect(h.stores.notifications.pushError).toHaveBeenCalledWith('No logs could be copied.')
  })

  it('shows the retained folder and recovery instructions after ZIP failure', async () => {
    sendDiagnostics.mockResolvedValue({
      ok: true,
      path: 'C:\\logs\\diagnostics-folder',
      zipped: false,
      warning: 'Compress the prepared folder before attaching it.'
    })
    const h = makeDeps()
    useAppMenuActions(h.deps).handleMenuAction('help.sendDiagnostics')
    await vi.waitFor(() => expect(h.refs.diagnosticsBusy.value).toBe(false))
    expect(h.stores.notifications.pushInfo).toHaveBeenCalledWith(
      'Diagnostic folder ready: C:\\logs\\diagnostics-folder. Compress the prepared folder before attaching it.'
    )
  })

  it('surfaces rejected diagnostic IPC calls and clears the spinner', async () => {
    sendDiagnostics.mockRejectedValue(new Error('IPC failed'))
    const h = makeDeps()
    useAppMenuActions(h.deps).handleMenuAction('help.sendDiagnostics')
    await vi.waitFor(() => expect(h.refs.diagnosticsBusy.value).toBe(false))
    expect(h.stores.notifications.pushError).toHaveBeenCalledWith(
      expect.stringContaining('Diagnostic preparation failed')
    )
  })

  it('routes file.exit through the unsaved-changes guard when the bridge is ready', () => {
    const h = makeDeps({ bridgeReady: true })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.exit')
    expect(h.guard).toHaveBeenCalledTimes(1)
    expect(menuAction).toHaveBeenCalledWith('file.exitConfirmed')
  })

  it('file.exit bypasses the unsaved-changes guard and exits when the bridge is down', () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.exit')
    expect(h.guard).not.toHaveBeenCalled()
    expect(menuAction).toHaveBeenCalledWith('file.exitConfirmed')
  })

  it('app.requestClose routes through the unsaved-changes guard when the bridge is ready', () => {
    const h = makeDeps({ bridgeReady: true })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('app.requestClose')
    expect(h.guard).toHaveBeenCalledTimes(1)
    expect(menuAction).toHaveBeenCalledWith('app.confirmClose')
  })

  it('app.requestClose bypasses the guard and closes when the bridge is down', () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('app.requestClose')
    expect(h.guard).not.toHaveBeenCalled()
    expect(menuAction).toHaveBeenCalledWith('app.confirmClose')
  })

  it.each(['file.exit', 'app.requestClose'])('keeps separating when %s is declined', (action) => {
    const h = makeDeps()
    beginStemSeparation('job', { sourceItemId: 'src', sourceName: 'Song' }, ['vocals'])
    useAppMenuActions(h.deps).handleMenuAction(action)
    expect(snapshotStemSeparationState()?.closeRequest?.confirmed).toBe(false)
    dismissStemClose()
    finishStemSeparation('job')
    expect(h.guard).not.toHaveBeenCalled()
    expect(menuAction).not.toHaveBeenCalled()
  })

  it('runs the unsaved-changes guard only once after final imports finish', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    beginStemSeparation('job', { sourceItemId: 'src', sourceName: 'Song' }, ['drums'])
    markStemSeparationFinalizing('job')
    handleMenuAction('app.requestClose')
    handleMenuAction('file.exit')
    expect(h.guard).not.toHaveBeenCalled()
    expect(menuAction).not.toHaveBeenCalled()
    finishStemSeparation('job')
    expect(h.guard).toHaveBeenCalledTimes(1)
    expect(menuAction).toHaveBeenCalledExactlyOnceWith('app.confirmClose')
  })

  it('drops non-essential actions while the bridge is not ready', () => {
    const h = makeDeps({ bridgeReady: false })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.addTrack')
    expect(h.stores.project.addTrack).not.toHaveBeenCalled()
  })

  it('addTrack creates a track once ready', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.addTrack')
    expect(h.stores.project.addTrack).toHaveBeenCalledTimes(1)
  })

  it('importToLibrary opens the audio import flow', () => {
    openAndImportAudioFilesIntoLibrary.mockClear()
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.importToLibrary')
    expect(openAndImportAudioFilesIntoLibrary).toHaveBeenCalledTimes(1)
  })

  it('opens the project import dialog', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.importFromProject')
    expect(h.refs.projectImportOpen.value).toBe(true)
  })

  it('view.zoomIn is suppressed behind a modal', () => {
    const h = makeDeps({ modalOpen: true })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('view.zoomIn')
    expect(h.stores.ui.requestTimelineZoom).not.toHaveBeenCalled()
  })

  it('view.zoomIn zooms when no modal is open', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('view.zoomIn')
    expect(h.stores.ui.requestTimelineZoom).toHaveBeenCalledWith('in')
  })

  it('a zoom preset routes to requestTimelineZoomTo', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('view.zoomPreset:200')
    expect(h.stores.ui.requestTimelineZoomTo).toHaveBeenCalledWith(200)
  })

  it('view.toggleLibraryPanel toggles the library/FX panel', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('view.toggleLibraryPanel')
    expect(h.stores.ui.toggleLibraryPanelCollapsed).toHaveBeenCalledTimes(1)
  })

  it('file.exportMixdown opens the export dialog', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.exportMixdown')
    expect(h.refs.exportMixdownOpen.value).toBe(true)
  })

  it('file.save with no path recurses into Save As', () => {
    const h = makeDeps()
    chooseProjectSaveAs.mockResolvedValue(null)
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.save')
    expect(chooseProjectSaveAs).toHaveBeenCalledTimes(1)
  })

  it('file.save with a path saves in place', () => {
    const h = makeDeps()
    h.stores.project.currentFilePath = 'C:/p.silverdaw'
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.save')
    expect(h.stores.project.saveAndWait).toHaveBeenCalledWith('C:/p.silverdaw', false)
  })

  it('file.openRecentByIndex opens the mirrored MRU path', () => {
    const h = makeDeps()
    h.stores.appStore.recentProjects = [
      { path: 'C:/a.silverdaw', name: 'A' },
      { path: 'C:/b.silverdaw', name: 'B' }
    ]
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.openRecentByIndex:1')
    expect(h.openRecentPath).toHaveBeenCalledWith('C:/b.silverdaw')
  })

  it('edit.deleteClip removes the selected clip', () => {
    const h = makeDeps()
    h.stores.project.selectedClipId = 'c1'
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.deleteClip')
    expect(h.stores.project.removeClip).toHaveBeenCalledWith('c1')
  })

  it('edit.splitAtPlayhead splits the clip under the playhead', () => {
    const h = makeDeps()
    h.stores.transport.positionMs = 500
    h.stores.project.selectedTrackId = 't1'
    h.stores.project.tracks = [{ id: 't1', clipIds: ['c1'] }]
    h.stores.project.clips = { c1: { id: 'c1', startMs: 0, durationMs: 1000, libraryItemId: 'lib1' } }
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.splitAtPlayhead')
    expect(h.stores.project.splitClipAt).toHaveBeenCalledWith('c1', 500)
  })

  it('edit.splitAtPlayhead delegates a saved ("clip"-kind) clip to splitClipAt (which surfaces the toast) rather than silently skipping it', () => {
    // Regression: the handler used to pre-filter clips whose library item was a
    // saved clip, so Split silently did nothing on a track built from saved clips.
    // It must now still hand the clip to splitClipAt, which owns the rejection.
    const h = makeDeps()
    h.stores.transport.positionMs = 500
    h.stores.project.selectedTrackId = 't1'
    h.stores.project.tracks = [{ id: 't1', clipIds: ['c1'] }]
    h.stores.project.clips = { c1: { id: 'c1', startMs: 0, durationMs: 1000, libraryItemId: 'lib1' } }
    h.stores.library.byId = { lib1: { id: 'lib1', kind: 'clip' } }
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.splitAtPlayhead')
    expect(h.stores.project.splitClipAt).toHaveBeenCalledWith('c1', 500)
  })

  it('cropProjectToLastClip with no clips notifies instead of cropping', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.cropProjectToLastClip')
    expect(h.stores.notifications.pushInfo).toHaveBeenCalled()
    expect(h.stores.project.setProjectLengthMs).not.toHaveBeenCalled()
  })

  it('cropProjectToLastClip crops to the latest clip end and notifies the backend', () => {
    const h = makeDeps()
    h.stores.project.clips = { c1: { startMs: 0, durationMs: 4000, libraryItemId: 'lib1' } }
    // setProjectLengthMs mutates durationMs to simulate the store clamp.
    ;(h.stores.project.setProjectLengthMs as ReturnType<typeof vi.fn>).mockImplementation((ms: number) => {
      h.stores.project.durationMs = ms
    })
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.cropProjectToLastClip')
    expect(h.stores.project.setProjectLengthMs).toHaveBeenCalledWith(4000)
    expect(sendBridge).toHaveBeenCalledWith('PROJECT_SET_LENGTH', { lengthMs: 4000 })
  })

  it('clearAllMarkers with no markers notifies instead of clearing', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.clearAllMarkers')
    expect(h.stores.project.clearAllMarkers).toHaveBeenCalledTimes(1)
    expect(h.stores.notifications.pushInfo).toHaveBeenCalledWith(
      'No markers on the timeline — nothing to clear.'
    )
  })

  it('clearAllMarkers reports how many markers were cleared', () => {
    const h = makeDeps()
    ;(h.stores.project.clearAllMarkers as ReturnType<typeof vi.fn>).mockReturnValue(3)
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('edit.clearAllMarkers')
    expect(h.stores.notifications.pushInfo).toHaveBeenCalledWith('3 markers cleared.')
  })

  it('file.clearRecentProjects clears the MRU', () => {
    const h = makeDeps()
    const { handleMenuAction } = useAppMenuActions(h.deps)
    handleMenuAction('file.clearRecentProjects')
    expect(clearRecentProjects).toHaveBeenCalledTimes(1)
  })
})
