<script setup lang="ts">
defineProps<{
  defaultProjectDir: string
  defaultClipDir: string
  chooseProjectDir: () => Promise<void>
  chooseClipDir: () => Promise<void>
}>()

const autosaveEnabled = defineModel<boolean>('autosaveEnabled', { required: true })
const autosaveIntervalSeconds = defineModel<number>('autosaveIntervalSeconds', { required: true })
const cleanupProjectFiles = defineModel<boolean>('cleanupProjectFiles', { required: true })
</script>

<template>
  <section class="space-y-6">
    <div>
      <h2 class="dialog-section-title mb-2">
        Default paths
      </h2>
      <div class="space-y-3">
        <div>
          <div class="field-label mb-1">
            Project folder
          </div>
          <p class="mb-1.5 text-zinc-500">
            Used by Save, Save As, and Open for every project file.
          </p>
          <div class="flex items-center gap-2">
            <code
              class="selectable-text flex-1 truncate rounded border border-zinc-700 bg-zinc-950/60 px-2 py-1 font-mono text-xs text-zinc-300"
              :title="defaultProjectDir"
            >{{ defaultProjectDir || '(home)' }}</code>
            <button
              type="button"
              class="dialog-btn-cancel shrink-0 py-1 outline-none focus:border-sky-500"
              @click="chooseProjectDir"
            >
              Change…
            </button>
          </div>
        </div>
        <div>
          <div class="field-label mb-1">
            Clip folder
          </div>
          <p class="mb-1.5 text-zinc-500">
            Starting folder for "Add Track from File" and library
            import. The most recent folder you browsed to is reused
            for the rest of the session.
          </p>
          <div class="flex items-center gap-2">
            <code
              class="selectable-text flex-1 truncate rounded border border-zinc-700 bg-zinc-950/60 px-2 py-1 font-mono text-xs text-zinc-300"
              :title="defaultClipDir"
            >{{ defaultClipDir || '(home)' }}</code>
            <button
              type="button"
              class="dialog-btn-cancel shrink-0 py-1 outline-none focus:border-sky-500"
              @click="chooseClipDir"
            >
              Change…
            </button>
          </div>
        </div>
      </div>
    </div>

    <div>
      <h2 class="dialog-section-title mb-2">
        Autosave
      </h2>
      <label class="flex cursor-pointer items-start gap-3">
        <input
          v-model="autosaveEnabled"
          type="checkbox"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">Auto-save projects in the background</span>
          <span class="mt-0.5 block text-zinc-500">
            Periodically writes a recovery copy of any project with
            unsaved changes into
            <code class="selectable-text text-zinc-400">%APPDATA%/Silverdaw/autosave/</code>.
            The next launch offers to restore anything left behind
            by a crash or unclean shutdown.
          </span>
        </span>
      </label>
      <div class="mt-3 flex items-center gap-2 pl-7">
        <label
          for="autosave-interval"
          class="field-label"
        >Save every</label>
        <input
          id="autosave-interval"
          v-model.number="autosaveIntervalSeconds"
          type="number"
          min="5"
          max="600"
          step="5"
          :disabled="!autosaveEnabled"
          class="app-input numeric-field no-spinner w-20"
        >
        <span class="text-zinc-500">seconds (5..600)</span>
      </div>
    </div>

    <div>
      <h2 class="dialog-section-title mb-2">
        File cleanup
      </h2>
      <label class="flex cursor-pointer items-start gap-3">
        <input
          v-model="cleanupProjectFiles"
          type="checkbox"
          class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
        >
        <span class="flex-1">
          <span class="block font-medium text-zinc-200">Clean up project files on remove</span>
          <span class="mt-0.5 block text-zinc-500">
            When you remove a stem or sample from the library, also delete its
            generated file from the project's stems / samples folder (and the empty
            folder it leaves behind). Cover art and tag data are removed once nothing
            else in the project uses them. Your original imported audio files are
            never deleted. Off by default — removal only unlinks from the project.
          </span>
          <span class="mt-1.5 block font-medium text-amber-500/90">
            Warning: deleting these files cannot be undone.
          </span>
        </span>
      </label>
    </div>
  </section>
</template>
