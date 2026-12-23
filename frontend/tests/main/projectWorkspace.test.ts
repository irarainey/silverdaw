import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { selectProjectWorkspace } from '@main/projectWorkspace'

vi.mock('@main/log', () => ({ logDiag: vi.fn() }))

let temp: string
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'sd-workspace-'))
})
afterEach(async () => {
  await rm(temp, { recursive: true, force: true })
})

it('keeps a writable workspace and leaves no probes in existing stem folders', async () => {
  const root = join(temp, 'Silverdaw')
  await mkdir(join(root, 'stems'), { recursive: true })
  await writeFile(join(root, 'stems', 'take.wav'), 'audio')
  expect(await selectProjectWorkspace(temp, 'profile')).toEqual({ root, id: '' })
  expect(await readdir(root)).toEqual(['stems'])
  expect(await readdir(join(root, 'stems'))).toEqual(['take.wav'])
})

it.each(['Silverdaw', join('Silverdaw', 'stems')])('isolates an unusable %s and reuses the alternate after restart', async (name) => {
  const blocked = join(temp, name)
  if (name !== 'Silverdaw') await mkdir(join(temp, 'Silverdaw'))
  await writeFile(blocked, 'untouched')
  const selected = await selectProjectWorkspace(temp, 'profile')
  expect(selected.id).toMatch(/^[a-f0-9]{16}$/)
  expect(selected.root).toBe(join(temp, `Silverdaw-${selected.id}`))
  await mkdir(join(selected.root, 'stems'))
  expect(await readFile(blocked, 'utf8')).toBe('untouched')
  await rm(blocked)
  expect(await selectProjectWorkspace(temp, 'PROFILE')).toEqual(selected)
})

it('does not give New Project a junction to clear', async () => {
  const other = join(temp, 'other')
  await mkdir(other)
  await symlink(other, join(temp, 'Silverdaw'), 'junction')
  const selected = await selectProjectWorkspace(temp, 'profile')
  expect(selected.root).not.toBe(join(temp, 'Silverdaw'))
  expect(await readdir(other)).toEqual([])
})
