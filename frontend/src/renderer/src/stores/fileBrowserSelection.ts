import type { FileBrowserRow } from './fileBrowserStore'

export interface FileSelection {
  selectedPath: string | null
  anchorPath: string | null
  selection: Set<string>
}

type Browser = FileSelection & { readonly rows: readonly FileBrowserRow[] }

export const fileSelectionActions = {
  select(this: Browser, path: string): void {
    this.selectedPath = this.anchorPath = path
    this.selection = new Set([path])
  },

  selectFile(this: Browser, path: string, { ctrlKey, shiftKey }: Pick<MouseEvent, 'ctrlKey' | 'shiftKey'>): void {
    const selected = ctrlKey ? new Set(this.selection) : new Set<string>()
    const anchor = this.anchorPath
    const first = shiftKey && anchor ? this.rows.findIndex((row) => row.path === anchor) : -1
    const last = shiftKey ? this.rows.findIndex((row) => row.path === path) : -1
    if (first >= 0 && last >= 0) {
      for (const row of this.rows.slice(Math.min(first, last), Math.max(first, last) + 1)) {
        if (row.kind === 'file') selected.add(row.path)
      }
    } else {
      this.anchorPath = path
      if (!selected.delete(path)) selected.add(path)
    }
    this.selection = selected
    this.selectedPath = path
  },

  selectAllFiles(this: Browser): void {
    const paths = this.rows.filter((row) => row.kind === 'file').map((row) => row.path)
    this.selection = new Set(paths)
    if (!this.selectedPath || !this.selection.has(this.selectedPath)) this.selectedPath = paths[0] ?? null
    this.anchorPath = this.selectedPath
  },

  filesForMenu(this: Browser, path: string): string[] {
    if (!this.selection.has(path)) return [path]
    const paths = this.rows.filter((row) => row.kind === 'file' && this.selection.has(row.path))
      .map((row) => row.path)
    return paths.includes(path) ? paths : [path]
  },

  forgetSelection(this: Browser, gone: (path: string) => boolean): void {
    for (const path of this.selection) if (gone(path)) this.selection.delete(path)
    if (this.anchorPath && gone(this.anchorPath)) this.anchorPath = null
    if (this.selectedPath && gone(this.selectedPath)) this.selectedPath = null
  }
}
