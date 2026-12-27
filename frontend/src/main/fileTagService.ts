import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { fileTagRequest, type TagResult } from '../shared/fileTags'
import { AUDIO_FILE_EXTENSIONS, browserRootSnapshot } from './audioPaths'
import { logMain } from './log'

interface Pending {
  resolve: (result: TagResult) => void
  reject: (error: Error) => void
}

export class FileTagService {
  private worker?: Worker
  private readonly pending = new Map<number, Pending>()
  private next = 0
  private revoked = new Int32Array(new SharedArrayBuffer(4))

  constructor(private readonly userData: string) {}

  revoke(): void {
    Atomics.store(this.revoked, 0, 1)
    this.revoked = new Int32Array(new SharedArrayBuffer(4))
  }

  private start(): Worker {
    const worker = new Worker(join(__dirname, 'fileTagWorker.js'), {
      workerData: join(this.userData, 'personal-tags.sqlite')
    })
    worker.on('message', ({ id, result, error }) => {
      const task = this.pending.get(id)
      this.pending.delete(id)
      if (error) task?.reject(new Error(error))
      else task?.resolve(result)
    })
    worker.on('error', error => logMain('WARN ', 'fileTags', 'Worker failed:', error))
    worker.on('exit', () => {
      this.worker = undefined
      for (const task of this.pending.values()) task.reject(new Error('Cannot open personal tags.'))
      this.pending.clear()
    })
    worker.unref()
    return worker
  }

  async run(input: unknown): Promise<TagResult> {
    const parsed = fileTagRequest.safeParse(input)
    if (!parsed.success) throw new Error('Invalid tag request.')
    const access = { roots: browserRootSnapshot(), extensions: AUDIO_FILE_EXTENSIONS, revoked: this.revoked }
    const worker = this.worker ??= this.start()
    const id = ++this.next
    return new Promise((resolve, reject) => {
      worker.postMessage({ id, request: parsed.data, access })
      this.pending.set(id, { resolve, reject })
    })
  }
}
