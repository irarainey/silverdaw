import { z } from 'zod'

export const TempoGridSchema = z.object({
  bpm: z.number(),
  beatAnchorSec: z.number(),
  beats: z.array(z.number()),
  variableTempo: z.boolean(),
  lowConfidence: z.boolean().optional()
})

// Match BpmDetector's analysis window, not the range of hand-edited project grids.
const MAX_ANALYSIS_SECONDS = 600
export const DetectedTempoSchema = TempoGridSchema.extend({
  bpm: z.union([z.literal(0), z.number().min(40).max(240)]),
  beatAnchorSec: z.number().min(-MAX_ANALYSIS_SECONDS).max(MAX_ANALYSIS_SECONDS),
  beats: z.array(z.number().min(0).max(MAX_ANALYSIS_SECONDS)).max(10000)
}).refine(({ bpm, beats }) => (bpm === 0) === (beats.length === 0) &&
  beats.every((time, i) => i === 0 || time > beats[i - 1]!))
export type DetectedTempo = z.infer<typeof DetectedTempoSchema>

export function isAiffSource(path: string): boolean {
  return /\.aiff?$/i.test(path)
}

export const FileRequestIdSchema = z.string().regex(/^[a-f0-9]{32}$/)
export const FileAnalyseSchema = z.strictObject({
  requestId: FileRequestIdSchema,
  decodeAiff: z.literal(true).optional()
})
export type FileAnalyse = z.infer<typeof FileAnalyseSchema>

export const FileAnalysedSchema = z.union([
  z.object({ requestId: z.string(), ok: z.literal(true), tempo: DetectedTempoSchema }),
  z.object({ requestId: z.string(), ok: z.literal(true), decoded: z.literal(true) }),
  z.object({ requestId: z.string(), ok: z.literal(false), error: z.string() })
])
export type FileAnalysed = z.infer<typeof FileAnalysedSchema>

// null means the detector ran but found no confident key; absent means not yet run.
export const FileAnalysisSchema = z.object({
  stamp: z.string().min(1),
  key: z.string().max(40).nullable().optional(),
  tempo: DetectedTempoSchema.optional()
})
export type FileAnalysis = z.infer<typeof FileAnalysisSchema>

export const FILE_ANALYSIS_BATCH_SIZE = 256
export type FileAnalysisSummary = { key: string | null } & Pick<DetectedTempo, 'bpm' | 'variableTempo'>
export interface FileAnalysisBatch {
  summaries: Record<string, FileAnalysisSummary>
  incomplete: boolean
}

export function summariseFileAnalysis(result: FileAnalysis | null): FileAnalysisSummary | null {
  if (!result?.tempo || result.key === undefined) return null
  const { bpm, variableTempo } = result.tempo
  return { bpm, variableTempo, key: result.key }
}
