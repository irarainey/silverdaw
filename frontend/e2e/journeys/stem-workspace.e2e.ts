import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC } from '../../src/shared/ipc-channels'
import { expect, test } from '../fixtures/silverdaw'
import { createToneWav } from '../helpers/audioFixtures'
import { stubOpenDialog } from '../helpers/dialogs'
import { libraryItem } from '../helpers/library'
import { startNewProject } from '../helpers/startup'
import { makeTrackedTempDir } from '../helpers/tempDirs'

test('a blocked stem workspace is isolated and a later write failure stays visible without toasts', async ({ launchApp }) => {
  const tempDir = makeTrackedTempDir('workspace')
  const blocked = join(tempDir, 'Silverdaw')
  await writeFile(blocked, 'untouched')
  const { page, electronApp } = await launchApp({
    tempDir,
    preferences: { toasts: { enabled: false }, stems: { preloadModels: false } }
  })
  await startNewProject(page)
  const fileName = 'workspace-test.wav'
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubOpenDialog(electronApp, [createToneWav({ fileName, seconds: 2 })])
  await page.getByTitle('Import audio file...').click()
  const source = libraryItem(page, fileName)
  await expect(source).toBeVisible()
  const workspace = (await readdir(tempDir)).find(name => /^Silverdaw-[a-f0-9]{16}$/.test(name))
  if (!workspace) throw new Error('No alternate workspace for imported audio')
  const root = join(tempDir, workspace)
  expect((await readdir(join(root, 'metadata'))).length).toBeGreaterThan(0)
  expect(await readFile(blocked, 'utf8')).toBe('untouched')

  // The engine checks the destination before it opens a model. Keep this
  // independent of the machine's installed packs and never start a download.
  await electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.getVocalPackState)
    ipcMain.handle(channels.getVocalPackState, () => ({ installed: true }))
    for (const channel of [channels.getVocalPackPath, channels.getRhythmPackPath]) {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => '')
    }
  }, IPC.stems)
  await writeFile(join(root, 'stems'), 'blocked after startup')
  await source.click({ button: 'right' })
  await page.getByText('Separate Stems', { exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Separate Stems' })
  await expect(picker.getByRole('status')).toHaveText('Configured for CPU')
  const start = picker.getByRole('button', { name: 'Start', exact: true })
  const vocals = picker.getByRole('checkbox', { name: 'Vocals', exact: true })
  const cleanup = picker.getByRole('checkbox', { name: 'Remove Reverb & Echo' })
  const strength = picker.getByRole('radiogroup', { name: 'Reverb removal strength' })
  await expect(start).toBeDisabled()
  await expect(cleanup).toBeDisabled()
  await vocals.check()
  await expect(strength).toBeHidden()
  await cleanup.check()
  await strength.getByRole('radio', { name: 'Light' }).check()
  await vocals.uncheck()
  await expect(strength).toBeHidden()
  await vocals.check()
  await expect(strength.getByRole('radio', { name: 'Light' })).toBeChecked()
  await cleanup.uncheck()
  await start.click()
  const error = page.getByRole('alertdialog', { name: 'Stem Separation Failed' })
  await expect(error).toContainText(join(root, 'stems', 'workspace-test-stems'))
  await expect(error).toContainText('Save the project')
  await expect(error.getByRole('button', { name: 'OK' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(error).toBeHidden()
  expect(await readFile(join(root, 'stems'), 'utf8')).toBe('blocked after startup')
})
