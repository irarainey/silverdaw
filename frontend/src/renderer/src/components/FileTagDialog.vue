<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import { sameChoice, type TagValue } from '@shared/fileTags'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { useFileTagStore, type TagDialog } from '@/stores/fileTagStore'
import { editFiles, genreDraftError, type EditableFile, type TagEdit, type ValueChange } from '@/lib/library/fileTagEditing'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { log } from '@/lib/log'
import FileTagField from './FileTagField.vue'
import FileTagManager from './FileTagManager.vue'
import BusySpinner from './BusySpinner.vue'

const props = defineProps<{ dialog: TagDialog }>()
const browser = useFileBrowserStore()
const tags = useFileTagStore()
const card = ref<HTMLElement | null>(null)
useFocusTrap(card, computed(() => card.value !== null))
const { mode, paths } = props.dialog
const title = mode === 'edit' ? `Edit Tags · ${paths.length} ${paths.length === 1 ? 'file' : 'files'}`
  : 'Manage Tags'
const loading = ref(true)
const failed = ref(false)
const original = shallowRef<EditableFile[]>([])
const draft = shallowRef<EditableFile[]>([])
const values = shallowRef<TagValue[]>([])
const change = shallowRef<ValueChange | null>(null)
const genreInput = ref('')
const tagInput = ref('')
const pendingInput = computed(() => !!(genreInput.value.trim() || tagInput.value.trim()))
const draftError = computed(() => genreDraftError(draft.value))
let revision = 0

const enabled = computed(() => {
  if (loading.value || failed.value || tags.saving || pendingInput.value || draftError.value) return false
  if (mode === 'manage') return !!change.value
  return draft.value.some((file, i) => !sameChoice(file.choice, original.value[i]!.choice))
})

async function load(): Promise<void> {
  loading.value = true
  failed.value = false
  try {
    const result = await window.silverdaw.fileTags(mode === 'manage' ? { action: 'list' } : { action: 'capture', paths })
    revision = result.revision
    values.value = result.values ?? []
    draft.value = original.value = result.files.map(file => ({
      ...file,
      embedded: () => {
        const info = browser.info[file.path]
        return info?.genreStamp === file.stamp ? info.genres : undefined
      }
    }))
  } catch (err) {
    log.warn('fileTags', `Cannot open tags: ${String(err)}`)
    failed.value = true
  } finally {
    loading.value = false
    await nextTick()
    const first = card.value?.querySelector<HTMLElement>('input:enabled, select') ?? card.value?.querySelector('button')
    first?.focus()
  }
}
onMounted(() => {
  card.value?.focus()
  void load()
})

function edit(action: TagEdit): void {
  draft.value = editFiles(draft.value, action)
}

function close(): void {
  if (tags.saving) return
  tags.dialog = null
  tags.error = ''
  browser.requestTreeFocus()
}

async function apply(): Promise<void> {
  if (!enabled.value) return
  let saved = false
  if (mode === 'edit') {
    const files = draft.value.map(({ path, stamp, choice }) => ({ path, stamp, choice }))
    saved = await tags.save(browser, { action: 'apply', revision, files })
  } else if (change.value) {
    const { name, label } = change.value
    saved = await tags.save(browser, { action: 'manage', revision, id: label.id, name }, label)
  }
  if (saved) close()
}
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog-backdrop"
      @keydown.esc.prevent.stop="close"
    >
      <div
        ref="card"
        class="dialog-card w-xl max-w-full [&_button]:outline-none [&_button:focus]:border-sky-500"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        tabindex="-1"
      >
        <div class="dialog-header">
          <h2 class="dialog-title">
            {{ title }}
          </h2>
        </div>
        <div
          class="dialog-body silverdaw-scroll space-y-4"
          :inert="tags.saving"
        >
          <div
            v-if="loading"
            class="flex items-center gap-2"
            role="status"
          >
            <BusySpinner /> Loading tags…
          </div>
          <div
            v-else-if="failed"
            role="alert"
          >
            Could not load tags. Check the selected files or refresh the folder.
            <button
              type="button"
              class="dialog-btn-cancel"
              @click="load"
            >
              Retry
            </button>
          </div>
          <template v-else-if="mode === 'edit'">
            <FileTagField
              v-model="genreInput"
              field="genre"
              :files="draft"
              :vocabulary="values"
              @edit="edit"
            />
            <FileTagField
              v-model="tagInput"
              field="tags"
              :files="draft"
              :vocabulary="values"
              @edit="edit"
            />
          </template>
          <FileTagManager
            v-else
            v-model="change"
            :values="values"
          />
          <p
            v-if="draftError || tags.error"
            role="alert"
            class="break-all text-xs text-red-400"
          >
            {{ draftError || tags.error }}
          </p>
        </div>
        <div class="dialog-footer">
          <span
            v-if="pendingInput"
            class="mr-auto text-xs text-zinc-300"
            role="status"
          >Press Enter to add the value or clear the field.</span>
          <button
            type="button"
            class="dialog-btn-cancel"
            :disabled="tags.saving"
            @click="close"
          >
            Cancel
          </button>
          <button
            type="button"
            :class="change && change.action !== 'Rename' ? 'dialog-btn-destructive' : 'dialog-btn-primary'"
            :disabled="!enabled"
            @click="apply"
          >
            {{ tags.saving ? 'Saving…' : tags.error ? 'Retry' : change?.action ?? 'Apply' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
