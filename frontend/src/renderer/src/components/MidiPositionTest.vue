<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { formatPositionReport, positionTestSummary } from '@/lib/midi/midiPositionReport'
import BusySpinner from './BusySpinner.vue'

const midi = useMidiDeviceStore()
const inputs = computed(() => midi.inputs.filter(input =>
  input.enabled && input.connected && input.positionTestModel))
const selected = ref('')
const pending = ref('')
const notice = ref('')
const reportEl = ref<HTMLTextAreaElement | null>(null)
const report = computed(() => midi.positionResult?.request.length
  ? formatPositionReport(midi.positionResult) : '')
let timeout: ReturnType<typeof setTimeout> | undefined

watch(inputs, devices => {
  if (!devices.some(input => input.identifier === selected.value)) {
    selected.value = devices[0]?.identifier ?? ''
  }
}, { immediate: true })
watch(() => midi.positionResult, result => {
  if (result?.deviceIdentifier === pending.value) {
    clearTimeout(timeout)
    pending.value = ''
  }
  notice.value = ''
})
onBeforeUnmount(() => clearTimeout(timeout))

function testPositions(): void {
  if (!selected.value || pending.value) return
  notice.value = ''
  if (!midi.testPositions(selected.value)) {
    notice.value = 'The audio engine is disconnected. Reconnect and try again.'
    return
  }
  pending.value = selected.value
  timeout = setTimeout(() => {
    pending.value = ''
    notice.value = 'The audio engine did not respond. Try again.'
  }, 3000)
}

async function copyReport(): Promise<void> {
  try {
    await navigator.clipboard.writeText(report.value)
    notice.value = 'Report copied.'
  } catch {
    reportEl.value?.select()
    notice.value = 'Press Ctrl+C to copy the selected report.'
  }
}
</script>

<template>
  <section class="mt-4 space-y-2 border-t border-zinc-800 pt-3">
    <h2 class="dialog-section-title">
      Startup positions
    </h2>
    <template v-if="inputs.length">
      <p class="text-zinc-400">
        Leave the controls still. The test pauses this input for half a second.
        Copy each report before moving one dial and testing again.
        Share both reports and the dial positions via Help &gt; Submit Feedback.
        Nothing is uploaded automatically.
      </p>
      <div class="flex items-center gap-2">
        <select
          v-model="selected"
          class="app-select min-w-0 flex-1"
          aria-label="Controller to test"
          :disabled="!!pending"
        >
          <option
            v-for="input in inputs"
            :key="input.identifier"
            :value="input.identifier"
          >
            {{ input.name }}
          </option>
        </select>
        <button
          type="button"
          class="dialog-btn-primary"
          :disabled="!!pending"
          @click="testPositions"
        >
          Test Startup Positions
        </button>
      </div>
    </template>
    <p
      v-else
      class="text-zinc-400"
    >
      Enable a controller in Preferences &gt; MIDI. Only models with a known request can be tested.
    </p>
    <div
      role="status"
      class="flex items-center gap-2 text-zinc-300"
    >
      <template v-if="pending">
        <BusySpinner /> Listening for positions…
      </template>
      <template v-else-if="notice">
        {{ notice }}
      </template>
      <template v-else-if="midi.positionResult">
        {{ positionTestSummary(midi.positionResult) }}
      </template>
      <button
        v-if="report"
        type="button"
        class="dialog-btn-cancel ml-auto"
        @click="copyReport"
      >
        Copy Report
      </button>
    </div>
    <textarea
      v-if="report"
      ref="reportEl"
      readonly
      aria-label="MIDI startup position report"
      :value="report"
      class="silverdaw-scroll h-32 w-full resize-none rounded border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-sky-500"
    />
  </section>
</template>
