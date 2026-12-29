import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerStemHandlers } from '@main/ipc/stemHandlers'
import { logMain } from '@main/log'
import { getManagedModelsRoot } from '@main/preferences'
import { PrefsService } from '@main/prefsService'
import { BS_ROFORMER_RHYTHM_MANIFEST as compactRhythm, ORIGINAL_RHYTHM } from '@main/stems/bsRoformerRhythmModel'
import { HTDEMUCS_FT_MANIFEST as alternate } from '@main/stems/htdemucsModel'
import { MEL_BAND_ROFORMER_MANIFEST as vocal } from '@main/stems/melBandRoformerModel'
import { ModelStore } from '@main/stems/modelStore'
import { StemGpuStorage } from '@main/stems/stemGpuStorage'
import { IPC } from '@shared/ipc-channels'

let home: string
const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { getPath: () => home, getName: () => 'silverdaw' },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    on: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn)
  }
}))
vi.mock('@main/log', () => ({ logMain: vi.fn() }))
vi.mock(import('@main/stems/htdemucsModel'), async (importOriginal) => {
  const original = await importOriginal()
  const manifest = original.HTDEMUCS_FT_MANIFEST
  return {
    ...original,
    HTDEMUCS_FT_MANIFEST: {
      ...manifest,
      files: manifest.files.map(file => ({ ...file, sizeBytes: 1 })),
      totalBytes: manifest.files.length
    }
  }
})
vi.mock(import('@main/stems/bsRoformerRhythmModel'), async (importOriginal) => {
  const original = await importOriginal()
  function fixture(manifest: typeof original.ORIGINAL_RHYTHM, data: string) {
    const sha256 = createHash('sha256').update(data).digest('hex')
    return {
      ...manifest, totalBytes: data.length,
      files: [{ ...manifest.files[0], sizeBytes: data.length, sha256 }]
    }
  }
  return {
    ORIGINAL_RHYTHM: fixture(original.ORIGINAL_RHYTHM, 'dbov'),
    BS_ROFORMER_RHYTHM_MANIFEST: fixture(original.BS_ROFORMER_RHYTHM_MANIFEST, 'db')
  }
})
vi.mock(import('@main/stems/melBandRoformerModel'), async (importOriginal) => {
  const original = await importOriginal()
  const manifest = original.MEL_BAND_ROFORMER_MANIFEST
  return {
    ...original,
    MEL_BAND_ROFORMER_MANIFEST: {
      ...manifest,
      files: manifest.files.map((file) => ({ ...file, sizeBytes: 1 })),
      totalBytes: manifest.files.length
    }
  }
})

function invoke(channel: string, ...args: unknown[]): unknown {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`Missing handler: ${channel}`)
  return handler({}, ...args)
}

async function seedVocal(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  for (const file of vocal.files) await writeFile(join(dir, file.fileName), 'x')
}

