<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { distinctTags, TAG_NAME_LIMIT, tagFields, tagKey, tagName, type TagField, type TagValue } from '@shared/fileTags'
import { countTags, genrePresets, needsFileGenres, valuesOf, type EditableFile, type TagEdit } from '@/lib/library/fileTagEditing'

const props = defineProps<{
  field: TagField
  files: EditableFile[]
  vocabulary: TagValue[]
}>()
const emit = defineEmits<{ edit: [edit: TagEdit] }>()
const input = defineModel<string>({ required: true })
const expanded = ref(false)
const active = ref(0)
const list = ref<HTMLElement | null>(null)
const replacing = ref(false)
const waiting = computed(() => props.field === 'genre' && needsFileGenres(props.files))
const counts = computed(() => countTags(props.files.map(file => valuesOf(file, props.field))))
const common = computed(() => counts.value.filter(item => item.count === props.files.length))
const partial = computed(() => counts.value.filter(item => item.count !== props.files.length))
const fromFile = computed(() => {
  const lists = new Set(props.files.map(file => file.embedded()?.join(', ') ?? 'Unknown'))
  return lists.size > 1 ? 'Various' : [...lists][0] || 'None'
})
const available = computed(() => distinctTags([
  ...props.vocabulary.filter(label => label.field === props.field).map(label => label.name),
  ...partial.value.map(item => item.name),
  ...(props.field === 'genre' ? props.files.flatMap(file => file.embedded() ?? []) : []),
  ...(props.field === 'genre' ? genrePresets : [])
]))
const suggestions = computed(() => {
  const name = tagName(input.value)
  const key = tagKey(name)
  const existing = new Set(common.value.map(item => tagKey(item.name)))
  if (existing.has(key)) return []
  const matches = available.value.filter(value => !existing.has(tagKey(value)) && tagKey(value).includes(key))
  const exact = matches.find(value => tagKey(value) === key)
  const items = matches.filter(value => value !== exact).map(value => ({ name: value, label: value }))
  if (exact) items.unshift({ name: exact, label: exact })
  else if (key) items.unshift({ name, label: `Create “${name}”` })
  return items
})
const showing = computed(() => !waiting.value && expanded.value && suggestions.value.length > 0)
const listId = computed(() => `suggestions-${props.field}`)
watch([input, expanded], () => { active.value = 0 })

// Keep suggestions out of layout so blurring the input cannot move the button being clicked.
watch([list, active, input], () => {
  const popup = list.value
  if (!popup) return
  if (!popup.matches(':popover-open')) popup.showPopover()
  popup.children[active.value]?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

function change(name: string, add: boolean): void {
  emit('edit', { action: add ? 'add' : 'remove', field: props.field, name })
  if (add) input.value = ''
  expanded.value = false
  active.value = 0
}

function onKey(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape' && showing.value) {
    event.stopPropagation()
    event.preventDefault()
    expanded.value = false
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const item = suggestions.value[active.value]
    if (item && (showing.value || tagName(input.value))) change(item.name, true)
    else if (item) expanded.value = true
    else if (tagName(input.value)) input.value = ''
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const size = suggestions.value.length
    if (size && showing.value) active.value = (active.value + (event.key === 'ArrowDown' ? 1 : -1) + size) % size
    expanded.value = true
  }
}

function setGenres(reset: boolean): void {
  if (reset) input.value = ''
  replacing.value = !reset
  emit('edit', reset ? { action: 'reset' } : { action: 'replace', genres: [] })
}
</script>

<template>
  <fieldset
    class="min-w-0 space-y-2"
    :aria-label="tagFields[field]"
  >
    <legend class="dialog-section-title">
      {{ tagFields[field] }}
    </legend>
    <div
      v-if="field === 'genre'"
      class="flex flex-wrap items-center gap-1 text-xs"
    >
      <span class="mr-auto break-all text-zinc-400">From file: {{ fromFile }}</span>
      <button
        type="button"
        class="dialog-btn-cancel"
        @click="setGenres(true)"
      >
        Use File Genre
      </button>
      <button
        type="button"
        class="dialog-btn-cancel"
        @click="setGenres(false)"
      >
        Replace Genres
      </button>
    </div>
    <p
      v-if="replacing"
      class="text-xs text-amber-300"
    >
      Replace genres on {{ files.length }} {{ files.length === 1 ? 'file' : 'files' }} with {{ common.length ? 'the list below' : 'an empty list' }}.
    </p>
    <p
      v-if="waiting"
      class="text-xs text-amber-300"
    >
      Some file genres are unknown. Refresh the folder or choose Replace Genres.
    </p>
    <div class="flex flex-wrap items-center gap-1">
      <button
        v-for="item in common"
        :key="item.name"
        type="button"
        class="dialog-btn-cancel max-w-full break-all bg-sky-500/15 text-sky-200"
        :aria-label="`Remove ${item.name}`"
        @click="change(item.name, false)"
      >
        {{ item.name }} ×
      </button>
      <input
        v-model="input"
        role="combobox"
        :aria-label="field === 'genre' ? 'Add genre' : 'Add tag'"
        :placeholder="field === 'genre' ? 'Choose or type a genre…' : 'Add tag…'"
        :aria-controls="listId"
        :style="{ anchorName: `--${listId}` }"
        :aria-expanded="showing"
        :aria-activedescendant="showing ? `${listId}-${active}` : undefined"
        aria-autocomplete="list"
        :maxlength="TAG_NAME_LIMIT"
        :disabled="waiting"
        class="min-w-32 flex-1"
        :class="field === 'genre' ? 'app-select bg-zinc-950' : 'app-input'"
        @focus="expanded = field === 'tags'"
        @click="expanded = true"
        @input="expanded = true"
        @blur="expanded = false"
        @keydown="onKey"
      >
    </div>
    <div
      v-if="showing"
      :id="listId"
      ref="list"
      popover="manual"
      :style="{ positionAnchor: `--${listId}` }"
      role="listbox"
      class="tag-suggestions silverdaw-scroll max-h-48 overflow-y-auto rounded border border-zinc-700 bg-zinc-900 text-xs text-zinc-200"
      @mousedown.prevent
    >
      <div
        v-for="(item, index) in suggestions"
        :id="`${listId}-${index}`"
        :key="item.name"
        role="option"
        :aria-selected="active === index"
        class="cursor-pointer truncate px-2 py-1 hover:bg-zinc-800"
        :class="{ 'bg-sky-500/15 text-sky-200': active === index }"
        @click="change(item.name, true)"
      >
        {{ item.label }}
      </div>
    </div>
    <template v-if="partial.length && !waiting">
      <p class="text-xs text-zinc-400">
        On some files
      </p>
      <div
        v-for="item in partial"
        :key="item.name"
        class="flex items-center gap-1 text-xs"
      >
        <span class="mr-auto break-all">{{ item.name }} ({{ item.count }} of {{ files.length }})</span>
        <button
          type="button"
          class="dialog-btn-cancel shrink-0"
          @click="change(item.name, true)"
        >
          Add to All
        </button>
        <button
          type="button"
          class="dialog-btn-cancel shrink-0"
          @click="change(item.name, false)"
        >
          Remove from All
        </button>
      </div>
    </template>
  </fieldset>
</template>

<style scoped>
.tag-suggestions {
  margin: 0;
  inset: anchor(bottom) auto auto anchor(left);
  width: anchor-size(width);
  position-try-fallbacks: flip-block;
}
</style>
