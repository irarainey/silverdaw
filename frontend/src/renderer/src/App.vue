<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppTitleBar from '@/components/AppTitleBar.vue'
import TimelineView from '@/components/TimelineView.vue'
import TransportBar from '@/components/TransportBar.vue'
import LibraryPanel from '@/components/LibraryPanel.vue'
import ScratchEditorDialog from '@/components/ScratchEditorDialog.vue'
import StatusBar from '@/components/StatusBar.vue'
import NotificationToasts from '@/components/NotificationToasts.vue'
import {
  isStemFlowBusy,
  loadStemQualityPreference,
  useStemModelFlow,
  useStemSelection
} from '@/lib/stems/stemSeparationFlow'
import { stemSeparationFailure, useStemSeparationState } from '@/lib/stemSeparationState'
import { useChannelSplitSelection } from '@/lib/stems/channelSplitFlow'
import { useMixdownState } from '@/lib/mixdownState'
import {
  useSampleRateMismatchPromptState,
  resolveSampleRateMismatchPrompt
} from '@/lib/sampleRatePrompt'
import RecoveryDialog, { type RecoverableEntry } from '@/components/RecoveryDialog.vue'
import StartupScreen from '@/components/StartupScreen.vue'
import EngineRecoveryOverlay from '@/components/EngineRecoveryOverlay.vue'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { fileAnalysisQueue } from '@/lib/library/fileAnalysis'
import { useFileAnalysisSession } from '@/lib/library/fileAnalysisSession'
import { useUiStore } from '@/stores/uiStore'
import { useLibraryStore } from '@/stores/libraryStore'
import { usePreviewStore } from '@/stores/previewStore'
import { useNotificationsStore } from '@/stores/notificationsStore'
import { useScratchEditorStore } from '@/stores/scratchEditorStore'
import { useRecordingSessionStore } from '@/stores/recordingSessionStore'
import { startAutosaveManager, stopAutosaveManager } from '@/lib/autosave'
import { getActivePinia } from 'pinia'
import { connect as connectBridge, disconnect as disconnectBridge } from '@/lib/bridgeService'
import { warmPixi } from '@/lib/timeline/pixiLoader'
import { log } from '@/lib/log'
import { registerMenuShortcuts } from '@/lib/menuShortcuts'
import { onBackendStatus as onEngineBackendStatus } from '@/lib/engineRecovery'
import type { BackendStatus } from '@shared/ipc-channels'
import { useAppKeyboardShortcuts } from '@/lib/app/useAppKeyboardShortcuts'
import { useAppMenuActions } from '@/lib/app/useAppMenuActions'
import { useMissingFileRelink } from '@/lib/app/useMissingFileRelink'
import { useProjectAudioOutputReconciliation } from '@/lib/app/useProjectAudioOutputReconciliation'
import { useUnsavedChangesGuard } from '@/lib/app/useUnsavedChangesGuard'
import { useRenderedDialogPresence } from '@/lib/app/useRenderedDialogPresence'
import { useDialogDefaultButton } from '@/lib/app/useDialogDefaultButton'
import { useDialogInputCapture } from '@/lib/app/useDialogInputCapture'
import { useAppStore } from '@/stores/appStore'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { useMidiControllerActions } from '@/lib/midi/useMidiControllerActions'
import {
  AboutDialog,
  AudioDeviceUnavailableDialog,
  ChannelSplitDialog,
  ExportMixdownDialog,
  ExportTracksDialog,
  ImportProgressDialog,
  MidiMonitorDialog,
  MixdownProgressDialog,
  PreferencesDialog,
  ProjectImportDialog,
  ProjectPropertiesDialog,
  SampleReportDialog,
  RecordAudioDialog,
  RelinkDialog,
  SampleRateMismatchDialog,
  StemModelDownloadDialog,
  StemSelectionDialog,
  StemSeparationProgressDialog,
  UnsavedChangesDialog
} from '@/lib/app/lazyDialogs'

