import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../../src/shared/ipc-channels'
import type { StemProviderStatus } from '../../src/shared/bridge-protocol'
import { expect, test, type SilverdawApp } from '../fixtures/silverdaw'
import { createToneWav } from '../helpers/audioFixtures'
import { stubOpenDialog } from '../helpers/dialogs'
import { libraryItem } from '../helpers/library'
import { invokeMenuItem } from '../helpers/menu'
import { startNewProject } from '../helpers/startup'

async function openGpuPreferences(
  { page, electronApp }: SilverdawApp,
  providers: StemProviderStatus['providers'],
  holdDownloads = false,
  preferredProvider?: StemProviderStatus['preferredProvider']
) {
  await startNewProject(page)
  const names = preferredProvider ? ['Intel(R) Graphics', 'NVIDIA GeForce RTX 5070 Ti Laptop GPU'] : ['Test graphics']
  await electronApp.evaluate(({ ipcMain }, { channel, names }) => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => ({ available: true, names }))
  }, { channel: IPC.stems.getGpuStatus, names })

  // A provider install affects Windows outside the test profile. Only simulate catalogue messages.
  const catalogue = await page.evaluateHandle(({ providers, holdDownloads, preferredProvider, preferredAdapterName }) => {
    const send = WebSocket.prototype.send
    let socket: WebSocket
    function report() {
      const data = JSON.stringify({ type: 'STEM_PROVIDER_STATUS', payload: { providers, preferredProvider, preferredAdapterName } })
      queueMicrotask(() => socket.dispatchEvent(new MessageEvent('message', { data })))
    }
    WebSocket.prototype.send = function (data) {
      if (typeof data !== 'string' || !data.includes('"STEM_PROVIDER_')) return send.call(this, data)
      socket = this
      const { type, payload } = JSON.parse(data)
      const row = providers.find(entry => entry.name === payload?.name)
      if (row && type === 'STEM_PROVIDER_INSTALL') {
        if (holdDownloads) row.download = 'installing'
        else row.installed = true
      }
      if (row && type === 'STEM_PROVIDER_CANCEL') delete row.download
      report()
    }
    return { providers, report }
  }, { providers, holdDownloads, preferredProvider, preferredAdapterName: names[1] })

  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  const open = async () => {
    await invokeMenuItem(page, 'Edit', 'Preferences')
    await dialog.getByRole('tab', { name: 'Stems' }).click()
  }
  await open()
  const acceleration = dialog.getByRole('checkbox', { name: /Use GPU acceleration/ })
  await acceleration.check()
  const gpu = dialog.getByRole('group', { name: 'GPU provider' })
  return { dialog, open, acceleration, gpu, catalogue }
}

test('A removed GPU provider switches to Automatic once without making Preferences dirty', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  await electronApp.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => true)
  }, IPC.stems.prepareModels)
  const { dialog, open, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'AMDGPUExecutionProvider', installed: true }
  ])
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  await gpu.getByRole('radio', { name: 'AMD GPU' }).check()
  await save.click()
  await expect(dialog).toBeHidden()
  await catalogue.evaluate(({ providers }) => { providers[0].installed = false })
  await open()
  const notice = page.getByRole('status').filter({ hasText: 'couldn’t find AMD GPU' })
  await expect(notice).toContainText('Stem separation has switched to Automatic.')
  await expect(gpu.getByRole('radio', { name: 'Automatic' })).toBeChecked()
  await expect(gpu.getByRole('button', { name: 'Install AMD GPU' })).toBeEnabled()
  await expect(gpu).not.toContainText('is unavailable')
  await expect(save).toBeDisabled()
  await notice.getByTitle('Dismiss').click()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(JSON.parse(readFileSync(join(silverdaw.userDataDir, 'preferences.json'), 'utf8'))).toMatchObject({
    stems: { useGpu: true, gpuProvider: 'auto' }
  })
  await open()
  await expect(gpu.getByRole('radio', { name: 'Automatic' })).toBeChecked()
  await expect(notice).toHaveCount(0)
})

