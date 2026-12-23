import { reactive } from 'vue'
import type { AnalysisSession } from './fileAnalysisSession'

export type AnalysisLoad = 'idle' | 'playing' | 'paused' | 'offline'

interface Pipeline<Input, Prepared> {
  readUsesEngine?(path: string): boolean
  read(path: string): Promise<Input>
  decode(path: string, input: Input): Promise<Prepared>
  analyse(path: string, prepared: Prepared, signal: AbortSignal): Promise<void>
  status(path: string, state: 'queued' | 'running' | 'removed' | 'failed', error?: unknown): void
}

interface Task {
  path: string
  folders: Set<string>
  retries: number
  failed: boolean
  timer?: ReturnType<typeof setTimeout>
  joined?: Set<() => void>
}

interface Job {
  task: Task
  controller: AbortController
}

interface Batch {
  total: number
  pending: number
  failed: Set<string>
}

// Leave one of the engine's four workers free for interactive requests.
const ENGINE_SLOTS = 3
const ACTIVE_LIMIT = ENGINE_SLOTS + 2
const RETRY_DELAYS_MS = [1000, 3000]

/** The backlog holds no audio. Only active jobs allocate a controller and read the file. */
export class FileAnalysisQueue<Input, Prepared> {
  private load: AnalysisLoad = 'offline'
  private readonly tasks = new Map<string, Task>()
  private readonly waiting = new Set<Task>()
  private readonly priority = new Set<Task>()
  private readonly active = new Map<Task, AbortController>()
  private readonly folders = reactive(new Map<string, Batch>())
  private reading?: 'engine' | 'disk'
  private decoding = false
  private readAhead?: { job: Job; input: Input }
  private readonly prepared: Array<{ job: Job; value: Prepared }> = []
  private analysing = 0

  constructor(private readonly pipeline: Pipeline<Input, Prepared>) {}

  snapshot(): AnalysisSession {
    return {
      files: Array.from(this.tasks.values(), ({ path, folders, failed, retries }) =>
        ({ path, folders: [...folders], failed, retries })),
      totals: Array.from(this.folders, ([folder, batch]) => [folder, batch.total])
    }
  }

  restore(session: AnalysisSession): void {
    for (const [folder, total] of session.totals) {
      this.folders.set(folder, { total, pending: 0, failed: new Set() })
    }
    for (const file of session.files) {
      const task = { ...file, folders: new Set(file.folders) }
      this.tasks.set(task.path.toLowerCase(), task)
      for (const folder of task.folders) {
        const batch = this.folders.get(folder)
        if (!batch) continue
        if (task.failed) batch.failed.add(task.path)
        else batch.pending++
      }
      if (task.failed) this.pipeline.status(task.path, 'failed')
      else this.schedule(task)
    }
    this.pump()
  }

  setLoad(load: AnalysisLoad): void {
    this.load = load
    this.pump()
  }

  folderProgress(folder: string) {
    const batch = this.folders.get(folder)
    if (!batch) return undefined
    const { total, pending, failed } = batch
    return { total, pending, failed: failed.size, completed: total - pending - failed.size }
  }

  enqueue(paths: readonly string[], folder?: string): void {
    if (folder) {
      const previous = this.folders.get(folder)
      if (previous?.pending) return
      previous?.failed.forEach((path) => this.tasks.get(path.toLowerCase())?.folders.delete(folder))
      this.folders.delete(folder)
    }
    let total = 0
    for (const path of paths) {
      const id = path.toLowerCase()
      let task = this.tasks.get(id)
      if (!task) {
        task = { path, retries: 0, failed: false, folders: new Set() }
        this.tasks.set(id, task)
        this.schedule(task)
      } else if (task.failed) {
        for (const parent of task.folders) {
          const batch = this.folders.get(parent)
          if (batch?.failed.delete(task.path)) batch.pending++
        }
        task.failed = false
        task.retries = 0
        this.schedule(task)
      }
      if (folder && !task.folders.has(folder)) {
        task.folders.add(folder)
        total++
      }
    }
    if (folder && total) this.folders.set(folder, { total, pending: total, failed: new Set() })
    this.pump()
  }

  retryFailed(folder: string): void {
    const batch = this.folders.get(folder)
    if (batch) this.enqueue([...batch.failed])
  }

  acceptImportResult(path: string): void {
    const task = this.tasks.get(path.toLowerCase())
    if (task?.failed) this.settle(task, 'done')
  }

  private schedule(task: Task): void {
    const backlog = task.joined ? this.priority : this.waiting
    backlog.add(task)
    this.pipeline.status(task.path, 'queued')
  }

