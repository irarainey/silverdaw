import { onBeforeUnmount } from 'vue'
import { z } from 'zod'
import { log } from '@/lib/log'
import { fileAnalysisQueue } from './fileAnalysis'

const SESSION_KEY = 'file-analysis-queue'
const sessionSchema = z.object({
  files: z.array(z.object({
    path: z.string().min(1),
    folders: z.array(z.string()),
    failed: z.boolean(),
    retries: z.number().int().nonnegative()
  })),
  totals: z.array(z.tuple([z.string(), z.number().int().positive()]))
})
export type AnalysisSession = z.infer<typeof sessionSchema>

export function forgetAnalysisSession(): void {
  sessionStorage.removeItem(SESSION_KEY)
}

/** Transfer unfinished paths across renderer reloads, never audio or one-use request IDs. */
export function useFileAnalysisSession(): void {
  try {
    const saved = sessionStorage.getItem(SESSION_KEY)
    if (saved) {
      forgetAnalysisSession()
      fileAnalysisQueue.restore(sessionSchema.parse(JSON.parse(saved)))
    }
  } catch (err) {
    log.warn('fileAnalysis', `Could not resume analysis: ${String(err)}`)
  }

  function suspend(): void {
    fileAnalysisQueue.setLoad('offline')
    const session = fileAnalysisQueue.snapshot()
    if (!session.files.length) return
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session))
      fileAnalysisQueue.removeWhere(() => true)
    } catch (err) {
      log.warn('fileAnalysis', `Could not preserve analysis: ${String(err)}`)
    }
  }

  window.addEventListener('pagehide', suspend)
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', suspend)
    suspend()
  })
}
