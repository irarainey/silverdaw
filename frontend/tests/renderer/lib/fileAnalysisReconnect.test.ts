import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { connect, disconnect } from '@/lib/bridgeService'
import { requestFileTempo } from '@/lib/library/fileTempoRequests'
import { useTransportStore } from '@/stores/transportStore'

vi.mock('@/lib/log', () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}))

class TestSocket extends EventTarget {
  static readonly OPEN = 1
  static readonly instances: TestSocket[] = []
  readonly readyState = TestSocket.OPEN
  readonly send = vi.fn()
  readonly close = vi.fn()

  constructor() {
    super()
    TestSocket.instances.push(this)
  }
}

it('a late close from the previous socket cannot drop the replacement or its analysis requests', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('WebSocket', TestSocket)
  vi.stubGlobal('window', {
    silverdaw: { getBridgePort: async () => 12345, getBridgeToken: async () => 'fixture' }
  })
  try {
    connect()
    await vi.waitFor(() => expect(TestSocket.instances).toHaveLength(1))
    const old = TestSocket.instances[0]!
    old.dispatchEvent(new Event('open'))
    const interrupted = requestFileTempo('a'.repeat(32))
    disconnect()
    await expect(interrupted).rejects.toThrow(/disconnected/)
    connect()
    await vi.waitFor(() => expect(TestSocket.instances).toHaveLength(2))
    const current = TestSocket.instances[1]!
    current.dispatchEvent(new Event('open'))
    const requestId = 'b'.repeat(32)
    const resumed = requestFileTempo(requestId)
    old.dispatchEvent(new Event('close'))
    expect(useTransportStore().connected).toBe(true)
    const tempo = { bpm: 120, beats: [0, 0.5], beatAnchorSec: 0, variableTempo: false }
    current.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ type: 'FILE_ANALYSED', payload: { requestId, ok: true, tempo } })
    }))
    await expect(resumed).resolves.toEqual(tempo)
  } finally {
    disconnect()
    vi.unstubAllGlobals()
  }
})
