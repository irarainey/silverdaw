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
import { stubStemProgress, stubVocalPack } from '../helpers/stems'

async function openGpuPreferences(
  { page, electronApp }: SilverdawApp,
  providers: StemProviderStatus['providers'],
  holdDownloads = false,
  preferredProvider?: StemProviderStatus['preferredProvider']
) {
  await startNewProject(page)
  const names = preferredProvider === 'directml' || preferredProvider === 'amd-hip' ? ['AMD Radeon 8060S']
    : preferredProvider ? ['Intel(R) Graphics', 'NVIDIA GeForce RTX 5070 Ti Laptop GPU'] : ['Test graphics']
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
  }, { providers, holdDownloads, preferredProvider, preferredAdapterName: names.at(-1) })

  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  const open = async () => {
    await invokeMenuItem(page, 'Edit', 'Preferences')
    await dialog.getByRole('tab', { name: 'Stems' }).click()
  }
  await open()
  const gpu = dialog.getByRole('group', { name: 'Stem separation method' })
  return { dialog, open, gpu, catalogue }
}

test('A removed GPU provider switches to DirectML once without making Preferences dirty', async ({ silverdaw }) => {
  const { page } = silverdaw
  const { dialog, open, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: true }
  ])
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  await gpu.getByRole('radio', { name: 'Intel OpenVINO' }).check()
  await save.click()
  await expect(dialog).toBeHidden()
  await catalogue.evaluate(({ providers }) => { providers[0].installed = false })
  await open()
  const notice = page.getByRole('status').filter({ hasText: 'couldn’t find Intel OpenVINO' })
  await expect(notice).toContainText('Stem separation has switched to DirectML.')
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeChecked()
  await expect(gpu.getByRole('button', { name: 'Install Intel OpenVINO' })).toBeEnabled()
  await expect(gpu).not.toContainText('is unavailable')
  await expect(save).toBeDisabled()
  await notice.getByTitle('Dismiss').click()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(JSON.parse(readFileSync(join(silverdaw.userDataDir, 'preferences.json'), 'utf8'))).toMatchObject({
    stems: { useGpu: true, gpuProvider: 'directml' }
  })
  await open()
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeChecked()
  await expect(notice).toHaveCount(0)
})

test('Stems defaults to CPU and recommends built-in DirectML on Radeon without a download', async ({ launchApp }) => {
  const silverdaw = await launchApp({ preferences: { ui: { theme: 'light' } } })
  const { dialog, gpu, open } = await openGpuPreferences(silverdaw, [], false, 'directml')
  await expect(gpu.getByText('AMD Radeon 8060S')).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: /Use GPU acceleration/ })).toHaveCount(0)
  await expect(gpu.getByRole('radio')).toHaveCount(2)
  await expect(gpu.getByRole('radio', { name: 'CPU' })).toBeChecked()
  const directML = gpu.getByRole('radio', { name: 'DirectML' })
  await expect(directML).toBeEnabled()
  await expect(dialog.getByRole('slider', { name: 'GPU pace' })).toHaveCount(0)
  await expect(gpu.getByRole('button', { name: /Install/ })).toHaveCount(0)
  await expect(gpu.locator('label').filter({ hasText: 'DirectML' })).toContainText('Recommended')
  await directML.check()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(directML).toBeChecked()
})

test('Stems recommends the high-performance GPU even when Intel is listed and installed first', async ({ silverdaw }) => {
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
  await expect(gpu.locator('label').filter({ hasText: 'Recommended' })).toHaveCount(0)
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeEnabled()
  await expect(gpu.getByRole('button', { name: /Install NVIDIA/ })).toHaveCount(0)
  await catalogue.evaluate(({ providers, report }) => {
    providers.push({ name: 'NvTensorRtRtxExecutionProvider', installed: false })
    report()
  })
  await expect(gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })).toBeDisabled()
  await gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' }).click()
  await expect(gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })).toBeChecked()
  await gpu.getByRole('radio', { name: 'DirectML' }).check()
  const recommended = gpu.locator('label').filter({ hasText: 'Recommended' })
  await expect(recommended).toContainText('NVIDIA TensorRT RTX')
  await expect(recommended).toContainText('Windows ML')
  await expect(gpu.getByRole('radio').nth(1)).toHaveAccessibleName('NVIDIA TensorRT RTX')
})

