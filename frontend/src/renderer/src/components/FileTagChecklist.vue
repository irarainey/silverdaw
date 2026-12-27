<script setup lang="ts">
import { computed, ref } from 'vue'
import { fileGenres, tagFields, tagKey, type TagField } from '@shared/fileTags'
import { useFileBrowserStore } from '@/stores/fileBrowserStore'
import { useFileTagStore } from '@/stores/fileTagStore'
import { analysisRows } from '@/lib/library/fileAnalysis'
import { createFileFilter, fileBrowserActiveFilter } from '@/lib/library/fileBrowserFilter'
import { countTags } from '@/lib/library/fileTagEditing'

const props = defineProps<{ field: TagField }>()
const selected = defineModel<string[]>({ required: true })
const query = ref('')
const browser = useFileBrowserStore()
const tags = useFileTagStore()
const incomplete = computed(() => tags.incomplete || tags.failed || tags.loading ||
  [browser.indexing, browser.skippedFolders, browser.unavailable].some(state => Object.keys(state).length))

const counts = computed(() => {
  const filters = browser.filterTags.filter(filter => filter.field !== props.field)
  const matches = createFileFilter(fileBrowserActiveFilter(browser.filter), filters)
  const lists: string[][] = []
  for (const { path, name } of browser.indexedFiles) {
    const key = path.toLowerCase()
    const personal = tags.choices.get(key)
    if (!personal) continue
    const info = browser.info[path]
    const analysis = browser.needsAnalysisFilter ? analysisRows.get(key) : undefined
    if (!matches(name, info, analysis, personal)) continue
    lists.push(props.field === 'genre' ? fileGenres(info?.genres, personal) ?? [] : personal.tags)
  }
  return countTags(lists)
})
const options = computed(() => counts.value.filter(value => tagKey(value.name).includes(tagKey(query.value))))
</script>

<template>
  <input
    v-model="query"
    :aria-label="`Search ${tagFields[field]}`"
    type="search"
    placeholder="Search values"
    class="h-5 w-32 rounded border border-zinc-700 bg-zinc-950 px-1.5 text-zinc-100 outline-none focus:border-sky-500"
  >
  <div class="silverdaw-scroll max-h-16 w-52 overflow-y-auto">
    <span
      v-if="incomplete"
      role="status"
    >Counts incomplete</span>
    <span v-else-if="!options.length">No matching values</span>
    <label
      v-for="item in options"
      :key="item.name"
      class="flex cursor-pointer items-center gap-1 rounded px-1 text-zinc-200 hover:bg-zinc-800"
    >
      <input
        v-model="selected"
        type="checkbox"
        :value="item.name"
        class="accent-sky-500"
      >
      <span
        class="truncate"
        :title="item.name"
      >{{ item.name }}</span>
      <span class="ml-auto font-mono tabular-nums text-zinc-400">{{ item.count }}</span>
    </label>
  </div>
</template>
