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
  const confirmation = page.getByRole('alertdialog', { name: 'Remove Separation Model' })
  const cancel = confirmation.getByRole('button', { name: 'Cancel' })
  const confirm = confirmation.getByRole('button', { name: 'Remove', exact: true })
  await expect(confirmation).toContainText('Remove the vocal model now and free up 1 MB?')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(confirm).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeHidden()
  await expect(remove).toBeFocused()
  await remove.click()
  await cancel.click()
  await expect(remove).toBeFocused()
  await remove.click()
  await confirm.click()
  await expect(confirmation).toBeHidden()
  await expect(vocal).toContainText('Not installed')
  await expect(remove).toHaveCount(0)
  const download = dialog.getByRole('button', { name: 'Download Remaining Model' })
  await expect(download).toBeEnabled()
  const [button, pill, locate] = await Promise.all([
    download.boundingBox(),
    dialog.getByText('Partly installed', { exact: true }).boundingBox(),
    vocal.getByRole('button', { name: 'Locate…' }).boundingBox()
  ])
  if (!button || !pill || !locate) throw new Error('Missing model controls')
  expect(Math.abs(button.y + button.height / 2 - (pill.y + pill.height / 2))).toBeLessThan(1)
  expect(Math.abs(button.x + button.width - (locate.x + locate.width))).toBeLessThan(1)
})
