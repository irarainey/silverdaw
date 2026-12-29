import { IPC } from '../../src/shared/ipc-channels'
import { expect, test } from '../fixtures/silverdaw'
import { invokeMenuItem } from '../helpers/menu'
import { startNewProject, waitForStartupReady } from '../helpers/startup'

test('Stems shows only the bytes still needed for both default models', async ({
  silverdaw: { electronApp, page }
}) => {
  await waitForStartupReady(page)
  await startNewProject(page)
  await electronApp.evaluate(({ ipcMain }, channels) => {
    const mb = 1024 ** 2
    const missing = { installed: false, located: false, removableBytes: 0, presentBytes: 0, fileCount: 1 }
    ipcMain.removeHandler(channels.getVocalPackState)
    ipcMain.removeHandler(channels.getRhythmPackState)
    ipcMain.handle(channels.getVocalPackState, () => ({
      ...missing, fileCount: 2, totalBytes: 12 * mb, presentBytes: 2 * mb, removableBytes: 2 * mb
    }))
    ipcMain.handle(channels.getRhythmPackState, () => ({ ...missing, totalBytes: 5 * mb }))
  }, IPC.stems)

  await invokeMenuItem(page, 'Edit', 'Preferences')
  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  await dialog.getByRole('tab', { name: 'Stems' }).click()
  await expect(dialog.getByRole('button', { name: 'Download Models (15 MB)' })).toBeVisible()
})

test('Stems removes a confirmed download but never offers to delete a located copy', async ({
  silverdaw: { electronApp, page }
}) => {
  await waitForStartupReady(page)
  await startNewProject(page)

  // The real model cache is shared with installed builds, even with isolated userData.
  await electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.removeModel)
    ipcMain.removeHandler(channels.cacheUsage)
    ipcMain.removeHandler(channels.getVocalPackState)
    ipcMain.removeHandler(channels.getRhythmPackState)
    ipcMain.removeHandler(channels.ensureRhythmPack)
    ipcMain.removeHandler(channels.ensureVocalPack)
    ipcMain.removeHandler(channels.getModelInfo)
    const installed = {
      installed: true, located: false, presentBytes: 1024 ** 2, removableBytes: 1024 ** 2,
      totalBytes: 1024 ** 2, fileCount: 1
    }
    const missing = { ...installed, installed: false, presentBytes: 0, removableBytes: 0 }
    let removed = false
    let removedDownload = false
    let updated = false
    let cleared = false
    ipcMain.handle(channels.cacheUsage, () => ({ vocalPack: cleared ? 0 : 512 * 1024 ** 2, rhythmPack: 0, htdemucs: 0 }))
    ipcMain.handle(channels.getVocalPackState, () => removed ? missing : installed)
    ipcMain.handle(channels.getRhythmPackState, () => updated ? installed : ({
      ...installed, located: true, presentBytes: 1024 ** 3, totalBytes: 1024 ** 3,
      upgradeBytes: 170385471,
      removableBytes: removedDownload ? 0 : 256 * 1024 ** 2
    }))
    ipcMain.handle(channels.ensureVocalPack, () => { throw new Error('Unexpected vocal download') })
    ipcMain.handle(channels.ensureRhythmPack, () => {
      updated = true
      return { ok: true }
    })
    ipcMain.handle(channels.getModelInfo, () => ({ ...missing, directory: '' }))
    ipcMain.handle(channels.removeModel, (_event, kind, target) => {
      if (target === 'cache' && kind === 'vocalPack') {
        cleared = true
        return { ok: true }
      }
      if (kind === 'rhythmPack') {
        removedDownload = true
        return { ok: true }
      }
      if (kind !== 'vocalPack') throw new Error('Unexpected model')
      removed = true
      return { ok: true }
    })
  }, IPC.stems)

  await invokeMenuItem(page, 'Edit', 'Preferences')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('tab', { name: 'Stems' }).click()
  const vocal = dialog.getByRole('group', { name: 'Vocal model' })
  const update = dialog.getByRole('button', { name: /Download Smaller Model/ })
  await expect(update).toBeVisible()
  for (const name of ['Vocal model', 'Rhythm model', 'Single alternate four-stem model']) {
    const label = dialog.getByText(name, { exact: true })
    await expect(label).toBeVisible()
    expect(await label.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects().length
    })).toBe(1)
  }
  await expect(dialog).toContainText('leaves your located file untouched')
  const remove = vocal.getByRole('button', { name: 'Remove…', exact: true })
  const clear = vocal.getByRole('button', { name: 'Clear AMD Cache…' })
  await expect(vocal).toContainText('512 MB')
  await clear.click()
  const cacheDialog = page.getByRole('alertdialog', { name: 'Clear AMD Cache' })
  await expect(cacheDialog).toContainText('free up 512 MB')
  await cacheDialog.getByRole('button', { name: 'Cancel' }).click()
  await clear.click()
  await cacheDialog.getByRole('button', { name: 'Clear Cache', exact: true }).click()
  await expect(clear).toHaveCount(0)
  await expect(vocal).toContainText('Installed')
  await expect(vocal).toContainText('1 MB')
  const rhythm = dialog.getByRole('group', { name: 'Rhythm model' })
  await rhythm.getByRole('button', { name: 'Remove Download…' }).click()
  const downloadDialog = page.getByRole('alertdialog', { name: 'Remove Separation Model' })
  await expect(downloadDialog).toContainText('free up 256 MB')
  await expect(downloadDialog).toContainText('Your located copy')
  await downloadDialog.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(rhythm.getByRole('button', { name: /Remove/ })).toHaveCount(0)
  await expect(rhythm).toContainText('Located')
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
  await update.click()
  await expect(rhythm).toContainText('Installed')
  await expect(update).toHaveCount(0)
  await expect(vocal).toContainText('Not installed')
  await expect(download).toBeEnabled()
})
