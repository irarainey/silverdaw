import { realpathSync, statSync } from 'node:fs'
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

// Unlike main, Windows workers have a case-sensitive copy of the environment.
const driveVariable = Object.keys(process.env).find(key => key.toLowerCase() === 'systemdrive')
const systemDrive = driveVariable && process.env[driveVariable]?.toLowerCase()

/** Stable local IDs tolerate in-place metadata edits. The database also checks the saved path. */
export function identifyFile(path: string, access: TagAccess): TagIdentity | null {
  checkTarget(path, access)
  try {
    const canonical = realpathSync.native(path).toLowerCase()
    if (canonical !== resolve(path).toLowerCase() || !withinRoots(canonical, access.roots)) return null
    const stat = statSync(canonical, { bigint: true })
    if (!stat.isFile()) return null
    const id = `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
    const change = `${stat.size}:${stat.mtimeNs}`
    const local = systemDrive && canonical.startsWith(`${systemDrive}\\`) &&
      stat.dev && stat.ino && stat.birthtimeNs && stat.nlink === 1n
    const stamp = `${canonical}|${id}|${change}`
    return { path, key: local ? id : stamp, stamp }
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
