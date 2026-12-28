<script setup lang="ts">
import { computed } from 'vue'
import type { MidiCueOutput } from '@shared/bridge/scratch'
import { useAudioDeviceStore } from '@/stores/audioDeviceStore'

defineProps<{ controller: string }>()
const output = defineModel<MidiCueOutput>()
const audio = useAudioDeviceStore()
const scanning = computed(() => !audio.hydrated || audio.scanInProgress || audio.rescanning)
const choices = computed(() => audio.types.flatMap(({ name, cueDevices }) =>
  (cueDevices ?? []).map(deviceName => ({ typeName: name, deviceName }))
).sort((a, b) => a.typeName.localeCompare(b.typeName)))
const missing = computed(() => output.value && !choices.value.some(choice =>
  choice.typeName === output.value?.typeName && choice.deviceName === output.value?.deviceName
))
</script>

<template>
  <section class="space-y-1.5">
    <h3 class="dialog-section-title">
      Headphone cue output
    </h3>
    <select
      v-model="output"
      class="app-select w-full"
      :aria-label="`Headphone cue output for ${controller}`"
      :aria-busy="scanning"
    >
      <option :value="undefined">
        Use main output device
      </option>
      <option
        v-if="missing && output"
        :value="output"
        disabled
      >
        {{ output.deviceName }} — {{ output.typeName }}
      </option>
      <option
        v-for="choice in choices"
        :key="`${choice.typeName}:${choice.deviceName}`"
        :value="choice"
      >
        {{ choice.deviceName }} — {{ choice.typeName }}
      </option>
    </select>
    <p class="text-[11px] text-zinc-400">
      Choose a driver with headphone outputs 3/4 (preferably ASIO).
      Use the controller's headphone knob for volume.
    </p>
    <p
      v-if="scanning"
      class="text-zinc-400"
    >
      Checking audio outputs…
    </p>
    <p
      v-else-if="missing || !choices.length"
      class="text-amber-300"
    >
      {{ missing ? 'The saved cue output is unavailable.' : 'No supported controller output found.' }}
      Connect the controller and rescan output devices in Audio.
    </p>
  </section>
</template>
