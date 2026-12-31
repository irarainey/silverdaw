import { createPinia, setActivePinia } from 'pinia'
import { Container, Graphics, Mesh, MeshGeometry, Point, Text, Texture } from 'pixi.js'
import { shallowRef } from 'vue'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createClipRenderer } from '@/lib/timeline/clipRenderer'
import { createTimelineSceneResources } from '@/lib/timeline/timeline-scene-resources'
import { exceedsRebuildThreshold, horizontalBandOrigin, horizontalOverscanPx } from '@/lib/timeline/timelineWindow'
import { useLibraryStore } from '@/stores/libraryStore'
import {
  useProjectStore,
  type Clip,
  type TrackPaletteEntry,
  TRACK_PALETTE,
  SILENCED_TRACK_PALETTE
} from '@/stores/projectStore'

// Node has no canvas for font measurement.
class FixedWidthText extends Text {
  override get width(): number {
    return this.text.length * 6
  }
}

describe('timeline clip selection', () => {
  function setup() {
    setActivePinia(createPinia())
    const project = useProjectStore()
    const layer = new Container()
    const sceneResources = createTimelineSceneResources()
    onTestFinished(() => {
      sceneResources.dispose()
      layer.destroy()
    })
    const pxPerSecond = shallowRef(100)
    const renderer = createClipRenderer({
      sceneResources,
      tracksLayer: shallowRef(layer),
      GraphicsCtor: shallowRef(Graphics),
      MeshCtor: shallowRef(Mesh),
      MeshGeometryCtor: shallowRef(MeshGeometry),
      TextCtor: shallowRef(FixedWidthText),
      whiteTexture: shallowRef(Texture.WHITE),
      geometry: { pxPerSecond, headerWidth: () => 0 },
      clipHitRegions: []
    })
    const clip: Clip = {
      id: 'clip',
      trackId: 'track',
      libraryItemId: 'source',
      fileName: 'hit.wav',
      filePath: 'C:\\hit.wav',
      startMs: 0,
      inMs: 0,
      durationMs: 1000,
      channelCount: 1,
      sampleRate: 48000,
      peaks: new Float32Array([-1, 1, -1, 1]),
      peaksPerSecond: 2,
      unresolved: false
    }

    function draw(selected: boolean, palette: TrackPaletteEntry = TRACK_PALETTE[0]!) {
      project.selectClip(selected ? clip.id : null)
      sceneResources.clearLayer(layer)
      renderer.beginFrame()
      renderer.drawClip(clip, 0, 120, palette, 0, 100, 0)
    }
    return { clip, draw, layer, renderer, sceneResources, pxPerSecond }
  }

  it('reuses the overlap during ten seconds of high-zoom playback without gaps', () => {
    const { clip, layer, renderer, sceneResources, pxPerSecond } = setup()
    pxPerSecond.value = 800
    clip.durationMs = 30000
    clip.peaksPerSecond = 200
    clip.peaks = new Float32Array(12000).fill(1)
    let builtAt = Number.NaN
    let rebuilds = 0
    let columns = 0
    const margin = horizontalOverscanPx(1000)
    for (let frame = 0; frame < 600; frame++) {
      const scroll = 2000 + frame * pxPerSecond.value / 60
      if (exceedsRebuildThreshold(scroll, builtAt, 1000)) {
        builtAt = horizontalBandOrigin(scroll, builtAt, 1000)
        sceneResources.clearLayer(layer)
        renderer.beginFrame('scroll')
        renderer.drawClip(clip, 0, 120, TRACK_PALETTE[0]!, builtAt - margin, builtAt + 1000 + margin, 0)
        columns += renderer.getFrameStats().columns
        rebuilds++
      }
      const meshes = layer.children.filter((child) => child instanceof Mesh)
      for (const x of [scroll, scroll + 500, scroll + 1000]) {
        expect(meshes.some((mesh) => mesh.containsPoint(new Point(x, 50)))).toBe(true)
      }
    }
    expect(columns, `columns across ${rebuilds} rebuilds`).toBeLessThan(12000)
    expect(rebuilds).toBeLessThan(16)
  })

  it('retains unchanged buffers on scroll but refreshes them on a reverse edit and zoom', () => {
    const { clip, layer, renderer, sceneResources, pxPerSecond } = setup()
    clip.durationMs = 16000
    clip.peaksPerSecond = 1
    clip.peaks = new Float32Array(32)
    clip.peaks.fill(1, 0, 16)
    function paint(from: number, reason: 'content' | 'scroll') {
      sceneResources.clearLayer(layer)
      renderer.beginFrame(reason)
      renderer.drawClip(clip, 0, 120, TRACK_PALETTE[0]!, from, from + 900, 0)
      return layer.children.filter((child) => child instanceof Mesh)
    }
    function topAt650(meshes: Mesh[]) {
      for (const mesh of meshes) {
        const vertices = (mesh.geometry as MeshGeometry).positions
        for (let i = 0; i < vertices.length; i += 8) {
          if (vertices[i]! <= 650 && vertices[i + 2]! > 650) return vertices[i + 1]
        }
      }
      throw new Error('Missing waveform at x=650')
    }
    const initial = paint(0, 'content')
    const original = initial.find((mesh) => mesh.containsPoint(new Point(650, 40)))!
    const top = topAt650(initial)
    const positions = original.geometry.positions
    expect(paint(600, 'scroll')).toContain(original)
    expect(original.geometry.positions).toBe(positions)
    clip.reversed = true
    expect(topAt650(paint(600, 'content'))).toBe(60)
    pxPerSecond.value = 50
    expect(topAt650(paint(0, 'content'))).toBe(top)
  })

  it('keeps waveform columns visible between the borders of narrow selected clips', () => {
    const { clip, draw, layer } = setup()
    for (const width of [3, 4, 5, 6, 7]) {
      clip.durationMs = width * 10
      draw(true)
      const centre = new Point(Math.floor(width / 2) + 0.5, 60)
      const border = layer.getChildAt<Graphics>(2)
      expect(layer.getChildAt<Mesh>(1).containsPoint(centre)).toBe(true)
      expect(border.containsPoint(centre)).toBe(false)
      expect(border.containsPoint(new Point(width - 0.5, 60))).toBe(true)
    }
    clip.durationMs = 20
    draw(true)
    expect(layer.getChildAt<Graphics>(2).context.strokeStyle.alpha).toBeLessThan(1)
  })

  it('fits warp labels to the effective clip width and restores them when zooming in', () => {
    const { clip, draw, layer, pxPerSecond } = setup()
    clip.effectiveWarpActive = true
    clip.effectiveDurationMs = 500
    clip.startMs = 125
    for (const zoom of [200, 95, 40, 200]) {
      pxPerSecond.value = zoom
      draw(false)
      const badge = layer.children.at(-1) as Text
      expect(badge.text).toBe(zoom === 200 ? 'WARP' : 'W')
      const pill = (layer.children.at(-2) as Graphics).getLocalBounds()
      const left = zoom * clip.startMs / 1000
      expect(pill.minX).toBeGreaterThanOrEqual(left)
      expect(pill.maxX).toBeLessThanOrEqual(left + zoom / 2)
    }
  })

  it('keeps stacked status pills and pending warp inside a short clip', () => {
    const { clip, draw, layer, pxPerSecond } = setup()
    clip.semitones = 1
    clip.locked = true
    clip.brake = true
    clip.effectiveWarpActive = true
    for (const width of [20, 37.5, 45, 70, 100]) {
      pxPerSecond.value = width
      draw(false)
      const badges = layer.children.slice(4)
      const texts = badges.filter(child => child instanceof Text).map(child => child.text)
      expect(texts).toContain(width < 68 ? '+' : 'W')
      for (const child of badges) {
        if (!(child instanceof Graphics)) continue
        const bounds = child.getLocalBounds()
        expect(bounds.minX).toBeGreaterThanOrEqual(0)
        expect(bounds.maxX).toBeLessThanOrEqual(width)
      }
    }
    clip.pendingAutoWarp = true
    pxPerSecond.value = 20
    draw(false)
    const spinner = layer.children.at(-1) as Graphics
    expect(spinner.x + spinner.getLocalBounds().minX).toBeGreaterThanOrEqual(0)
    expect(spinner.x + spinner.getLocalBounds().maxX).toBeLessThanOrEqual(20)
  })

  it('rotates only a visible pending warp indicator without replacing its waveform', () => {
    const { clip, draw, layer, renderer } = setup()
    clip.pendingAutoWarp = true
    draw(false)
    const spinner = layer.children.at(-1)!
    const waveform = layer.getChildAt<Mesh>(1)
    const positions = waveform.geometry.positions
    renderer.advanceWarpSpinners(125, 300, 0, 800, 200)
    renderer.advanceWarpSpinners(250, 0, 300, 800, 500)
    expect(spinner.rotation).toBe(0)
    renderer.advanceWarpSpinners(375, 0, 0, 800, 200)
    expect(spinner.rotation).not.toBe(0)
    expect(waveform.geometry.positions).toBe(positions)
    expect(layer.getChildAt<Mesh>(1)).toBe(waveform)
    clip.pendingAutoWarp = false
    draw(false)
    expect(spinner.destroyed).toBe(true)
    renderer.advanceWarpSpinners(500, 0, 0, 800, 200)
    expect(layer.children.every((child) => child.rotation === 0)).toBe(true)
  })

  it('bounds the hatch geometry to the visible part of a long overlap', () => {
    const { clip, renderer, layer } = setup()
    clip.durationMs = 600000
    renderer.drawClipOverlaps([clip, { ...clip, id: 'second', startMs: 1000 }], 0, 120, 20000, 20100)
    const bounds = layer.getChildAt<Graphics>(0).getLocalBounds()
    expect(bounds.minX).toBeGreaterThanOrEqual(19999)
    expect(bounds.maxX).toBeLessThanOrEqual(20101)
  })

  it('paints reversed markers at the reflected beat phase', () => {
    const { clip, draw, layer } = setup()
    useLibraryStore().items = [{
      ...clip, id: 'source', kind: 'source', playbackFilePath: clip.filePath,
      bpm: 120, beats: [0.1], beatAnchorSec: 0.1
    }]
    clip.reversed = true
    draw(false)
    const markers = layer.getChildAt<Graphics>(3)
    expect(markers.containsPoint(new Point(40.5, 60))).toBe(true)
    expect(markers.containsPoint(new Point(90.5, 60))).toBe(true)
    expect(markers.containsPoint(new Point(10.5, 60))).toBe(false)
  })

  it('paints beat markers over the border without rounding past the cut', () => {
    const { clip, draw, layer } = setup()
    useLibraryStore().items = [
      {
        ...clip,
        id: 'source',
        kind: 'source',
        playbackFilePath: clip.filePath,
        bpm: 120,
        beats: [0]
      }
    ]
    clip.durationMs = 1002
    draw(true)
    const border = layer.getChildAt<Graphics>(2)
    const markers = layer.getChildAt<Graphics>(3)
    for (const x of [0.5, 99.5]) {
      const point = new Point(x, 60)
      expect(border.containsPoint(point)).toBe(true)
      expect(markers.containsPoint(point)).toBe(true)
    }
    expect(markers.containsPoint(new Point(50.5, 60))).toBe(true)
    expect(markers.containsPoint(new Point(100.5, 60))).toBe(false)
    clip.durationMs = 1000
    draw(true)
    expect(layer.getChildAt<Graphics>(3).containsPoint(new Point(99.5, 60))).toBe(false)
  })

  it('tints the waveform, border and compact name together and restores them on deselection', () => {
    const { clip, draw, layer, renderer } = setup()
    function paint(selected: boolean, palette: TrackPaletteEntry) {
      draw(selected, palette)
      const block = layer.getChildAt<Graphics>(0).context
      const border = layer.getChildAt<Graphics>(2).context
      const header = layer.getChildAt<Graphics>(3)
      expect(header.getLocalBounds().width).toBeLessThan(100)
      return {
        fill: block.fillStyle.color,
        wave: layer.getChildAt<Mesh>(1).tint,
        border: border.strokeStyle.color,
        header: header.context.fillStyle.color,
        label: layer.getChildAt<Text>(4).style.fill,
        width: border.strokeStyle.width
      }
    }

    for (const [palette, label] of [
      [TRACK_PALETTE[0]!, 0x09090b],
      [SILENCED_TRACK_PALETTE.dark[0]!, 0xffffff],
      [SILENCED_TRACK_PALETTE.light[0]!, 0x09090b]
    ] as const) {
      const { fill, wave, border } = palette
      const selected = paint(true, palette)
      expect(selected.fill).toBe(palette.selected.fill)
      expect(selected.wave).toBe(palette.selected.wave)
      expect(selected.border).not.toBe(border)
      expect(selected).toMatchObject({ header: selected.border, label, width: 3 })
      expect(paint(false, palette)).toEqual({
        fill,
        wave,
        border,
        header: border,
        label: palette.darkLabel ? 0x09090b : 0xffffff,
        width: 1
      })
    }
    paint(true, TRACK_PALETTE[0]!)
    renderer.drawClip({ ...clip, id: 'next', startMs: 1000 }, 0, 120, TRACK_PALETTE[0]!, 0, 200, 0)
    const right = layer.getChildAt<Graphics>(2)
    const left = layer.getChildAt<Graphics>(7)
    for (const x of [97.5, 98.5, 99.5]) {
      expect(right.containsPoint(new Point(x, 60))).toBe(true)
      expect(left.containsPoint(new Point(x, 60))).toBe(false)
    }
    expect(right.containsPoint(new Point(100.5, 60))).toBe(false)
    expect(left.containsPoint(new Point(100.5, 60))).toBe(true)

    clip.unresolved = true
    const missing = paint(false, TRACK_PALETTE[0]!)
    expect(paint(true, TRACK_PALETTE[0]!)).toEqual({ ...missing, width: 3 })
  })
})