const project = useProjectStore()
const transport = useTransportStore()
const ui = useUiStore()
const library = useLibraryStore()
const preview = usePreviewStore()
const scratchEditor = useScratchEditorStore()
const recording = useRecordingSessionStore()
const notifications = useNotificationsStore()
const appStore = useAppStore()
const midiDevices = useMidiDeviceStore()
const renderedDialogOpen = useRenderedDialogPresence()
useDialogInputCapture(renderedDialogOpen)
// Enter accepts the topmost dialog by clicking its primary button.
useDialogDefaultButton()

const aboutOpen = ref(false)
const preferencesOpen = ref(false)
const projectPropertiesOpen = ref(false)
const sampleReportOpen = ref(false)
const projectImportOpen = ref(false)
const exportMixdownOpen = ref(false)
const trackExportRequest = ref<{ initialTrackId?: string } | null>(null)
function openExportTracks(initialTrackId?: string): void {
  trackExportRequest.value = { initialTrackId }
}
const diagnosticsBusy = ref(false)
const midiMonitorOpen = ref(false)
const sampleRatePromptState = useSampleRateMismatchPromptState()
const mixdownState = useMixdownState()
const stemSelection = useStemSelection()
const stemModelFlow = useStemModelFlow()
const stemSeparationState = useStemSeparationState()
useFileAnalysisSession()
watch(
  () => {
    if (!transport.connected || !transport.bridgeReady || transport.engineRecovery !== 'ok') return 'offline'
    if (recording.isSetupLocked || mixdownState.value || stemSeparationState.value) return 'paused'
    return transport.isPlaying || preview.isPlaying || preview.pendingPlay ? 'playing' : 'idle'
  },
  (load) => fileAnalysisQueue.setLoad(load),
  { immediate: true, flush: 'sync' }
)
const channelSplitSelection = useChannelSplitSelection()
// Recovery blocks startup until each autosave entry is resolved.
const recoveryEntries = ref<RecoverableEntry[]>([])
const recoveryDialogOpen = ref(false)
// Cold-launch path parked while recovery runs.
let pendingOpenAfterRecovery: string | null = null
type StartupRecoveryData = {
  pendingOpenPath: string | null
  recoverableEntries: RecoverableEntry[]
}
let startupRecoveryPrefetch: Promise<StartupRecoveryData> | null = null
// A project action requested before `bridgeReady` (e.g. a fast click on the start
// screen): the latest deferred step, plus the single watcher that fires it once the
// engine is ready. Coalesced so rapid clicks resolve to the last thing asked for.
let deferredProjectAction: (() => void) | null = null
let stopDeferredOpen: (() => void) | null = null

// Missing-file relink, per-project audio-output reconciliation, and the
// unsaved-changes guard live in focused shell composables.
const { relinkDialogOpen } = useMissingFileRelink()
const {
  audioUnavailableOpen,
  audioUnavailableSavedTypeName,
  audioUnavailableSavedDeviceName,
  audioUnavailableSavedTypeAvailable
} = useProjectAudioOutputReconciliation()
const {
  unsavedPromptOpen,
  guardAgainstUnsavedChanges,
  onUnsavedPromptSave,
  onUnsavedPromptDiscard,
  onUnsavedPromptCancel
} = useUnsavedChangesGuard()

let unsubscribeMenu: (() => void) | null = null
let unsubscribeOpenFromPath: (() => void) | null = null
let unsubscribeBackendStatus: (() => void) | null = null
let unregisterShortcuts: (() => void) | null = null

// Carry the splash choice through mount and include dialogs teleported outside #app.
const root = document.documentElement
if (root.dataset.theme === 'light') ui.theme = 'light'
watch(() => ui.theme, (theme) => {
  if (root.dataset.theme === theme) return
  root.classList.add('switching-theme')
  root.dataset.theme = theme
  // Commit the new palette before restoring hover transitions.
  void getComputedStyle(root).colorScheme
  root.classList.remove('switching-theme')
}, { immediate: true, flush: 'sync' })

