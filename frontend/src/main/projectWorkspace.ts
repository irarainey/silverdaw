import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, mkdtemp, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { logDiag } from './log'

async function isDirectory(path: string): Promise<boolean> {
  try {
    // Never select a junction for a workspace that New Project will clear.
    if (!(await lstat(path)).isDirectory()) throw new Error(`Not a workspace directory: ${path}`)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

async function probeDirectory(path: string): Promise<void> {
  // Windows access(W_OK) does not check the ACL. Test the operation stems need.
  const probe = await mkdtemp(join(path, '.sd-probe-'))
  await rmdir(probe)
}

export async function selectProjectWorkspace(temp: string, profile: string): Promise<{ root: string; id: string }> {
  // A previous elevated launch can leave a readable but unwritable workspace.
  // Keep the alternative stable for crash recovery and backend restarts.
  const alternate = createHash('sha256').update(profile.toLowerCase()).digest('hex').slice(0, 16)
  const workspace = (id: string) => ({ root: join(temp, id ? `Silverdaw-${id}` : 'Silverdaw'), id })
  const fallback = workspace(alternate)
  const normal = workspace('')
  const candidates = [normal, fallback]
  try {
    if (await isDirectory(fallback.root)) candidates.reverse()
  } catch (error) {
    logDiag('WARN ', 'project', `Cannot inspect alternate workspace: ${String(error)}`)
  }
  for (const candidate of candidates) {
    try {
      if (!(await isDirectory(candidate.root))) await mkdir(candidate.root)
      await probeDirectory(candidate.root)
      for (const name of ['stems', 'samples', 'channels', 'recordings', 'scratches', 'metadata', 'covers']) {
        const child = join(candidate.root, name)
        if (await isDirectory(child)) await probeDirectory(child)
      }
      return candidate
    } catch (error) {
      logDiag('WARN ', 'project', `Cannot use temporary workspace ${candidate.root}: ${String(error)}`)
    }
  }
  // Keep saved projects usable even when Windows denies all temporary writes.
  // Never give the backend a rejected directory to clear or migrate.
  logDiag('ERROR', 'project', 'Both temporary workspaces unavailable; trying a fresh session folder')
  return workspace(randomBytes(8).toString('hex'))
}
