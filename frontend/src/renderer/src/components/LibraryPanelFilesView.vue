<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useFileBrowserStore, fileBrowserRowIndentPx } from '@/stores/fileBrowserStore'
import FileBrowserFileRow from '@/components/FileBrowserFileRow.vue'
import FileBrowserFolderStatus from '@/components/FileBrowserFolderStatus.vue'
import FileBrowserTable from '@/components/FileBrowserTable.vue'
import FileBrowserFilters from '@/components/FileBrowserFilters.vue'
import FileTagTools from './FileTagTools.vue'
import FileTagStatus from './FileTagStatus.vue'
import { useFileTagStore } from '@/stores/fileTagStore'
import BusySpinner from '@/components/BusySpinner.vue'
import { fileAnalysisQueue } from '@/lib/library/fileAnalysis'
import { useFileFilterAnalysis } from '@/lib/library/useFileFilterAnalysis'
import ClipContextMenu, { type ClipContextMenuItem } from '@/components/ClipContextMenu.vue'

const browser = useFileBrowserStore()
const tags = useFileTagStore()
const { status: filterStatus, retry: retryFilter } = useFileFilterAnalysis()
const { roots, rows, folderFileCounts, filterHidesEverything } = storeToRefs(browser)

const contextMenu = ref<{ path: string; files: string[]; isRoot: boolean; kind: 'directory' | 'file'; x: number; y: number } | null>(
  null
)

const contextMenuItems = computed<ClipContextMenuItem[]>(() => {
  const menu = contextMenu.value
  if (!menu) return []
  const count = menu.kind === 'directory' ? folderFileCounts.value[menu.path] ?? 0 : menu.files.length
  const progress = menu.kind === 'directory' ? fileAnalysisQueue.folderProgress(menu.path) : undefined
  const detect: ClipContextMenuItem = {
    command: 'fileBrowser.detect',
    label: count > 1 ? `Detect BPM and Key (${count.toLocaleString()} files)` : 'Detect BPM and Key',
    disabled: count === 0 || !!progress?.pending
  }
  if (menu.kind === 'directory') {
    const items: ClipContextMenuItem[] = [detect]
    if (progress?.failed) {
      items.push({ command: 'fileBrowser.retry', label: `Retry Failed Files (${progress.failed.toLocaleString()})` })
    }
    items.push({ command: 'fileBrowser.refresh', label: 'Refresh', separatorAbove: true })
    // Only an added folder can leave the browser; nested folders go with it.
    if (menu.isRoot) items.push({ command: 'fileBrowser.remove', label: 'Remove Folder' })
    return items
  }
  return [
    {
      command: 'fileBrowser.togglePlay',
      label: browser.isPlaying(menu.path) ? 'Pause' : 'Play'
    },
    { command: 'fileBrowser.restart', label: 'Back to Start' },
    { ...detect, separatorAbove: true },
    { command: 'fileBrowser.editTags', label: 'Edit Tags…' },
    { command: 'fileBrowser.import', label: 'Import into Library', separatorAbove: true }
  ]
})

function openContextMenu(event: MouseEvent, path: string, kind: 'directory' | 'file', isRoot: boolean): void {
  if (kind === 'file' && !browser.selection.has(path)) browser.select(path)
  const files = kind === 'file' ? browser.filesForMenu(path) : []
  contextMenu.value = { path, files, kind, isRoot, x: event.clientX, y: event.clientY }
}

function closeContextMenu(): void {
  contextMenu.value = null
}

function onContextMenuCommand(command: string): void {
  const menu = contextMenu.value
  closeContextMenu()
  if (!menu) return
  switch (command) {
    case 'fileBrowser.editTags':
      tags.open('edit', browser.filesForMenu(menu.path))
      break
    case 'fileBrowser.refresh':
      void browser.refresh(menu.path)
      break
    case 'fileBrowser.remove':
      void browser.removeFolder(menu.path)
      break
    case 'fileBrowser.togglePlay':
      browser.togglePlay(menu.path)
      break
    case 'fileBrowser.restart':
      browser.restart(menu.path)
      break
    case 'fileBrowser.detect':
      if (menu.kind === 'directory') fileAnalysisQueue.enqueue(browser.filesInFolder(menu.path), menu.path)
      else fileAnalysisQueue.enqueue(menu.files)
      break
    case 'fileBrowser.retry':
      fileAnalysisQueue.retryFailed(menu.path)
      break
    case 'fileBrowser.import':
      void browser.importFile(menu.path)
      break
    default:
      break
  }
}