// One body class covers all long-running jobs so the busy cursor cannot clear early.
const stopBusyCursorWatcher = watch(
  () => library.isImporting || mixdownState.value !== null || project.undoRedoPending,
  (busy) => {
    document.body.classList.toggle('is-busy', busy)
  },
  { immediate: true }
)

onMounted(() => {
  log.info('app', 'mounted')
  log.info('perf', `renderer onMounted @ ${Math.round(performance.now())}ms`)
  unsubscribeMenu = window.silverdaw.onMenuAction(handleMenuAction)
  // Warm-launch file hand-offs arrive from the single-instance lock.
  unsubscribeOpenFromPath = window.silverdaw.onOpenProjectFromPath((filePath) => {
    openProjectByPath(filePath)
  })
  // Backend supervisor status drives startup fast-fail + the engine-recovery overlay.
  unsubscribeBackendStatus = window.silverdaw.onBackendStatus(handleBackendStatus)
  unregisterShortcuts = registerMenuShortcuts(
    { devToolsEnabled: appStore.devToolsEnabled },
    isInteractionBlocked
  )
  window.addEventListener('keydown', onGlobalShortcutKey, { capture: true })
  // These main-process reads do not depend on the backend, so overlap them with its startup.
  prefetchStartupRecovery()
  connectBridge()
  startBridgeConnectionTimer()
  // Hydrate persisted panel sizes after first paint.
  void ui.hydrate()
  // Restoring a named GPU provider needs the engine's Windows ML catalogue.
  watch(() => transport.bridgeReady, loadStemQualityPreference, { once: true })
  // Start autosave; it stays idle until the project is dirty.
  const pinia = getActivePinia()
  if (pinia) startAutosaveManager(pinia)
  // A2: warm the large Pixi/WebGL chunk in the background now (after first paint, while the
  // startup screen is shown) so the first timeline/clip-editor draw doesn't pay the import cost.
  // Once the chunk is in, mount the timeline behind the opaque startup overlay: creating the
  // WebGL context costs far more than the import (~800 ms on a cold GPU), and paying it while
  // the user is still choosing a project is what keeps the canvas from appearing a beat after
  // the track headers on open.
  void warmPixi().then(() => {
    timelinePrewarmed.value = true
  })
})

// ─── Global keyboard shortcuts ────────────────────────────────────────────
// Immediate refs cover the state change before Vue renders the dialog; the
// rendered-dialog observer also covers dialogs owned by child components.
function isInteractionBlocked(): boolean {
  return (
    renderedDialogOpen.value ||
    aboutOpen.value ||
    preferencesOpen.value ||
    projectPropertiesOpen.value ||
    sampleReportOpen.value ||
    projectImportOpen.value ||
    exportMixdownOpen.value ||
    trackExportRequest.value !== null ||
    diagnosticsBusy.value ||
    midiMonitorOpen.value ||
    library.imports.length > 0 ||
    mixdownState.value !== null ||
    isStemFlowBusy() ||
    channelSplitSelection.value !== null ||
    audioUnavailableOpen.value ||
    sampleRatePromptState.value.open ||
    relinkDialogOpen.value ||
    unsavedPromptOpen.value ||
    recoveryDialogOpen.value ||
    recording.dialogOpen ||
    startupScreenVisible.value ||
    ui.clipEditorOpen ||
    transport.engineRecovery !== 'ok'
  )
}

const { onGlobalShortcutKey } = useAppKeyboardShortcuts({
  transport,
  project,
  ui,
  library,
  preview,
  isModalOpen: isInteractionBlocked,
  openExportMixdown: () => {
    exportMixdownOpen.value = true
  }
})

// ─── Initial bridge-connection timeout ────────────────────────────────
// A last-resort ceiling so StartupScreen never waits forever. Real failures are
// driven by the backend supervisor's process status (see handleBackendStatus),
// so this is deliberately generous: a slow first-run audio-device open must not
// be mistaken for a dead engine.
const BRIDGE_CONNECTION_TIMEOUT_MS = 60_000
let bridgeTimer: ReturnType<typeof setTimeout> | null = null

