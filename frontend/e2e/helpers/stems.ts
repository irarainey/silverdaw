import type { ElectronApplication, Page } from '@playwright/test'
import type { StemFile, StemProgressPayload, StemReadyPayload } from '../../src/shared/bridge-protocol'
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

/** Simulate progress or return fixture WAVs without loading a model. */
export async function stubStemProgress(page: Page, stems?: StemFile[]) {
  const job = await page.evaluateHandle((stems) => {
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
      if (stems) {
        const ready: StemReadyPayload = { jobId, sourceName: payload.sourceName, clipId: payload.clipId, stems }
        const data = JSON.stringify({ type: 'STEM_READY', payload: ready })
        queueMicrotask(() => socket.dispatchEvent(new MessageEvent('message', { data })))
        return
      }
      queueMicrotask(() => report({ stage: 'prepare', detail: 'gpu', gpuProvider: payload.gpuProvider, percent: 0 }))
    }
    return report
  }, stems)
  return (tick: Omit<StemProgressPayload, 'jobId'>) => job.evaluate((report, tick) => report(tick), tick)
}
