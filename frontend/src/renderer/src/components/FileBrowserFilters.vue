<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { DETECTED_KEY_NOTES } from '@/lib/pitchKey'
import FileTagChecklist from './FileTagChecklist.vue'
import {
  bpmComparisons, filterFields, filterTagLabel, tagComparisons, textComparisons, type FileFilterTag, type FilterField
} from '@/lib/library/fileBrowserFilter'

const browser = useFileBrowserStore()
const fieldSelect = ref<HTMLSelectElement>()
const field = ref<FilterField>('bpm')
const bpmOp = ref<keyof typeof bpmComparisons>('between')
const lower = ref<number | ''>('')
const upper = ref<number | ''>('')
const keyOp = ref<'major' | 'minor' | 'equals'>('major')
const keys = ['major', 'minor'].flatMap((mode) => DETECTED_KEY_NOTES.map((note) => `${note} ${mode}`))
const key = ref('C major')
const textOp = ref<keyof typeof textComparisons>('contains')
const text = ref('')
const tagOp = ref<keyof typeof tagComparisons>('any')
const selected = ref<string[]>([])
watch(field, () => { selected.value = [] })
const inputClass = 'h-5 rounded border border-zinc-700 bg-zinc-950 px-1.5 text-[11px] text-zinc-100 outline-none focus:border-sky-500'
const buttonClass = 'rounded border border-transparent px-1.5 py-0.5 text-zinc-300 outline-none hover:bg-zinc-800 focus:border-sky-500'

watch(() => browser.filterEditorOpen, (open) => {
  if (open) fieldSelect.value?.focus()
  else selected.value = []
}, { flush: 'post' })

const draft = computed<FileFilterTag | null>(() => {
  if (field.value === 'genre' || field.value === 'tags') {
    if (tagOp.value !== 'empty' && !selected.value.length) return null
    return { field: field.value, op: tagOp.value, values: tagOp.value === 'empty' ? [] : selected.value }
  }
  if (field.value === 'bpm') {
    const value = lower.value
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
    if (bpmOp.value !== 'between') return { field: 'bpm', op: bpmOp.value, value }
    const end = upper.value
    if (typeof end !== 'number' || !Number.isFinite(end) || end < value) return null
    return { field: 'bpm', op: 'between', value, upper: end }
  }
  if (field.value === 'key') {
    return keyOp.value === 'equals'
      ? { field: 'key', op: 'equals', value: key.value }
      : { field: 'key', op: keyOp.value }
  }
  const value = text.value.trim()
  return value ? { field: field.value, op: textOp.value, value } : null
})

function close(): void {
  browser.filterEditorOpen = false
  browser.requestTreeFocus()
}

function releaseSelect(event: Event): void {
  if (event.target instanceof HTMLSelectElement) event.target.blur()
}

function remove(index: number): void {
  browser.setFilterTags(browser.filterTags.filter((_, i) => i !== index))
  if (!browser.filterEditorOpen) browser.requestTreeFocus()
}

function apply(): void {
  const tag = draft.value
  if (!tag) return
  browser.setFilterTags([...browser.filterTags, tag])
  lower.value = upper.value = ''
  text.value = ''
  close()
}

function clearAll(): void {
  browser.setFilter('')
  browser.setFilterTags([])
  close()
}
</script>

