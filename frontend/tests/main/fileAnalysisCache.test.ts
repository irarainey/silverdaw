import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FileAnalysisCache } from '@main/fileAnalysisCache'
import { FileAnalyseSchema } from '@shared/bridge-protocol'
import { registerFileBrowserRoot, registerIssuedPath, unregisterFileBrowserRoot } from '@main/audioPaths'

vi.mock('@main/log', () => ({ logMain: vi.fn() }))

async function createAnalysisRoot(): Promise<string> {
  // Windows CI can supply an 8.3 TEMP alias that the cache's realpath check expands.
  return mkdtemp(join(await realpath(tmpdir()), 'silverdaw-analysis-'))
}

it('only hands out the temporary AIFF decode once and checks access again on read', async () => {
  const root = await createAnalysisRoot()
  const path = join(root, 'track.AIF')
  const cache = new FileAnalysisCache(root)
  registerFileBrowserRoot(root)
  try {
    await writeFile(path, 'source')
    await expect(cache.prepareAiff(join(root, 'other.wav'))).rejects.toThrow()
    const id = await cache.prepareAiff(path)
    const output = join(root, `${id}.wav`)
    expect(await readFile(join(root, `${id}.decode`), 'utf8')).toBe(path)
    await writeFile(output, 'decoded')
    expect(Buffer.from(await cache.takeAiff(id)).toString()).toBe('decoded')
    await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(cache.takeAiff(id)).rejects.toThrow()
    const revoked = await cache.prepareAiff(path)
    await writeFile(join(root, `${revoked}.wav`), 'decoded')
    unregisterFileBrowserRoot(root)
    await expect(cache.takeAiff(revoked)).rejects.toThrow(/no longer available/)
    await expect(readFile(join(root, `${revoked}.wav`))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    unregisterFileBrowserRoot(root)
    await rm(root, { recursive: true, force: true })
  }
})

it('reuses a complete grid across sessions, never after replacement or revocation', async () => {
  const root = await createAnalysisRoot()
  const path = join(root, 'track.wav')
  const directory = join(root, 'cache')
  const cache = new FileAnalysisCache(directory)
  registerFileBrowserRoot(root)
  try {
    await writeFile(path, 'original')
    const file = await cache.lookup(path, 'detect')
    expect(file).not.toBeNull()
    const requestId = await cache.prepare(path, path, file!.stamp)
    expect(FileAnalyseSchema.safeParse({ requestId }).success).toBe(true)
    expect(await readFile(join(directory, `${requestId}.request`), 'utf8')).toBe(path)
    await expect(cache.prepare(path, join(root, 'another.wav'), file!.stamp)).rejects.toThrow()
    const result = {
      stamp: file!.stamp, key: 'D minor',
      tempo: { bpm: 119.99234, beatAnchorSec: -0.02, variableTempo: false, beats: [0.48, 0.98] }
    }
    expect(await cache.save(path, result, true)).toBe(true)
    expect(await new FileAnalysisCache(directory).lookup(path, 'import')).toEqual(result)
    expect(await cache.lookup(path, 'display')).toMatchObject({ key: result.key, tempo: { beats: [] } })
    unregisterFileBrowserRoot(root)
    expect(await cache.lookup(path, 'display')).toBeNull()
    registerIssuedPath(path)
    expect(await cache.lookup(path, 'import')).toEqual(result)
    await expect(cache.prepare(path, path, file!.stamp)).rejects.toThrow()
    expect(await cache.save(path, result, true)).toBe(false)
    await writeFile(path, 'replaced contents')
    registerFileBrowserRoot(root)
    await expect(cache.prepare(path, path, file!.stamp)).rejects.toThrow()
    expect(await cache.save(path, result, false)).toBe(false)
    expect((await cache.lookup(path, 'import'))?.tempo).toBeUndefined()
  } finally {
    unregisterFileBrowserRoot(root)
    await rm(root, { recursive: true, force: true })
  }
})
