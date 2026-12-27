import { expect, it, vi } from 'vitest'
import { identifyFile, requireFile } from '@main/fileTagIdentity'

const stat = vi.hoisted(() => ({
  dev: 7n, ino: 25n, birthtimeNs: 10n, mtimeNs: 20n, size: 30n, nlink: 1n, isFile: () => true
}))
vi.mock('node:fs', () => ({
  realpathSync: { native: (path: string) => path },
  statSync: () => stat
}))

it('retains secondary drive choices across metadata changes but rejects stale edits and replacements', () => {
  const access = { roots: ['D:\\Music'], extensions: ['wav'] }
  const path = 'D:\\Music\\Track.wav'
  const original = requireFile(path, access)
  stat.mtimeNs++
  expect(identifyFile(path, access)?.key).toBe(original.key)
  expect(() => requireFile(path, access, original.stamp)).toThrow(/changed/)
  stat.ino++
  expect(identifyFile(path, access)?.key).not.toBe(original.key)
  stat.ino = 0n
  const fallback = requireFile(path, access)
  stat.size++
  expect(identifyFile(path, access)?.key).not.toBe(fallback.key)
})