<template>
  <div
    v-if="browser.filterEditorOpen || browser.filterTags.length"
    class="silverdaw-scroll flex max-h-24 shrink-0 flex-wrap items-center gap-1.5 overflow-auto border-b border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-400"
  >
    <button
      v-for="(tag, i) in browser.filterTags"
      :key="i"
      type="button"
      class="flex max-w-64 items-center gap-1 rounded border border-sky-700 bg-sky-500/15 px-1.5 py-px text-sky-200 outline-none hover:bg-sky-500/25 focus:border-sky-400"
      :aria-label="`Remove filter: ${filterTagLabel(tag)}`"
      @click="remove(i)"
    >
      <span
        class="truncate"
        :class="{ 'font-mono tabular-nums': tag.field === 'bpm' }"
      >{{ filterTagLabel(tag) }}</span>
      <span aria-hidden="true">&times;</span>
    </button>
    <button
      v-if="browser.filterTags.length"
      type="button"
      :class="buttonClass"
      aria-label="Clear all file filters"
      @click="clearAll"
    >
      Clear All
    </button>
    <form
      v-if="browser.filterEditorOpen"
      class="flex flex-wrap items-center gap-1.5"
      aria-label="Add file filter"
      @submit.prevent="apply"
      @change="releaseSelect"
      @keydown.esc.prevent.stop="close"
    >
      <select
        ref="fieldSelect"
        v-model="field"
        aria-label="Filter field"
        class="app-select app-select-dense"
      >
        <option
          v-for="(label, id) in filterFields"
          :key="id"
          :value="id"
        >
          {{ label }}
        </option>
      </select>
      <template v-if="field === 'bpm'">
        <select
          v-model="bpmOp"
          aria-label="BPM comparison"
          class="app-select app-select-dense"
        >
          <option
            v-for="(label, id) in bpmComparisons"
            :key="id"
            :value="id"
          >
            {{ label }}
          </option>
        </select>
        <input
          v-model.number="lower"
          :aria-label="bpmOp === 'between' ? 'Minimum BPM' : 'BPM value'"
          type="number"
          min="0.01"
          step="0.01"
          placeholder="BPM"
          :class="[inputClass, 'numeric-field no-spinner w-20']"
        >
        <template v-if="bpmOp === 'between'">
          <span>and</span>
          <input
            v-model.number="upper"
            aria-label="Maximum BPM"
            type="number"
            :min="lower || 0.01"
            step="0.01"
            placeholder="BPM"
            :class="[inputClass, 'numeric-field no-spinner w-20']"
          >
          <span
            v-if="lower !== '' && upper !== '' && upper < lower"
            role="alert"
            class="text-amber-300"
          >Maximum BPM must be at least {{ lower }}.</span>
        </template>
      </template>
      <template v-else-if="field === 'key'">
        <select
          v-model="keyOp"
          aria-label="Key comparison"
          class="app-select app-select-dense"
        >
          <option value="major">
            Major keys
          </option>
          <option value="minor">
            Minor keys
          </option>
          <option value="equals">
            Equals
          </option>
        </select>
        <select
          v-if="keyOp === 'equals'"
          v-model="key"
          aria-label="Musical key"
          class="app-select app-select-dense"
        >
          <option
            v-for="label in keys"
            :key="label"
          >
            {{ label }}
          </option>
        </select>
      </template>
      <template v-else-if="field === 'genre' || field === 'tags'">
        <select
          v-model="tagOp"
          aria-label="Tag comparison"
          class="app-select app-select-dense"
        >
          <option
            v-for="(label, id) in tagComparisons"
            :key="id"
            :value="id"
          >
            {{ label }}
          </option>
        </select>
        <FileTagChecklist
          v-if="tagOp !== 'empty'"
          :key="field"
          v-model="selected"
          :field="field"
        />
      </template>
      <template v-else>
        <select
          v-model="textOp"
          aria-label="Text comparison"
          class="app-select app-select-dense"
        >
          <option
            v-for="(label, id) in textComparisons"
            :key="id"
            :value="id"
          >
            {{ label }}
          </option>
        </select>
        <input
          v-model="text"
          type="text"
          :class="[inputClass, 'w-40']"
          :aria-label="filterFields[field]"
          :placeholder="filterFields[field]"
        >
      </template>
      <button
        type="submit"
        class="rounded border border-transparent bg-sky-600 px-2 py-0.5 text-zinc-50 outline-none hover:bg-sky-500 focus:border-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="!draft"
      >
        Add
      </button>
      <button
        type="button"
        :class="buttonClass"
        @click="close"
      >
        Cancel
      </button>
    </form>
  </div>
</template>