test('Stems recommends Windows ML above DirectML on a new machine', async ({ launchApp }) => {
  const silverdaw = await launchApp({ preferences: { ui: { theme: 'light' } } })
  const { dialog, acceleration, gpu } = await openGpuPreferences(silverdaw, [{ name: 'AMDGPUExecutionProvider', installed: false }])
  const detected = dialog.getByText('Detected: Test graphics', { exact: true })
  await expect(detected).toBeVisible()
  await expect(dialog).not.toContainText('Turn this off if separation fails')
  await expect(gpu).not.toContainText('compiles each model')
  const checkboxBounds = await acceleration.boundingBox()
  const detectedBounds = await detected.boundingBox()
  if (!checkboxBounds || !detectedBounds) throw new Error('Expected the acceleration checkbox and detected GPU')
  expect(detectedBounds.y).toBeGreaterThan(checkboxBounds.y + checkboxBounds.height)
  const install = gpu.getByRole('button', { name: 'Install AMD GPU' })
  const automatic = gpu.getByRole('radio', { name: 'Automatic' })
  await expect(automatic).toBeChecked()
  await expect(gpu.getByText('Windows ML', { exact: true })).toBeVisible()
  await expect(gpu.getByText('Recommended')).toBeVisible()
  await expect(gpu).toContainText('Uses DirectML until you install AMD GPU')
  await expect(gpu.getByText(/Usually slower than AMD GPU/)).toBeVisible()
  await expect(install).toBeEnabled()
  const installBounds = await install.boundingBox()
  const automaticBounds = await automatic.boundingBox()
  if (!installBounds || !automaticBounds) throw new Error('Expected both GPU controls to be visible')
  expect(installBounds.y + installBounds.height).toBeLessThan(automaticBounds.y)
  await install.click()
  await expect(gpu).toContainText('Prefers AMD GPU')
  await expect(gpu.getByRole('radio', { name: 'AMD GPU' })).toBeChecked()
  await expect(gpu.locator('label').filter({ hasText: 'AMD GPU' }).filter({ hasText: 'Windows ML' })).toContainText('Recommended')
})

test('Automatic follows the high-performance GPU even when Intel is listed and installed first', async ({ silverdaw }) => {
  const { dialog, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: true }
  ], false, 'NvTensorRtRtxExecutionProvider')
  const intel = dialog.getByText('Intel(R) Graphics', { exact: true })
  const nvidia = dialog.getByText('NVIDIA GeForce RTX 5070 Ti Laptop GPU', { exact: true })
  await expect(intel).toBeVisible()
  await expect(nvidia).toBeVisible()
  await expect(dialog.getByRole('listitem').filter({ hasText: 'NVIDIA' })).toContainText('Recommended')
  const first = await nvidia.boundingBox()
  const second = await intel.boundingBox()
  if (!first || !second) throw new Error('Expected both detected GPUs')
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height)
  const font = (element: HTMLElement | SVGElement) => getComputedStyle(element).font
  expect(await nvidia.evaluate(font)).toEqual(await intel.evaluate(font))
  await expect(gpu).toContainText('Uses DirectML · NVIDIA TensorRT RTX unavailable')
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeEnabled()
  await expect(gpu.getByRole('button', { name: /Install NVIDIA/ })).toHaveCount(0)
  await catalogue.evaluate(({ providers, report }) => {
    providers.push({ name: 'NvTensorRtRtxExecutionProvider', installed: false })
    report()
  })
  await expect(gpu).toContainText('Uses DirectML until you install NVIDIA TensorRT RTX')
  await expect(gpu.getByText('Recommended')).toBeVisible()
  await gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' }).click()
  await expect(gpu).toContainText('Prefers NVIDIA TensorRT RTX')
  await expect(gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })).toBeChecked()
  await gpu.getByRole('radio', { name: 'DirectML' }).check()
  const recommended = gpu.locator('label').filter({ hasText: 'Recommended' })
  await expect(recommended).toContainText('NVIDIA TensorRT RTX')
  await expect(recommended).toContainText('Windows ML')
  await expect(gpu.getByRole('radio').nth(1)).toHaveAccessibleName('NVIDIA TensorRT RTX')
})

