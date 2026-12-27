// File-browser IPC handlers: the folders the user has added to the library file
// browser, and the index of each one. Adding a folder is the consent step — it
// is the only way a path enters the browser's allow-list, so crawling and reads
// stay confined to folders the user picked in the native dialog. The crawl runs
// once per folder and is cached to disk; everything the tree shows is answered
// from that index rather than from the filesystem. Registered from main/index.ts.

import { app, ipcMain, dialog, type BrowserWindow } from 'electron'
import { clearApplicationCaches } from '../cacheCleanup'
import { FileAnalysisCache, fileAnalysisDirectory } from '../fileAnalysisCache'
import { FILE_ANALYSIS_BATCH_SIZE, summariseFileAnalysis, type FileAnalysisBatch } from '../../shared/bridge/fileAnalysis'
import { IPC } from '../../shared/ipc-channels'
import type { FileBrowserFolderIndex, FileBrowserIndexProgress } from '../../shared/types'
import {
  canonicalisePath,
  registerFileBrowserRoot,
  unregisterFileBrowserRoot
} from '../audioPaths'
import { forEachLimited, forgetFolderIndex, getFolderIndex, INDEX_READ_CONCURRENCY } from '../fileBrowserIndex'
import { logMain } from '../log'
import { FileTagService } from '../fileTagService'
import type { PrefsService } from '../prefsService'

export interface FileBrowserHandlersContext {
  getMainWindow(): BrowserWindow | null
  prefs: PrefsService
  unsavedRoot: string
}

/**
 * Re-trust folders persisted from a previous run. Called during startup, before
 * the renderer can ask for an index.
 */
export function restoreFileBrowserRoots(folders: readonly string[]): void {
  for (const folder of folders) registerFileBrowserRoot(folder)
}