/** Terminal cold-start failure; only meaningful while the initial connect is pending. */
function failStartupBridge(reason: string): void {
  if (transport.bridgeReady) return
  if (bridgeTimer) {
    clearTimeout(bridgeTimer)
    bridgeTimer = null
  }
  log.warn('app', `startup bridge failed: ${reason}`)
  // Keep copy user-facing; distinguish socket failure from handshake failure.
  const message = transport.connected
    ? 'Silverdaw connected to the audio engine but did not receive a response. Please relaunch Silverdaw.'
    : 'Silverdaw could not connect to the audio engine. Please relaunch Silverdaw.'
  transport.setBridgeFailure(message)
}

function startBridgeConnectionTimer(): void {
  if (bridgeTimer) clearTimeout(bridgeTimer)
  bridgeTimer = setTimeout(() => {
    bridgeTimer = null
    failStartupBridge(`timed out after ${BRIDGE_CONNECTION_TIMEOUT_MS}ms`)
  }, BRIDGE_CONNECTION_TIMEOUT_MS)
}

/**
 * Bridge the supervisor's OS-process status into both startup and mid-session
 * recovery. During cold start (before the first PROJECT_STATE) a terminal `failed`
 * means the backend crash-looped and gave up — surface it immediately rather than
 * waiting out the ceiling; a `restarting` means it is still coming up, so extend the
 * ceiling instead of tripping it. Mid-session, defer entirely to engine recovery.
 */
function handleBackendStatus(status: BackendStatus): void {
  if (!transport.bridgeReady) {
    if (status === 'failed') {
      failStartupBridge('audio engine stopped responding during startup')
      return
    }
    if (status === 'restarting') {
      // Backend is respawning (still alive); give the slow cold start more runway.
      startBridgeConnectionTimer()
    }
  }
  onEngineBackendStatus(status)
}

// Handshake (READY) — not the post-open PROJECT_STATE — drives startup so the UI appears
// while the audio device is still opening. Also the point past which the connect timeout
// must not fire: the backend is proven reachable.
const stopBridgeTimerWatcher = watch(
  () => transport.handshakeReady,
  (ready) => {
    if (ready && bridgeTimer) {
      clearTimeout(bridgeTimer)
      bridgeTimer = null
    }
    if (!ready) return
    void runStartupRecoveryFlow()
  }
)

/** Start backend-independent recovery reads once and share their result. */
function prefetchStartupRecovery(): Promise<StartupRecoveryData> {
  if (startupRecoveryPrefetch) return startupRecoveryPrefetch
  startupRecoveryPrefetch = Promise.all([
    window.silverdaw.consumePendingOpenPath(),
    window.silverdaw.listRecoverableAutosaves()
  ]).then(([pendingOpenPath, recoverableEntries]) => ({
    pendingOpenPath,
    recoverableEntries
  }))
  return startupRecoveryPrefetch
}

/** Drive the prefetched recovery-then-launch flow once the bridge is ready. */
async function runStartupRecoveryFlow(): Promise<void> {
  try {
    const { pendingOpenPath, recoverableEntries } = await prefetchStartupRecovery()
    if (pendingOpenPath) pendingOpenAfterRecovery = pendingOpenPath
    if (recoverableEntries.length > 0) {
      recoveryEntries.value = recoverableEntries
      recoveryDialogOpen.value = true
      return
    }
    finishStartupFlow()
  } catch (err) {
    log.error('app', `startup recovery scan failed: ${String(err)}`)
    transport.setBridgeFailure(
      'Silverdaw could not check for recovered projects. Please relaunch Silverdaw.'
    )
  }
}

/** Finish recovery, consume any parked cold-launch path, then release startup. */
function finishStartupFlow(): void {
  const parked = pendingOpenAfterRecovery
  pendingOpenAfterRecovery = null
  if (parked) {
    // Opening a project needs the engine ready to load it (PROJECT_STATE path), which can
    // lag the handshake while the audio device opens — defer until bridgeReady.
    openProjectWhenBridgeReady(parked)
  }
  appStore.markStartupFlowComplete()
}