async function openGpuStemPicker(silverdaw: SilverdawApp, amd = false) {
  const name = amd ? 'amd-hip' : 'OpenVINOExecutionProvider'
  const method = amd ? 'AMD HIP' : 'Intel OpenVINO'
  const { dialog, gpu } = await openGpuPreferences(silverdaw, [{ name, installed: true }], false, amd ? name : undefined)
  const { electronApp, page } = silverdaw
  await gpu.getByRole('radio', { name: method }).check()
  if (amd) {
    await expect(gpu.locator('label').filter({ hasText: method })).toContainText('Recommended')
  }
  const pace = dialog.getByRole('slider', { name: 'GPU pace' })
  await expect(pace).toHaveAttribute('aria-valuetext', 'Full')
  await pace.press('ArrowLeft')
  await expect(pace).toHaveAttribute('aria-valuetext', 'Moderate')
  await expect(dialog.getByRole('checkbox', { name: /load(?:ing)? models/i })).toHaveCount(0)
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
  const badge = `Configured for GPU · ${method}`
  await expect(picker.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await stubVocalPack(electronApp)
  await picker.getByRole('checkbox', { name: 'Vocals', exact: true }).check()
  const start = picker.getByRole('button', { name: 'Start' })
  await expect(start).toBeEnabled()
  return { start, badge, progress: page.getByRole('alertdialog', { name: 'Separating Stems' }) }
}

test('Stem dialogs show the configured GPU method while checking and downloading models', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const { start, badge, progress } = await openGpuStemPicker(silverdaw)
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
  await expect(progress.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await expect(progress).toContainText('Checking which stem models are installed…')
  await check.evaluate(async ({ pending }) => (await pending)())
  const download = page.getByRole('alertdialog', { name: 'Stem Separation Models' })
  await expect(download.getByRole('status').filter({ hasText: badge })).toBeVisible()
  await expect(download).not.toContainText(/alternate four-stem model/i)
  await download.getByRole('button', { name: 'Cancel' }).click()
})

test('Selecting Vocals and Other explains why the missing rhythm model is needed', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  await electronApp.evaluate(({ ipcMain }, channels) => {
    ipcMain.removeHandler(channels.getRhythmPackState)
    ipcMain.handle(channels.getRhythmPackState, () => ({ installed: false, totalBytes: 1024, presentBytes: 0 }))
  }, IPC.stems)
  const { start } = await openGpuStemPicker(silverdaw)
  await page.getByRole('checkbox', { name: 'Other', exact: true }).check()
  await start.click()
  const download = page.getByRole('alertdialog', { name: 'Stem Separation Models' })
  await expect(download.getByRole('listitem')).toHaveText(['Rhythm model'])
  await expect(download).toContainText('the vocal and rhythm models remove vocals, drums and bass')
  await expect(download).toContainText('saves only the stems you select')
  await download.getByRole('button', { name: 'Cancel' }).click()
  await expect(download).toBeHidden()
})

test('Vocals and Other shows the remaining work on Other without a third download', async ({ silverdaw }) => {
  const { page, electronApp, userDataDir } = silverdaw
  const { start, progress } = await openGpuStemPicker(silverdaw)
  const report = await stubStemProgress(page)
  await electronApp.evaluate(({ ipcMain }, { channels, path }) => {
    for (const channel of [channels.getVocalPackPath, channels.getRhythmPackPath]) {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => path)
    }
    ipcMain.removeHandler(channels.getRhythmPackState)
    ipcMain.handle(channels.getRhythmPackState, () => ({ installed: true }))
    ipcMain.removeHandler(channels.getModelState)
    ipcMain.handle(channels.getModelState, () => ({ installed: false, totalBytes: 1024, presentBytes: 0 }))
  }, { channels: IPC.stems, path: join(userDataDir, 'mock.onnx') })
  await page.getByRole('checkbox', { name: 'Other', exact: true }).check()
  await start.click()
  await expect(progress).toContainText('Separating on GPU')
  const rows = progress.getByRole('listitem')
  await expect(rows).toHaveCount(2)
  const chunks = { completed: 3, total: 7, byStem: { vocals: 3, drums: 0, bass: 0, other: 4 } }
  await report({ stage: 'load-model', detail: 'preload-rhythm', percent: 43, chunks })
  await expect(progress).toContainText('Loading the model for the Other stem')
  await report({ stage: 'separate', detail: 'drums+bass', percent: 57, chunks: { ...chunks, completed: 4 } })
  await expect(progress).toContainText('Separating the Other stem')
  await expect(rows.last()).toContainText('1/4 chunks')
  await expect(rows.last()).toContainText('Separating…')
  await expect(progress).not.toContainText(/drums|bass|rhythm/i)
})

