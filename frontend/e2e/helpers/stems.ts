import type { ElectronApplication, Page } from '@playwright/test'
import type { StemProgressPayload } from '../../src/shared/bridge-protocol'
import { IPC } from '../../src/shared/ipc-channels'

/** Pass the model check without downloading or opening the user's models. */
export async function stubVocalPack(electronApp: ElectronApplication): Promise<void> {
  await electronApp.evaluate(({ app, ipcMain }, channels) => {
    ipcMain.removeHandler(channels.getVocalPackState)
    ipcMain.handle(channels.getVocalPackState, () => ({ installed: true }))
    for (const channel of [channels.getVocalPackPath, channels.getRhythmPackPath]) {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => channel === channels.getVocalPackPath ? `${app.getPath('userData')}\\stub-vocal.onnx` : '')
    }
  }, IPC.stems)
}

/** Simulate recovery without running inference or depending on installed GPU drivers. */
export async function stubStemProgress(page: Page) {
  const job = await page.evaluateHandle(() => {
    const send = WebSocket.prototype.send
    let socket: WebSocket
    let jobId: string
    function report(tick: Omit<StemProgressPayload, 'jobId'>) {
      const data = JSON.stringify({ type: 'STEM_PROGRESS', payload: { jobId, ...tick } })
      socket.dispatchEvent(new MessageEvent('message', { data }))
    }
    WebSocket.prototype.send = function (data) {
      if (typeof data !== 'string' || !data.includes('"STEM_SEPARATE"')) return send.call(this, data)
      socket = this
      const { payload } = JSON.parse(data)
      jobId = payload.jobId
      queueMicrotask(() => report({ stage: 'prepare', detail: 'gpu', gpuProvider: payload.gpuProvider, percent: 0 }))
    }
    return report
  })
  return (tick: Omit<StemProgressPayload, 'jobId'>) => job.evaluate((report, tick) => report(tick), tick)
}
