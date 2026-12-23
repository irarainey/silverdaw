import { computed, ref, watch } from 'vue'
import { FILE_ANALYSIS_BATCH_SIZE, type FileAnalysisSummary } from '@shared/bridge-protocol'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { log } from '@/lib/log'
import { analysisRows, clearingAnalysis } from './fileAnalysis'

/** Hidden files never mount analysis cells. Read their summaries only for a musical filter. */
export function useFileFilterAnalysis() {
  const browser = useFileBrowserStore()
  const status = ref<'idle' | 'loading' | 'failed'>('idle')
  const retry = ref(0)
  const paths = computed(() => {
    if (clearingAnalysis.value || !browser.needsAnalysisFilter) return null
    if (Object.keys(browser.indexing).length) return 'indexing'
    const files = new Map<string, string>()
    for (const entries of Object.values(browser.children)) {
      for (const entry of entries) if (entry.kind === 'file') files.set(entry.path.toLowerCase(), entry.path)
    }
    return [...files.values()]
  })

  watch([paths, retry], async ([files], _, onCleanup) => {
    if (!Array.isArray(files)) {
      status.value = files === 'indexing' ? 'loading' : 'idle'
      return
    }
    let cancelled = false
    onCleanup(() => { cancelled = true })
    status.value = 'loading'
    const previous = new Map(analysisRows)
    const results: Record<string, FileAnalysisSummary> = {}
    let incomplete = false
    try {
      for (let i = 0; i < files.length; i += FILE_ANALYSIS_BATCH_SIZE) {
        const batch = files.slice(i, i + FILE_ANALYSIS_BATCH_SIZE)
        const saved = await window.silverdaw.fileAnalysisSummaries(batch)
        if (cancelled) return
        Object.assign(results, saved.summaries)
        incomplete ||= saved.incomplete
      }
      // Publish once, without replacing any job or result that changed during the read.
      for (const path of files) {
        const id = path.toLowerCase()
        const row = analysisRows.get(id)
        if (row !== previous.get(id) || (row && row.state !== 'done')) continue
        const saved = results[path]
        if (saved) analysisRows.set(id, { state: 'done', ...saved })
        else analysisRows.delete(id)
      }
      status.value = incomplete ? 'failed' : 'idle'
    } catch (err) {
      if (cancelled) return
      log.warn('fileAnalysis', `Cannot load filter results: ${String(err)}`)
      status.value = 'failed'
    }
  }, { immediate: true })

  return { status, retry: () => { retry.value++ } }
}