/** Open a cold-launch path now if the engine is ready, else once it becomes ready. */
function openProjectWhenBridgeReady(filePath: string): void {
  // `openProjectByPath` now defers until `bridgeReady` itself, so just route through it.
  openProjectByPath(filePath)
}

function onRecoveryRestored(): void {
  // Restore wins over any parked cold-launch path.
  pendingOpenAfterRecovery = null
}

function onRecoveryClose(): void {
  recoveryDialogOpen.value = false
  recoveryEntries.value = []
  finishStartupFlow()
}

/** Drop a discarded autosave row; closing once the list empties. */
function onRecoveryDiscarded(projectId: string): void {
  recoveryEntries.value = recoveryEntries.value.filter((e) => e.projectId !== projectId)
  if (recoveryEntries.value.length === 0) onRecoveryClose()
}

/**
 * Run a project action now, or once the engine is ready to accept instructions.
 *
 * The start screen's buttons surface as soon as the WebSocket handshake lands, which
 * is BEFORE `bridgeReady` — the backend opens the audio device and emits the first
 * PROJECT_STATE only after the bridge is already serving. Nothing may be sent to the
 * engine in that window, but a click in it must not be silently dropped either, so
 * the action is held until the engine is ready. The first choice wins: the start
 * screen locks its buttons while one is pending, so a second click cannot discard
 * work the user has already done (such as picking a file in the open dialog).
 */
function whenBridgeReady(run: () => void): void {
  // Explorer hand-offs bypass the modal backdrop. Guard unsaved changes after imports settle.
  const readyForProjectAction = (): boolean => transport.bridgeReady && !isStemFlowBusy()
  if (readyForProjectAction()) {
    run()
    return
  }
  if (deferredProjectAction !== null) {
    // First choice wins. The start screen locks its buttons while an action is
    // pending, so this is defence in depth for any other route into the window.
    log.info('app', 'ignoring project action; one is already waiting for the engine')
    return
  }
  deferredProjectAction = run
  if (stopDeferredOpen === null) {
    log.info('app', 'deferring project action until the engine is ready and stem separation is idle')
    stopDeferredOpen = watch(
      readyForProjectAction,
      (ready) => {
        if (!ready) return
        stopDeferredOpen?.()
        stopDeferredOpen = null
        const next = deferredProjectAction
        deferredProjectAction = null
        next?.()
      }
    )
  }
}

/** Seed the allow-list, then ask the engine to load. Assumes the bridge is ready. */
async function loadProjectPath(filePath: string): Promise<void> {
  try {
    await window.silverdaw.prepareProjectOpen(filePath)
    project.requestLoad(filePath)
    // PROJECT_STATE hides StartupScreen without exposing the empty timeline.
  } catch (err) {
    appStore.finishRecentProjectOpen()
    appStore.finishProjectAction()
    log.warn('project', `prepareProjectOpen failed: ${String(err)}`)
    notifications.pushError(`Could not open project: ${String(err)}`)
  }
}

/** Open `.silverdaw` hand-offs through the same guard as File > Open. */
function openProjectByPath(filePath: string): void {
  if (!filePath) return
  // Guard once the bridge is ready, never before: the prompt's Save button cannot
  // complete a save while the engine is still coming up.
  whenBridgeReady(() => guardAgainstUnsavedChanges(() => loadProjectPath(filePath)))
}

/**
 * Load a path the user has already chosen from the File > Open picker.
 *
 * That flow runs the unsaved-changes guard before showing the picker, so this must
 * not guard again — a second prompt would reappear after Discard, which leaves the
 * project dirty by design.
 */
function openChosenProjectPath(filePath: string): void {
  if (!filePath) return
  // The user has committed to a file, so lock the start screen behind that choice
  // for as long as it takes the engine to become ready and load it.
  appStore.beginProjectAction('open')
  whenBridgeReady(() => void loadProjectPath(filePath))
}

