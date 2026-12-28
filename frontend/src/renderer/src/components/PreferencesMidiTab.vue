<script setup lang="ts">
import BusySpinner from './BusySpinner.vue'
import MidiCueOutputPicker from './MidiCueOutputPicker.vue'
import type { MidiInputDevice } from '@shared/bridge-protocol'
import {
  DEFAULT_MIDI_DEVICE_PREFERENCES,
  MIDI_SCRATCH_TRAVEL_MAX,
  MIDI_SCRATCH_TRAVEL_MIN
} from '@shared/types'
import type {
  MidiCrossfaderDirection,
  MidiDefaultDeck,
  MidiDevicePreferences
} from '@shared/types'

const defaultDecks = [
  { value: 'none', label: 'None' },
  { value: 'deck1', label: 'Deck 1 (Left)' },
  { value: 'deck2', label: 'Deck 2 (Right)' }
] as const
const directions = [
  { value: 'leftToRight', label: 'Left to right' },
  { value: 'rightToLeft', label: 'Right to left' }
] as const

const props = defineProps<{
  inputs: readonly MidiInputDevice[]
  /** True once the first device list has arrived from the backend. */
  hydrated: boolean
  /** True while a user-initiated device rescan is pending. */
  rescanning: boolean
  /** Ask the backend to enumerate MIDI input devices again. */
  requestRescan: () => void
  enabledByIdentifier: Record<string, boolean>
  setInputEnabled: (identifier: string, enabled: boolean) => void
  devicePreferencesByIdentifier: Record<string, MidiDevicePreferences>
  setScrubAudio: (identifier: string, enabled: boolean) => void
  setLocks: (identifier: string, locks: Pick<MidiDevicePreferences, 'lockMixerControls' | 'lockScratchFader'>) => void
  setScratchTravel: (identifier: string, percent: number) => void
  setCueOutput: (identifier: string, output: MidiDevicePreferences['cueOutput']) => void
  setCrossfaderDirection: (
    identifier: string,
    direction: MidiCrossfaderDirection
  ) => void
  setDefaultDeck: (identifier: string, defaultDeck: MidiDefaultDeck) => void
}>()

function onEnabledChange(identifier: string, event: Event): void {
  props.setInputEnabled(identifier, (event.target as HTMLInputElement).checked)
}

function preferences(identifier: string): MidiDevicePreferences {
  return props.devicePreferencesByIdentifier[identifier] ?? DEFAULT_MIDI_DEVICE_PREFERENCES
}

function onScrubAudioChange(identifier: string, event: Event): void {
  props.setScrubAudio(identifier, (event.target as HTMLInputElement).checked)
}
</script>