test('Stem dialogs show the provider and require consent before AMD setup', async ({ silverdaw }) => {
  const { dialog, gpu } = await openGpuPreferences(silverdaw, [{ name: 'AMDGPUExecutionProvider', installed: true }])
  const { electronApp, page } = silverdaw
  const preparation = await electronApp.evaluateHandle(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.prepareModels)
    const job = new Promise<() => void>(ready => {
      ipcMain.handle(channels.prepareModels, (event, approved) => {
        if (!approved) return 'setup-required'
        event.sender.send(channels.compiling, { phase: 'compile', index: 1, total: 2 })
        return new Promise<boolean>(resolve => ready(() => resolve(true)))
      })
    })
    return { job }
  }, IPC.stems)
  await gpu.getByRole('radio', { name: 'AMD GPU' }).check()
  const pace = dialog.getByRole('slider', { name: 'GPU pace' })
  await expect(pace).toHaveAttribute('aria-valuetext', 'Full')
  await pace.press('ArrowLeft')
  await expect(pace).toHaveAttribute('aria-valuetext', 'Moderate')
  await dialog.getByRole('checkbox', { name: /Preload models/ }).uncheck()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  const status = page.getByRole('contentinfo').getByRole('status')
  await expect(status.locator('.animate-spin')).toHaveCount(0)
  const fileName = 'picker.wav'
  await page.getByRole('button', { name: 'Add Track' }).click()
  await stubOpenDialog(electronApp, [createToneWav({ fileName, seconds: 2 })])
  await page.getByTitle('Import audio file...').click()
  await libraryItem(page, fileName).click({ button: 'right' })
  await page.getByText('Separate Stems', { exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Separate Stems' })
  const badge = 'Configured for GPU · AMD GPU'
  await expect(picker.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await picker.getByRole('checkbox', { name: 'Vocals', exact: true }).check()
  const start = picker.getByRole('button', { name: 'Start' })
  await expect(start).toBeDisabled()
  await expect(picker).toContainText('graphics card and driver')
  await expect(picker).toContainText('10 minutes')
  await expect(picker).toContainText('1 GB')
  await picker.getByRole('button', { name: 'Set Up AMD GPU' }).click()
  await expect(status).toContainText('Compiling stem models')
  await expect(status.locator('.animate-spin')).toBeVisible()
  await expect(picker).toContainText('Compiling AMD GPU model 1 of 2')
  await expect(start).toBeDisabled()
  await preparation.evaluate(async ({ job }) => (await job)())
  await expect(status.locator('.animate-spin')).toHaveCount(0)
  await expect(status).not.toContainText('Compiling stem models')
  const check = await electronApp.evaluateHandle(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel)
    const pending = new Promise<() => void>(ready => {
      ipcMain.handle(channel, () => new Promise(resolve => {
        ready(() => resolve({ installed: false, totalBytes: 1024, presentBytes: 0 }))
      }))
    })
    return { pending }
  }, IPC.stems.getVocalPackState)
  await start.click()
  const progress = page.getByRole('alertdialog', { name: 'Separating Stems' })
  await expect(progress.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await expect(progress).toContainText('Checking which stem models are installed…')
  await check.evaluate(async ({ pending }) => (await pending)())
  const download = page.getByRole('alertdialog', { name: 'Stem Separation Models' })
  await expect(download.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await download.getByRole('button', { name: 'Cancel' }).click()
})

test('Installing a provider with acceleration already enabled stages a cancellable choice', async ({ silverdaw }) => {
  const { dialog, open, gpu } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: false, version: '2026.1.0.1234' }
  ])
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  const intel = gpu.getByRole('radio', { name: 'Intel OpenVINO' })
  await save.click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(save).toBeDisabled()
  await gpu.getByRole('button', { name: 'Install Intel OpenVINO' }).click()
  await expect(intel).toBeChecked()
  const installed = gpu.getByText('Windows ML · Installed · 2026.1.0.1234', { exact: true })
  await expect(installed).toBeVisible()
  await expect(save).toBeEnabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(intel).toBeEnabled()
  await expect(installed).toBeVisible()
  await expect(installed.evaluate(el => el.scrollWidth <= el.clientWidth)).resolves.toBe(true)
  await expect(gpu.getByRole('radio', { name: 'Automatic' })).toBeChecked()
  await expect(save).toBeDisabled()
})