/** Open a recent project, dropping stale MRU entries before loading. */
async function openRecentPath(filePath: string): Promise<void> {
  if (!filePath) return
  // The existence check + MRU cleanup are main-process IPC (independent of the backend
  // bridge), so they run immediately; the actual load defers to `openProjectByPath`,
  // which waits for `bridgeReady` if the picker was clicked before the engine finished
  // opening — so an early click is never silently dropped.
  let exists: boolean
  try {
    exists = await window.silverdaw.projectFileExists(filePath)
  } catch (err) {
    appStore.finishRecentProjectOpen()
    log.warn('app', `recent project check failed: ${String(err)}`)
    notifications.pushError(`Could not open project: ${String(err)}`)
    return
  }
  if (!exists) {
    appStore.finishRecentProjectOpen()
    log.warn('app', `recent project missing: ${filePath}`)
    window.silverdaw.removeRecentProject(filePath)
    await appStore.refreshRecentProjects()
    notifications.pushError(`Recent project file no longer exists: ${filePath}`)
    return
  }
  openProjectByPath(filePath)
}

function onStartScreenNew(): void {
  appStore.beginProjectAction('new')
  handleMenuAction('file.newProject')
}

function onStartScreenOpen(): void {
  // Keep the screen if the file picker is cancelled.
  handleMenuAction('file.openProject')
}

function onStartScreenRecent(filePath: string): void {
  if (appStore.openingRecentProjectPath !== null) return
  // Dismissal is driven by the project-loaded gate.
  appStore.beginRecentProjectOpen(filePath)
  void openRecentPath(filePath)
}

/** Forget a recent project from the start-screen list (persisted removal). */
async function onStartScreenRemoveRecent(filePath: string): Promise<void> {
  if (!filePath) return
  window.silverdaw.removeRecentProject(filePath)
  await appStore.refreshRecentProjects()
}

/** Startup stays visible until a project loads or the user explicitly dismisses it. */
const startupScreenVisible = computed(
  () =>
    !appStore.startScreenDismissed &&
    project.currentFilePath === null &&
    project.tracks.length === 0 &&
    library.items.length === 0
)

// The timeline mounts as soon as the Pixi chunk has warmed, even while the startup screen is
// still up: the overlay is opaque and covers the whole window, so the canvas builds unseen.
// Falls back to mounting on dismissal so a project opened before warming completes still works.
const timelinePrewarmed = ref(false)

useMidiControllerActions(isInteractionBlocked, () =>
  startupScreenVisible.value || appStore.pendingProjectAction !== null || transport.engineRecovery !== 'ok'
)

onBeforeUnmount(() => {
  log.info('app', 'beforeUnmount')
  unsubscribeMenu?.()
  unsubscribeMenu = null
  unsubscribeOpenFromPath?.()
  unsubscribeOpenFromPath = null
  stopDeferredOpen?.()
  unsubscribeBackendStatus?.()
  unsubscribeBackendStatus = null
  unregisterShortcuts?.()
  unregisterShortcuts = null
  window.removeEventListener('keydown', onGlobalShortcutKey, { capture: true })
  disconnectBridge()
  stopAutosaveManager()
  stopBusyCursorWatcher()
  stopBridgeTimerWatcher()
  if (bridgeTimer) {
    clearTimeout(bridgeTimer)
    bridgeTimer = null
  }
  document.body.classList.remove('is-busy')
})

const { handleMenuAction } = useAppMenuActions({
  project,
  transport,
  ui,
  library,
  notifications,
  appStore,
  aboutOpen,
  preferencesOpen,
  projectPropertiesOpen,
  sampleReportOpen,
  projectImportOpen,
  exportMixdownOpen,
  openExportTracks,
  diagnosticsBusy,
  guardAgainstUnsavedChanges,
  isModalOpen: isInteractionBlocked,
  openRecentPath,
  openChosenProjectPath,
  whenEngineReady: whenBridgeReady
})
</script>

