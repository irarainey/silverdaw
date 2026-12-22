import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectBridgeHandlers } from '@/lib/bridge/handlers/projectHandlers'
import { beginStemSeparation, snapshotStemSeparationState } from '@/lib/stemSeparationState'
import { createTracksFromStems, registerStemJob } from '@/lib/stems/createStemTracks'
import { send } from '@/lib/bridgeService'
import { useAppStore } from '@/stores/appStore'
import { useAudioDeviceStore } from '@/stores/audioDeviceStore'
import { useBackspinSettingsStore } from '@/stores/backspinSettingsStore'
import { useBrakeSettingsStore } from '@/stores/brakeSettingsStore'
import { useScratchRealismSettingsStore } from '@/stores/scratchRealismSettingsStore'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { useProjectStore } from '@/stores/projectStore'
import { useScratchEditorStore } from '@/stores/scratchEditorStore'
import { useScratchSessionStore } from '@/stores/scratchSessionStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'
import type { ProjectStatePayload } from '@shared/bridge-protocol'

vi.mock('@/lib/bridgeService', () => ({
  send: vi.fn()
}))
vi.mock('@/lib/engineRecovery', () => ({
  onProjectStateApplied: vi.fn()
}))
vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

const emptySnapshot: ProjectStatePayload = {
  filePath: null,
  name: 'Untitled',
  tracks: []
}