describe('stem model removal IPC', () => {
  let dir: string
  let prefs: PrefsService
  const channels = IPC.stems

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'silverdaw-stems-'))
    dir = join(getManagedModelsRoot(), vocal.id)
    const storage = new StemGpuStorage(getManagedModelsRoot(), home)
    prefs = new PrefsService()
    registerStemHandlers({ getMainWindow: () => null, prefs, storage })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    handlers.clear()
    await rm(home, { recursive: true, force: true })
  })

  it('returns the alternate directory only for an explicit choice and a complete installation', async () => {
    const folder = join(getManagedModelsRoot(), alternate.id)
    await mkdir(folder, { recursive: true })
    for (const file of alternate.files) await writeFile(join(folder, file.fileName), 'x')
    expect(await invoke(channels.getModelDir)).toBe('')
    prefs.get().stems.useBackupModel = true
    expect(await invoke(channels.getModelDir)).toBe(folder)
    await rm(join(folder, alternate.files[0].fileName))
    expect(await invoke(channels.getModelDir)).toBe('')
  })

  it('prefers the compact graph when both versions are present and counts both for removal', async () => {
    const folder = join(getManagedModelsRoot(), ORIGINAL_RHYTHM.id)
    await mkdir(folder, { recursive: true })
    const current = join(folder, compactRhythm.files[0].fileName)
    await writeFile(current, 'db')
    await writeFile(join(folder, ORIGINAL_RHYTHM.files[0].fileName), 'dbov')
    const state = await invoke(channels.getRhythmPackState)
    expect(state).toMatchObject({ installed: true, totalBytes: 2, removableBytes: 6 })
    expect(state).not.toHaveProperty('upgradeBytes')
    expect(await invoke(channels.getRhythmPackPath)).toBe(current)
    expect(await invoke(channels.removeModel, 'rhythmPack')).toEqual({ ok: true })
    expect(await readdir(folder)).toEqual([])
  })

  it.each([false, true])('keeps a working rhythm pack until the smaller file verifies (located: %s)', async located => {
    const managed = join(getManagedModelsRoot(), ORIGINAL_RHYTHM.id)
    const folder = located ? join(home, 'external') : managed
    const legacy = join(folder, ORIGINAL_RHYTHM.files[0].fileName)
    const compact = join(managed, compactRhythm.files[0].fileName)
    const fetch = vi.fn().mockResolvedValueOnce(new Response('xx')).mockResolvedValueOnce(new Response('db'))
    vi.stubGlobal('fetch', fetch)
    expect(await invoke(channels.getRhythmPackState)).toMatchObject({ installed: false, totalBytes: 2 })
    await mkdir(folder, { recursive: true })
    await writeFile(legacy, 'dbov')
    if (located) expect(await invoke(channels.locateRhythmPack, folder)).toMatchObject({ ok: true })
    expect(await invoke(channels.getRhythmPackState)).toMatchObject({
      installed: true, located, totalBytes: 4, presentBytes: 4, upgradeBytes: 2
    })
    expect(await invoke(channels.getRhythmPackPath)).toBe(legacy)
    expect(fetch).not.toHaveBeenCalled()
    expect(await invoke(channels.ensureRhythmPack)).toMatchObject({ ok: false })
    expect(await invoke(channels.getRhythmPackPath)).toBe(legacy)
    expect(await invoke(channels.ensureRhythmPack)).toEqual({ ok: true })
    expect(await invoke(channels.getRhythmPackPath)).toBe(compact)
    const state = await invoke(channels.getRhythmPackState)
    expect(state).toMatchObject({ installed: true, located: false, totalBytes: 2, removableBytes: 2 })
    expect(state).not.toHaveProperty('upgradeBytes')
    expect(await invoke(channels.removeModel, 'rhythmPack')).toEqual({ ok: true })
    expect(await invoke(channels.getRhythmPackPath)).toBe('')
    if (located) expect(await readFile(legacy, 'utf8')).toBe('dbov')
  })

  it('counts and clears only AMD artifacts for the chosen model, including previous locations', async () => {
    await seedVocal(dir)
    const graph = vocal.files[0].fileName
    const current = join(dir, 'AMD Cache', graph, 'b12')
    const legacy = join(home, 'stem-gpu-cache', graph, 'fa22')
    for (const path of [current, legacy]) {
      await mkdir(path, { recursive: true })
      await writeFile(join(path, 'cached.mxr'), 'model')
      await writeFile(join(path, 'ready'), 'ok')
    }
    await writeFile(join(current, 'song.wav'), 'keep')
    expect(await invoke(channels.cacheUsage)).toEqual({ vocalPack: 14, rhythmPack: 0, htdemucs: 0 })
    expect(await invoke(channels.removeModel, 'vocalPack', 'other')).toMatchObject({ ok: false })
    expect(await invoke(channels.removeModel, 'vocalPack', 'cache')).toEqual({ ok: true })
    expect(await invoke(channels.cacheUsage)).toMatchObject({ vocalPack: 0 })
    expect(await readdir(current)).toEqual(['song.wav'])
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: true, removableBytes: vocal.totalBytes })
  })

  it('does not follow a redirected AMD cache when clearing files', async () => {
    await seedVocal(dir)
    const external = join(home, 'outside')
    const revision = join(external, vocal.files[0].fileName, 'abc')
    await mkdir(revision, { recursive: true })
    await writeFile(join(revision, 'keep.mxr'), 'keep')
    await symlink(external, join(dir, 'AMD Cache'), 'junction')
    expect(await invoke(channels.removeModel, 'vocalPack', 'cache')).toMatchObject({ ok: false })
    expect(await readFile(join(revision, 'keep.mxr'), 'utf8')).toBe('keep')
  })

  it('removes only the selected manifest, its partial files and sentinel', async () => {
    await seedVocal(dir)
    await writeFile(join(dir, 'keep.wav'), 'audio')
    await writeFile(join(dir, `${vocal.files[0].fileName}.part`), 'partial')
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: true, located: false })
    expect(await invoke(channels.getVocalPackPath)).not.toBe('')

    expect(await invoke(channels.removeModel, 'vocalPack')).toEqual({ ok: true })
    expect(await readdir(dir)).toEqual(['keep.wav'])
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: false, presentBytes: 0 })
    expect(await invoke(channels.getVocalPackPath)).toBe('')
  })

  it('rejects paths and never deletes a located copy', async () => {
    const external = join(home, 'external')
    await seedVocal(external)
    expect(await invoke(channels.locateVocalPack, external)).toMatchObject({ ok: true })
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: true, located: true })
    expect(await invoke(channels.removeModel, external)).toMatchObject({ ok: false })
    expect(await invoke(channels.removeModel, 'vocalPack')).toMatchObject({ ok: false })
    expect(await invoke(channels.getVocalPackPath)).not.toBe('')
  })

  it('removes a separate managed download and keeps the located model active', async () => {
    const external = join(home, 'external')
    await seedVocal(dir)
    await seedVocal(external)
    await invoke(channels.locateVocalPack, external)
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: true, located: true, removableBytes: vocal.totalBytes
    })
    expect(await invoke(channels.removeModel, 'vocalPack')).toEqual({ ok: true })
    expect(await readdir(dir)).toEqual([])
    expect(await invoke(channels.getVocalPackPath)).toBe(join(external, vocal.files[0].fileName))
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: true, located: true, presentBytes: vocal.totalBytes, removableBytes: 0
    })
  })

  it('falls back to a managed copy without forgetting a temporarily missing located model', async () => {
    const external = join(home, 'external')
    await seedVocal(external)
    await invoke(channels.locateVocalPack, external)
    await seedVocal(dir)
    await rm(join(external, vocal.files[1].fileName))

    expect(await invoke(channels.getVocalPackPath)).toBe(join(dir, vocal.files[0].fileName))
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: true, located: false, presentBytes: vocal.totalBytes
    })
    await seedVocal(external)
    expect(await invoke(channels.getVocalPackPath)).toBe(join(external, vocal.files[0].fileName))
  })

  it('counts only reusable managed files towards an incomplete download', async () => {
    const external = join(home, 'external')
    await seedVocal(external)
    await invoke(channels.locateVocalPack, external)
    await rm(join(external, vocal.files[1].fileName))
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: false, presentBytes: 0, totalBytes: vocal.totalBytes
    })
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, vocal.files[1].fileName), 'x')
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: false, presentBytes: 1, removableBytes: 1
    })
    expect(await invoke(channels.getVocalPackPath)).toBe('')
  })

  it.each([false, true])('removes wrong-sized and partial files with a located copy: %s', async (located) => {
    const external = join(home, 'external')
    if (located) {
      await seedVocal(external)
      await invoke(channels.locateVocalPack, external)
    }
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, vocal.files[0].fileName), 'wrong')
    await writeFile(join(dir, `${vocal.files[1].fileName}.part`), 'part')
    await writeFile(join(dir, 'keep.part'), 'unrelated')
    expect(await invoke(channels.getVocalPackState)).toMatchObject({
      installed: located, presentBytes: located ? vocal.totalBytes : 0, removableBytes: 9
    })
    expect(await invoke(channels.removeModel, 'vocalPack')).toEqual({ ok: true })
    expect(await readdir(dir)).toEqual(['keep.part'])
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: located, removableBytes: 0 })
  })

  it('protects a located alias of the managed folder', async () => {
    await seedVocal(dir)
    const alias = join(home, 'alias')
    await symlink(dir, alias, 'junction')
    expect(await invoke(channels.locateVocalPack, alias)).toMatchObject({ ok: true })
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ located: true, removableBytes: 0 })
    expect(await invoke(channels.removeModel, 'vocalPack')).toMatchObject({ ok: false })
    expect(await invoke(channels.getVocalPackPath)).not.toBe('')
  })

  it.each(['model folder', 'models root'])(
    'refuses to follow a junction at the %s',
    async (location) => {
      const external = join(home, 'external')
      const link = location === 'model folder' ? dir : getManagedModelsRoot()
      const target = location === 'model folder' ? external : join(external, vocal.id)
      await seedVocal(target)
      await mkdir(dirname(link), { recursive: true })
      await symlink(external, link, 'junction')
      expect(await invoke(channels.removeModel, 'vocalPack')).toMatchObject({ ok: false })
      expect(await readFile(join(target, vocal.files[0].fileName), 'utf8')).toBe('x')
    }
  )

  it('waits for aborted file cleanup before starting a retry', async () => {
    let finish!: () => void
    const ensure = vi.spyOn(ModelStore.prototype, 'ensureDownloaded')
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
      .mockResolvedValue(undefined)
    const first = invoke(channels.ensureVocalPack)
    invoke(channels.cancelVocalPackDownload)
    const retry = invoke(channels.ensureVocalPack)
    expect(await invoke(channels.ensureVocalPack)).toMatchObject({ ok: false })
    expect(ensure).toHaveBeenCalledOnce()
    finish()
    await first
    expect(await retry).toEqual({ ok: true })
    expect(ensure).toHaveBeenCalledTimes(2)
  })

  it('does not remove files while a download is in flight', async () => {
    await seedVocal(dir)
    vi.spyOn(ModelStore.prototype, 'ensureDownloaded').mockImplementation(async (progress) => {
      for (const receivedBytes of [1, 2]) {
        progress?.({ fileIndex: 0, fileCount: 1, fileName: 'model', receivedBytes, totalBytes: 2 })
      }
    })
    const pending = invoke(channels.ensureVocalPack)
    expect(await invoke(channels.removeModel, 'vocalPack')).toMatchObject({ ok: false })
    await pending
    expect(logMain).toHaveBeenCalledWith('INFO ', 'stem-perf', expect.stringMatching(
      /action=download .*outcome=complete filesStarted=1 receivedBytes=2 durationMs=/
    ))
    expect(logMain).toHaveBeenCalledWith('INFO ', 'stem-perf', expect.stringMatching(
      /action=remove .*outcome=failed durationMs=/
    ))
    expect(await invoke(channels.getVocalPackState)).toMatchObject({ installed: true })
  })
})