test('The alternate model bypasses Windows ML without overwriting the saved provider', async ({ silverdaw }) => {
  const { dialog, open, gpu } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: true }
  ])
  const intel = gpu.getByRole('radio', { name: 'Intel OpenVINO' })
  const alternate = dialog.getByRole('checkbox', { name: /Always use the single alternate four-stem model/ })
  await intel.check()
  await alternate.check()
  await expect(intel).toBeDisabled()
  await expect(gpu.getByRole('radio', { name: 'CPU' })).toBeChecked()
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeEnabled()
  await expect(dialog.getByRole('slider', { name: 'GPU pace' })).toBeHidden()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(alternate).toBeChecked()
  await alternate.uncheck()
  await expect(intel).toBeChecked()
})

test('AMD HIP stays active through the rhythm pass', async ({ silverdaw }) => {
  const { start, progress } = await openGpuStemPicker(silverdaw, true)
  const report = await stubStemProgress(silverdaw.page)
  await start.click()
  const pill = progress.locator('.dialog-header').getByRole('status')
  await expect(pill).toHaveText('Separating on GPU · AMD HIP')
  const normal = await pill.evaluate(el => getComputedStyle(el).backgroundColor)
  await report({ stage: 'load-model', detail: 'drums+bass', gpuProvider: 'amd-hip', percent: 45 })
  await expect(pill).toHaveText('Separating on GPU · AMD HIP')
  await expect(pill).toHaveCSS('background-color', normal)
  expect(JSON.parse(readFileSync(join(silverdaw.userDataDir, 'preferences.json'), 'utf8'))).toMatchObject({
    stems: { useGpu: true, gpuProvider: 'amd-hip' }
  })
})

test('Switching GPU methods highlights the active method just like CPU fallback', async ({ silverdaw }) => {
  const { page, electronApp } = silverdaw
  const { start, progress } = await openGpuStemPicker(silverdaw)
  await stubVocalPack(electronApp)
  const report = await stubStemProgress(page)
  await start.click()
  const pill = progress.locator('.dialog-header').getByRole('status')
  await expect(pill).toHaveText('Separating on GPU · Intel OpenVINO')
  const normal = await pill.evaluate(el => getComputedStyle(el).backgroundColor)
  await report({ stage: 'load-model', detail: 'gpu-retry', gpuProvider: 'directml', percent: 0 })
  await expect(pill).toHaveText('Switched to GPU · DirectML')
  await expect(pill).toHaveAttribute('title', /Switched GPU methods/)
  await expect(progress).not.toContainText('Retrying GPU acceleration')
  const fallback = await pill.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(fallback).not.toBe(normal)
  await report({
    stage: 'separate', detail: 'vocals', percent: 20,
    chunks: { completed: 1, total: 5, byStem: { vocals: 5, drums: 0, bass: 0, other: 0 } }
  })
  await expect(progress.getByRole('status').filter({ hasText: 'Separating vocals' })).toHaveText('Separating vocals…')
  await expect(progress.getByRole('list', { name: 'Stem status' })).toContainText('1/5 chunks')
  await expect(pill).toHaveCSS('background-color', fallback)
  await report({ stage: 'load-model', detail: 'gpu-fallback', percent: 20 })
  await expect(pill).toHaveText('Switched to CPU')
  await expect(pill).toHaveCSS('background-color', fallback)
})

