<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useMidiDeviceStore } from '@/stores/midiDeviceStore'
import { formatPositionReport, positionTestSummary } from '@/lib/midi/midiPositionReport'
import BusySpinner from './BusySpinner.vue'

const midi = useMidiDeviceStore()
const inputs = computed(() => midi.inputs.filter(input => input.enabled && input.connected))
const selected = ref('')
const device = computed(() => inputs.value.find(input => input.identifier === selected.value))
const frame = ref(0)
const pending = ref('')
const notice = ref('')
const reportEl = ref<HTMLTextAreaElement | null>(null)
const result = computed(() => midi.positionResult?.status === 'interrupted'
  || midi.positionResult?.deviceIdentifier === selected.value
  ? midi.positionResult : null)
const report = computed(() => result.value && (result.value.request.length || result.value.connection)
  ? formatPositionReport(result.value) : '')
let timeout: ReturnType<typeof setTimeout> | undefined

watch(inputs, devices => {
  if (!devices.some(input => input.identifier === selected.value)) {
    selected.value = devices[0]?.identifier ?? ''
  }
}, { immediate: true })
watch(selected, () => {
  frame.value = 0
  notice.value = ''
})
watch(() => midi.positionResult, response => {
  if (response?.deviceIdentifier === pending.value) {
    clearTimeout(timeout)
    pending.value = ''
  }
  notice.value = ''
})
onBeforeUnmount(() => clearTimeout(timeout))

function testPositions(connection: boolean): void {
  if (!selected.value || pending.value) return
  notice.value = ''
  if (!midi.testPositions(selected.value, connection, connection ? 0 : frame.value)) {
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
        View the messages received when the controller connected without sending another request.
        Share reports via Help &gt; Submit Feedback. Nothing is uploaded automatically.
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
          class="dialog-btn-cancel"
          :disabled="!!pending"
          @click="testPositions(true)"
        >
          View Connection
        </button>
      </div>
      <p
        v-if="device?.mixerMode"
        class="text-zinc-300"
      >
        {{ device.mixerMode === 'hardware'
          ? 'Hardware mixing is on. Choose MIDI CONTROL in the controller’s Mixer Mode settings to use its mixer controls in Silverdaw.'
          : 'The controller is in MIDI mixer mode.' }}
      </p>
      <div
        v-if="device?.positionTestModel"
        class="flex flex-wrap items-center gap-2"
      >
        <p class="w-full text-zinc-400">
          Leave the controls still. The test pauses this input for half a second.
          Copy each report before moving one dial and testing again.
        </p>
        <select
          v-if="(device.positionTestFrames ?? 0) > 1"
          v-model="frame"
          class="app-select"
          aria-label="Position request"
          :disabled="!!pending"
        >
          <option :value="0">
            Full request
          </option>
          <option
            v-for="index in device.positionTestFrames"
            :key="index"
            :value="index"
          >
            Message {{ index }} only
          </option>
        </select>
        <button
          type="button"
          class="dialog-btn-primary"
          :disabled="!!pending"
          @click="testPositions(false)"
        >
          Test Startup Positions
        </button>
      </div>
    </template>
    <p
      v-else
      class="text-zinc-400"
    >
      Enable a controller in Preferences &gt; MIDI.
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
      <template v-else-if="result">
        {{ positionTestSummary(result) }}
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
