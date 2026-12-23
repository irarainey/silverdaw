import { lstat, readdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { z } from 'zod'
import { StemNameSchema } from '../shared/bridge/inbound'
import type { CacheCleanupResult } from '../shared/types'
import {
  AUTOSAVE_FILENAME, AUTOSAVE_ID_REGEX, AUTOSAVE_MANIFEST_FILENAME, getAutosaveRoot, isAutosaveManifest
} from './autosaveStore'
import { fileAnalysisDirectory } from './fileAnalysisCache'
import { fileBrowserIndexPath, loadFileBrowserIndexCache, resetFileBrowserIndexes } from './fileBrowserIndex'
import { logMain } from './log'
import { PROJECT_FILE_EXTENSION } from './projectPaths'

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const mediaId = new RegExp(`^${uuid}$`, 'i')
const stemOutput = new RegExp(` - (${StemNameSchema.options.join('|')}) - ${uuid}\\.wav$`, 'i')
const analysisEntry = new RegExp(`^[a-f0-9]{64}(?:\\.json|\\.${uuid}\\.tmp)$`)
const sessionStart = Date.now() - process.uptime() * 1000
const autosave = z.object({ project: z.object({ $type: z.literal('PROJECT') }) })
const referenceKeys = new Set(['filePath', 'playbackFilePath', 'mediaId', 'coverArtOverride'])

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Never descend through a junction or interpret an absent cache as a failure. */
async function plainDirectory(dir: string): Promise<boolean> {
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

async function entries(dir: string) {
  if (!await plainDirectory(dir)) return []
  const children = await readdir(dir, { withFileTypes: true })
  if (children.some(({ name }) => extname(name).toLowerCase() === `.${PROJECT_FILE_EXTENSION}`)) {
    throw new Error(`Project in cache directory: ${dir}`)
  }
  return children
}

async function removeFile(path: string, staleOnly = false): Promise<number> {
  try {
    const file = await lstat(path)
    if (!file.isFile() || file.nlink !== 1 || (staleOnly && file.mtimeMs >= sessionStart)) return 0
    await unlink(path)
    return 1
  } catch (error) {
    if (missing(error)) return 0
    throw error
  }
}

async function clearFilesData(userData: string): Promise<number> {
  await loadFileBrowserIndexCache()
  const index = fileBrowserIndexPath()
  let removed = 0
  if (await plainDirectory(dirname(index))) {
    removed += await removeFile(index)
    removed += await removeFile(`${index}.tmp`)
  }
  resetFileBrowserIndexes()
  const directory = fileAnalysisDirectory(userData)
  for (const entry of await entries(directory)) {
    if (!entry.isFile()) continue
    const path = join(directory, entry.name)
    if (analysisEntry.test(entry.name)) removed += await removeFile(path)
    // A current one-use request or AIFF output may still belong to the engine.
    else if (/^[a-f0-9]{32}\.(request|decode|wav)$/.test(entry.name)) removed += await removeFile(path, true)
  }
  return removed
}

// Match basenames as well as IDs: a relative path or a different spelling of the
// temp folder must still protect a generated file. False positives only retain data.
function protect(keep: Set<string>, value: string): void {
  keep.add(basename(value).toLowerCase())
}

async function protectAutosaves(keep: Set<string>): Promise<void> {
  const root = getAutosaveRoot()
  for (const bucket of await entries(root)) {
    if (!AUTOSAVE_ID_REGEX.test(bucket.name)) continue
    if (!bucket.isDirectory()) throw new Error('Unexpected autosave bucket')
    const manifestPath = join(root, bucket.name, AUTOSAVE_MANIFEST_FILENAME)
    if (!(await lstat(manifestPath)).isFile()) throw new Error('Unexpected autosave manifest')
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (!isAutosaveManifest(manifest) || manifest.pending || manifest.projectId !== bucket.name) {
      throw new Error('Incomplete autosave')
    }
    const path = join(root, bucket.name, AUTOSAVE_FILENAME)
    if (!(await lstat(path)).isFile()) throw new Error('Unexpected autosave file')
    const snapshot: unknown = JSON.parse(await readFile(path, 'utf8'), (key, value: unknown) => {
      if (typeof value === 'string' && referenceKeys.has(key)) protect(keep, value)
      return value
    })
    autosave.parse(snapshot)
  }
}

async function clearStems(dir: string, keep: ReadonlySet<string>): Promise<number> {
  let removed = 0
  for (const folder of await entries(dir)) {
    if (!folder.isDirectory() || !/-stems(?:-\d+)?$/.test(folder.name)) continue
    const output = join(dir, folder.name)
    const files = await entries(output)
    let deleted = 0
    for (const file of files) {
      if (!file.isFile() || keep.has(file.name.toLowerCase())) continue
      const staging = /^[a-f0-9]{32}\.tmp$/.test(file.name)
      if (!staging && !stemOutput.test(file.name)) continue
      deleted += await removeFile(join(output, file.name), staging)
    }
    if (deleted && deleted === files.length) await rmdir(output)
    removed += deleted
  }
  return removed
}

async function clearWorkspace(root: string, keep: ReadonlySet<string>): Promise<number> {
  let removed = 0
  for (const child of await entries(root)) {
    if (!child.isDirectory()) continue
    const dir = join(root, child.name)
    if (child.name === 'metadata' || child.name === 'covers') {
      for (const file of await entries(dir)) {
        const ext = extname(file.name)
        const id = basename(file.name, ext).toLowerCase()
        const owned = child.name === 'metadata' ? ext === '.json' : /^\.(jpg|png|webp|gif|img)$/.test(ext)
        if (!owned || !mediaId.test(id) || keep.has(id) || keep.has(file.name.toLowerCase())) continue
        removed += await removeFile(join(dir, file.name))
      }
    } else if (child.name === 'stems') {
      removed += await clearStems(dir, keep)
    }
  }
  return removed
}

/** The renderer can protect additional files, never nominate deletion targets. */
export async function clearApplicationCaches(
  userData: string, unsavedRoot: string, protectedNames: string[] | null
): Promise<CacheCleanupResult> {
  const removed = await clearFilesData(userData)
  if (protectedNames === null) return { removed, workspace: 'history' }
  const keep = new Set<string>()
  for (const name of protectedNames) protect(keep, name)
  try {
    await protectAutosaves(keep)
  } catch (error) {
    logMain('WARN ', 'cacheCleanup', 'Keeping temporary files: could not verify recovery data', error)
    return { removed, workspace: 'protected' }
  }
  return { removed: removed + await clearWorkspace(unsavedRoot, keep), workspace: 'checked' }
}
