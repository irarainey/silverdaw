import { isAbsolute, relative, resolve } from 'node:path'

export function withinRoots(path: string, roots: Iterable<string>): boolean {
  if (!isAbsolute(path)) return false
  const canonical = resolve(path)
  for (const root of roots) {
    const rel = relative(root, canonical)
    if (!rel.startsWith('..') && !isAbsolute(rel)) return true
  }
  return false
}