test('Installing a provider stages a cancellable choice', async ({ silverdaw }) => {
  const { dialog, open, gpu } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: false, version: '2026.1.0.1234' }
  ])
  const save = dialog.getByRole('button', { name: 'Save', exact: true })
  const intel = gpu.getByRole('radio', { name: 'Intel OpenVINO' })
  await gpu.getByRole('radio', { name: 'DirectML' }).check()
  await save.click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(save).toBeDisabled()
  await gpu.getByRole('button', { name: 'Install Intel OpenVINO' }).click()
  await expect(intel).toBeChecked()
  const installed = gpu.getByText('Windows ML · 2026.1.0.1234', { exact: true })
  await expect(installed).toBeVisible()
  await expect(save).toBeEnabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await open()
  await expect(intel).toBeEnabled()
  await expect(installed).toBeVisible()
  await expect(installed.evaluate(el => el.scrollWidth <= el.clientWidth)).resolves.toBe(true)
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeChecked()
  await expect(save).toBeDisabled()
})

test('Stems offers DirectML without an install prompt when Windows ML has no match', async ({ silverdaw }) => {
  const { gpu } = await openGpuPreferences(silverdaw, [])
  await expect(gpu.getByRole('radio', { name: 'CPU' })).toBeChecked()
  await expect(gpu.getByRole('radio')).toHaveCount(2)
  await expect(gpu.getByText('Built in', { exact: true })).toBeVisible()
  await expect(gpu.getByRole('radio', { name: 'DirectML' })).toBeEnabled()
  await expect(gpu.getByRole('button', { name: /Install/ })).toHaveCount(0)
  await expect(gpu.getByText('Recommended')).toHaveCount(0)
})

test('Parallel downloads can finish out of order without changing the last requested choice', async ({ silverdaw }) => {
  const { gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'NvTensorRtRtxExecutionProvider', installed: false },
    { name: 'OpenVINOExecutionProvider', installed: false }
  ], true)
  await gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' }).click()
  await gpu.getByRole('button', { name: 'Install Intel OpenVINO' }).click()
  await expect(gpu.getByRole('button', { name: /Cancel Download/ })).toHaveCount(2)
  await catalogue.evaluate(({ providers, report }) => {
    providers[1].installed = true
    delete providers[1].download
    report()
  })
  const intel = gpu.getByRole('radio', { name: 'Intel OpenVINO' })
  await expect(intel).toBeChecked()
  await expect(gpu.getByRole('button', { name: 'Cancel Download for NVIDIA TensorRT RTX' })).toBeVisible()
  await catalogue.evaluate(({ providers, report }) => {
    providers[0].installed = true
    delete providers[0].download
    report()
  })
  await expect(gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })).toBeEnabled()
  await expect(intel).toBeChecked()
})

test('Stems can install another provider and save a choice without changing the Windows installation', async ({
  silverdaw
}) => {
  const { dialog, open, gpu, catalogue } = await openGpuPreferences(silverdaw, [
    { name: 'OpenVINOExecutionProvider', installed: true },
    { name: 'NvTensorRtRtxExecutionProvider', installed: false }
  ], true)
  const install = gpu.getByRole('button', { name: 'Install NVIDIA TensorRT RTX' })
  const nvidia = gpu.getByRole('radio', { name: 'NVIDIA TensorRT RTX' })
  const cpu = gpu.getByRole('radio', { name: 'CPU' })
  await expect(cpu).toBeChecked()
  await expect(gpu.locator('label').filter({ hasText: 'Recommended' })).toContainText('Intel OpenVINO')
  const options = gpu.locator('.radio-group')
  await expect(options.getByRole('radio')).toHaveCount(4)
  const layout = await options.evaluate(box => {
    const rows = Array.from(box.querySelectorAll('label'))
    return {
      border: parseFloat(getComputedStyle(box).borderTopWidth),
      rowsBorderless: rows.every(row => getComputedStyle(row).borderTopWidth === '0px')
    }
  })
  expect(layout.border).toBeGreaterThan(0)
  expect(layout.rowsBorderless).toBe(true)
  await cpu.press('ArrowDown')
  await expect(gpu.getByRole('radio', { name: 'Intel OpenVINO' })).toBeChecked()
  await expect(options.locator('input:disabled')).toHaveCount(1)
  await expect(nvidia).toBeDisabled()
  await install.click()
  await gpu.getByRole('button', { name: 'Cancel Download for NVIDIA TensorRT RTX' }).click()
  await expect(install).toBeEnabled()
  await install.click()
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
