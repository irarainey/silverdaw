<script setup lang="ts">
// Startup landing page with loading, ready, and bridge-failure modes.

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useAppStore } from '@/stores/appStore'
import { useTransportStore } from '@/stores/transportStore'
// 256 px renders crisply at 128 px on 2x DPI.
import logoUrl from '@resources/icons/256x256.png'
import { projectNameFromPath as projectName } from '@/lib/project/projectPath'
import AppTitleBarWindowControls from '@/components/AppTitleBarWindowControls.vue'
import BusySpinner from '@/components/BusySpinner.vue'

const props = defineProps<{
  open: boolean
  /** Recovery resolved and any cold-launch path has started. */
  startupFlowComplete: boolean
  /** Suppresses the recovery status while RecoveryDialog is visible. */
  recoveryOpen: boolean
}>()

const emit = defineEmits<{
  (e: 'newProject'): void
  (e: 'openProject'): void
  (e: 'openRecent', filePath: string): void
  (e: 'removeRecent', filePath: string): void
}>()

const app = useAppStore()
const transport = useTransportStore()

const MAX_STARTUP_RECENTS = 3
const recents = computed(() => app.recentProjects.slice(0, MAX_STARTUP_RECENTS))
const projectOpenPending = computed(
  () => app.openingRecentProjectPath !== null || app.pendingProjectAction !== null
)
const creatingProject = computed(() => app.pendingProjectAction === 'new')

// Initial-connect timeout swaps the screen to focused error mode.
const bridgeFailed = computed(() => transport.bridgeFailureMessage !== null)

function onClose(): void {
  // Same close path as the title-bar button.
  window.silverdaw.closeWindow()
}

function minimizeWindow(): void {
  window.silverdaw.minimizeWindow()
}

function toggleMaximizeWindow(): void {
  window.silverdaw.toggleMaximizeWindow()
}

// All startup gates resolved; minimum dwell below still controls readiness. Uses the
// handshake (not the post-open PROJECT_STATE) so the picker appears while the audio
// device is still opening. Deliberately NOT gated on the audio-device scan: that scan
// is background work for Preferences and would otherwise pull the picker back to the
// spinner when its deferred `scanInProgress` result arrives.
const allResolved = computed(
  () => !bridgeFailed.value && transport.handshakeReady && props.startupFlowComplete
)

const liveStatusText = computed(() => {
  if (bridgeFailed.value) return ''
  if (!transport.connected) return 'Waiting for the audio engine to start…'
  if (!transport.handshakeReady) return 'Connecting to the audio engine…'
  if (!props.startupFlowComplete && !props.recoveryOpen) {
    return 'Checking for recovered projects…'
  }
  return ''
})

// A single minimum dwell prevents a fast launch from flashing the loading screen.
const MIN_STARTUP_DWELL_MS = 500

// The static pre-mount splash (index.html) opens on this exact string; the Vue loading
// screen starts on it too, so the hand-off from the splash has no text jump.
const SPLASH_STATUS = 'Loading Silverdaw…'

const statusText = ref(SPLASH_STATUS)
const minimumDwellComplete = ref(false)
let minimumDwellTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
  minimumDwellTimer = null
  minimumDwellComplete.value = true
  statusText.value = liveStatusText.value || SPLASH_STATUS
}, MIN_STARTUP_DWELL_MS)

watch(
  liveStatusText,
  (text) => {
    if (minimumDwellComplete.value && text !== '') statusText.value = text
  }
)

// Ready after one total dwell rather than one dwell per status. Latched: once the picker
// is shown, the startup screen must NEVER revert to the spinner (only a terminal
// bridge failure, handled separately above, or the screen closing on project load).
const readyNow = computed(() => allResolved.value && minimumDwellComplete.value)
const ready = ref(false)
watch(readyNow, (now) => { if (now) ready.value = true }, { immediate: true })

