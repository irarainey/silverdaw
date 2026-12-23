import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApplicationCaches } from '@main/cacheCleanup'
import { AUTOSAVE_FILENAME, AUTOSAVE_MANIFEST_FILENAME, resolveAutosaveDir } from '@main/autosaveStore'
import { fileBrowserIndexPath, resetFileBrowserIndexes } from '@main/fileBrowserIndex'
import { fileAnalysisDirectory } from '@main/fileAnalysisCache'

let profile: string
let workspace: string
vi.mock('electron', () => ({ app: { getPath: () => profile } }))
vi.mock('@main/log', () => ({ logMain: vi.fn() }))

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'sd-cleanup-'))
  workspace = join(profile, 'Temp', 'Silverdaw')
  resetFileBrowserIndexes()
})
afterEach(async () => {
  await rm(profile, { recursive: true, force: true })
})

async function put(path: string, contents = 'keep'): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, contents)
  return path
}

function stem(name: string): string {
  return join(workspace, 'stems', 'song-stems-2', `Song - ${name} - ${randomUUID()}.wav`)
}

it('removes only owned Files results and stale requests, even with an active undo history', async () => {
  const dir = fileAnalysisDirectory(profile)
  const old = await put(join(dir, `${'a'.repeat(32)}.wav`))
  await utimes(old, 1, 1)
  const removed = [
    old, await put(fileBrowserIndexPath(), '[]'), await put(`${fileBrowserIndexPath()}.tmp`),
    await put(join(dir, `${'c'.repeat(64)}.json`))
  ]
  const kept = [
    await put(join(dir, `${'b'.repeat(32)}.wav`)), await put(join(dir, 'other.json')),
    await put(join(profile, 'preferences.json')), await put(join(profile, 'project.silverdaw')),
    await put(join(profile, 'stems', 'song.wav')), await put(stem('bass'))
  ]
  expect(await clearApplicationCaches(profile, workspace, null)).toEqual({ removed: 4, workspace: 'history' })
  for (const path of removed) await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  for (const path of kept) expect(await readFile(path, 'utf8')).toBe('keep')
})

it('preserves live and autosaved stems and shared media, other workspaces and non-cache files', async () => {
  const active = await put(stem('vocals'))
  const recovered = await put(stem('other'))
  const liveId = randomUUID()
  const recoveryId = randomUUID()
  const orphanId = randomUUID()
  const bucket = resolveAutosaveDir('recovery')
  await put(join(bucket, AUTOSAVE_MANIFEST_FILENAME), JSON.stringify({
    projectId: 'recovery', pending: false, projectName: 'Test', originalPath: null, savedAtIso: 'today'
  }))
  const snapshot = JSON.stringify({
    project: { $type: 'PROJECT', $children: [{ playbackFilePath: recovered, mediaId: recoveryId }] }
  })
  const autosave = await put(join(bucket, AUTOSAVE_FILENAME), snapshot)
  const kept = [
    active, recovered, await put(stem('original')), await put(join(dirname(active), 'source.wav')),
    await put(join(workspace, 'recordings', 'take.wav')), await put(join(workspace, 'samples', 'sample.wav')),
    await put(join(workspace, 'metadata', `${liveId}.json`)), await put(join(workspace, 'covers', `${recoveryId}.jpg`)),
    await put(join(profile, 'saved', 'stems', 'song-stems', `Song - bass - ${randomUUID()}.wav`))
  ]
  const removed = [
    await put(stem('drums')), await put(join(workspace, 'metadata', `${orphanId}.json`)),
    await put(join(workspace, 'covers', `${orphanId}.png`))
  ]
  const keep = [active.toUpperCase(), liveId]
  expect(await clearApplicationCaches(profile, workspace, keep)).toEqual({ removed: 3, workspace: 'checked' })
  expect((await clearApplicationCaches(profile, workspace, keep)).removed).toBe(0)
  for (const path of removed) await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  for (const path of kept) expect(await readFile(path, 'utf8')).toBe('keep')
  expect(await readFile(autosave, 'utf8')).toBe(snapshot)
})

it('fails closed on incomplete recovery data and never follows redirected folders', async () => {
  const candidate = await put(stem('bass'))
  const bucket = resolveAutosaveDir('unfinished')
  await put(join(bucket, AUTOSAVE_MANIFEST_FILENAME), '{')
  expect((await clearApplicationCaches(profile, workspace, [])).workspace).toBe('protected')
  expect(await readFile(candidate, 'utf8')).toBe('keep')
  const outside = join(profile, 'saved')
  const data = await put(join(outside, `${'b'.repeat(64)}.json`))
  await symlink(outside, fileAnalysisDirectory(profile), 'junction')
  await expect(clearApplicationCaches(profile, workspace, [])).rejects.toThrow('Not a cache directory')
  expect(await readFile(data, 'utf8')).toBe('keep')
})
