import { computed, ref } from 'vue'
import { clearFileAnalysis, clearingAnalysis as clearing } from '@/lib/library/fileAnalysis'
import { forgetAnalysisSession } from '@/lib/library/fileAnalysisSession'
import { log } from '@/lib/log'
import { useMixdownState } from '@/lib/mixdownState'
import { isStemFlowBusy } from '@/lib/stems/stemSeparationFlow'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { useLibraryStore } from '@/stores/libraryStore'
import { usePreviewStore } from '@/stores/previewStore'
import { useProjectStore } from '@/stores/projectStore'
import { useRecordingSessionStore } from '@/stores/recordingSessionStore'
import { useTransportStore } from '@/stores/transportStore'

export function useCacheCleanup() {
  const browser = useFileBrowserStore()
  const library = useLibraryStore()
  const preview = usePreviewStore()
  const project = useProjectStore()
  const transport = useTransportStore()
  const recording = useRecordingSessionStore()
  const mixdown = useMixdownState()
  const confirming = ref(false)
  const message = ref('')
  const failed = ref(false)
  const blocked = computed(() =>
    !transport.bridgeReady || transport.engineRecovery !== 'ok' || project.recoveryInFlight ||
    project.undoRedoPending || library.isImporting || isStemFlowBusy() || recording.isSetupLocked ||
    !!mixdown.value || !!browser.preparingPath || Object.keys(browser.indexing).length > 0
  )
  // Removed items can still be restored by the engine. The snapshot alone cannot identify them.
  const keepWorkspace = computed(() => project.canUndo || project.canRedo || !project.projectSessionId)

  function protectedNames(): string[] | null {
    if (keepWorkspace.value) return null
    const names = new Set<string>()
    for (const item of library.items) {
      names.add(item.filePath)
      names.add(item.playbackFilePath)
      if (item.mediaId) names.add(item.mediaId)
      if (item.coverArtOverride) names.add(item.coverArtOverride)
    }
    for (const clip of Object.values(project.clips)) {
      names.add(clip.filePath)
      if (clip.playbackFilePath) names.add(clip.playbackFilePath)
    }
    if (project.clipboardClip) names.add(project.clipboardClip.filePath)
    for (const item of project.clipboardClips?.items ?? []) names.add(item.filePath)
    if (preview.filePath) names.add(preview.filePath)
    if (browser.auditionSourcePath) names.add(browser.auditionSourcePath)
    return [...names]
  }

  async function clear(): Promise<void> {
    if (blocked.value || clearing.value) return
    failed.value = false
    message.value = ''
    try {
      const keep = protectedNames()
      forgetAnalysisSession()
      const result = await clearFileAnalysis(async () => {
        try {
          return await window.silverdaw.clearApplicationCaches(keep)
        } finally {
          // A disk error can leave only some entries removed.
          browser.invalidateIndexes()
        }
      })
      message.value = `Removed ${result.removed.toLocaleString()} ${result.removed === 1 ? 'file' : 'files'}.`
      if (result.workspace === 'history') {
        message.value += ' Temporary project files were kept to protect undo and redo.'
      } else if (result.workspace === 'protected') {
        message.value += ' Temporary project files were kept because recovery data could not be checked.'
      }
    } catch (error) {
      log.error('cacheCleanup', String(error))
      failed.value = true
      message.value = 'Could not clear all caches. Check folder permissions and try again.'
    } finally {
      confirming.value = false
    }
  }

  return { confirming, clearing, blocked, keepWorkspace, message, failed, clear }
}
