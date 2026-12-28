<script setup lang="ts">
import { useCacheCleanup } from '@/lib/preferences/useCacheCleanup'
import DestructiveConfirmation from './DestructiveConfirmation.vue'

defineProps<{
  initialLoggingEnabled: boolean
  initialDevToolsEnabled: boolean
  initialLogDirectory: string
  chooseLogDir: () => Promise<void>
  openMidiMonitor: () => void
}>()

const loggingEnabled = defineModel<boolean>('loggingEnabled', { required: true })
const devToolsEnabled = defineModel<boolean>('devToolsEnabled', { required: true })
const logDirectory = defineModel<string>('logDirectory', { required: true })
const { confirming, clearing, blocked, keepWorkspace, message, failed, clear } = useCacheCleanup()
</script>

<template>
  <section class="space-y-4">
    <label class="flex cursor-pointer items-start gap-3">
      <input
        v-model="loggingEnabled"
        type="checkbox"
        class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
      >
      <span class="flex-1">
        <span class="block font-medium text-zinc-200">Write diagnostic logs</span>
        <span class="mt-0.5 block text-zinc-500">
          Writes main, renderer, and backend logs for each session.
          Takes effect the next time Silverdaw is launched.
        </span>
      </span>
    </label>

    <div class="space-y-1">
      <label
        for="log-directory"
        class="field-label block"
      >Log folder</label>
      <div class="flex gap-2">
        <input
          id="log-directory"
          v-model="logDirectory"
          type="text"
          spellcheck="false"
          :disabled="!loggingEnabled"
          placeholder="Default Silverdaw logs folder"
          class="app-input min-w-0 flex-1 font-mono"
        >
        <button
          type="button"
          :disabled="!loggingEnabled"
          class="dialog-btn-cancel py-1 outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          @click="chooseLogDir"
        >
          Browse…
        </button>
      </div>
      <p class="field-help">
        Silverdaw creates a timestamped subfolder here for each
        session. By default this is a <span class="font-mono">Silverdaw\Logs</span>
        folder in your user folder.
      </p>
    </div>

    <label class="flex cursor-pointer items-start gap-3">
      <input
        v-model="devToolsEnabled"
        type="checkbox"
        class="mt-0.5 h-4 w-4 cursor-pointer accent-sky-500"
      >
      <span class="flex-1">
        <span class="block font-medium text-zinc-200">Show Developer Tools</span>
        <span class="mt-0.5 block text-zinc-500">
          Allows the Chromium DevTools window and its shortcuts in packaged
          builds. Enable only when diagnosing the app.
        </span>
      </span>
    </label>

    <div class="border-t border-zinc-800 pt-4">
      <h2 class="dialog-section-title mb-2">
        MIDI diagnostics
      </h2>
      <p class="mb-3 text-zinc-500">
        Inspect control messages from enabled MIDI devices. On selected models,
        you can also test startup positions and copy a report to help improve mappings.
      </p>
      <button
        type="button"
        class="rounded bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700 focus:outline-none"
        @click="openMidiMonitor"
      >
        Open MIDI Monitor…
      </button>
    </div>

    <div class="border-t border-zinc-800 pt-4">
      <h2 class="dialog-section-title mb-2">
        Application caches
      </h2>
      <p class="mb-3 text-zinc-400">
        Clear the Files index and saved BPM and key results. Also remove unused
        temporary stems, tags and cover art from unsaved projects.
      </p>
      <button
        type="button"
        aria-haspopup="dialog"
        :disabled="blocked || clearing"
        class="dialog-btn-cancel outline-none focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
        @click="confirming = true"
      >
        Clear Caches…
      </button>
      <p
        v-if="message || blocked"
        role="status"
        class="mt-2"
        :class="failed ? 'text-red-400' : 'text-zinc-400'"
      >
        {{ message || 'Wait for the engine and file operations to finish.' }}
      </p>
      <DestructiveConfirmation
        v-model="confirming"
        title="Clear Application Caches"
        :action="clearing ? 'Clearing…' : 'Clear Caches'"
        :disabled="blocked"
        :busy="clearing"
        @confirm="clear"
      >
        <p>
          Stop queued and running Files analysis and clear saved BPM and key results now?
          Files will rebuild its folder index when you browse.
        </p>
        <p v-if="keepWorkspace">
          Temporary project files will be kept to protect undo and redo.
        </p>
        <p v-else>
          Unlinked temporary stems, tags and cover art from unsaved projects will also be removed.
        </p>
        <p>Projects, autosaves, source audio, selected folders and preferences won't change.</p>
      </DestructiveConfirmation>
    </div>

    <p
      v-if="loggingEnabled !== initialLoggingEnabled || devToolsEnabled !== initialDevToolsEnabled || logDirectory !== initialLogDirectory"
      class="rounded border border-amber-700 bg-amber-900/30 px-3 py-2 text-amber-200"
    >
      Restart Silverdaw to apply changes.
    </p>
  </section>
</template>
