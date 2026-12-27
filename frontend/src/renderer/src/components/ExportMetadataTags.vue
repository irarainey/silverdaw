<script setup lang="ts">
const title = defineModel<string>('title', { required: true })
const artist = defineModel<string>('artist', { required: true })
const album = defineModel<string>('album', { required: true })
const year = defineModel<string>('year', { required: true })
const genre = defineModel<string>('genre', { required: true })
const comment = defineModel<string>('comment', { required: true })
</script>

<template>
  <section class="mb-2 rounded border border-zinc-800 bg-zinc-950/60">
    <header
      class="dialog-section-title flex items-center justify-between px-3 py-2"
    >
      <span>Tags (optional)</span>
    </header>
    <div class="grid grid-cols-2 gap-2 px-3 pb-3 text-xs">
      <label class="flex flex-col gap-0.5">
        <span class="field-label">Title</span>
        <input
          v-model="title"
          type="text"
          class="app-input"
        >
      </label>
      <label class="flex flex-col gap-0.5">
        <span class="field-label">Artist</span>
        <input
          v-model="artist"
          type="text"
          class="app-input"
        >
      </label>
      <label class="flex flex-col gap-0.5">
        <span class="field-label">Album</span>
        <input
          v-model="album"
          type="text"
          class="app-input"
        >
      </label>
      <label class="flex flex-col gap-0.5">
        <span class="field-label">Year</span>
        <input
          v-model="year"
          type="text"
          inputmode="numeric"
          class="app-input numeric-field"
        >
      </label>
      <label class="flex flex-col gap-0.5">
        <span class="field-label">Genre</span>
        <input
          v-model="genre"
          type="text"
          class="app-input"
        >
      </label>
      <label class="col-span-2 flex flex-col gap-0.5">
        <span class="field-label">Comment</span>
        <input
          v-model="comment"
          type="text"
          class="app-input"
        >
      </label>
    </div>
  </section>
</template>