function newProject(): void {
  emit('newProject')
}

function openProject(): void {
  emit('openProject')
}

function openRecent(filePath: string): void {
  emit('openRecent', filePath)
}

function removeRecent(filePath: string): void {
  emit('removeRecent', filePath)
}

function quit(): void {
  // Same path as File > Exit.
  window.silverdaw.menuAction('file.exit')
}

// Focus the primary action for failure and ready states.
const quitButtonEl = ref<HTMLButtonElement | null>(null)
const newButtonEl = ref<HTMLButtonElement | null>(null)

watch(bridgeFailed, async (failed) => {
  if (!failed) return
  await nextTick()
  quitButtonEl.value?.focus()
})

watch(ready, async (now) => {
  if (!now) return
  await nextTick()
  // Preserve existing keyboard navigation inside the overlay.
  const active = document.activeElement
  if (!active || active === document.body) {
    newButtonEl.value?.focus()
  }
})

onBeforeUnmount(() => {
  if (minimumDwellTimer !== null) {
    clearTimeout(minimumDwellTimer)
    minimumDwellTimer = null
  }
})
</script>

<template>
  <Transition
    enter-active-class="transition-opacity duration-150"
    enter-from-class="opacity-0"
    enter-to-class="opacity-100"
    leave-active-class="transition-opacity duration-150"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <div
      v-if="open"
      class="fixed inset-0 z-40 flex items-center justify-center bg-zinc-900"
      role="dialog"
      aria-modal="false"
      aria-labelledby="startup-title"
      :aria-busy="(!ready && !bridgeFailed) || projectOpenPending"
    >
      <!-- Window controls matching the main title bar. The overlay covers the
           real title bar, so it carries its own minimise / maximise / close
           cluster; the full-width strip is draggable so the window can still be
           moved from the startup screen. -->
      <div
        class="absolute inset-x-0 top-0 flex h-9 items-stretch justify-end"
        style="-webkit-app-region: drag"
      >
        <AppTitleBarWindowControls
          @minimize="minimizeWindow"
          @toggle-maximize="toggleMaximizeWindow"
          @close="onClose"
        />
      </div>

      <!-- ─── Bridge-failure mode ───────────────────────────────── -->
      <div
        v-if="bridgeFailed"
        class="flex w-[min(520px,92vw)] flex-col items-center gap-5 rounded-lg border border-red-900/60 bg-zinc-900 px-8 py-7 text-center text-zinc-200 shadow-2xl"
      >
        <img
          :src="logoUrl"
          alt=""
          aria-hidden="true"
          class="h-20 w-20 select-none opacity-60 grayscale"
          draggable="false"
        >
        <div>
          <h1
            id="startup-title"
            class="text-base font-semibold text-zinc-100"
          >
            Unable to start Silverdaw
          </h1>
          <p class="mt-2 text-xs leading-relaxed text-zinc-400">
            {{ transport.bridgeFailureMessage }}
          </p>
        </div>
        <button
          ref="quitButtonEl"
          type="button"
          class="rounded bg-red-700 px-4 py-1.5 text-sm font-medium text-zinc-100 hover:bg-red-600 focus:ring-2 focus:ring-red-400 focus:outline-none"
          @click="quit"
        >
          Quit Silverdaw
        </button>
      </div>

      <!-- ─── Loading mode ──────────────────────────────────────── -->
      <!-- Single boot surface until backend, device scan, and recovery resolve. -->
      <!-- Locked heights prevent 1-2 px spinner/text wobble between phases. -->
      <div
        v-else-if="!ready"
        class="flex h-57 flex-col items-center justify-between text-zinc-200"
      >
        <img
          :src="logoUrl"
          alt=""
          aria-hidden="true"
          class="h-32 w-32 shrink-0 select-none"
          draggable="false"
        >
        <div
          class="h-8 w-8 shrink-0 animate-spin rounded-full border-2 border-zinc-700 border-t-zinc-100"
          aria-hidden="true"
        />
        <p
          id="startup-title"
          class="m-0 flex h-5 shrink-0 items-center whitespace-nowrap text-[13px] font-medium leading-5"
          aria-live="polite"
        >
          {{ statusText || 'Loading Silverdaw…' }}
        </p>
      </div>

      <!-- ─── Ready mode: project picker ────────────────────────── -->
      <div
        v-else
        class="flex w-[min(560px,92vw)] flex-col items-stretch gap-6 px-8 py-10"
      >
        <header class="flex flex-col items-center text-center">
          <img
            :src="logoUrl"
            alt=""
            aria-hidden="true"
            class="h-24 w-24 select-none"
            draggable="false"
          >
          <h1
            id="startup-title"
            class="mt-4 text-2xl font-semibold tracking-tight text-zinc-100"
          >
            Silverdaw
          </h1>
          <p class="mt-1 text-xs text-zinc-500">
            Start a new project or open an existing one.
          </p>
        </header>

        <div class="flex flex-col gap-2">
          <button
            ref="newButtonEl"
            type="button"
            class="relative flex items-center justify-center rounded bg-sky-600 px-4 py-2 text-sm font-medium text-zinc-50 hover:bg-sky-500 focus:ring-2 focus:ring-sky-400 focus:outline-none disabled:cursor-wait"
            :disabled="projectOpenPending"
            :aria-busy="creatingProject"
            @click="newProject"
          >
            New Project
            <BusySpinner
              v-if="creatingProject"
              size="md"
              class="absolute right-4"
            />
          </button>
          <button
            type="button"
            class="rounded bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-700 focus:ring-2 focus:ring-zinc-500 focus:outline-none"
            :disabled="projectOpenPending"
            @click="openProject"
          >
            Open Project…
          </button>
        </div>

        <section
          v-if="recents.length > 0"
          class="flex flex-col gap-2"
        >
          <div class="px-1 text-xs font-medium uppercase tracking-wider text-zinc-500">
            Recent Projects
          </div>
          <ul class="rounded border border-zinc-800 bg-zinc-900/50">
            <li
              v-for="(recent, idx) in recents"
              :key="recent.path"
              :class="[
                'group relative flex items-stretch text-sm hover:bg-zinc-800',
                idx === 0 ? '' : 'border-t border-zinc-800'
              ]"
            >
              <button
                type="button"
                data-borderless-button="true"
                class="flex min-w-0 flex-1 flex-col justify-center bg-transparent px-3 py-2 pr-10 text-left disabled:cursor-wait disabled:opacity-60"
                :title="recent.path"
                :disabled="projectOpenPending"
                :aria-busy="app.openingRecentProjectPath === recent.path"
                @click="openRecent(recent.path)"
              >
                <span class="truncate text-zinc-100">{{ recent.name || projectName(recent.path) }}</span>
                <span class="truncate text-[11px] text-zinc-500">
                  {{ app.openingRecentProjectPath === recent.path ? 'Opening…' : recent.path }}
                </span>
              </button>
              <div
                v-if="app.openingRecentProjectPath === recent.path"
                class="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-zinc-700 border-t-zinc-100"
                aria-hidden="true"
              />
              <button
                v-else
                type="button"
                data-borderless-button="true"
                class="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded text-zinc-500 opacity-0 hover:bg-zinc-700 hover:text-red-400 focus:opacity-100 focus:outline-none focus-visible:opacity-100 group-hover:opacity-100"
                :disabled="projectOpenPending"
                :aria-label="`Remove ${recent.name || projectName(recent.path)} from recent projects`"
                title="Remove from recent projects"
                @click="removeRecent(recent.path)"
              >
                <svg
                  viewBox="0 0 16 16"
                  class="h-3 w-3"
                  aria-hidden="true"
                >
                  <path
                    d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </Transition>
</template>
