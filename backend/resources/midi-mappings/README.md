# MIDI controller profiles

Each JSON profile has a `name`, one or more `models`, at least one `inputs`
binding and an `outputs` array (empty for input-only devices). The backend
validates profiles on first use and skips invalid profiles, including ones
that duplicate a model already loaded from another file.

Model names match case-insensitively. Each end of a match must be either a
device-name boundary or next to a non-alphanumeric character. The longest
match wins. Use `excludedModels` to stop an unverified variant from matching
a shorter family name.

Optional `sources` records the trusted mapping material used to derive a
profile. It is provenance metadata rather than a runtime field.

Optional fields affecting the device at runtime:

- `init`: default setup frames, each an array of byte values. After the
  input starts, the backend sends these once when the matching output
  opens, unless an automatic snapshot replaces them for that model.
  Diagnostic-only entries leave `init` unchanged. There is no periodic
  keep-alive.
- `positionSnapshots`: one entry per exact `model`. Start with
  `diagnosticOnly: true` and a `request` array of MIDI frames (decimal bytes).
  Use only model-specific position queries or documented app connection
  messages. Keep connection-only messages diagnostic-only. **MIDI Monitor**
  can send the full request or a single frame without feeding the live
  mapper. Compare
  [submitted reports](../../../docs/midi-controllers.md#submit-a-mapping-report)
  with one control moved between tests. Verify the
  order, deck assignments, resolution and absence of mapped button events.
  To enable automatic capture, remove `diagnosticOnly` and choose one
  strategy. For a known order, specify `first` and `last` as
  `{ "action": "...", "deck": 1 }` matching absolute bindings (DDJ-RB).
  Otherwise use `captureBurst: true` to isolate 500 ms of input and require
  the crossfader plus another distinct mapped position. An optional
  `delayMs` (0–5000) postpones a burst request, not its reply timeout.
  The automatic sequence replaces `init` for that model. See
  `reloop-beatmix-mk2.json` for delayed requests and `pioneer-ddj-common.json`
  for the DDJ-SB3's two frames.
- `mixerModeModels`: exact model names that report the mixer mode on
  `B4 65` (`00` for MIDI, `7F` for hardware). The monitor displays it;
  Silverdaw never sends a mode change.
- `scratchTicksPerTurn`: jog ticks per physical platter revolution in the
  Scratch Editor. Omit it or set it to `0` to infer 16,384 for an
  `absolute14Relative` jog binding, otherwise 512. This is hardware
  calibration. The router reads **Scratch travel** at the start of a
  gesture and uses that scale for each movement until release.
- `headphoneOutputs`: model names from `models` with master on outputs 1/2
  and headphones on 3/4. Omit models without a verified separate pair.
  Without a matching `headphoneLevel` binding, the controller itself must
  adjust headphone volume.

An input binding contains:

- `action`: a name from `MidiControllerAction`.
- `model` (optional): restrict this binding to one entry in `models`.
- `encoding`: `button`, `relative`, `relativeTwosComplement`, `absolute7`,
  `absolute14`, `absolute14Relative`, or `padRange`.
- `message`: `note` or `cc`.
- `data1`: the MIDI note or controller number as a decimal integer.
- `channels` and `decks`: corresponding arrays. MIDI channels are zero-based
  (`0`–`15`). Deck `0` means a shared control; decks `1` and `2` are
  deck-specific.

Optional input fields configure shifted and touched actions, 14-bit LSB
controllers, relative centres and directions, and pad ranges. Output bindings
identify meter and light messages by `purpose`; `onValue` and `offValue`
override the default light values. `count` limits feedback to the number of
physical pads. `data1Values` can map different note/controller numbers per
channel or a non-contiguous set of hot-cue pad notes.

Supported input actions:

| Action | Meaning |
| --- | --- |
| `playPause` | Toggle project playback, or arm, cancel or stop a take in the Scratch Editor. |
| `previousMarker`, `nextMarker` | Move to the previous or next timeline marker. While a Scratch Editor session is open, `previousMarker` runs the backing Build action instead. |
| `deckToggle` | Enable or disable one physical deck. In the Scratch Editor, select that deck alone. If it is already the only selected deck, toggle headphone cue when available. |
| `shift`, `syncModifier`, `jogTouch` | Maintain modifier or touch state for other actions. |
| `jogScratch`, `jogPitchBend` | Move the timeline playhead or the Scratch Editor platter. If the profile has `jogTouch`, the editor ignores movement without contact. Otherwise it releases the platter after 120 ms of inactivity. |
| `jogSearch`, `wheelPitchBend`, `wheelSearch` | Move the timeline playhead only. Search moves faster. These controls never move the Scratch Editor platter. |
| `browseTracks`, `browsePress` | Select tracks or clips and enter/leave clip-browse mode. |
| `timelineZoom` | Zoom the timeline, or extend the clip selection while clip-browse mode is active. |
| `markerJump`, `markerToggle` | Jump to the pad's numbered marker, or toggle a marker at the exact playhead position, respectively. |
| `trackGain` | Change the selected track's fader on movement only. |
| `toneBass`, `toneMid`, `toneTreble`, `filter` | Change the selected track's Tone/Filter controls on movement only. |
| `masterVolume` | Set project master volume from the automatic reading and subsequent movements. |
| `trimPosition`, `fxPosition`, `tempoPosition` | Cache the physical position only. |
| `headphoneLevel` | Change only the Scratch Editor headphone level. Use the volume knob, not the cue mix knob. |
| `crossfader` | Report the hardware position without changing the arrangement mix. In the Scratch Editor the fader changes scratch gain and its movement can be recorded. |

Supported output purposes:

| Purpose | Feedback |
| --- | --- |
| `channelMeter` | Selected-track level meter. |
| `playLight` | Project transport state. |
| `cueLight` | Cue/marker state. |
| `deckSelectionLight` | Whether the deck is enabled, not whether headphone monitoring is on. |
| `hotCueLights` | Marker count across four or eight pads. |

To add a device, add a validated JSON profile in this directory and rebuild.
CMake copies the complete directory beside the backend executable, and the
installer ships that copied directory unchanged.

Use verified byte-level messages rather than inferring a profile from a similar
model. Add model matching, representative controls, output values, and malformed
profile coverage to `backend/tests/MidiControllerMappingTests.cpp`. Then update
the canonical supported-device and capability table in
[`docs/midi-controllers.md`](../../../docs/midi-controllers.md).