describe('project bridge handlers', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('window', { silverdaw: { confirmActiveProject: vi.fn() } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('invalidates a stem import on replacement, not on an ordinary snapshot', async () => {
    const target = { sourceItemId: 'source', sourceName: 'Song', clipId: 'clip' }
    const readAudioFile = vi.fn()
    Object.assign(window.silverdaw, { readAudioFile })
    vi.mocked(send).mockReturnValueOnce(true)
    registerStemJob('old', target, ['drums'])
    beginStemSeparation('old', target, ['drums'])
    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)
    expect(snapshotStemSeparationState()?.jobId).toBe('old')
    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, reset: true })
    expect(snapshotStemSeparationState()).toBeNull()
    expect(send).toHaveBeenCalledWith('STEM_SEPARATE_CANCEL', { jobId: 'old' })
    await createTracksFromStems({
      jobId: 'old', clipId: 'clip', sourceName: 'Song',
      stems: [{ stem: 'drums', filePath: 'C:\\stems\\drums.wav' }]
    })
    expect(readAudioFile).not.toHaveBeenCalled()
  })

  it('confirms project replacement and successful saves but not rejected or incremental state', () => {
    const path = 'C:\\Projects\\Mix.silverdaw'
    const other = 'C:\\Projects\\Rejected.silverdaw'
    const snapshot = { ...emptySnapshot, filePath: path, name: 'Mix' }
    vi.spyOn(useAppStore(), 'refreshRecentProjects').mockResolvedValue()
    const notifySaveAck = vi.spyOn(useProjectStore(), 'notifySaveAck')
    const hydrate = vi.spyOn(useProjectStore(), 'applyProjectStateSnapshot')
    projectBridgeHandlers.PROJECT_STATE({ ...snapshot, reset: true })
    expect(window.silverdaw.confirmActiveProject).toHaveBeenCalledBefore(hydrate)
    projectBridgeHandlers.PROJECT_LOAD_FAILED({ filePath: other, error: 'Unreadable' })
    projectBridgeHandlers.PROJECT_SAVED({
      filePath: other,
      ok: false,
      error: 'Disk full',
      requestId: 'save-request-1'
    })
    projectBridgeHandlers.PROJECT_SAVED({ filePath: path, ok: true })
    projectBridgeHandlers.PROJECT_STATE(snapshot)
    projectBridgeHandlers.PROJECT_STATE({ ...snapshot, reset: true })
    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, reset: true })

    expect(vi.mocked(window.silverdaw.confirmActiveProject).mock.calls).toEqual([
      [path, 'Mix', true], [path, 'Mix', false], [path, 'Mix', true], [null, 'Untitled', true]
    ])
    expect(notifySaveAck).toHaveBeenCalledWith('save-request-1', false, 'Disk full')
  })

  it('adopts the engine session and routes autosave replies by request ID', () => {
    const project = useProjectStore()
    const ack = vi.spyOn(project, 'notifySaveAck')
    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, projectSessionId: 'session-a', reset: true })
    expect(project.projectSessionId).toBe('session-a')
    projectBridgeHandlers.PROJECT_AUTOSAVED({ filePath: 'autosave.silverdaw', requestId: 'tick-1', ok: true })
    expect(ack).toHaveBeenCalledWith('tick-1', true, undefined)
  })

  it('re-applies backend-scoped preferences only once per bridge connection', () => {
    const audioDevices = useAudioDeviceStore()
    const midiDevices = useMidiDeviceStore()
    const brakeSettings = useBrakeSettingsStore()
    const backspinSettings = useBackspinSettingsStore()
    const scratchRealismSettings = useScratchRealismSettingsStore()
    const ui = useUiStore()
    const requestAudioDevices = vi.spyOn(audioDevices, 'requestInitialList').mockImplementation(() => {})
    const applyKeepAwake = vi.spyOn(audioDevices, 'applyKeepAwakeOnReady').mockResolvedValue()
    const applyMidiInputs = vi.spyOn(midiDevices, 'applyEnabledInputsOnReady').mockResolvedValue()
    const applyBrake = vi.spyOn(brakeSettings, 'applyBrakeSettingsOnReady').mockResolvedValue()
    const applyBackspin = vi.spyOn(backspinSettings, 'applyBackspinSettingsOnReady').mockResolvedValue()
    const applyScratchRealism = vi.spyOn(scratchRealismSettings, 'applyScratchRealismOnReady').mockResolvedValue()
    const syncSeedTempo = vi.spyOn(ui, 'syncSeedTempoPrefToBackend').mockImplementation(() => {})

    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)
    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)

    expect(requestAudioDevices).toHaveBeenCalledTimes(1)
    expect(applyKeepAwake).toHaveBeenCalledTimes(1)
    expect(applyMidiInputs).toHaveBeenCalledTimes(1)
    expect(applyBrake).toHaveBeenCalledTimes(1)
    expect(applyBackspin).toHaveBeenCalledTimes(1)
    expect(applyScratchRealism).toHaveBeenCalledTimes(1)
    expect(syncSeedTempo).toHaveBeenCalledTimes(1)

    useTransportStore().setConnected(false)
    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)

    expect(requestAudioDevices).toHaveBeenCalledTimes(2)
    expect(applyMidiInputs).toHaveBeenCalledTimes(2)
  })

  it('clears playback and transient MIDI holds when a snapshot replaces the project', () => {
    const transport = useTransportStore()
    transport.setPlaybackState(true)
    transport.beginMidiPlaybackHold('ddj-rb:2')

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, reset: true })

    expect(transport.isPlaying).toBe(false)
    expect(transport.midiPlaybackHoldActive).toBe(false)
    expect(transport.midiPlaybackHoldSources).toEqual([])
    // Adopted from the backend, not requested locally, so nothing is left in flight to
    // make the next PLAYHEAD_UPDATE wait out the settle window.
    expect(transport.playIntentAt).toBeNull()
  })

  it('clears playback after an undo/redo rebuild, which stops the engine', () => {
    // The full-rebuild undo path calls engine.stop() and then broadcasts a soft-replace
    // snapshot. PlayheadEmitter would re-assert the stop anyway, but not before the UI
    // had shown playback that had already ended.
    const transport = useTransportStore()
    transport.setPlaybackState(true)

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, softReplace: true })

    expect(transport.isPlaying).toBe(false)
  })

  it('leaves live playback alone for an edit snapshot', () => {
    // Reported: bypassing a plugin mid-playback flipped the UI to stopped and rewound
    // the ruler, then caught up ~2s later. The plugin commands re-broadcast the whole
    // project, and every snapshot used to be treated as a transport event.
    const transport = useTransportStore()
    transport.setBridgeReady(true)
    transport.setPlaybackState(true)
    transport.setPosition(30_000)
    transport.beginMidiPlaybackHold('ddj-rb:2')

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, playheadMs: 0 })

    expect(transport.isPlaying).toBe(true)
    expect(transport.positionMs).toBe(30_000)
    expect(transport.midiPlaybackHoldSources).toEqual(['ddj-rb:2'])
  })

  it('restores the persisted playhead on the first snapshot of a connection', () => {
    // The connect contract: a renderer reload rejoins the engine and has to get its
    // position back from the snapshot rather than waiting for playback to move it.
    const transport = useTransportStore()

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, playheadMs: 12_000 })

    expect(transport.positionMs).toBe(12_000)
  })

  it('closes and clears the scratch editor on a project reset', () => {
    const editor = useScratchEditorStore()
    const scratch = useScratchSessionStore()
    editor.openClip('clip-old')
    scratch.applyState({
      protocolVersion: 1,
      sessionId: 'scratch-old',
      clipId: 'clip-old',
      status: 'ready',
      positionUs: 0,
      durationUs: 1_000_000,
      platterTurns: 0,
      playbackRate: 0,
      crossfader: 0,
      ownerDeviceIdentifier: null,
      ownerDeck: null,
      touched: false
    })

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, reset: true })

    expect(editor.isOpen).toBe(false)
    expect(scratch.current).toBe(null)
  })

  it('keeps the scratch editor open for a non-reset state refresh', () => {
    const editor = useScratchEditorStore()
    editor.openClip('clip-current')

    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)

    expect(editor.isOpen).toBe(true)
  })

  it('keeps a pending start-screen action locked through the initial boot snapshot', () => {
    // The boot snapshot is what releases an action deferred until the engine is
    // ready, so clearing the lock on it would unlock the start screen in the very
    // tick the action fires — letting a second click replace the first.
    const app = useAppStore()
    app.beginProjectAction('new')

    projectBridgeHandlers.PROJECT_STATE(emptySnapshot)

    expect(app.pendingProjectAction).toBe('new')
    expect(app.startScreenDismissed).toBe(false)
  })

  it('releases a pending start-screen action once the requested project replaces state', () => {
    const app = useAppStore()
    app.beginProjectAction('new')

    projectBridgeHandlers.PROJECT_STATE({ ...emptySnapshot, reset: true })

    expect(app.pendingProjectAction).toBeNull()
    expect(app.startScreenDismissed).toBe(true)
  })

  it('releases a pending start-screen action when the load fails', () => {
    const app = useAppStore()
    app.beginProjectAction('open')

    projectBridgeHandlers.PROJECT_LOAD_FAILED({
      filePath: 'C:\\projects\\Broken.silverdaw',
      error: 'Unreadable project file'
    })

    expect(app.pendingProjectAction).toBeNull()
    expect(app.startScreenDismissed).toBe(false)
  })

  // Background tempo analysis lands seconds after the drop that started it, so it can
  // re-dirty a project the user has already saved. That is a real content change and
  // must dirty — but it needs explaining, or the unsaved-changes marker looks like a fault.
  describe('PROJECT_DIRTY', () => {
    it('explains a dirty flag raised by analysis after the project was saved', () => {
      const project = useProjectStore()
      const notifications = useNotificationsStore()
      project.isDirty = false

      projectBridgeHandlers.PROJECT_DIRTY({ dirty: true, reason: 'analysis' })

      expect(project.isDirty).toBe(true)
      expect(notifications.items).toHaveLength(1)
      expect(notifications.items[0]?.kind).toBe('info')
      expect(notifications.items[0]?.message).toContain('Tempo analysis')
    })

    it('stays quiet when analysis lands on an already-dirty project', () => {
      const project = useProjectStore()
      const notifications = useNotificationsStore()
      project.isDirty = true

      projectBridgeHandlers.PROJECT_DIRTY({ dirty: true, reason: 'analysis' })

      expect(project.isDirty).toBe(true)
      expect(notifications.items).toHaveLength(0)
    })

    it('stays quiet for an ordinary user edit', () => {
      const project = useProjectStore()
      const notifications = useNotificationsStore()
      project.isDirty = false

      projectBridgeHandlers.PROJECT_DIRTY({ dirty: true, reason: 'edit' })

      expect(project.isDirty).toBe(true)
      expect(notifications.items).toHaveLength(0)
    })

    it('mirrors a clean flag without comment', () => {
      const project = useProjectStore()
      const notifications = useNotificationsStore()
      project.isDirty = true

      projectBridgeHandlers.PROJECT_DIRTY({ dirty: false })

      expect(project.isDirty).toBe(false)
      expect(notifications.items).toHaveLength(0)
    })
  })
})
