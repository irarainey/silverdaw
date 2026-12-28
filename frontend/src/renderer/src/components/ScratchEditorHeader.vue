<script setup lang="ts">
defineProps<{
  clipName: string
  deckLabel: string | null
  isDirty: boolean
  cueAvailable: boolean
  cueEnabled: boolean
  canControl: boolean
}>()

const emit = defineEmits<{ 'cue-toggle': [] }>()
</script>

<template>
  <header class="dialog-header flex items-center gap-3">
    <h2
      id="scratch-editor-title"
      class="dialog-title shrink-0"
    >
      Scratch Editor
    </h2>
    <span
      v-if="clipName"
      class="min-w-0 truncate text-xs text-zinc-400"
      :title="clipName"
    >{{ clipName }}</span>
    <span
      v-if="isDirty"
      class="text-zinc-400"
      aria-label="Unsaved changes"
      title="Unsaved changes"
    >•</span>
    <div class="ml-auto flex shrink-0 items-stretch gap-3">
      <span
        v-if="deckLabel"
        class="inline-flex items-center rounded bg-zinc-800 px-1.5 text-[11px] font-medium text-sky-400"
      >{{ deckLabel }}</span>
      <button
        type="button"
        class="inline-flex items-center gap-2 rounded border px-3 py-1 text-xs font-medium outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
        :class="cueEnabled
          ? 'border-sky-500 bg-sky-500/15 text-sky-200 hover:bg-sky-600/30'
          : 'border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700'"
        :disabled="!cueAvailable || !canControl"
        :aria-pressed="cueEnabled"
        :title="cueAvailable
          ? 'Hear the scratch before the crossfader. Adjust headphone volume on the controller.'
          : 'Check Headphone cue output in Preferences > MIDI. The controller driver must provide outputs 3/4.'"
        @click="emit('cue-toggle')"
      >
        Headphone Cue
        <span
          class="w-5 text-center text-[11px]"
          aria-hidden="true"
        >{{ cueEnabled ? 'On' : 'Off' }}</span>
      </button>
    </div>
  </header>
</template>