export function registerFileBrowserHandlers(ctx: FileBrowserHandlersContext): void {
  const { prefs } = ctx
  const userData = app.getPath('userData')
  const tags = new FileTagService(userData)
  ipcMain.handle(IPC.fileBrowser.tags, (event, request: unknown) => {
    const win = ctx.getMainWindow()
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Tags are only available in the project window.')
    }
    return tags.run(request)
  })
  const analysis = new FileAnalysisCache(fileAnalysisDirectory(userData))
  const writers = new Set<Promise<unknown>>()
  let clearing: Promise<unknown> | undefined

  async function writeCache<T>(work: () => Promise<T>): Promise<T> {
    if (clearing) await clearing
    const pending = work()
    writers.add(pending)
    try {
      return await pending
    } finally {
      writers.delete(pending)
    }
  }

  ipcMain.handle(IPC.fileBrowser.clearCaches, async (event, keep: unknown) => {
    const win = ctx.getMainWindow()
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('Caches can only be cleared from the project window.')
    }
    if (keep !== null && (!Array.isArray(keep) || !keep.every((name) => typeof name === 'string'))) {
      throw new Error('Invalid cache protection list')
    }
    if (clearing) throw new Error('Cache cleanup is already running.')
    // Cancellation cannot recall a save that has already crossed IPC.
    clearing = Promise.allSettled(writers).then(() => clearApplicationCaches(userData, ctx.unsavedRoot, keep))
    try {
      return await clearing
    } finally {
      clearing = undefined
    }
  })

  ipcMain.handle(IPC.fileBrowser.analysisSummaries, async (_evt, paths: unknown) => {
    if (!Array.isArray(paths) || paths.length > FILE_ANALYSIS_BATCH_SIZE || !paths.every((p) => typeof p === 'string')) {
      throw new Error('Invalid file analysis batch')
    }
    const batch: FileAnalysisBatch = { summaries: {}, incomplete: false }
    await forEachLimited(paths, INDEX_READ_CONCURRENCY, async (path: string) => {
      try {
        const result = summariseFileAnalysis(await analysis.lookup(path, 'display'))
        if (result) batch.summaries[path] = result
      } catch (err) {
        batch.incomplete = true
        logMain('WARN ', 'fileAnalysis', `Could not read saved analysis for ${path}:`, err)
      }
    })
    return batch
  })
  ipcMain.handle(IPC.fileBrowser.prepareAiff, (_evt, path: unknown) => {
    if (typeof path !== 'string') throw new Error('Invalid AIFF source')
    return analysis.prepareAiff(path)
  })
  ipcMain.handle(IPC.fileBrowser.takeAiff, (_evt, requestId: unknown) => {
    if (typeof requestId !== 'string') throw new Error('Invalid AIFF request')
    return analysis.takeAiff(requestId)
  })
  ipcMain.handle(IPC.fileBrowser.prepareAnalysis, (_evt, path: unknown, playable: unknown, stamp: unknown) => {
    if (typeof path !== 'string' || typeof playable !== 'string' || typeof stamp !== 'string') {
      throw new Error('Invalid file analysis request')
    }
    return analysis.prepare(path, playable, stamp)
  })
  ipcMain.handle(IPC.fileBrowser.lookupAnalysis, (_evt, path: unknown, mode: unknown) => {
    if (typeof path !== 'string' || (mode !== 'display' && mode !== 'detect' && mode !== 'import')) {
      throw new Error('Invalid file analysis request')
    }
    return analysis.lookup(path, mode)
  })
  ipcMain.handle(IPC.fileBrowser.saveAnalysis, (_evt, path: unknown, input: unknown, browserOnly: unknown) => {
    if (typeof path !== 'string' || typeof browserOnly !== 'boolean') throw new Error('Invalid analysis result')
    return writeCache(() => analysis.save(path, input, browserOnly))
  })

  function savedFolders(): string[] {
    return [...prefs.get().ui.fileBrowserFolders]
  }

  function persistFolders(folders: string[]): void {
    prefs.get().ui.fileBrowserFolders = folders
    prefs.flushSaveSync()
  }

  function emptyIndex(root: string): FileBrowserFolderIndex {
    return { root, folders: {}, tags: {}, indexedAt: 0 }
  }

  /**
   * Forward a crawl to the renderer as it happens, so the tree fills in folder
   * by folder instead of staying empty until a large library is finished. The
   * window can close mid-crawl, so the send is guarded rather than assumed.
   */
  function reportProgress(progress: FileBrowserIndexProgress): void {
    const win = ctx.getMainWindow()
    if (!win || win.isDestroyed()) return
    win.webContents.send(IPC.fileBrowser.indexProgress, progress)
  }

  ipcMain.handle(IPC.fileBrowser.listFolders, () => savedFolders())

  ipcMain.handle(IPC.fileBrowser.addFolder, async (): Promise<string[]> => {
    const win = ctx.getMainWindow()
    if (!win) return savedFolders()
    const result = await dialog.showOpenDialog(win, {
      title: 'Add Folder to File Browser',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return savedFolders()
    const picked = canonicalisePath(result.filePaths[0])
    const folders = savedFolders()
    if (folders.some((f) => canonicalisePath(f).toLowerCase() === picked.toLowerCase())) {
      return folders
    }
    registerFileBrowserRoot(picked)
    const next = [...folders, picked]
    persistFolders(next)
    return next
  })

  ipcMain.handle(IPC.fileBrowser.removeFolder, async (_evt, folder: unknown): Promise<string[]> => {
    if (typeof folder !== 'string' || folder === '') return savedFolders()
    const target = canonicalisePath(folder).toLowerCase()
    const next = savedFolders().filter((f) => canonicalisePath(f).toLowerCase() !== target)
    unregisterFileBrowserRoot(folder)
    tags.revoke()
    persistFolders(next)
    // After un-registering, so a cached listing cannot outlive the consent.
    await writeCache(() => forgetFolderIndex(folder))
    return next
  })

  /**
   * The index for one added root, crawled on first use and reused from then on.
   * The renderer holds the result for the session, so this is answered once per
   * folder per launch — or served straight from the startup cache.
   */
  ipcMain.handle(IPC.fileBrowser.getIndex, async (_evt, root: unknown) => {
    if (typeof root !== 'string' || root === '') return emptyIndex('')
    return writeCache(() => getFolderIndex(root, { onProgress: reportProgress }))
  })

  /** Re-crawl a root, picking up files added or retagged on disk since. */
  ipcMain.handle(IPC.fileBrowser.refreshIndex, async (_evt, root: unknown) => {
    if (typeof root !== 'string' || root === '') return emptyIndex('')
    logMain('INFO ', 'fileBrowser:refreshIndex', 're-crawling:', root)
    return writeCache(() => getFolderIndex(root, { refresh: true, onProgress: reportProgress }))
  })
}