// Clicking a folder both selects it (arming Delete for folders the user added)
// and toggles its disclosure, so one click still opens the tree as before.
function onFolderClick(path: string): void {
  browser.select(path)
  void browser.toggle(path)
}

// Focus stays on the tree container so one keydown handler drives the whole
// list, which means the active row has to be named for a screen reader or only
// the tree itself is announced. Rows are addressed by path, which is unique.
function rowDomId(path: string): string {
  return `file-browser-row-${encodeURIComponent(path)}`
}
const activeRowId = computed(() =>
  browser.selectedPath === null ? undefined : rowDomId(browser.selectedPath)
)

// Arrow-key navigation can land on a row that is scrolled out of sight, so the
// selection is always brought back into view. `nearest` makes this a no-op for
// rows already on screen, leaving click selection undisturbed.
const treeEl = ref<HTMLElement | null>(null)
const table = ref<InstanceType<typeof FileBrowserTable> | null>(null)
watch(
  () => browser.selectedPath,
  async () => {
    await nextTick()
    scrollToActiveRow()
  }
)

// Clearing the filter box hands the keyboard back, so the arrow and Enter keys
// carry on driving the tree instead of dead-ending in an empty search field.
watch(
  () => browser.treeFocusRequest,
  async () => {
    await nextTick()
    treeEl.value?.focus({ preventScroll: true })
  }
)

function scrollToActiveRow(): void {
  if (activeRowId.value) document.getElementById(activeRowId.value)?.scrollIntoView({ block: 'nearest' })
}

// Switching tabs unmounts the tree, including its scroll position and keyboard focus.
async function restoreTreeView(): Promise<void> {
  await nextTick()
  const el = treeEl.value
  if (!el) return
  table.value?.restoreScroll()
  scrollToActiveRow()
  el.focus({ preventScroll: true })
}

// Rebuild a cleared listing only when the Files tab is in use.
watch(() => browser.indexEpoch, () => { void browser.hydrate() })
onMounted(async () => {
  // Rows only exist once the added folders have been listed, and an empty tree
  // cannot be scrolled, so the restore waits for the first listing.
  await browser.hydrate()
  await restoreTreeView()
})
</script>

