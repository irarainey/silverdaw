import { createPinia, setActivePinia } from 'pinia'
import { Container, Graphics, Mesh, MeshGeometry, Texture, type Application } from 'pixi.js'
import { computed, effectScope, nextTick, ref, shallowRef } from 'vue'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { transportBridgeHandlers } from '@/lib/bridge/handlers/transportHandlers'
import { createPlayheadPresentation } from '@/lib/timeline/playheadPresentation'
import { useGridGeometry } from '@/lib/timeline/useGridGeometry'
import { useTimelineDrawing } from '@/lib/timeline/useTimelineDrawing'
import { useTimelineRepaintWatches } from '@/lib/timeline/useTimelineRepaintWatches'
import type { ClipHitRegion } from '@/lib/timeline/useDragHandlers'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useUiStore } from '@/stores/uiStore'

beforeEach(() => setActivePinia(createPinia()))

it.each([120, 144])('advances between 60 Hz updates at %i Hz without predicting audio', (hz) => {
  const transport = useTransportStore()
  transport.isPlaying = true
  const clock = createPlayheadPresentation(transport, () => false)
  let previous = 0
  for (let i = 0; i <= hz; i++) {
    const positionMs = Math.floor(i * 60 / hz) * 1000 / 60
    if (positionMs !== transport.positionMs) {
      transportBridgeHandlers.PLAYHEAD_UPDATE({ positionMs, isPlaying: true })
    }
    clock.advance(i * 1000 / hz)
    expect(transport.positionMs).toBe(positionMs)
    expect(clock.positionMs()).toBeLessThanOrEqual(positionMs)
    if (i > 3) {
      const step = clock.positionMs() - previous
      expect(step).toBeGreaterThan(0)
      expect(step).toBeLessThanOrEqual(1000 / hz + 1e-6)
    }
    previous = clock.positionMs()
  }
  clock.advance(1050)
  clock.advance(1090)
  expect(clock.positionMs()).toBe(1000)
})

it('snaps to seeks, wraps, drags, holds, stops and resumed frames', () => {
  const t = useTransportStore()
  let dragging = false
  t.isPlaying = true
  const clock = createPlayheadPresentation(t, () => dragging)
  clock.advance(0)
  function tick(now: number, target: number): number {
    t.setPosition(target, 'playhead')
    clock.advance(now)
    return clock.positionMs()
  }
  expect(tick(8, 16)).toBe(8)
  t.setPosition(25)
  expect(clock.positionMs()).toBe(25)
  clock.advance(16)
  expect(tick(24, 0)).toBe(0)
  expect(tick(32, 2000)).toBe(2000)
  dragging = true
  expect(tick(40, 2016)).toBe(2016)
  dragging = false
  t.beginMidiPlaybackHold('deck')
  expect(tick(48, 2032)).toBe(2032)
  t.endMidiPlaybackHold('deck')
  expect(tick(56, 2048)).toBe(2048)
  expect(tick(64, 2064)).toBe(2056)
  t.isPlaying = false
  expect(clock.positionMs()).toBe(2064)
  clock.advance(72)
  t.isPlaying = true
  expect(tick(80, 2080)).toBe(2080)
  expect(tick(500, 2120)).toBe(2120)
})

function setupDrawing(initialX: number) {
  const scope = effectScope()
  const scrollX = ref(initialX)
  const scrollY = ref(0)
  const tracksLayer = shallowRef(new Container())
  const rulerTicksLayer = shallowRef(new Container())
  const headersLayer = shallowRef(new Container())
  const rulerLayer = shallowRef(new Container())
  const playheadLayer = shallowRef(new Container())
  const clipHitRegions: ClipHitRegion[] = []
  onTestFinished(() => {
    scope.stop()
    for (const layer of [tracksLayer, rulerTicksLayer, headersLayer, rulerLayer, playheadLayer]) {
      layer.value.destroy({ children: true })
    }
  })
  const clampScroll = vi.fn(() => false)
  const redraw = vi.fn()
  const drawing = scope.run(() => {
    const geometry = useGridGeometry()
    const drawing = useTimelineDrawing({
      app: shallowRef({ renderer: { screen: { width: 1200, height: 440 } } } as Application),
      tracksLayer, rulerTicksLayer, playheadLayer, rulerLayer, headersLayer, GraphicsCtor: shallowRef(Graphics),
      MeshCtor: shallowRef(Mesh), MeshGeometryCtor: shallowRef(MeshGeometry), whiteTexture: shallowRef(Texture.WHITE),
      TextCtor: shallowRef(null), scrollX, scrollY, clampScroll, geometry,
      isDraggingPlayhead: ref(false), dropPreview: ref(null), clipHitRegions,
      trackAreaHeight: computed(() => 400), tracksContentHeight: computed(() => 1500),
      maxScrollX: computed(() => 10000), showScrollbar: computed(() => true)
    })
    useTimelineRepaintWatches({
      ...drawing, redraw, flushRedraw: vi.fn(), clampScroll, scrollX, scrollY,
      headerWidthRef: geometry.headerWidthRef
    })
    return drawing
  })!
  return { drawing, scrollX, scrollY, tracksLayer, rulerTicksLayer, clipHitRegions, clampScroll, redraw }
}

it('translates both layers once per recovery frame without re-entering follow', async () => {
  useTransportStore().isPlaying = true
  useUiStore().followPlayback = true
  const { drawing, scrollX, tracksLayer, rulerTicksLayer, clampScroll, redraw } = setupDrawing(9000)
  drawing.advanceFrame(0)
  drawing.advanceFrame(16)
  const moved = scrollX.value
  expect(moved).toBeLessThan(9000)
  await nextTick()
  expect(scrollX.value).toBe(moved)
  expect(clampScroll).toHaveBeenCalledOnce()
  expect(redraw).toHaveBeenCalledExactlyOnceWith('scroll')
  expect(tracksLayer.value.x).toBe(-Math.round(moved))
  expect(rulerTicksLayer.value.x).toBe(tracksLayer.value.x)
})

it('translates buffered rows and reuses overlapping waveform tiles when exposing new tracks', async () => {
  const project = useProjectStore()
  const ids = Array.from({ length: 12 }, () => project.addClipToTrack(project.addTrack(), {
    libraryItemId: 'source', filePath: 'C:\\hit.wav', fileName: 'hit.wav',
    durationMs: 1000, sampleRate: 48000, channelCount: 1, peaks: new Float32Array([-1, 1])
  }))
  const { drawing, tracksLayer, scrollY, clipHitRegions, redraw } = setupDrawing(0)
  drawing.redraw()
  const meshes = () => tracksLayer.value.children.filter((child) => child instanceof Mesh)
  const overlap = meshes()[2]!
  const original = overlap.geometry.positions
  const buffered = clipHitRegions.map((region) => region.clipId)
  expect(buffered).toContain(ids[4])
  expect(buffered).not.toContain(ids[7])
  scrollY.value = 90
  await nextTick()
  expect(tracksLayer.value.y).toBe(-90)
  expect(redraw).not.toHaveBeenCalled()
  scrollY.value = 220
  await nextTick()
  expect(redraw).toHaveBeenCalledExactlyOnceWith('scroll')
  drawing.redraw('scroll')
  expect(meshes()).toContain(overlap)
  expect(overlap.geometry.positions).toBe(original)
  expect(clipHitRegions.map((region) => region.clipId)).toContain(ids[7])
  scrollY.value = 900
  expect(drawing.scrollRebuildNeeded()).toBe('immediate')
  drawing.redraw('scroll')
  expect(clipHitRegions.map((region) => region.clipId)).not.toContain(ids[0])
})
