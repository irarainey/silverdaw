import { join } from 'node:path'
import type { ModelManifest } from './htdemucsModel'
import { ModelStore } from './modelStore'
import { modelGraphs } from './stemGpuStorage'

/** Compatible exports share a folder and sentinel, but only one is needed. */
export class ModelPack {
  readonly download: ModelStore
  readonly graphs: string[]
  private readonly legacy?: ModelStore

  constructor(
    private readonly root: string,
    manifest: ModelManifest,
    previous?: ModelManifest
  ) {
    const modelDir = join(root, manifest.id)
    this.download = new ModelStore({ manifest, modelDir })
    this.graphs = modelGraphs(manifest)
    if (previous) {
      this.legacy = new ModelStore({ manifest: previous, modelDir })
      this.graphs.push(...modelGraphs(previous))
    }
  }

  private async inspect(directory?: string) {
    const check = (store: ModelStore) => directory ? store.inspectDirectory(directory) : store.reconcileInstallState()
    const state = await check(this.download)
    if (!state.installed && this.legacy) {
      const fallback = await check(this.legacy)
      if (fallback.installed) return { store: this.legacy, state: fallback, upgradeBytes: state.totalBytes }
    }
    return { store: this.download, state, upgradeBytes: undefined }
  }

  async resolve(override?: string) {
    if (override) {
      const match = await this.inspect(override)
      if (match.state.installed) return { ...match, directory: override, located: true }
    }
    return { ...(await this.inspect()), directory: this.download.directory, located: false }
  }

  async locate(directory: string): Promise<void> {
    const { store } = await this.inspect(directory)
    await store.adoptDirectory(directory)
  }

  async removableBytes(override?: string): Promise<number> {
    const current = await this.download.removableBytesBeside(override)
    return current + (await this.legacy?.removableBytesBeside(override) ?? 0)
  }

  async removeReplacedDownload(): Promise<void> {
    if (this.legacy && await this.legacy.isInstalled()) {
      await ModelStore.removeDownload(this.root, this.legacy.manifest, true)
    }
  }

  async remove(): Promise<void> {
    if (this.legacy) await ModelStore.removeDownload(this.root, this.legacy.manifest)
    await ModelStore.removeDownload(this.root, this.download.manifest)
  }
}
