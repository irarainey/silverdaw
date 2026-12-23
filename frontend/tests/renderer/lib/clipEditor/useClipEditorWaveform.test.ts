import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { Container } from 'pixi.js'
import { createClipEditorWaveformPasses } from '@/lib/clipEditor/clipEditorWaveformPasses'
import { EDITOR_THEME } from '@/lib/clipEditor/clipEditorWaveformTheme'
import { useClipEditorWaveform, type ClipEditorWaveformDeps } from '@/lib/clipEditor/useClipEditorWaveform'
import type { EditorHiResPeaks, ItemChannelPeaks, LibraryItem } from '@/stores/libraryStore'

const sendMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/bridgeService', () => ({
  send: sendMock
}))

/** Minimal source-item stub — only the fields ensureEditorHiResPeaks reads. */
function sourceStub(id: string): LibraryItem {
  return { id } as unknown as LibraryItem
}

interface Harness {
  zoom: { value: number }
  source: { value: LibraryItem | null }
  hiRes: { value: EditorHiResPeaks | null }
}

function waveformDeps(h: Harness): ClipEditorWaveformDeps {
  return {
    sourceBeatGrid: () => null,
    sourceItem: () => h.source.value,
    sourceDurationMs: () => 0,
    zoom: () => h.zoom.value,
    visibleInMs: () => 0,
    visibleDurationMs: () => 0,
    visibleEndMs: () => 0,
    viewInMs: () => 0,
    viewEndMs: () => 0,
    selectionInMs: () => 0,
    selectionEndMs: () => 0,
    selectionDurationMs: () => 0,
    editsExistingClip: () => false,
    playheadAbsMs: () => 0,
    volumeShapeAvailable: () => false,
    volumeEditActive: () => false,
    volumeShapeDurationMs: () => 0,
    draftPoints: () => [],
    selectedEnvelopeIndex: () => null,
    draftEffectiveRatio: () => 1,
    draftReversed: () => false,
    draftBrake: () => false,
    draftBackspin: () => false,
    brakeSeconds: () => 0.6,
    brakeCurvePower: () => 2,
    backspinSeconds: () => 0.9,
    backspinCurvePower: () => 3,
    sliceEditActive: () => false,
    sliceMarkers: () => [],
    editorHiResPeaks: () => h.hiRes.value,
    channelPeaksByItemId: () => ({}) as Record<string, ItemChannelPeaks>,
    waveformDisplayMode: () => 'summary',
    waveformStereoLanes: ref(false),
    canvasCssWidth: ref(0)
  }
}

function makeWaveform(h: Harness): ReturnType<typeof useClipEditorWaveform> {
  return useClipEditorWaveform(waveformDeps(h))
}

function drawLane(deps: ClipEditorWaveformDeps, viewIn: number, viewEnd: number, W: number) {
  const pushQuad = vi.fn()
  const passes = createClipEditorWaveformPasses({
    theme: EDITOR_THEME.dark,
    deps, acquireGraphics: () => null, acquireText: () => null,
    meshBuilder: { beginFrame: vi.fn(), reset: vi.fn(), pushQuad, flush: () => true, dropPool: vi.fn() }
  })
  const layer = new Container()
  const vDur = viewEnd - viewIn
  passes.drawWaveform(layer, deps.sourceItem()!, {
    viewIn, viewEnd, vDur, W, H: 100, worldW: W, scrollPx: 0,
    worldPxPerMs: W / vDur, waveTop: 0, waveH: 100, waveMid: 50
  })
  layer.destroy()
  return pushQuad.mock.calls
}

describe('useClipEditorWaveform — hi-res peaks request', () => {
  let h: Harness

  beforeEach(() => {
    setActivePinia(createPinia())
    sendMock.mockClear()
    h = {
      zoom: { value: 8 },
      source: { value: sourceStub('item-1') },
      hiRes: { value: null }
    }
  })

  it('does nothing without a source', () => {
    h.source.value = null
    makeWaveform(h).ensureEditorHiResPeaks()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('leaves the silent overhang empty on either side of a reversed window', () => {
    const deps = waveformDeps(h)
    const src = deps.sourceItem()!
    src.peaks = new Float32Array([-1, 1, -1, 1])
    src.peaksPerSecond = 2
    deps.sourceDurationMs = () => 1000
    expect(drawLane(deps, -500, 1000, 3)).toEqual([[1, 0, 3, 100]])
    deps.draftReversed = () => true
    expect(drawLane(deps, -500, 1000, 30)).toEqual([[0, 0, 20, 100]])
  })

  it('returns to the ordinary summary and stereo pyramids after zooming out', () => {
    const deps = waveformDeps(h)
    const src = deps.sourceItem()!
    const normal = new Float32Array(1000)
    const coarse = new Float32Array([-1, 1, -1, 1])
    const detail = new Float32Array(4000)
    const lod = [{ peaks: normal, peaksPerSecond: 500 }, { peaks: coarse, peaksPerSecond: 2 }]
    src.peaks = normal
    src.peaksPerSecond = 500
    src.peaksLod = lod
    deps.sourceDurationMs = () => 1000
    deps.channelPeaksByItemId = () => ({
      [src.id]: { channels: [normal, normal], peaksPerSecond: 500, lod: [lod, lod] }
    })
    h.hiRes.value = { libraryItemId: src.id, peaksPerSecond: 2000, sampleRate: 48000,
      peaks: detail, channels: [detail, detail] }
    expect(drawLane(deps, 0, 1000, 1)).toEqual([[0, 0, 1, 100]])
    deps.waveformDisplayMode = () => 'stereo'
    expect(drawLane(deps, 0, 1000, 1)).toEqual([[0, 0, 1, 50], [0, 50, 1, 100]])
    detail.fill(1)
    expect(drawLane(deps, 0, 1000, 1000)).toEqual([[0, 0, 1000, 25], [0, 50, 1000, 75]])
  })

  it('does not request below the zoom threshold', () => {
    h.zoom.value = 3
    makeWaveform(h).ensureEditorHiResPeaks()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('requests once past the threshold and de-dups repeat calls', () => {
    const wf = makeWaveform(h)
    wf.ensureEditorHiResPeaks()
    wf.ensureEditorHiResPeaks()
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith('CLIP_EDITOR_PEAKS_REQUEST', {
      libraryItemId: 'item-1',
      peaksPerSecond: 2000
    })
  })

  it('does not re-request when matching hi-res peaks already exist', () => {
    h.hiRes.value = {
      libraryItemId: 'item-1',
      peaksPerSecond: 2000,
      sampleRate: 44_100,
      peaks: new Float32Array(),
      channels: []
    }
    makeWaveform(h).ensureEditorHiResPeaks()
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('requests again for a different source', () => {
    const wf = makeWaveform(h)
    wf.ensureEditorHiResPeaks()
    h.source.value = sourceStub('item-2')
    wf.ensureEditorHiResPeaks()
    expect(sendMock).toHaveBeenCalledTimes(2)
  })

  it('resetHiResRequestKey allows the same source to be re-requested', () => {
    const wf = makeWaveform(h)
    wf.ensureEditorHiResPeaks()
    wf.ensureEditorHiResPeaks()
    expect(sendMock).toHaveBeenCalledTimes(1)
    wf.resetHiResRequestKey()
    wf.ensureEditorHiResPeaks()
    expect(sendMock).toHaveBeenCalledTimes(2)
  })
})
