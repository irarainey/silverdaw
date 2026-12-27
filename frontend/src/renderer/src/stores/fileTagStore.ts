import { defineStore } from 'pinia'
import { ref, shallowReactive, shallowRef } from 'vue'
import { TAG_BATCH_SIZE, type TagChoice, type TagRequest, type TagResult, type TagValue } from '@shared/fileTags'
import { distinctFiles } from '@/lib/library/fileTagEditing'
import { remapTagFilters, type FileFilterTag } from '@/lib/library/fileBrowserFilter'
import { log } from '@/lib/log'

export type TagDialog = { mode: 'edit' | 'manage'; paths: string[] }
type Mutation = Extract<TagRequest, { revision: number }>
interface FilterHost {
  filterTags: FileFilterTag[]
  setFilterTags(tags: FileFilterTag[]): void
}

export const useFileTagStore = defineStore('fileTags', () => {
  const choices = shallowRef(shallowReactive(new Map<string, TagChoice>()))
  const dialog = shallowRef<TagDialog | null>(null)
  const undoCount = ref<number | null>(null)
  const loading = ref(false)
  const incomplete = ref(false)
  const failed = ref(false)
  const retry = ref(0)
  const saving = ref(false)
  const error = ref('')
  let revision = 0
  let lastIndex: FileBrowserEntry[] | undefined
  let lastRetry = 0
  let pending: Map<string, TagChoice> | undefined
  let restoreFilters: { before: FileFilterTag[]; after: FileFilterTag[] } | undefined

  function open(mode: TagDialog['mode'], paths: string[] = []): void {
    dialog.value = { mode, paths: distinctFiles(paths) }
    error.value = ''
  }

  function publish(result: TagResult, target: Map<string, TagChoice>): void {
    revision = result.revision
    undoCount.value = result.undoCount
    for (const file of result.files) target.set(file.path.toLowerCase(), file.choice)
  }

  async function load(files: FileBrowserEntry[], cancelled: () => boolean): Promise<void> {
    const attempt = retry.value
    if (lastIndex === files && lastRetry === attempt) return
    loading.value = true
    failed.value = incomplete.value = false
    // Publish once: a filter would otherwise rescan the entire tree for every batch.
    const next = new Map<string, TagChoice>()
    pending = next
    try {
      for (let i = 0; i < files.length; i += TAG_BATCH_SIZE) {
        const paths = files.slice(i, i + TAG_BATCH_SIZE).map(file => file.path)
        const result = await window.silverdaw.fileTags({ action: 'read', paths })
        if (cancelled() || pending !== next) return
        incomplete.value ||= !!result.incomplete
        publish(result, next)
      }
    } catch (err) {
      if (cancelled() || pending !== next) return
      log.warn('fileTags', `Cannot load personal tags: ${String(err)}`)
      failed.value = true
    } finally {
      if (pending === next) {
        pending = undefined
        loading.value = false
      }
    }
    choices.value = shallowReactive(next)
    if (!failed.value) {
      lastIndex = files
      lastRetry = attempt
    }
  }

  async function save(browser: FilterHost, request: Mutation, label?: TagValue): Promise<boolean> {
    if (saving.value) return false
    saving.value = true
    error.value = ''
    try {
      const result = await window.silverdaw.fileTags(request)
      publish(result, choices.value)
      if (pending) publish(result, pending)
      if (request.action === 'undo' && restoreFilters && restoreFilters.after === browser.filterTags) {
        browser.setFilterTags(restoreFilters.before)
      }
      restoreFilters = undefined
      if (request.action === 'manage' && label) {
        const before = browser.filterTags
        browser.setFilterTags(remapTagFilters(before, label.field, label.name, request.name))
        restoreFilters = { before, after: browser.filterTags }
      }
      return true
    } catch (err) {
      log.warn('fileTags', `Could not update tags: ${String(err)}`)
      error.value = /changed|unavailable|review/i.test(String(err))
        ? 'A file or its tags changed or became unavailable. Refresh and review your selection.'
        : 'Could not save tags. Check your disk and try again.'
      return false
    } finally {
      saving.value = false
    }
  }

  function undo(browser: FilterHost): Promise<boolean> {
    return save(browser, { action: 'undo', revision })
  }

  return { choices, dialog, undoCount, loading, incomplete, failed, retry, saving, error, open, load, save, undo }
})