<template>
  <section class="space-y-4">
    <div>
      <h2 class="dialog-section-title mb-2">
        MIDI input devices
      </h2>
      <p class="mb-3 text-zinc-500">
        Enable a controller to use its decks in Silverdaw.
      </p>

      <div
        v-if="!hydrated"
        class="flex items-center gap-2 text-zinc-500"
      >
        <BusySpinner />
        Scanning MIDI inputs…
      </div>
      <div
        v-else
        class="space-y-2"
      >
        <div
          v-if="inputs.length === 0"
          class="rounded-md border border-zinc-800 bg-zinc-950/40 px-3 py-2.5 text-zinc-600"
        >
          No MIDI input devices detected.
        </div>
        <div
          v-for="input in inputs"
          v-else
          :key="input.identifier"
          class="rounded-md border border-zinc-800 bg-zinc-950/40 px-3 py-2.5"
        >
          <div class="flex items-center gap-3">
            <label
              class="flex min-w-0 flex-1 items-center gap-3"
              :class="input.controllerProfile ? 'cursor-pointer' : 'cursor-not-allowed'"
            >
              <input
                type="checkbox"
                :checked="
                  input.controllerProfile !== null &&
                    enabledByIdentifier[input.identifier] === true
                "
                :disabled="input.controllerProfile === null"
                class="h-4 w-4 shrink-0 cursor-pointer accent-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                @change="onEnabledChange(input.identifier, $event)"
              >
              <span class="min-w-0 flex-1 leading-tight">
                <span class="block truncate font-medium text-zinc-200">
                  {{ input.name }}
                  <span
                    v-if="input.manufacturer"
                    class="ml-1.5 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-normal text-zinc-400"
                  >
                    {{ input.manufacturer }}
                  </span>
                  <span
                    v-if="input.controllerProfile"
                    class="ml-1.5 text-[10px] font-normal text-sky-400"
                  >
                    {{ input.controllerProfile }} controls
                  </span>
                  <span
                    v-else
                    class="ml-1.5 text-[10px] font-normal text-zinc-500"
                  >
                    Not supported yet
                  </span>
                </span>
              </span>
            </label>
            <span class="shrink-0 text-right text-[11px] text-zinc-500">
              <span class="flex items-center justify-end gap-1.5">
                <span
                  :class="input.connected ? 'bg-emerald-500' : 'bg-zinc-600'"
                  class="h-1.5 w-1.5 rounded-full"
                />
                {{ input.connected ? 'Connected' : 'Disconnected' }}
              </span>
            </span>
          </div>

          <div
            v-if="input.controllerProfile"
            class="mt-3 space-y-3 border-t border-zinc-800 pt-3 pb-1 text-xs text-zinc-300"
          >
            <section>
              <h3 class="dialog-section-title mb-1.5">
                Default deck
              </h3>
              <div
                class="radio-group radio-group-inline"
                role="radiogroup"
                :aria-label="`Default deck for ${input.name}`"
              >
                <label
                  v-for="choice in defaultDecks"
                  :key="choice.value"
                >
                  <input
                    type="radio"
                    :name="`default-deck-${input.identifier}`"
                    :value="choice.value"
                    :checked="preferences(input.identifier).defaultDeck === choice.value"
                    @change="setDefaultDeck(input.identifier, choice.value)"
                  >
                  {{ choice.label }}
                </label>
              </div>
            </section>

            <section class="border-t border-zinc-800 pt-3">
              <h3 class="dialog-section-title mb-1.5">
                Main timeline
              </h3>
              <label class="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  :checked="preferences(input.identifier).scrubAudioEnabled"
                  class="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-500"
                  @change="onScrubAudioChange(input.identifier, $event)"
                >
                Play audio while moving the main timeline
              </label>
              <label
                v-if="input.absoluteControls?.some(control => control !== 'crossfader')"
                class="mt-2 flex cursor-pointer items-center gap-2"
              >
                <input
                  type="checkbox"
                  :checked="preferences(input.identifier).lockMixerControls"
                  class="h-3.5 w-3.5 accent-sky-500"
                  @change="setLocks(input.identifier, { lockMixerControls: ($event.target as HTMLInputElement).checked })"
                >
                Lock mapped volume, Tone and Filter controls in the app while a deck is active
              </label>
            </section>

            <section class="border-t border-zinc-800 pt-3">
              <h3 class="dialog-section-title mb-1">
                Scratch Editor
              </h3>
              <label
                v-if="input.absoluteControls?.includes('crossfader')"
                class="mb-2 flex cursor-pointer items-center gap-2"
              >
                <input
                  type="checkbox"
                  :checked="preferences(input.identifier).lockScratchFader"
                  class="h-3.5 w-3.5 accent-sky-500"
                  @change="setLocks(input.identifier, { lockScratchFader: ($event.target as HTMLInputElement).checked })"
                >
                Lock the on-screen crossfader while a deck is active
              </label>
              <div class="flex items-center gap-2">
                <label class="flex min-w-0 flex-1 items-center gap-2 font-medium">
                  Scratch travel
                  <input
                    type="range"
                    :min="MIDI_SCRATCH_TRAVEL_MIN"
                    :max="MIDI_SCRATCH_TRAVEL_MAX"
                    :value="preferences(input.identifier).scratchTravelPercent"
                    :aria-label="`Scratch travel for ${input.name}`"
                    :aria-valuetext="`${preferences(input.identifier).scratchTravelPercent}%`"
                    class="min-w-0 flex-1 rounded border border-transparent accent-sky-500 outline-none focus:border-sky-500"
                    @input="setScratchTravel(input.identifier, ($event.target as HTMLInputElement).valueAsNumber)"
                  >
                  <span class="w-10 text-right font-mono tabular-nums">
                    {{ preferences(input.identifier).scratchTravelPercent }}%
                  </span>
                </label>
                <button
                  type="button"
                  class="dialog-inline-action px-3 py-1"
                  :aria-label="`Reset scratch travel for ${input.name}`"
                  @click="setScratchTravel(input.identifier, DEFAULT_MIDI_DEVICE_PREFERENCES.scratchTravelPercent)"
                >
                  Reset
                </button>
              </div>
              <p class="mb-2 text-[11px] text-zinc-400">
                Lower the travel for finer jog wheel control.
              </p>
              <fieldset class="min-w-0">
                <legend class="mb-1.5 font-medium">
                  Crossfader direction
                </legend>
                <div class="radio-group radio-group-inline">
                  <label
                    v-for="choice in directions"
                    :key="choice.value"
                  >
                    <input
                      type="radio"
                      :name="`crossfader-direction-${input.identifier}`"
                      :value="choice.value"
                      :checked="preferences(input.identifier).crossfaderDirection === choice.value"
                      @change="setCrossfaderDirection(input.identifier, choice.value)"
                    >
                    {{ choice.label }}
                  </label>
                </div>
              </fieldset>
            </section>

            <MidiCueOutputPicker
              class="border-t border-zinc-800 pt-3"
              :controller="input.name"
              :model-value="preferences(input.identifier).cueOutput"
              @update:model-value="setCueOutput(input.identifier, $event)"
            />
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="hydrated"
      class="flex justify-end"
    >
      <button
        type="button"
        :disabled="rescanning"
        class="dialog-inline-action flex items-center gap-1.5 px-3 py-1"
        @click="requestRescan"
      >
        <BusySpinner v-if="rescanning" />
        {{ rescanning ? 'Rescanning…' : 'Rescan MIDI inputs' }}
      </button>
    </div>
    <p
      v-if="rescanning"
      class="flex items-center gap-2 text-[11px] text-zinc-500"
    >
      <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />
      Scanning MIDI inputs…
    </p>
  </section>
</template>