<template>
  <div class="flex h-screen min-h-0 flex-col overflow-hidden bg-zinc-950 text-zinc-100">
    <AppTitleBar />

    <TransportBar />

    <main class="min-h-0 flex-1 overflow-hidden">
      <TimelineView
        v-if="timelinePrewarmed || !startupScreenVisible"
        @export-track="openExportTracks"
      />
    </main>

    <LibraryPanel
      :height="ui.libraryPanelHeight"
      @update:height="ui.setLibraryPanelHeight"
    />

    <ScratchEditorDialog
      :open="scratchEditor.isOpen"
      :clip-id="scratchEditor.clipId"
      :library-item-id="scratchEditor.libraryItemId"
      @close="scratchEditor.close"
    />

    <StatusBar />

    <NotificationToasts />

    <ImportProgressDialog v-if="library.imports.length > 0" />

    <AboutDialog
      v-if="aboutOpen"
      :open="aboutOpen"
      @close="aboutOpen = false"
    />

    <!-- Wait spinner while the diagnostics bundle is zipped (Help ▸ Send Diagnostic Logs). -->
    <div
      v-if="diagnosticsBusy"
      class="dialog-backdrop"
      role="alertdialog"
      aria-busy="true"
      aria-label="Preparing diagnostic logs"
    >
      <div class="flex flex-col items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900 px-8 py-6 shadow-2xl">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-zinc-100"
          aria-hidden="true"
        />
        <p class="text-sm text-zinc-200">
          Preparing diagnostic logs…
        </p>
      </div>
    </div>

    <PreferencesDialog
      v-if="preferencesOpen"
      :open="preferencesOpen"
      @close="preferencesOpen = false"
      @midi-monitor="midiMonitorOpen = true"
    />
    <MidiMonitorDialog
      v-if="midiMonitorOpen"
      :open="midiMonitorOpen"
      :inputs="midiDevices.inputs"
      :messages="midiDevices.monitorMessages"
      :clear="midiDevices.clearMonitorMessages"
      @close="midiMonitorOpen = false"
    />

    <SampleReportDialog
      v-if="sampleReportOpen"
      @close="sampleReportOpen = false"
    />
    <ProjectPropertiesDialog
      v-if="projectPropertiesOpen"
      :open="projectPropertiesOpen"
      @close="projectPropertiesOpen = false"
    />

    <RecordAudioDialog
      v-if="recording.dialogOpen"
      :open="recording.dialogOpen"
      @close="recording.closeDialog()"
    />

    <ProjectImportDialog
      v-if="projectImportOpen"
      :open="projectImportOpen"
      @close="projectImportOpen = false"
    />

    <ExportMixdownDialog
      v-if="exportMixdownOpen"
      :open="exportMixdownOpen"
      @close="exportMixdownOpen = false"
    />
    <ExportTracksDialog
      v-if="trackExportRequest"
      :initial-track-id="trackExportRequest.initialTrackId"
      @close="trackExportRequest = null"
    />

    <MixdownProgressDialog v-if="mixdownState !== null" />

    <StemSelectionDialog v-if="stemSelection !== null" />

    <StemModelDownloadDialog v-if="stemModelFlow !== null" />

    <StemSeparationProgressDialog v-if="stemSeparationState !== null || stemSeparationFailure !== null" />

    <ChannelSplitDialog v-if="channelSplitSelection !== null" />

    <AudioDeviceUnavailableDialog
      v-if="audioUnavailableOpen"
      :open="audioUnavailableOpen"
      :saved-type-name="audioUnavailableSavedTypeName"
      :saved-device-name="audioUnavailableSavedDeviceName"
      :saved-type-available="audioUnavailableSavedTypeAvailable"
      @close="audioUnavailableOpen = false"
    />

    <SampleRateMismatchDialog
      v-if="sampleRatePromptState.open"
      :open="sampleRatePromptState.open"
      :buckets="sampleRatePromptState.buckets"
      :project-sample-rate="sampleRatePromptState.projectSampleRate"
      @choose="resolveSampleRateMismatchPrompt"
    />

    <UnsavedChangesDialog
      v-if="unsavedPromptOpen"
      :open="unsavedPromptOpen"
      :project-name="project.projectName"
      @save="onUnsavedPromptSave"
      @discard="onUnsavedPromptDiscard"
      @cancel="onUnsavedPromptCancel"
    />

    <RelinkDialog
      v-if="relinkDialogOpen"
      :open="relinkDialogOpen"
      @close="relinkDialogOpen = false"
    />

    <RecoveryDialog
      :open="recoveryDialogOpen"
      :entries="recoveryEntries"
      @restored="onRecoveryRestored"
      @discarded="onRecoveryDiscarded"
      @close="onRecoveryClose"
    />

    <StartupScreen
      :open="startupScreenVisible"
      :startup-flow-complete="appStore.startupFlowComplete"
      :recovery-open="recoveryDialogOpen"
      @new-project="onStartScreenNew"
      @open-project="onStartScreenOpen"
      @open-recent="onStartScreenRecent"
      @remove-recent="onStartScreenRemoveRecent"
    />

    <!-- Mid-session audio-engine recovery gate. -->
    <EngineRecoveryOverlay />
  </div>
