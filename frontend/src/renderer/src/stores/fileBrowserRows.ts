import { analysisRows } from '@/lib/library/fileAnalysis'
import { fileBrowserActiveFilter, type createFileFilter } from '@/lib/library/fileBrowserFilter'
import type { FileBrowserState } from './fileBrowserStore'
import { useFileTagStore } from './fileTagStore'

export interface FileBrowserRow extends FileBrowserEntry {
  depth: number
  isRoot: boolean
  expanded: boolean
  pinned?: boolean
}

export function folderDisplayName(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

/** Independent of expansion, active filters and the pinned audition row. */
export function indexedFiles(children: FileBrowserState['children']): FileBrowserEntry[] {
  const files = new Map<string, FileBrowserEntry>()
  for (const entries of Object.values(children)) {
    for (const entry of entries) if (entry.kind === 'file') files.set(entry.path.toLowerCase(), entry)
  }
  return [...files.values()]
}

export function browserRows(
  state: FileBrowserState, matches: ReturnType<typeof createFileFilter> | null, needsAnalysis: boolean
): FileBrowserRow[] {
  const out: FileBrowserRow[] = []
  const roots = new Set(state.roots.map(root => root.toLowerCase()))
  const personal = state.filterTags.some(tag => 'values' in tag) ? useFileTagStore().choices : null
  const needsInfo = !!fileBrowserActiveFilter(state.filter) ||
    state.filterTags.some(tag => tag.field === 'title' || tag.field === 'artist' || tag.field === 'genre')

  const walk = (dir: string, depth: number, name: string): void => {
    // Searching opens matching folders without changing the user's expansion state.
    const expanded = !!matches || state.expanded[dir] === true
    const index = out.length
    out.push({ path: dir, name, kind: 'directory', depth, isRoot: depth === 0, expanded })
    if (!expanded) return
    for (const entry of state.children[dir] ?? []) {
      if (entry.kind === 'directory') {
        if (!roots.has(entry.path.toLowerCase())) walk(entry.path, depth + 1, entry.name)
        continue
      }
      if (matches) {
        const key = entry.path.toLowerCase()
        const analysis = needsAnalysis ? analysisRows.get(key) : undefined
        const choice = personal?.get(key)
        if (personal && !choice) continue
        if (!matches(entry.name, needsInfo ? state.info[entry.path] : undefined, analysis, choice)) continue
      }
      out.push({ ...entry, depth: depth + 1, isRoot: false, expanded: false })
    }
    // Keep incomplete listings visible even when no current row matches.
    if (matches && out.length === index + 1 && state.children[dir] &&
      !state.skippedFolders[dir] && !state.unavailable[dir] && !state.indexing[dir]) out.pop()
  }
  for (const root of state.roots) walk(root, 0, folderDisplayName(root))
  return out
}
