import type { FileBrowserFileInfo, FileBrowserState } from './fileBrowserStore'
import { useFileTagStore } from './fileTagStore'

export function isUnder(path: string, dir: string): boolean {
  const prefix = dir.endsWith('\\') || dir.endsWith('/') ? dir : `${dir}\\`
  return path.toLowerCase().startsWith(prefix.toLowerCase())
}

/** Folders containing `path`, from `root` down to its immediate parent. */
export function ancestorsOf(path: string, root: string): string[] {
  const out: string[] = [root]
  let current = path
  for (;;) {
    const cut = Math.max(current.lastIndexOf('\\'), current.lastIndexOf('/'))
    if (cut <= 0) break
    current = current.slice(0, cut)
    if (!isUnder(current, root)) break
    out.push(current)
  }
  return out
}

/** Replace embedded fields, including cleared ones, but retain separately loaded artwork. */
export function fileBrowserInfoWithTags(
  existing: FileBrowserFileInfo | undefined,
  tags: FileBrowserFileTags
): FileBrowserFileInfo {
  const next: FileBrowserFileInfo = { ...tags }
  if (existing?.coverArtUrl !== undefined) next.coverArtUrl = existing.coverArtUrl
  return next
}

export function forgetListing(state: FileBrowserState, dir: string): void {
  delete state.children[dir]
  delete state.folderFileCounts[dir]
  delete state.skippedFolders[dir]
}

/** A refreshed path may now point at a different file. Invalidate only its subtree. */
export function beginRefresh(state: FileBrowserState, root: string): void {
  const choices = useFileTagStore().choices
  for (const [dir, entries] of Object.entries(state.children)) {
    if (dir !== root && !isUnder(dir, root)) continue
    for (const entry of entries) {
      if (entry.kind !== 'file') continue
      choices.delete(entry.path.toLowerCase())
      delete state.info[entry.path]?.genres
    }
    forgetListing(state, dir)
  }
}

export function applyFolderIndex(state: FileBrowserState, root: string, index: FileBrowserFolderIndex): boolean {
  for (const skipped of index.skippedFolders ?? []) {
    for (const dir of [skipped, ...ancestorsOf(skipped, root)]) {
      (state.skippedFolders[dir] ??= []).push(skipped)
    }
  }
  // Longer paths first so each subfolder's total is ready before its parent.
  for (const dir of Object.keys(index.folders).sort((a, b) => b.length - a.length)) {
    const entries = index.folders[dir]!
    state.children[dir] = entries
    if (state.skippedFolders[dir]) {
      delete state.folderFileCounts[dir]
      continue
    }
    state.folderFileCounts[dir] = entries.reduce(
      (count, entry) => count + (entry.kind === 'file' ? 1 : state.folderFileCounts[entry.path] ?? 0),
      0
    )
  }
  if (index.unavailable === true) state.unavailable[root] = true
  else delete state.unavailable[root]
  for (const [filePath, tags] of Object.entries(index.tags)) {
    state.info[filePath] = fileBrowserInfoWithTags(state.info[filePath], tags)
  }
  return !index.unavailable && !index.skippedFolders?.length && index.folders[root] !== undefined
}
