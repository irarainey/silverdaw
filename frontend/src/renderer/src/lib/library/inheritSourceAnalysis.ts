// Shared beat-grid inheritance for derived library items (separated stems and
// saved music samples). Copies the source item's tempo/beats/anchor/key onto the
// derived item, shifting beats back by the derived item's window start so they
// land on the derived item's own timeline (its sample 0 = source time
// `windowStartSec`). Classification (`audioType`) and the `lowConfidence`
// auto-flag are deliberately NOT copied — each caller owns those.

import { libraryItemAnalysisSource, libraryItemSourceBpm } from '@/stores/libraryItemHelpers'
import { buildRigidBeatGrid } from '@/lib/library/rigidBeatGrid'
import { useLibraryStore } from '@/stores/libraryStore'

type LibraryStore = ReturnType<typeof useLibraryStore>
type SourceItem = ReturnType<LibraryStore['getItem']>

export function inheritSourceAnalysis(
  library: LibraryStore,
  targetId: string,
  source: SourceItem,
  windowStartSec: number
): void {
  // Resolved, not raw: a source that holds its own tempo only by inheritance — a
  // saved clip, a sample, an older stem — must still be able to pass it on, and a
  // one-shot must pass on nothing. Reading `source.bpm` here left stems separated
  // from such an item with no grid at all (ADR 0024: one resolver per process).
  const sourceBpm = source ? libraryItemSourceBpm(source, library.byId) : undefined
  if (!source || sourceBpm === undefined || !(sourceBpm > 0)) return
  const grid = libraryItemAnalysisSource(source, library.byId)
  const anchor = (grid.beatAnchorSec ?? grid.beats?.[0] ?? 0) - windowStartSec
  const durationSec = Math.max(0, (library.getItem(targetId)?.durationMs ?? 0) / 1000)
  const inWindow = (beat: number): boolean => beat >= 0 && (durationSec <= 0 || beat <= durationSec)
  let beats: number[] = []
  for (const beat of grid.beats ?? []) {
    const shifted = beat - windowStartSec
    if (inWindow(shifted)) beats.push(shifted)
  }
  // Extrapolate past the last detection, but a very short window may contain no beat at all.
  if (beats.length === 0) {
    beats = buildRigidBeatGrid(sourceBpm, anchor, durationSec).filter(inWindow)
  }
  library.setItemAnalysis(
    targetId,
    sourceBpm,
    anchor,
    beats,
    grid.variableTempo === true,
    undefined,
    false,
    /*align=*/ false
  )
  if (source.key) library.setItemKey(targetId, source.key)
}