  /** Promote an import without counting the file as complete before its result is saved. */
  async join(path: string, signal?: AbortSignal): Promise<void> {
    const task = this.tasks.get(path.toLowerCase())
    if (!task || task.failed || signal?.aborted) return
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        signal?.removeEventListener('abort', finish)
        task.joined?.delete(finish)
        if (!task.joined?.size) {
          task.joined = undefined
          if (this.priority.delete(task)) this.waiting.add(task)
        }
        resolve()
      }
      task.joined ??= new Set()
      task.joined.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
      if (this.waiting.delete(task)) this.priority.add(task)
      this.pump()
    })
  }

  removeWhere(matches: (path: string) => boolean): void {
    for (const task of this.tasks.values()) {
      if (!matches(task.path)) continue
      this.waiting.delete(task)
      this.priority.delete(task)
      clearTimeout(task.timer)
      this.active.get(task)?.abort()
      this.pipeline.status(task.path, 'removed')
      this.settle(task, 'removed')
    }
    this.pump()
  }

  private settle(task: Task, outcome: 'done' | 'failed' | 'removed'): void {
    for (const folder of task.folders) {
      const batch = this.folders.get(folder)
      if (!batch) continue
      if (!batch.failed.delete(task.path)) batch.pending--
      if (outcome === 'failed') batch.failed.add(task.path)
      if (outcome === 'removed') batch.total--
      if (!batch.pending && !batch.failed.size) this.folders.delete(folder)
    }
    task.failed = outcome === 'failed'
    if (!task.failed) this.tasks.delete(task.path.toLowerCase())
    task.joined?.forEach((finish) => finish())
  }

  private finish({ task, controller }: Job): void {
    this.active.delete(task)
    if (!controller.signal.aborted) this.settle(task, 'done')
  }

  private fail({ task, controller }: Job, error: unknown): void {
    this.active.delete(task)
    if (controller.signal.aborted) return
    const delay = RETRY_DELAYS_MS[task.retries]
    if (delay === undefined) {
      this.pipeline.status(task.path, 'failed', error)
      this.settle(task, 'failed')
      return
    }
    task.retries++
    this.pipeline.status(task.path, 'queued', error)
    task.timer = setTimeout(() => {
      task.timer = undefined
      this.schedule(task)
      this.pump()
    }, delay)
  }

  private pump(): void {
    const limit = this.load === 'idle' ? ENGINE_SLOTS : this.load === 'playing' ? 1 : 0
    for (let i = this.prepared.length - 1; i >= 0; --i) {
      const entry = this.prepared[i]!
      if (!entry.job.controller.signal.aborted) continue
      this.prepared.splice(i, 1)
      this.finish(entry.job)
    }
    const tempoSlots = ENGINE_SLOTS - (this.reading === 'engine' ? 1 : 0)
    while (this.load !== 'offline' && this.prepared.length && this.analysing < tempoSlots) {
      const priority = this.prepared.findIndex(({ job }) => job.task.joined)
      if (priority < 0 && this.analysing >= limit) break
      const { job, value } = this.prepared.splice(Math.max(priority, 0), 1)[0]!
      this.analysing++
      void this.pipeline.analyse(job.task.path, value, job.controller.signal)
        .then(() => this.finish(job), (err) => this.fail(job, err))
        .finally(() => { this.analysing--; this.pump() })
    }
    if (this.readAhead?.job.controller.signal.aborted) {
      this.finish(this.readAhead.job)
      this.readAhead = undefined
    }
    const canDecode = this.load === 'idle' || (this.load === 'playing' && this.analysing === 0)
    if (this.load === 'offline') return
    if (this.readAhead && !this.decoding && (this.readAhead.job.task.joined || (canDecode && !this.prepared.length))) {
      const { job, input } = this.readAhead
      this.readAhead = undefined
      this.decoding = true
      void this.pipeline.decode(job.task.path, input)
        .then((value) => { this.prepared.push({ job, value }) }, (err) => this.fail(job, err))
        .finally(() => { this.decoding = false; this.pump() })
    }
    const capacity = this.load === 'idle' ? ACTIVE_LIMIT : limit
    if (this.reading || this.readAhead || this.active.size >= capacity) return
    const backlog = this.priority.size ? this.priority : this.waiting
    const next = backlog.values().next()
    if (next.done) return
    const task = next.value
    const needsEngine = this.pipeline.readUsesEngine?.(task.path)
    if (needsEngine && this.analysing >= ENGINE_SLOTS) return
    const job = { task, controller: new AbortController() }
    backlog.delete(task)
    this.active.set(task, job.controller)
    this.pipeline.status(task.path, 'running')
    this.reading = needsEngine ? 'engine' : 'disk'
    void this.pipeline.read(task.path)
      .then((input) => { this.readAhead = { job, input } }, (err) => this.fail(job, err))
      .finally(() => { this.reading = undefined; this.pump() })
  }
}