<template>
  <div class="flex min-h-0 flex-1 overflow-hidden">
    <!-- Fixed column: the only way folders enter the browser. -->
    <div class="silverdaw-scroll flex w-10 shrink-0 flex-col gap-2 overflow-y-auto border-r border-zinc-800 bg-zinc-900 p-1.5">
      <button
        type="button"
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-zinc-700 bg-zinc-800 text-zinc-300 outline-none transition-colors hover:border-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 focus:border-sky-500"
        title="Add a folder to the file browser"
        aria-label="Add a folder to the file browser"
        @click="browser.addFolder()"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="currentColor"
          class="h-4 w-4"
          aria-hidden="true"
        >
          <path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2zm3 6v2h2v2h-2v2h-2v-2H9v-2h2v-2h2z" />
        </svg>
      </button>
      <FileTagTools />
    </div>

    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <FileBrowserFilters />
      <FileTagStatus />
      <FileBrowserTable
        ref="table"
        @context-menu="openContextMenu($event.event, $event.path, 'file', false)"
      >
        <div
          ref="treeEl"
          class="outline-none"
          role="tree"
          aria-multiselectable="true"
          tabindex="0"
          aria-label="Browsed folders and files"
          :aria-activedescendant="activeRowId"
          data-owns-selection-keys="true"
          @keydown.ctrl.a.exact.prevent.stop="browser.selectAllFiles()"
          @keydown.down.prevent.stop="browser.selectStep(1, $event.shiftKey)"
          @keydown.up.prevent.stop="browser.selectStep(-1, $event.shiftKey)"
          @keydown.enter.prevent.stop="browser.activateSelected()"
          @keydown.delete.prevent.stop="browser.removeSelectedFolder()"
        >
          <p
            v-if="roots.length === 0"
            class="px-3 py-4 text-xs text-zinc-500"
          >
            No folders added yet. Use the folder button to add one.
          </p>
          <p
            v-else-if="tags.loading && browser.filterTags.some(tag => 'values' in tag)"
            class="flex items-center gap-2 px-3 py-2 text-xs text-zinc-400"
            role="status"
          >
            <BusySpinner /> Loading personal tags…
          </p>
          <p
            v-else-if="filterStatus === 'loading'"
            class="flex items-center gap-2 px-3 py-2 text-xs text-zinc-400"
            role="status"
          >
            <BusySpinner /> Loading saved BPM and key…
          </p>
          <p
            v-else-if="filterStatus === 'failed'"
            class="px-3 py-2 text-xs text-amber-300"
            role="alert"
          >
            Some saved BPM and key results could not be loaded.
            <button
              type="button"
              class="rounded border border-transparent px-1 text-zinc-200 outline-none hover:bg-zinc-800 focus:border-sky-500"
              @click="retryFilter"
            >
              Retry
            </button>
          </p>
          <p
            v-else-if="filterHidesEverything"
            class="px-3 py-4 text-xs text-zinc-500"
          >
            No files match this filter.
            <span v-if="browser.needsAnalysisFilter">Only detected values are included. To analyse more files, clear the filters and right-click a folder.</span>
          </p>

          <template
            v-for="row in rows"
            :key="row.path"
          >
            <div
              v-if="row.kind === 'directory'"
              :id="rowDomId(row.path)"
              class="flex h-7 cursor-pointer items-center gap-1.5 rounded pr-2 text-xs text-zinc-300 hover:bg-zinc-800/60"
              :class="browser.selectedPath === row.path ? 'bg-sky-500/15' : ''"
              :style="{ paddingLeft: fileBrowserRowIndentPx(row.depth) + 'px' }"
              role="treeitem"
              :aria-level="row.depth + 1"
              :aria-selected="browser.selectedPath === row.path"
              :data-selected="browser.selectedPath === row.path"
              :aria-expanded="row.expanded"
              @click="onFolderClick(row.path)"
              @contextmenu.prevent.stop="openContextMenu($event, row.path, 'directory', row.isRoot)"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                class="h-3 w-3 shrink-0 text-zinc-500 transition-transform"
                :class="row.expanded ? 'rotate-0' : '-rotate-90'"
                aria-hidden="true"
              >
                <path d="M7 10l5 5 5-5H7z" />
              </svg>
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                class="h-3.5 w-3.5 shrink-0"
                :class="row.isRoot ? 'text-zinc-400' : 'text-zinc-500'"
                aria-hidden="true"
              >
                <path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z" />
              </svg>
              <span
                class="truncate"
                :class="
                  row.isRoot
                    ? browser.selectedPath === row.path
                      ? 'font-semibold text-sky-200'
                      : 'font-semibold text-zinc-200'
                    : 'text-zinc-300'
                "
                :title="row.path"
              >{{ row.name }}</span>
              <FileBrowserFolderStatus :path="row.path" />
            </div>

            <FileBrowserFileRow
              v-else
              :id="rowDomId(row.path)"
              :row="row"
              @context-menu="openContextMenu($event.event, $event.path, 'file', false)"
            />
          </template>
        </div>
      </FileBrowserTable>
    </div>

    <ClipContextMenu
      :open="contextMenu !== null"
      :x="contextMenu?.x ?? 0"
      :y="contextMenu?.y ?? 0"
      :items="contextMenuItems"
      @close="closeContextMenu"
      @command="onContextMenuCommand"
    />
  </div>
</template>
