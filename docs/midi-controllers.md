# MIDI deck controllers

Use a [supported deck](#supported-controllers-and-profile-coverage) to
control playback, move around the timeline, jump to markers, adjust the
selected track and [record editable scratches](#record-and-edit-a-scratch).
You can enable several decks at once. Silverdaw is for studio work, not
live performance.

Silverdaw doesn't sequence MIDI notes or control virtual instruments.
It doesn't support MIDI keyboards, standalone pad controllers or devices
that require HID or periodic keep-alive messages. A controller profile can
send one-time setup messages, including SysEx, when the device connects.

> **Hardware testing:** The Pioneer DJ DDJ-RB is the only controller tested on
> physical hardware so far. Other listed devices have profile coverage but may
> need refinement; please report any issue with the device name and MIDI Monitor
> output.

## Connect and enable a controller

1. Connect and power on the controller.
2. Open **Edit ▸ Preferences… ▸ MIDI**.
3. Select **Rescan MIDI inputs** if the controller is not already listed.
4. Tick the controller to enable it immediately. You can't select inputs
   marked **Not supported yet**.
5. Select **Save** to keep the choice for future sessions or **Cancel**
   to restore the previous selection.

Silverdaw remembers each controller's settings and deck selection by its
Windows device identifier, even when disconnected. If a driver changes
that identifier, enable the controller again.

Each supported controller has its own settings:

- **Default deck** applies at startup if there is no saved deck selection.
  Choose **Deck 1 (Left)**, **Deck 2 (Right)**, or **None** (default), which
  leaves both decks enabled.
- **Play audio while moving the main timeline** lets you hear short sections
  of the project as you move the playhead with the platter. It's off by default.
  It has no effect in the Scratch Editor.
- **Scratch travel** sets how far the jog wheel moves the sound in the Scratch
  Editor. Start at **75%** (the default). Move towards **50%** for finer
  control or **100%** to cover more of the sound. **Reset** restores 75%.
  After saving, the change applies from the next gesture on that device.
  It does not affect the timeline, on-screen deck or recorded patterns.
- **Crossfader direction** controls which way the fader cuts the scratch in
  the Scratch Editor. Choose **Left to right** (default) or **Right to left**.
  The hardware fader does not crossfade arrangement tracks.
- **Headphone cue output** lets you [hear the scratch in headphones](#cue-a-scratch-in-headphones)
  even when the crossfader is closed.

## What the controls do

These are the controls **with the Scratch Editor closed**. See
[your model](#supported-controllers-and-profile-coverage) for the available
controls and [Scratch Editor controls](#scratch-editor-with-a-physical-deck)
for what changes when you open the editor.

| Controller control | Silverdaw action |
| --- | --- |
| Play | Starts or pauses the project transport. |
| Cue | Moves to the previous timeline marker, or the timeline start if none remains. The start of an active timeline range counts as a temporary marker. |
| Shift + Cue | Moves to the next timeline marker, or the timeline end if none remains. An active range's start again counts as a marker. Some controllers send a dedicated shifted Cue message. |
| Sync | Hold while jogging to step along the selected snap grid. With the grid set to Free, each step is relative to the playhead instead. Sync does not change tempo. |
| Jog wheel or platter | Moves the playhead. Touching a platter during playback pauses the project and makes Play pulse. Playback resumes when you release all held platters, unless you paused it yourself. |
| Browse encoder | Selects tracks. Pressing it enters clip-browse mode on the selected track; rotation then selects clips, shifted rotation extends the clip range, and another press exits clip-browse mode. |
| Shift + Browse | Where the profile maps shifted rotation or a dedicated zoom message, zooms the timeline outside clip-browse mode. Each step uses the same increment as Zoom In or Zoom Out. |
| Hot-cue pads | Jump to the corresponding numbered timeline marker. A shifted or dedicated clear pad toggles a marker at the playhead: it removes the marker the playhead is sitting on, or adds one there when it is not. This is the same action as the `M` key. Profiles expose four or eight marker pads according to the hardware. |
| Headphone Cue / PFL | Turns input from that deck on or off. It does not send the timeline to headphones. |
| Channel fader | Changes the currently selected Silverdaw track's volume. |
| EQ and filter | Changes Bass, Mid, Treble, or Filter on the currently selected track and opens Track FX. Profiles only expose controls present on that model. |
| Master level | Changes the project master volume on profiles that bind it, even with an editor or dialog open. |
| Crossfader | Reports the hardware position; outside the Scratch Editor it does not change the arrangement mix. |
| Shift and jog touch | Maintain modifier and touch state used by the other mapped actions. |

Physical deck numbers identify the source control; they are not assigned to
specific Silverdaw tracks. Channel faders, EQ, and filter controls always target
the track currently selected in the arrangement.

If a channel fader, EQ or filter knob differs from the on-screen setting,
the value catches up gradually when you move it. This avoids a sudden change
after switching tracks. The Scratch Editor crossfader follows your cuts directly.

## Controller feedback

Profiles can send MIDI output to a matching output port. Depending on the
controller, Silverdaw can update:

- Play and Cue lights.
- Active-deck or headphone-Cue lights.
- Hot-cue lights for the current marker count.
- Selected-track level meters.

Feedback needs a mapped output. Silverdaw first tries the first output with
the same name as the input (ignoring case); otherwise it tries a partial name
match only if there is exactly one. Input can still work without an output.

## Supported controllers and profile coverage

The source profiles are stored in
`backend/resources/midi-mappings/*.json`. Builds copy them to a
`midi-mappings` directory beside the backend executable, which is where the
installed app loads them. The model names below are matched case-insensitively.
A profile can support several models that share the same verified protocol.
For headphone outputs and volume controls, see the
[headphone compatibility table](#cue-a-scratch-in-headphones).

| Supported model names | Mapped input coverage | Output feedback |
| --- | --- | --- |
| Denon MC7000 | Play, Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch, eight marker pads, channel fader, three-band EQ, filter, crossfader | Play, Cue, deck selection, marker pads |
| Hercules DJControl Inpulse 200 | Play, Cue/Shift+Cue, Sync, deck selection, Browse, jog/touch, four marker pads, channel fader, Bass, filter, crossfader | Play, Cue, deck selection, marker pads |
| Hercules DJControl Inpulse 300 | Play, Cue/Shift+Cue, Sync, deck selection, Browse, jog/touch, eight marker pads, channel fader, three-band EQ, filter, crossfader | Play, Cue, deck selection, marker pads |
| Hercules DJControl Inpulse 500 | Play, Cue/Shift+Cue, Sync, deck selection, Browse, jog/touch, eight marker pads, high-resolution channel fader and three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Hercules DJControl Starlight; DJControl MIX | Play, Cue/Shift+Cue, Sync, deck selection, jog/touch, four marker pads, channel fader, Bass, filter, crossfader | Play, Cue, deck selection, marker pads |
| Numark DJ2GO2 Touch | Play, Cue, Sync, deck selection, Browse, jog/touch, four marker pads, channel fader, crossfader | Play, Cue, deck selection, marker pads |
| Numark Mixtrack 3; Mixtrack Pro 3 | Play, Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch, four marker pads, channel fader, three-band EQ, filter, crossfader | Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-ERGO; DDJ-WeGO; DDJ-WeGO2; DDJ-WeGO3; DDJ-WeGO4 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, crossfader | None |
| Pioneer DJ DDJ-RR; DDJ-RX; DDJ-RZ; DDJ-RZX; DDJ-SB; DDJ-SB2; DDJ-SB3; DDJ-SR; DDJ-SX; DDJ-SX2; DDJ-SZ | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-RB; DDJ-SR2 | Same coverage as the common DDJ profile, plus master level | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-1000; DDJ-800; DDJ-FLX10 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-200 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-400; DDJ-FLX4; DDJ-FLX6 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, master level, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-REV5 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ DDJ-REV7 | Play, Cue, Sync, Shift, Browse/zoom, scratch platter, eight marker pads, channel fader, crossfader | Marker pads |
| Pioneer DJ DDJ-SX3 | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ OMNIS-DUO; XDJ-RR; XDJ-RX2; XDJ-RX3; XDJ-XZ | Play, Cue/Shift+Cue, Sync, Shift, deck selection, Browse/zoom, jog/touch/search, eight marker pads, channel fader, three-band EQ, filter, crossfader | Selected-track meter, Play, Cue, deck selection, marker pads |
| Pioneer DJ XDJ-AERO; XDJ-R1 | Play, Cue/Shift+Cue, Sync, Browse/zoom, jog/touch/search, crossfader | Play, Cue |
| Pioneer DJ XDJ-RX | Play, Cue, Sync, Browse/zoom, jog/touch/search, channel fader, crossfader | Selected-track meter, Play, Cue |
| Reloop Beatmix 2 MK2; Beatmix 4 MK2; shared device name Beatmix 2/4 MK2 | Play, Cue/Shift+Cue, Sync, deck selection, Browse, jog/touch, four marker pads, channel fader, three-band EQ, crossfader | Play, Cue, deck selection, marker pads |

The Hercules DJControl Inpulse 200 MK2 and Hercules DJControl Inpulse 300 MK2
are explicitly excluded because their byte-level mappings have not been
verified. A similar name does not make an unlisted controller compatible.

## Record and edit a scratch

Right-click a timeline clip and choose **Open ▸ Scratch Editor**, or
right-click a Library item and choose **Open in Scratch Editor**. You can
use a [physical deck](#scratch-editor-with-a-physical-deck) or the
[on-screen platter](#scratch-editor-without-a-controller-experimental).

1. **Find your starting sound.** Move the platter to the word or beat you
   want. Before recording, the sound stops when you stop moving the platter.
2. **Add backing if you want it.** In **Backing deck**, choose **Tracks**,
   **From** (Start or Playhead) and **Length**, then select **Build**.
   **Full** plays to the end of the last clip on the selected tracks.
   Press `Space` to play or pause the backing alone. If you change the
   tracks, start or length, build it again.
3. **Arm recording.** Save any take you want to keep first. Clicking
   **Record** or pressing `R` clears the draft. Touch the platter to start
   recording, or move it if it has no touch sensor. Press `R` again before
   starting to cancel.
4. **Perform the scratch.** Move the platter back and forth and use the
   crossfader to cut the sound in and out. During recording, lifting your
   hand lets the sound play forward. It picks up speed over about 20 ms,
   like vinyl on a slipmat.
5. **Stop and listen.** Select **Stop** or press `R`. Press `P` or click
   **Play** beside **Record** to hear the take. Recording and replay both
   start the backing from the beginning of the section you built. **Loop**
   repeats the backing for practice only. A take stops at the end of the
   backing or, without backing, when the sound plays to the end.
6. **Edit the moves.** Drag points in the platter and crossfader lanes.
   Double-click to add a point or right-click an editable point to remove it.
   With a lane in focus, press `Ctrl` + `Z` to undo an edit. **Clear**
   discards the draft, not a previously saved sample.
7. **Save to the Library.** Click **Save** at the bottom of the editor.
   Drag the sample onto the timeline to use it. To change it later, choose
   **Open in Scratch Editor** on the saved Library item. Saving again updates
   that item. The original audio stays intact. If you close the editor
   instead, **Save** in the prompt keeps your edits in the project but
   doesn't create or update the Library audio.

The editor records platter movement and crossfader cuts, not the backing
or your listening levels. **Monitor** adjusts the backing and **Scratch**
adjusts the scratch in the main mix. Neither sets headphone volume.

**Preferences ▸ Effects ▸ Scratch sound** softens the treble and adds
a little vinyl noise while you hold the platter. Choose **Off**, **Medium**
(default) or **High**. This affects what you hear while scratching, not how
far the wheel moves or how the saved sample sounds.

## Scratch Editor with a physical deck

Only one platter controls the scratch at a time. Lifting your hand leaves
that deck selected. The label at the top of the editor shows the selected
deck. Available controls vary by [model](#supported-controllers-and-profile-coverage).

| Physical control | In the Scratch Editor |
| --- | --- |
| Play | Arms recording, cancels it before you start, or stops a take. It doesn't play the backing or replay the scratch. |
| Cue beside Play | Builds or rebuilds the backing. This is not the headphone button. |
| Headphone Cue / PFL | Selects one deck. If that deck is already the only one selected, the button switches headphone monitoring on or off instead. Switching decks leaves monitoring unchanged. |
| Platter | Hold still to keep the sound in place. Extra movement after you lift your hand is ignored. Wheels without a touch sensor release after a short pause. Separate search and outer-wheel controls don't scratch. |
| Crossfader | Cuts the scratch in the main mix without cutting the backing or the headphone cue. |
| Headphone level | Sets the listening volume on supported controllers. |

### Cue a scratch in headphones

Headphones let you find a cue point with the crossfader closed. You hear the
live scratch alone, not the backing or a replay of the take.

1. Plug headphones into the controller and start with the volume low.
2. Choose the main mix device in **Preferences ▸ Audio**. In **Preferences ▸
   MIDI**, enable the controller and choose **Headphone cue output**:

   | Main mix plays through | Choose |
   | --- | --- |
   | Speakers or another interface | The controller's four-output driver. For example, choose **DDJ-RB ASIO — ASIO**, not the stereo Windows Line output. |
   | The same four-output controller | **Use main output device** (default). Outputs 1/2 carry the main mix and 3/4 carry the cue. |

3. Select **Save** and open the Scratch Editor. Switch **Headphone Cue**
   at the top right to **On**. The controller's deck lights show which
   decks are enabled, not whether you can hear the cue.
4. Close the crossfader, move the platter and gradually turn up the
   controller's headphone **level** knob, not its cue mix knob.

Cue starts off each time you open the editor. Turning it off leaves the
selected deck and volume unchanged. Only one separate cue output can be
active. Choosing one on another controller replaces the previous choice.

**Cue disabled?** A stereo output alone won't work. Check that the driver
provides four separate outputs on a supported model below. Close other apps
using the driver and reopen the editor. If the device is missing, use
**Rescan output devices** in **Preferences ▸ Audio**.

| Headphone volume | Controller outputs |
| --- | --- |
| MIDI knob | Pioneer DJ DDJ-RB, DDJ-400, DDJ-SB3; Numark DJ2GO2 Touch, Mixtrack Pro 3 |
| Built-in volume control | Pioneer DJ DDJ-SB, DDJ-FLX4; Hercules DJControl Starlight, Inpulse 200, 300, 500 |

**Cue on but silent?** If the knob sends MIDI, Silverdaw stays muted until
it receives a volume setting. Turn the knob slowly on the controller where
you chose the cue output.

The Numark Mixtrack 3 and Hercules DJControl MIX send volume changes but
don't provide a supported headphone output of their own. To use their
knobs, choose an output from the **MIDI knob** row above.

## Scratch Editor without a controller (experimental)

- **Trackpad:** Pan with two fingers over the platter. Right or down moves
  forward; left or up moves back. The platter releases shortly after you stop
  moving. To keep it held, tap the platter. Move one finger around it or pan
  with two fingers, then tap again to release.
- **Mouse or keyboard:** Drag around the platter, or focus it and use the
  arrow keys. Hold `Shift` for larger steps.
- **Cuts:** With no physical deck selected, press `Z` to close the fader and
  press it again to open it. To use `M` instead, change **Preferences ▸
  Effects ▸ Scratch crossfader cut**.

See [Scratch Editor shortcuts](developer-guide.md#scratch-editor-shortcuts)
for keyboard controls and precise edits.

## Diagnose a controller

Open **Preferences ▸ Developer ▸ Open MIDI Monitor…**. The monitor shows the
latest Note On, Note Off, Control Change, Pitch Bend, and other short messages
from enabled inputs, including their controller code and value. It samples
at most one message per input every 250 ms and keeps the latest 200 reports;
it is not a complete MIDI trace. Clearing it does not change the mapping.

If a listed controller is shown as unsupported:

1. Select **Rescan MIDI inputs**.
2. Confirm that Windows reports the expected model name.
3. Reconnect the controller, then rescan again.
4. Report the exact device name. If the device can be enabled but a control
   does not work, include its MIDI Monitor output too.

Model detection uses the Windows-reported input name. Matching is
case-insensitive, requires model-name boundaries, and selects the longest
matching model when names overlap.

## Adding support for another controller

Controller mappings are data-driven JSON profiles. Contributors should follow
the schema and validation guidance in
[`backend/resources/midi-mappings/README.md`](../backend/resources/midi-mappings/README.md).
Adding a profile requires verified MIDI messages, tests, and an update to the
supported-controller table above.
