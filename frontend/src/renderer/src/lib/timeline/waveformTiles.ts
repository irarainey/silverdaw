import type { Container, Mesh, MeshGeometry, Texture } from 'pixi.js'
import type { ShallowRef } from 'vue'
import { updateWaveMeshGeometry } from '@/lib/wave-mesh-geometry'
import type { TimelineSceneResources } from './timeline-scene-resources'
import type { RedrawReason } from './useRedrawScheduler'
import {
  createWaveformRunMerger, visibleColumnRange, waveformColumnDown, waveformColumnUp
} from './waveformColumn'

// Clip-local, whole-column boundaries keep peak phase independent of scroll.
const TILE_COLUMNS = 512

interface WaveLane {
  clipId: string
  channel: number
  absX: number
  width: number
  worldLeft: number
  worldRight: number
  peaks: Float32Array
  peaksPerSecond: number
  inMs: number
  durationMs: number
  reversed: boolean
  midY: number
  halfHeight: number
  columnGain: ((px: number) => number) | undefined
  tint: number
  alpha: number
}

export interface WaveformTileContext {
  sceneResources: TimelineSceneResources
  tracksLayer: ShallowRef<Container | null>
  MeshCtor: ShallowRef<typeof Mesh | null>
  MeshGeometryCtor: ShallowRef<typeof MeshGeometry | null>
  whiteTexture: ShallowRef<Texture | null>
}

/** Both scroll axes can carry unchanged meshes from the preceding band. */
export function createWaveformTiles(ctx: WaveformTileContext) {
  let layer: Container | null = null
  let previous = new Map<string, Mesh>()
  let current = new Map<string, Mesh>()
  const spare: Mesh[] = []
  const xy = new Float32Array(TILE_COLUMNS * 8)
  const indices = new Uint32Array(TILE_COLUMNS * 6)
  for (let i = 0; i < TILE_COLUMNS; i++) {
    const v = i * 4
    indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6)
  }
  let columns = 0
  let rects = 0
  let lanes = 0

  function beginFrame(reason: RedrawReason): void {
    if (layer !== ctx.tracksLayer.value) {
      layer = ctx.tracksLayer.value
      previous.clear()
      current.clear()
      spare.length = 0
    }
    // Unclaimed tiles are available for upload, never retained by project length.
    for (const mesh of previous.values()) spare.push(mesh)
    previous.clear()
    if (reason === 'scroll') {
      const empty = previous
      previous = current
      current = empty
    } else {
      for (const mesh of current.values()) spare.push(mesh)
      current.clear()
    }
    columns = rects = lanes = 0
  }

  function upload(count: number): Mesh | undefined {
    const M = ctx.MeshCtor.value
    const MG = ctx.MeshGeometryCtor.value
    const texture = ctx.whiteTexture.value
    if (!M || !MG || !texture || count === 0) return
    const positions = xy.slice(0, count * 8)
    const triangles = indices.slice(0, count * 6)
    const mesh = spare.pop()
    if (mesh) {
      updateWaveMeshGeometry(mesh.geometry as MeshGeometry, positions, triangles)
      return mesh
    }
    const geometry = new MG({ positions, indices: triangles })
    // Reattaching a batched Mesh can leave Pixi's cached batcher null.
    geometry.batchMode = 'no-batch'
    return ctx.sceneResources.retain(new M({ geometry, texture }), () => geometry.destroy(true))
  }

  function buildTile(lane: WaveLane, from: number, to: number): Mesh | undefined {
    const { peaks, peaksPerSecond, width, absX, midY, halfHeight } = lane
    const peakCount = peaks.length / 2
    // Preserve the fractional source offset through splits, trims and warps.
    const startPeak = (lane.inMs / 1000) * peaksPerSecond
    const bucketsPerPixel = ((lane.durationMs / 1000) * peaksPerSecond) / width
    let count = 0
    const merger = createWaveformRunMerger((start, end, top, bottom) => {
      let p = count++ * 8
      xy[p++] = absX + start
      xy[p++] = top
      xy[p++] = absX + end
      xy[p++] = top
      xy[p++] = absX + end
      xy[p++] = bottom
      xy[p++] = absX + start
      xy[p] = bottom
    })
    for (let px = from; px < to; px++) {
      const srcPx = lane.reversed ? width - 1 - px : px
      const columnStart = startPeak + srcPx * bucketsPerPixel
      const start = Math.max(0, Math.floor(columnStart))
      if (columnStart + bucketsPerPixel <= 0 || start >= peakCount) {
        merger.breakRun(px)
        continue
      }
      const end = Math.min(peakCount, Math.max(start + 1, Math.ceil(columnStart + bucketsPerPixel)))
      let min = 0
      let max = 0
      for (let i = start; i < end; i++) {
        const lo = peaks[i * 2]!
        const hi = peaks[i * 2 + 1]!
        if (lo < min) min = lo
        if (hi > max) max = hi
      }
      // Reverse only the peak read; the envelope stays in timeline order.
      const gain = lane.columnGain ? lane.columnGain(px) : 1
      const top = midY - waveformColumnUp(max, halfHeight, gain)
      const bottom = midY + waveformColumnDown(min, halfHeight, gain)
      merger.push(px, top, Math.max(top + 1, bottom))
      columns++
    }
    merger.finish(to)
    rects += count
    return upload(count)
  }

  function drawLane(lane: WaveLane): void {
    if (!layer || !lane.peaks.length) return
    const { from, to } = visibleColumnRange(lane.absX, lane.width, lane.worldLeft, lane.worldRight)
    if (from >= to) return
    const first = Math.floor(from / TILE_COLUMNS) * TILE_COLUMNS
    const before = current.size
    for (let px = first; px < to; px += TILE_COLUMNS) {
      const key = `${lane.clipId}:${lane.channel}:${px}`
      let mesh = previous.get(key)
      if (mesh) previous.delete(key)
      else mesh = buildTile(lane, px, Math.min(lane.width, px + TILE_COLUMNS))
      if (!mesh) continue
      mesh.tint = lane.tint
      mesh.alpha = lane.alpha
      current.set(key, mesh)
      layer.addChild(mesh)
    }
    if (current.size > before) lanes++
  }

  return { beginFrame, drawLane, stats: () => ({ columns, rects, lanes, meshes: current.size }) }
}