</template>

<style>
/* Busy-but-interactive cursor while imports, mixdowns or undo/redo run. */
body.is-busy,
body.is-busy * {
  cursor: progress !important;
}

button {
  appearance: none;
  border: 1px solid var(--color-zinc-700);
  outline: none !important;
  -webkit-tap-highlight-color: transparent;
}

button:focus {
  --tw-ring-shadow: 0 0 #0000 !important;
  border-color: var(--color-zinc-700);
  box-shadow: none !important;
  outline: none !important;
}

button:focus-visible {
  --tw-ring-shadow: 0 0 #0000 !important;
  border-color: var(--color-sky-500);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-sky-500) 45%, transparent) !important;
  outline: none !important;
}

button:disabled {
  border-color: color-mix(in srgb, var(--color-zinc-700) 55%, transparent);
}

.titlebar button,
.titlebar button:focus,
.titlebar button:focus-visible,
button[data-borderless-button="true"],
button[data-borderless-button="true"]:focus,
button[data-borderless-button="true"]:focus-visible {
  border: 0;
  box-shadow: none !important;
  outline: none !important;
}

/* Shared scrollbar chrome for scrollable panels and dialogs, sized to match
   the timeline's own hand-drawn scrollbars (`SCROLLBAR_WIDTH`): a 12px lane with
   an 8px thumb, so a panel and the arrangement above it agree.

   Deliberately styled through `::-webkit-scrollbar` alone. Since Chrome 121,
   setting `scrollbar-width` or `scrollbar-color` makes Chromium ignore *every*
   `::-webkit-scrollbar` rule on the element and fall back to the native thin
   scrollbar — which is how these panels silently became thinner than the
   timeline. Do not add the standard properties here without also removing the
   rules below, or they will quietly stop applying again. */
.silverdaw-scroll::-webkit-scrollbar {
  width: 12px;
  height: 12px;
}

.silverdaw-scroll::-webkit-scrollbar-track {
  background: color-mix(in srgb, var(--color-zinc-900) 80%, transparent);
}

.silverdaw-scroll::-webkit-scrollbar-thumb {
  background-color: var(--color-zinc-500);
  /* 2px each side of a 12px lane leaves an 8px thumb, the timeline's width.
     Clipping to the padding box keeps the thumb colour out of that inset. */
  border: 2px solid transparent;
  background-clip: padding-box;
  border-radius: 9999px;
}

.silverdaw-scroll::-webkit-scrollbar-thumb:hover {
  background-color: var(--color-zinc-400);
}

/* Scrolls programmatically but hides its native scrollbars — used where a
   custom overlay scrollbar (matching the waveform window) is drawn instead.
   The standard property is enough on its own, and per the note above a
   `::-webkit-scrollbar` rule alongside it would be ignored anyway. */
.no-native-scrollbar {
  scrollbar-width: none;
}
</style>
