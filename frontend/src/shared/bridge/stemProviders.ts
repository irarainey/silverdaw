import { z } from 'zod'

const stemProviderName = z.enum([
  'OpenVINOExecutionProvider',
  'AMDGPUExecutionProvider',
  'NvTensorRtRtxExecutionProvider'
])
export type StemProviderName = z.infer<typeof stemProviderName>
export const StemGpuProviderSchema = z.enum([...stemProviderName.options, 'directml'])
export const StemGpuPreferenceSchema = z.enum([...StemGpuProviderSchema.options, 'auto'])
export type StemGpuPreference = z.infer<typeof StemGpuPreferenceSchema>

export const StemProviderStatusSchema = z.object({
  // Installed providers first, in the engine's automatic selection order.
  providers: z.array(z.object({
    name: stemProviderName,
    installed: z.boolean(),
    version: z.string().optional()
  })).max(stemProviderName.options.length).refine(rows => new Set(rows.map(row => row.name)).size === rows.length),
  downloading: stemProviderName.optional(),
  error: z.string().min(1).optional()
})
export type StemProviderStatus = z.infer<typeof StemProviderStatusSchema>
