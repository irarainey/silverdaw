import { IPC } from '../../src/shared/ipc-channels'
import { expect, test } from '../fixtures/silverdaw'
import { invokeMenuItem } from '../helpers/menu'
import { startNewProject } from '../helpers/startup'

test('Stems can install another provider and save a choice without changing the Windows installation', async ({
  silverdaw: { page, electronApp }
}) => {
  await startNewProject(page)
  await electronApp.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => ({ available: true, name: 'Test graphics' }))
  }, IPC.stems.getGpuStatus)

  // A provider install affects Windows outside the test profile. Only simulate catalogue messages.
  await page.evaluate(() => {
    const send = WebSocket.prototype.send
    const providers = [
      { name: 'OpenVINOExecutionProvider', installed: true },
      { name: 'NvTensorRtRtxExecutionProvider', installed: false },
      { name: 'AMDGPUExecutionProvider', installed: false }
    ]
    let cancelled = false
    WebSocket.prototype.send = function (data) {
      if (typeof data !== 'string' || !data.includes('"STEM_PROVIDER_')) return send.call(this, data)
      const { type, payload } = JSON.parse(data)
      if (type === 'STEM_PROVIDER_INSTALL') {
        if (!cancelled) return
        const row = providers.find(entry => entry.name === payload.name)
        if (row) row.installed = true
      }
      if (type === 'STEM_PROVIDER_CANCEL') cancelled = true
      const response = JSON.stringify({ type: 'STEM_PROVIDER_STATUS', payload: { providers } })
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: response })))
    }
  })

  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  const open = async () => {
    await invokeMenuItem(page, 'Edit', 'Preferences')
    await dialog.getByRole('tab', { name: 'Stems' }).click()
  }
  await open()
  const acceleration = dialog.getByRole('checkbox', { name: /Use GPU acceleration/ })
  await acceleration.check()
  const gpu = dialog.getByRole('group', { name: 'GPU provider' })
  const install = gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' })
  const nvidia = gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })
  const automatic = gpu.getByRole('radio', { name: 'Automatic' })
  await expect(automatic).toBeChecked()
  await expect(gpu).toContainText('Prefers Intel OpenVINO')
  const options = gpu.locator('.radio-group')
  await expect(options.getByRole('radio')).toHaveCount(3)
  const layout = await options.evaluate(box => {
    const rows = Array.from(box.querySelectorAll('label'))
    return {
      height: box.getBoundingClientRect().height,
      border: parseFloat(getComputedStyle(box).borderTopWidth),
      rowsBorderless: rows.every(row => getComputedStyle(row).borderTopWidth === '0px')
    }
  })
  expect(layout.height).toBeLessThan(100)
  expect(layout.border).toBeGreaterThan(0)
  expect(layout.rowsBorderless).toBe(true)
  await automatic.press('ArrowDown')
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeChecked()
  await acceleration.uncheck()
  await expect(options.locator('input:disabled')).toHaveCount(3)
  await expect(install).toBeDisabled()
  await acceleration.check()
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeChecked()
  await expect(nvidia).toHaveCount(0)
  await install.click()
  await expect(gpu.getByRole('button', { name: 'Install AMD GPU' })).toBeDisabled()
  await acceleration.uncheck()
  await gpu.getByRole('button', { name: 'Cancel Download' }).click()
  await acceleration.check()
  await install.click()
  await nvidia.check()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(nvidia).toBeChecked()
  await gpu.getByRole('radio', { name: 'DirectML' }).check()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(nvidia).toBeChecked()
  await expect(dialog.getByRole('tabpanel').evaluate(panel => panel.scrollWidth <= panel.clientWidth)).resolves.toBe(true)
})
