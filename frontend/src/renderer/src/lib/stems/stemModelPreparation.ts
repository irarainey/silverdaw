import { computed, ref } from 'vue'
import { log } from '@/lib/log'
import { useNotificationsStore } from '@/stores/notificationsStore'
import type { StemGpuPreference } from '@shared/bridge-protocol'
import { stemProviderStatus } from './stemProviderStatus'

const stemPreparation = ref<'ready' | 'checking' | 'compiling' | 'failed' | 'cancelled'>('ready')
const savedProvider = ref<StemGpuPreference>()
const installingProvider = computed(() => {
  const installing = stemProviderStatus.value?.downloading
  return !!installing && (savedProvider.value === 'auto' || savedProvider.value === installing)
})
export const stemModelsReady = computed(() => !installingProvider.value && stemPreparation.value === 'ready')
export const compilationHint = 'Silverdaw compiles each model once on this PC for your AMD GPU. This can take several minutes. Changes to the model, driver or GPU may require another compile.'
export const preparationMessage = computed(() => {
  if (installingProvider.value) return 'Installing the Windows ML provider…'
  switch (stemPreparation.value) {
    case 'checking': return 'Checking GPU models…'
    case 'compiling': return 'Compiling models on this PC for your AMD GPU. This one-time step can take several minutes.'
    case 'failed': return 'GPU model preparation failed. Try again or choose another provider in Preferences > Stems.'
    case 'cancelled': return 'GPU model preparation was cancelled. Restart it in Preferences > Stems.'
    default: return ''
  }
})
export const preparingModels = computed(() => stemPreparation.value === 'checking' || stemPreparation.value === 'compiling')
let generation = 0
let pending: Promise<void> | undefined

export function applyStemProvider(useGpu: boolean, provider: StemGpuPreference): void {
  savedProvider.value = useGpu ? provider : undefined
  prepareStemModels()
}

/** Only the most recent scan can declare all installed models ready. */
export function prepareStemModels(): void {
  const current = ++generation
  if (stemPreparation.value !== 'compiling') stemPreparation.value = 'checking'
  pending = prepare(current)
}

async function prepare(current: number): Promise<void> {
  try {
    const ready = await window.silverdaw.prepareStemModels(() => {
      if (current !== generation || stemPreparation.value === 'compiling') return
      stemPreparation.value = 'compiling'
      useNotificationsStore().pushInfo(preparationMessage.value)
    })
    if (current !== generation) return
    const compiled = stemPreparation.value === 'compiling'
    stemPreparation.value = ready ? 'ready' : 'failed'
    if (!ready) useNotificationsStore().pushError(preparationMessage.value)
    else if (compiled) useNotificationsStore().pushInfo('GPU models are ready.')
  } catch (error) {
    if (current !== generation) return
    stemPreparation.value = 'failed'
    log.warn('stems', `GPU preparation failed: ${String(error)}`)
  }
}

export async function waitForStemPreparation(): Promise<void> {
  while (preparingModels.value) await pending
}

export function cancelStemPreparation(): void {
  ++generation
  stemPreparation.value = 'cancelled'
  window.silverdaw.cancelStemPreparation()
}
