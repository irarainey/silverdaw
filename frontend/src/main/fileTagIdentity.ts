import { realpathSync, statSync, type BigIntStats } from 'node:fs'
import { extname, parse, resolve } from 'node:path'
import { withinRoots } from './browserRoots'

export interface TagAccess {
  roots: string[]
  extensions: readonly string[]
  revoked?: Int32Array
}

export interface TagIdentity {
  path: string
  key: string
  stamp: string
}

export function checkAccess(access: TagAccess): void {
  if (access.revoked && Atomics.load(access.revoked, 0)) throw new Error('Folder access changed.')
}

export function checkTarget(path: string, access: TagAccess): void {
  checkAccess(access)
  if (!withinRoots(path, access.roots) || !access.extensions.includes(extname(path).slice(1).toLowerCase()) ||
      path.slice(parse(path).root.length).includes(':')) throw new Error('File outside the Files folders.')
}

/** Include the path so that moves and distinct hard links never share choices. */
export function stableTagKey(canonical: string, id: string): string | undefined {
  if (!/^[a-z]:\\/.test(canonical) || !/^[1-9]\d*:[1-9]\d*:-?[1-9]\d*$/.test(id)) return undefined
  return `${canonical}|${id}`
}

/** The edit stamp detects changes even when the saved identity stays the same. */
export function tagIdentityFromStat(path: string, stat: BigIntStats): TagIdentity {
  const canonical = resolve(path).toLowerCase()
  const id = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
  const stamp = `${canonical}|${id}|${stat.size}:${stat.mtimeNs}`
  return { path, key: stableTagKey(canonical, id) ?? stamp, stamp }
}

export function identifyFile(path: string, access: TagAccess): TagIdentity | null {
  checkTarget(path, access)
  try {
    const canonical = realpathSync.native(path).toLowerCase()
    if (canonical !== resolve(path).toLowerCase() || !withinRoots(canonical, access.roots)) return null
    const stat = statSync(canonical, { bigint: true })
    if (!stat.isFile()) return null
    return tagIdentityFromStat(path, stat)
  } catch {
    return null
  }
}

export function requireFile(path: string, access: TagAccess, stamp?: string): TagIdentity {
  const file = identifyFile(path, access)
  if (!file || (stamp !== undefined && stamp !== file.stamp)) {
    throw new Error('A file changed or is unavailable. Refresh the folder and review your selection.')
  }
  return file
}
