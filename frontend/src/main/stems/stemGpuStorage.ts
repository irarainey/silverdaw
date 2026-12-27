import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { plainDirectory } from '../cacheDirectory'
import { BS_ROFORMER_RHYTHM_MANIFEST, ORIGINAL_RHYTHM } from './bsRoformerRhythmModel'
import { HTDEMUCS_FT_MANIFEST, type ModelManifest } from './htdemucsModel'
import { MEL_BAND_ROFORMER_MANIFEST } from './melBandRoformerModel'

export function modelGraphs(manifest: ModelManifest): string[] {
  return manifest.files.map(file => file.fileName).filter(name => name.endsWith('.onnx'))
}

/** Existing compiled AMD models can still be measured and removed on request. */
export class StemGpuStorage {
  private readonly directories = new Map<string, string[]>()

  constructor(modelsRoot: string, userData: string) {
    const legacy = join(userData, 'stem-gpu-cache')
    for (const manifest of [MEL_BAND_ROFORMER_MANIFEST, BS_ROFORMER_RHYTHM_MANIFEST, ORIGINAL_RHYTHM, HTDEMUCS_FT_MANIFEST]) {
      const root = join(modelsRoot, manifest.id, 'AMD Cache')
      for (const graph of modelGraphs(manifest)) {
        this.directories.set(graph, [join(root, graph), join(legacy, graph)])
      }
    }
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