test('Microsoft WebGPU is opt-in even when it is the only Windows ML provider', async ({ silverdaw }) => {
  const { dialog, open, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'WebGpuExecutionProvider', installed: false }
  ])
  await expect(gpu.getByText('Recommended')).toHaveCount(0)
  await gpu.getByRole('button', { name: 'Install Microsoft WebGPU' }).click()
  const webGpu = gpu.getByRole('radio', { name: 'Microsoft WebGPU' })
  await expect(webGpu).toBeChecked()
  await expect(gpu.getByText('Uses DirectML', { exact: true })).toBeVisible()
  await expect(gpu).not.toContainText('Usually slower')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await catalogue.evaluate(({ providers }) => { providers.push({ name: 'AMDGPUExecutionProvider', installed: true }) })
  await open()
  await expect(webGpu).toBeChecked()
  await expect(gpu).toContainText('Prefers AMD GPU')
  await expect(gpu).not.toContainText('compiles each model')
})

test('Stems offers DirectML without an install prompt when Windows ML has no match', async ({ silverdaw }) => {
  const { gpu } = await openGpuPreferences(silverdaw, [])
  await expect(gpu.getByRole('radio', { name: 'Automatic' })).toBeChecked()
  await expect(gpu.getByText('Uses DirectML', { exact: true })).toBeVisible()
  await expect(gpu.getByText('Built in', { exact: true })).toBeVisible()
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeEnabled()
  await expect(gpu.getByRole('button', { name: /Install/ })).toHaveCount(0)
  await expect(gpu.getByText('Recommended')).toHaveCount(0)
})

test('Parallel downloads can finish out of order without changing the last requested choice', async ({ silverdaw }) => {
  const { gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'AMDGPUExecutionProvider', installed: false },
    { name: 'WebGpuExecutionProvider', installed: false }
  ], true)
  await gpu.getByRole('button', { name: 'Install AMD GPU' }).click()
  await gpu.getByRole('button', { name: 'Install Microsoft WebGPU' }).click()
  await expect(gpu.getByRole('button', { name: /Cancel Download/ })).toHaveCount(2)
  await catalogue.evaluate(({ providers, report }) => {
    providers[1].installed = true
    delete providers[1].download
    report()
  })
  const webGpu = gpu.getByRole('radio', { name: 'Microsoft WebGPU' })
  await expect(webGpu).toBeChecked()
  await expect(gpu.getByRole('button', { name: 'Cancel Download for AMD GPU' })).toBeVisible()
  await catalogue.evaluate(({ providers, report }) => {
    providers[0].installed = true
    delete providers[0].download
    report()
  })
  await expect(gpu.getByRole('radio', { name: 'AMD GPU' })).toBeEnabled()
  await expect(webGpu).toBeChecked()
})

test('Stems can install another provider and save a choice without changing the Windows installation', async ({
  silverdaw
}) => {
  const { dialog, open, acceleration, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: true },
    { name: 'NvTensorRtRtxExecutionProvider', installed: false },
    { name: 'AMDGPUExecutionProvider', installed: false }
  ], true)
  const install = gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' })
  const nvidia = gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })
  const automatic = gpu.getByRole('radio', { name: 'Automatic' })
  await expect(automatic).toBeChecked()
  await expect(gpu).toContainText('Prefers Intel OpenVINO')
  await expect(gpu.getByText(/Usually slower than Intel OpenVINO/)).toBeVisible()
  await expect(gpu.locator('label').filter({ hasText: 'Recommended' })).toContainText('Intel OpenVINO')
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
  const amd = gpu.getByRole('button', { name: 'Install AMD GPU' })
  await amd.click()
  await acceleration.uncheck()
  await gpu.getByRole('button', { name: 'Cancel Download for AMD GPU' }).click()
  await expect(amd).toBeDisabled()
  await expect(gpu.getByRole('button', { name: 'Cancel Download for NVIDIA TensorRT RTX' })).toBeEnabled()
  await acceleration.check()
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeChecked()
  await catalogue.evaluate(({ providers, report }) => {
    providers[1].download = 'failed'
    report()
  })
  await expect(gpu.getByRole('alert')).toContainText('Install failed')
  await install.click()
  await expect(gpu.getByRole('alert')).toHaveCount(0)
  await catalogue.evaluate(({ providers, report }) => {
    providers[1].installed = true
    delete providers[1].download
    report()
  })
  await expect(nvidia).toBeChecked()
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
