<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { TAG_NAME_LIMIT, tagFields, tagKey, tagName, type TagField, type TagValue } from '@shared/fileTags'
import type { ValueChange } from '@/lib/library/fileTagEditing'

const props = defineProps<{ values: TagValue[] }>()
const change = defineModel<ValueChange | null>({ required: true })
const field = ref<TagField>('genre')
const selected = ref<number>()
const text = ref('')
const deleting = ref(false)
const options = computed(() => props.values.filter(item => item.field === field.value))
const current = computed(() => options.value.find(item => item.id === selected.value))
watch(options, items => { selected.value = items[0]?.id }, { immediate: true })
watch(current, label => {
  text.value = label?.name ?? ''
  deleting.value = false
}, { immediate: true })
watch([current, text, deleting], ([label, input, remove]) => {
  const name = tagName(input)
  const target = options.value.find(item => item.id !== label?.id && tagKey(item.name) === tagKey(name))
  change.value = !label || (!remove && (!name || name === label.name)) ? null : {
    label, name: remove ? null : target?.name ?? name, action: remove ? 'Delete' : target ? 'Merge' : 'Rename'
  }
})
</script>

<template>
  <div class="space-y-3 text-xs">
    <select
      v-model="field"
      class="app-select"
      aria-label="Personal field"
    >
      <option
        v-for="(title, id) in tagFields"
        :key="id"
        :value="id"
      >
        {{ title }}
      </option>
    </select>
    <template v-if="current">
      <select
        v-model="selected"
        class="app-select w-full"
        aria-label="Personal value"
      >
        <option
          v-for="item in options"
          :key="item.id"
          :value="item.id"
        >
          {{ item.name }} ({{ item.count }})
        </option>
      </select>
      <div class="flex items-center gap-2">
        <input
          v-model="text"
          :maxlength="TAG_NAME_LIMIT"
          :disabled="deleting"
          aria-label="New name"
          class="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500 disabled:opacity-50"
        >
        <label class="flex items-center gap-1">
          <input
            v-model="deleting"
            type="checkbox"
            class="accent-sky-500"
          >Delete
        </label>
      </div>
      <p
        v-if="change"
        class="break-all text-amber-300"
      >
        {{ change.action }} “{{ current.name }}” {{ change.name ? `→ “${change.name}”` : '' }}
        on {{ current.count }} {{ current.count === 1 ? 'file' : 'files' }}, including unavailable folders?
      </p>
      <p
        v-if="field === 'genre'"
        class="text-zinc-400"
      >
        File genres are never edited. Removing the last personal genre leaves the list empty until you choose Use File Genre.
      </p>
    </template>
    <p v-else>
      No personal values in this field.
    </p>
  </div>
</template>
