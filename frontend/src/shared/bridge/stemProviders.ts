import { z } from 'zod'

const stemProviderName = z.enum([
  'amd-hybrid',
  'OpenVINOExecutionProvider',
  'NvTensorRtRtxExecutionProvider'
])
export type StemProviderName = z.infer<typeof stemProviderName>
export const StemGpuProviderSchema = z.enum([...stemProviderName.options, 'directml'])
export type StemGpuPreference = z.infer<typeof StemGpuProviderSchema>
export type StemMethod = 'cpu' | StemGpuPreference

export const StemGpuPaceSchema = z.enum(['gentle', 'moderate', 'full'])
export type StemGpuPace = z.infer<typeof StemGpuPaceSchema>

export const StemProviderStatusSchema = z.object({
  preferredAdapterName: z.string().trim().min(1).optional(),
  // A hybrid GPU's vendor may not have a catalogue entry on this machine.
  preferredProvider: StemGpuProviderSchema.optional(),
  providers: z.array(z.object({
    name: stemProviderName,
    installed: z.boolean(),
    download: z.enum(['installing', 'failed']).optional(),
    version: z.string().optional()
  }).refine(row => !row.installed || !row.download))
    .max(stemProviderName.options.length).refine(rows => new Set(rows.map(row => row.name)).size === rows.length),
  error: z.string().min(1).optional()
})
export type StemProviderStatus = z.infer<typeof StemProviderStatusSchema>
