import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { plainDirectory } from '../cacheDirectory'
import { BS_ROFORMER_RHYTHM_MANIFEST } from './bsRoformerRhythmModel'
import { HTDEMUCS_FT_MANIFEST, type ModelManifest } from './htdemucsModel'
import { MEL_BAND_ROFORMER_MANIFEST } from './melBandRoformerModel'

export function modelGraphs(manifest: ModelManifest): string[] {
  return manifest.files.map(file => file.fileName).filter(name => name.endsWith('.onnx'))
}

/** Workers and inference use the same managed folders, even for a located model. */
export class StemGpuStorage {
  readonly environment: Record<string, string>
  private readonly directories = new Map<string, string[]>()

  constructor(modelsRoot: string, userData: string) {
    const legacy = join(userData, 'stem-gpu-cache')
    this.environment = { SILVERDAW_STEM_CACHE: legacy }
    for (const manifest of [MEL_BAND_ROFORMER_MANIFEST, BS_ROFORMER_RHYTHM_MANIFEST, HTDEMUCS_FT_MANIFEST]) {
      const root = join(modelsRoot, manifest.id, 'AMD Cache')
      for (const graph of modelGraphs(manifest)) {
        this.environment[`SILVERDAW_STEM_CACHE_${graph}`] = root
        this.directories.set(graph, [join(root, graph), join(legacy, graph)])
      }
    }
  }

  async legacyModelDigest(graph: string): Promise<string | undefined> {
    const manifest = [MEL_BAND_ROFORMER_MANIFEST, BS_ROFORMER_RHYTHM_MANIFEST]
      .find(pack => modelGraphs(pack).includes(graph))
    const legacy = this.directories.get(graph)?.[1]
    if (!manifest || !legacy || !await plainDirectory(legacy)) return
    return manifest.files.map(file => file.sha256).join(':')
  }

  async bytes(graphs: readonly string[]): Promise<number> {
    let bytes = 0
    for await (const file of this.artifacts(graphs)) bytes += file.bytes
    return bytes
  }

  async remove(graphs: readonly string[]): Promise<void> {
    const empty = new Set<string>()
    for await (const file of this.artifacts(graphs)) {
      await unlink(file.path)
      empty.add(file.directory)
    }
    for (const directory of empty) {
      if (!(await readdir(directory)).length) await rmdir(directory)
    }
  }

  // Count and remove the same files, including older drivers and unfinished compilations.
  private async *artifacts(graphs: readonly string[]) {
    for (const graph of graphs) {
      for (const root of this.directories.get(graph) ?? []) {
        if (!await plainDirectory(root)) continue
        for (const revision of await readdir(root, { withFileTypes: true })) {
          if (!revision.isDirectory() || !/^[a-f0-9]{1,16}$/i.test(revision.name)) continue
          const directory = join(root, revision.name)
          for (const name of await readdir(directory)) {
            if (name !== 'ready' && !name.toLowerCase().endsWith('.mxr')) continue
            const path = join(directory, name)
            const file = await lstat(path)
            if (file.isFile() && file.nlink === 1) yield { directory, path, bytes: file.size }
          }
        }
      }
    }
  }
}
