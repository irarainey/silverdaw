import { IPC } from '../../src/shared/ipc-channels'
import { expect, test } from '../fixtures/silverdaw'
import { invokeMenuItem } from '../helpers/menu'
import { startNewProject, waitForStartupReady } from '../helpers/startup'

test('Stems removes a confirmed download but never offers to delete a located copy', async ({
  silverdaw: { electronApp, page }
}) => {
  await waitForStartupReady(page)
  await startNewProject(page)

  // The real model cache is shared with installed builds, even with isolated userData.
  await electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.removeModel)
    ipcMain.removeHandler(channels.getVocalPackState)
    ipcMain.removeHandler(channels.getRhythmPackState)
    ipcMain.removeHandler(channels.getModelInfo)
    const installed = { installed: true, located: false, presentBytes: 1024 ** 2, totalBytes: 1024 ** 2, fileCount: 1 }
    const missing = { ...installed, installed: false, presentBytes: 0 }
    let removed = false
    ipcMain.handle(channels.getVocalPackState, () => removed ? missing : installed)
    ipcMain.handle(channels.getRhythmPackState, () => ({ ...installed, located: true }))
    ipcMain.handle(channels.getModelInfo, () => ({ ...missing, directory: '' }))
    ipcMain.handle(channels.removeModel, (_event, kind) => {
      if (kind !== 'vocalPack') throw new Error('Unexpected model')
      removed = true
      return { ok: true }
    })
  }, IPC.stems)

  await invokeMenuItem(page, 'Edit', 'Preferences')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('tab', { name: 'Stems' }).click()
  const vocal = dialog.getByRole('group', { name: 'Vocal model' })
  const remove = vocal.getByRole('button', { name: 'Remove…', exact: true })
  await expect(dialog.getByRole('group', { name: 'Drums and bass model' })).toContainText('Located')
  await expect(dialog.getByRole('button', { name: 'Remove…' })).toHaveCount(1)
  await remove.click()
  await expect(vocal.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await remove.click()
  await vocal.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(vocal).toContainText('Not installed')
  await expect(remove).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Download Remaining Model' })).toBeEnabled()
})
