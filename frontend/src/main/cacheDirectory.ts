import { lstat } from 'node:fs/promises'
import { dirname } from 'node:path'

export function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Never descend through a junction or interpret an absent cache as a failure. */
export async function plainDirectory(dir: string): Promise<boolean> {
  try {
    for (let path = dir; path !== dirname(path); path = dirname(path)) {
      if (!(await lstat(path)).isDirectory()) throw new Error(`Not a cache directory: ${path}`)
    }
    return true
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
}
