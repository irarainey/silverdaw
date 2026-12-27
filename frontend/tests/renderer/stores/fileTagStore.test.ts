import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useFileTagStore } from '@/stores/fileTagStore'

afterEach(() => { vi.unstubAllGlobals() })

it('retries an incomplete index on remount if the previous retry was cancelled', async () => {
  setActivePinia(createPinia())
  const store = useFileTagStore()
  const files: FileBrowserEntry[] = [{ path: 'track.wav', name: 'track', kind: 'file' }]
  const result = { revision: 0, undoCount: null }
  const fileTags = vi.fn()
    .mockResolvedValueOnce({ ...result, incomplete: true, files: [] })
    .mockResolvedValue({ ...result, files: [{ path: 'track.wav', stamp: '1', choice: { genre: null, tags: ['FX'] } }] })
  vi.stubGlobal('window', { silverdaw: { fileTags } })
  await store.load(files, () => false)
  expect(store.incomplete).toBe(true)
  store.retry++
  let cancelled = false
  const retry = store.load(files, () => cancelled)
  cancelled = true
  await retry
  expect(store.choices.size).toBe(0)
  await store.load(files, () => false)
  expect(store.choices.get('track.wav')?.tags).toEqual(['FX'])
  expect(store.incomplete).toBe(false)
  await store.load(files, () => false)
  expect(fileTags).toHaveBeenCalledTimes(3)
})
