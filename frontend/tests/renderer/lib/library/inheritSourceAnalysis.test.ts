import { describe, expect, it, vi } from 'vitest'
import { inheritSourceAnalysis } from '@/lib/library/inheritSourceAnalysis'

// The composable imports the library store only for its type; passing a fake
// store into the function is enough, but the module-level import still runs, so
// keep it inert.
vi.mock('@/stores/libraryStore', () => ({ useLibraryStore: () => ({}) }))

type SetItemAnalysisArgs = [
  string,
  number,
  number,
  number[],
  boolean,
  string | undefined,
  boolean
]

function makeLibrary(targetDurationMs: number, byId: Record<string, unknown> = {}) {
  const setItemAnalysis = vi.fn()
  const setItemKey = vi.fn()
  const getItem = vi.fn((id: string) => ({ id, durationMs: targetDurationMs }))
  // Cast through unknown: the function only touches these four members.
  return {
    library: { getItem, setItemAnalysis, setItemKey, byId } as unknown as Parameters<
      typeof inheritSourceAnalysis
    >[0],
    setItemAnalysis,
    setItemKey
  }
}

describe('inheritSourceAnalysis', () => {
  it('keeps the in-window detected beats when the window overlaps them', () => {
    const { library, setItemAnalysis } = makeLibrary(4000)
    const source = { bpm: 120, beats: [0.1, 0.5, 1.0, 1.5], beatAnchorSec: 0.5 }
    inheritSourceAnalysis(library, 'stem-1', source as never, 0.2)
    const args = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    expect(args[1]).toBe(120)
    expect(args[2]).toBeCloseTo(0.3, 10)
    // 0.1 → -0.1 drops; the rest shift back by 0.2 s.
    expect(args[3]).toEqual([0.3, 0.8, 1.3])
  })

  it('trims both ends of a short stem without moving its beat phase', () => {
    const { library, setItemAnalysis } = makeLibrary(8000)
    const source = { bpm: 120, beats: [9, 10, 10.51, 18, 18.5, 299], beatAnchorSec: 0.25 }
    inheritSourceAnalysis(library, 'stem-1', source as never, 10)
    const [, , anchor, beats] = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    expect(anchor).toBe(-9.75)
    expect(beats).toEqual([0, 10.51 - 10, 8])
  })

  it('keeps the phase without inventing a beat beyond a sub-beat window', () => {
    const { library, setItemAnalysis } = makeLibrary(100)
    const source = { bpm: 120, beats: [1, 1.5], beatAnchorSec: 1 }
    inheritSourceAnalysis(library, 'stem-1', source as never, 1.25)
    const [, , anchor, beats] = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    expect(anchor).toBe(-0.25)
    expect(beats).toEqual([])
  })

  it('synthesises a phase-aligned grid when the window starts past the last beat', () => {
    // Source beats end at 59.6 s but the stem window starts at 77.9 s, so every
    // shifted beat is negative and dropped — the regression that hid the markers.
    const { library, setItemAnalysis } = makeLibrary(8000)
    const source = { bpm: 120, beats: [0.5, 30, 59.6], beatAnchorSec: 0.5 }
    inheritSourceAnalysis(library, 'stem-1', source as never, 77.9)
    const args = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    const [, bpm, anchor, beats] = args
    expect(bpm).toBe(120)
    // Anchor is the source phase shifted onto the stem timeline (negative is fine;
    // the grid is periodic).
    expect(anchor).toBeCloseTo(0.5 - 77.9, 10)
    // A 120 BPM grid is 0.5 s apart; the 8 s window fits ~16 beats, all >= 0 and
    // in phase with the anchor.
    expect(beats.length).toBeGreaterThan(0)
    expect(beats[0]).toBeGreaterThanOrEqual(0)
    expect(beats[0]).toBeLessThan(0.5)
    for (let i = 1; i < beats.length; i++) {
      expect(beats[i]! - beats[i - 1]!).toBeCloseTo(0.5, 10)
    }
    expect(beats[beats.length - 1]!).toBeLessThanOrEqual(8 + 1e-6)
  })

  it('still yields one beat when the derived duration is unknown', () => {
    const { library, setItemAnalysis } = makeLibrary(0)
    const source = { bpm: 120, beats: [0.5], beatAnchorSec: 0.5 }
    inheritSourceAnalysis(library, 'stem-1', source as never, 100)
    const args = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    expect(args[3].length).toBe(1)
    expect(args[3][0]).toBeGreaterThanOrEqual(0)
  })

  it('does nothing when the source has no tempo', () => {
    const { library, setItemAnalysis, setItemKey } = makeLibrary(8000)
    inheritSourceAnalysis(library, 'stem-1', { bpm: 0, beats: [] } as never, 10)
    expect(setItemAnalysis).not.toHaveBeenCalled()
    expect(setItemKey).not.toHaveBeenCalled()
  })

  it('passes on a tempo the source itself only holds by inheritance', () => {
    // A saved clip or an older stem often stores no BPM of its own and resolves one
    // through its parent. Reading the raw field left everything separated from such
    // an item with no grid at all.
    const parent = { id: 'parent', bpm: 90, beatAnchorSec: 0.2, beats: [0.2, 0.87], variableTempo: true }
    const source = { id: 'src', derivedFrom: { sourceItemId: 'parent' } }
    const { library, setItemAnalysis } = makeLibrary(8000, { parent, src: source })
    inheritSourceAnalysis(library, 'stem-1', source as never, 0)
    const args = setItemAnalysis.mock.calls[0] as SetItemAnalysisArgs
    expect(args[1]).toBe(90)
    expect(args[2]).toBe(0.2)
    expect(args[3]).toEqual(parent.beats)
    expect(args[4]).toBe(true)
  })

  it('passes on nothing from a one-shot source', () => {
    // A one-shot has no pulse to lend, whatever tempo an older project left on it.
    const source = { id: 'src', bpm: 120, audioType: 'simple' as const }
    const { library, setItemAnalysis } = makeLibrary(8000, { src: source })
    inheritSourceAnalysis(library, 'stem-1', source as never, 0)
    expect(setItemAnalysis).not.toHaveBeenCalled()
  })
})
