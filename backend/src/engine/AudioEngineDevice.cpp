// Device lifecycle: initialise, open, select, refresh, snapshots, latency, keep-awake, change
// callback. All methods are message-thread-only unless noted.
#include "AudioEngine.h"
#include "Log.h"

namespace silverdaw
{

juce::String AudioEngine::initialise(const juce::String& preferredTypeName,
                                     const juce::String& preferredDeviceName,
                                     bool* outFellBackToDefault)
{
    initialiseGraph();
    return openAudioDevice(preferredTypeName, preferredDeviceName, outFellBackToDefault);
}

void AudioEngine::initialiseGraph()
{
    // Fast, device-independent setup so the bridge can come up and accept project/graph
    // commands before the (potentially slow) audio device is opened.
    // Windows Media Foundation support comes from JUCE built-in format registration.
    formatManager.registerBasicFormats();

    // Deep read-ahead priming avoids JUCE BufferingAudioSource dropping cold samples at play
    // start.
    readAheadThread.startThread();

    // Apply master gain before metering; inject keep-alive after gain so the endpoint floor is
    // volume-independent. Wiring the source graph needs no open device.
    topMixer.addInputSource(&master, false);
    topMixer.addInputSource(&scratchSource, false);
    topMixer.addInputSource(&backingSource, false);
    // Recording's software monitor. Silent unless the record dialog turns it on,
    // and outside the master gain so the backing trim cannot duck the performer.
    topMixer.addInputSource(&inputMonitorSource, false);
    // Latency calibration's bursts, silent unless a calibration is running.
    topMixer.addInputSource(&calibrationClickSource, false);
    sourcePlayer.setSource(&masterMeter);
}

juce::String AudioEngine::openAudioDevice(const juce::String& preferredTypeName,
                                          const juce::String& preferredDeviceName,
                                          bool* outFellBackToDefault)
{
    bool fellBack = false;
    const auto err = openAudioDeviceBlocking(preferredTypeName, preferredDeviceName, fellBack);
    if (outFellBackToDefault != nullptr) *outFellBackToDefault = fellBack;
    if (err.isNotEmpty()) return err;
    finaliseAudioDevice(fellBack);
    return {};
}

juce::String AudioEngine::openAudioDeviceBlocking(const juce::String& preferredTypeName,
                                                  const juce::String& preferredDeviceName,
                                                  bool& outFellBack)
{
    const double tOpenStart = juce::Time::getMillisecondCounterHiRes();

    // Single blocking open: a pinned device is opened DIRECTLY (avoids the
    // open-default-then-switch double open); otherwise the system default.
    outFellBack = false;
    juce::String err;
    if (preferredTypeName.isNotEmpty() && preferredDeviceName.isNotEmpty())
    {
        err = selectOutputDeviceBlocking(preferredTypeName, preferredDeviceName);
        if (err.isNotEmpty())
        {
            silverdaw::log::warn("audio",
                                 juce::String("preferred device '") + preferredDeviceName + "' ("
                                     + preferredTypeName + ") not available: " + err
                                     + "; using system default");
            outFellBack = true;
            err = openDefaultOutputOnly();
        }
    }
    else
    {
        err = openDefaultOutputOnly();
    }
    silverdaw::log::info("audio",
                         juce::String("audio device open took ")
                             + juce::String(juce::Time::getMillisecondCounterHiRes() - tOpenStart, 1)
                             + " ms"
                             + (err.isNotEmpty() ? (juce::String(" (error: ") + err + ")") : juce::String{}));
    return err;
}

void AudioEngine::finaliseAudioDevice(bool fellBack)
{
    deviceManager.addAudioCallback(&deviceCallbackGuard);
    deviceManager.addChangeListener(&deviceChangeListener);
    lastWatchdogCallbackCount = master.getCallbackCount();
    watchdogStalledTicks = 0;
    deviceRecoveryAttempts = 0;
    deviceWatchdogTimer.startTimer(kDeviceWatchdogIntervalMs);
    rebuildBeatRepeatSnapshotsForCurrentSampleRate();

    // Avoid full device scans on startup; ASIO probing can block for hundreds of ms.
    rebuildDevicesSnapshot(/*rescan*/ false);
    devicesSnapshot.fellBackToDefault = fellBack;

    // Full device inventory + chosen-endpoint report so a field log shows exactly what the
    // engine saw and opened, without needing a repro.
    for (const auto& t : devicesSnapshot.types)
    {
        silverdaw::log::info("audio",
                             "device type '" + t.typeName + "': "
                                 + juce::String(t.deviceNames.size()) + " output device(s)"
                                 + (t.deviceNames.isEmpty()
                                        ? juce::String{}
                                        : (" [" + t.deviceNames.joinIntoString(", ") + "]")));
    }
    // Recording head trim is built on the driver's latency figure (ADR 0030), and on WASAPI shared
    // mode it can come back equal to the buffer — engine period only, nothing for the converter.
    // Logged in samples beside the buffer so a field log shows that outright rather than implying it.
    auto* openDevice = deviceManager.getCurrentAudioDevice();
    const int driverLatencySamples =
        openDevice != nullptr ? juce::jmax(0, openDevice->getOutputLatencyInSamples()) : 0;
    const double heuristicMs = getHeuristicExtraLatencyMs();

    silverdaw::log::info("audio",
                         "open endpoint: type='" + devicesSnapshot.currentTypeName + "' name='"
                             + devicesSnapshot.currentDeviceName
                             + "' sr=" + juce::String(devicesSnapshot.currentSampleRate, 0)
                             + " buffer=" + juce::String(devicesSnapshot.currentBufferSize)
                             + " outCh=" + juce::String(devicesSnapshot.currentOutputChannels)
                             + " bits=" + juce::String(devicesSnapshot.currentBitDepth)
                             + " outLatencySamples=" + juce::String(driverLatencySamples)
                             + " outLatencyMs=" + juce::String(devicesSnapshot.outputLatencyMs, 1)
                             + (heuristicMs > 0.0
                                    ? " (incl " + juce::String(heuristicMs, 0) + "ms heuristic)"
                                    : juce::String{})
                             + (fellBack ? " (fell back to default)" : ""));

    // Publish readiness last so any thread that observes it sees the finalised device state.
    audioReady.store(true, std::memory_order_release);
    refreshScratchCueOutput();
}

juce::String AudioEngine::openDefaultOutputOnly()
{
    // Request the default output with NO input endpoint: an empty input device plus
    // useDefaultInputChannels=false stops JUCE opening the default capture client,
    // which is the tens-of-seconds stall on a problematic default mic.
    juce::AudioDeviceManager::AudioDeviceSetup outputOnly;
    outputOnly.inputDeviceName = {};
    outputOnly.inputChannels.clear();
    outputOnly.useDefaultInputChannels = false;
    outputOnly.useDefaultOutputChannels = true;
    return deviceManager.initialise(/*numInputChannelsNeeded*/ 0,
                                    /*numOutputChannelsNeeded*/ 2,
                                    /*savedState*/ nullptr,
                                    /*selectDefaultDeviceOnFailure*/ true,
                                    /*preferredDefaultDeviceName*/ {},
                                    /*preferredSetupOptions*/ &outputOnly);
}

void AudioEngine::shutdown()
{
    rebuildTimer.stopTimer();
    trackBypassTimer.stopTimer();
    transportFadeTimer.stopTimer();
    deviceWatchdogTimer.stopTimer();
    pendingTransportAction = PendingTransportAction::none;
    master.cancelOutputFade();
    master.setPlaying(false);
    pendingTrackBypasses.clear();
    stop();
    unloadPreview();
    deviceManager.removeChangeListener(&deviceChangeListener);
    closeScratchCueOutput();
    deviceManager.removeAudioCallback(&deviceCallbackGuard);
    sourcePlayer.setSource(nullptr);
    topMixer.removeAllInputs();
    clearProjectEffects();
    tracks.clear();
    deviceManager.closeAudioDevice();
    readAheadThread.stopThread(1000);
}

void AudioEngine::clearProjectEffects()
{
    // Editors must close before the graph destroys their plugin instances.
    pluginEditors.clear();
    busGraph.clear();
    postFxTrackGain = true;
    automationCurrent.clear();
    retiredAutomation.clear();
    beatRepeatDefinitions.clear();
    beatRepeatCurrent.clear();
    retiredBeatRepeats.clear();
    trackAudibility.clear();
    pendingTrackBypasses.clear();
    trackBypassTimer.stopTimer();
}

// Message-thread watchdog. The callback counter advances on every device block
// regardless of transport state, so a frozen counter with the device still open
// means JUCE's device thread has died and will not restart itself.
void AudioEngine::checkAudioDeviceHealth()
{
    auto* device = deviceManager.getCurrentAudioDevice();
    if (device == nullptr || ! deviceCallbackGuard.isDeviceRunning())
    {
        watchdogStalledTicks = 0;
        lastWatchdogCallbackCount = master.getCallbackCount();
        return;
    }

    const auto count = master.getCallbackCount();
    if (count != lastWatchdogCallbackCount)
    {
        lastWatchdogCallbackCount = count;
        watchdogStalledTicks = 0;
        deviceRecoveryAttempts = 0;
        return;
    }

    if (++watchdogStalledTicks < kDeviceStallTicks) return;
    watchdogStalledTicks = 0;

    if (deviceRecoveryAttempts >= kMaxDeviceRecoveryAttempts) return;
    ++deviceRecoveryAttempts;

    silverdaw::log::error("audio",
                          "audio callback stalled on '" + device->getName() + "' (cb#"
                              + juce::String(static_cast<juce::int64>(count))
                              + " unchanged); restarting device, attempt "
                              + juce::String(deviceRecoveryAttempts) + "/"
                              + juce::String(kMaxDeviceRecoveryAttempts));
    deviceManager.restartLastAudioDevice();

    if (deviceRecoveryAttempts >= kMaxDeviceRecoveryAttempts)
    {
        silverdaw::log::error("audio",
                              "audio device did not recover after "
                                  + juce::String(kMaxDeviceRecoveryAttempts)
                                  + " attempts; playback needs a device change or restart");
    }
}

void AudioEngine::refreshAudioDevices()
{
    rebuildDevicesSnapshot(/*rescan*/ true);
}

juce::String AudioEngine::selectOutputDevice(const juce::String& typeName, const juce::String& deviceName)
{
    const bool needsInitialisation = ! isAudioReady();
    closeScratchCueOutput();
    const auto err = selectOutputDeviceBlocking(typeName, deviceName);
    if (err.isEmpty() && needsInitialisation)
    {
        finaliseAudioDevice(/*fellBack*/ false);
    }
    else if (!needsInitialisation)
        refreshScratchCueOutput();
    return err;
}

juce::String AudioEngine::selectOutputDeviceBlocking(const juce::String& typeName,
                                                      const juce::String& deviceName)
{
    if (typeName.isEmpty() && deviceName.isEmpty())
    {
        const auto err = openDefaultOutputOnly();
        chosenOutputTypeName = {};
        chosenOutputDeviceName = {};
        rebuildDevicesSnapshot(/*rescan*/ false);
        devicesSnapshot.fellBackToDefault = false;
        rebuildBeatRepeatSnapshotsForCurrentSampleRate();
        return err;
    }

    if (typeName.isEmpty() || deviceName.isEmpty())
    {
        return {"typeName and deviceName must both be supplied (or both empty)"};
    }

    auto previousSetup = deviceManager.getAudioDeviceSetup();
    auto* previousType = deviceManager.getCurrentDeviceTypeObject();
    const juce::String previousTypeName = previousType != nullptr ? previousType->getTypeName() : juce::String();

    auto attempt = [&](const juce::String& wantType, const juce::String& wantDevice) -> juce::String
    {
        auto* currentType = deviceManager.getCurrentDeviceTypeObject();
        const auto currentTypeName = currentType != nullptr ? currentType->getTypeName() : juce::String();
        if (wantType != currentTypeName)
        {
            const auto& types = deviceManager.getAvailableDeviceTypes();
            bool foundType = false;
            for (auto* t : types)
            {
                if (t != nullptr && t->getTypeName() == wantType)
                {
                    foundType = true;
                    break;
                }
            }
            if (!foundType)
            {
                return juce::String("Audio output device type '") + wantType + "' not found";
            }
            deviceManager.setCurrentAudioDeviceType(wantType, /*treatAsChosenDevice*/ false);
        }

        auto setup = deviceManager.getAudioDeviceSetup();
        setup.outputDeviceName = wantDevice;
        // Output-only: never open a capture endpoint (see openDefaultOutputOnly()).
        setup.inputDeviceName = {};
        setup.inputChannels.clear();
        setup.useDefaultInputChannels = false;
        // JUCE remembers the last explicit channel count even after a driver switch.
        setup.useDefaultOutputChannels = false;
        setup.outputChannels.clear();
        const auto channels = ScratchCuePlayer::outputChannelsFor(wantType, wantDevice);
        setup.outputChannels.setRange(0, channels, true);
        auto error = deviceManager.setAudioDeviceSetup(setup, /*treatAsChosenDevice*/ true);
        if (error.isNotEmpty() && channels > 2)
        {
            setup.outputChannels.setRange(2, channels - 2, false);
            error = deviceManager.setAudioDeviceSetup(setup, /*treatAsChosenDevice*/ true);
        }
        return error;
    };

    auto err = attempt(typeName, deviceName);
    if (err.isNotEmpty())
    {
        if (previousTypeName.isNotEmpty())
        {
            auto* currentType = deviceManager.getCurrentDeviceTypeObject();
            const auto currentTypeName = currentType != nullptr ? currentType->getTypeName() : juce::String();
            if (currentTypeName != previousTypeName)
            {
                deviceManager.setCurrentAudioDeviceType(previousTypeName, true);
            }
            const auto rollbackErr = deviceManager.setAudioDeviceSetup(previousSetup, true);
            if (rollbackErr.isNotEmpty())
            {
                silverdaw::log::warn("audio",
                                     juce::String("rollback to previous device failed: ") + rollbackErr);
            }
        }
        rebuildDevicesSnapshot(/*rescan*/ false);
        return err;
    }

    rebuildDevicesSnapshot(/*rescan*/ false);
    devicesSnapshot.fellBackToDefault = false;
    chosenOutputTypeName = typeName;
    chosenOutputDeviceName = deviceName;
    failedRestoreDeviceName = {};
    return {};
}

void AudioEngine::rebuildDevicesSnapshot(bool rescan)
{
    AudioDevicesSnapshot snap;
    const auto& types = deviceManager.getAvailableDeviceTypes();
    for (auto* type : types)
    {
        if (type == nullptr) continue;
        if (rescan) type->scanForDevices();
        DeviceTypeListing entry;
        entry.typeName = type->getTypeName();
        entry.deviceNames = type->getDeviceNames(/*wantInputNames*/ false);
        snap.types.add(std::move(entry));
    }
    if (rescan) hasFullyScanned = true;
    if (auto* currentType = deviceManager.getCurrentDeviceTypeObject())
    {
        snap.currentTypeName = currentType->getTypeName();
    }
    const auto setup = deviceManager.getAudioDeviceSetup();
    snap.currentDeviceName = setup.outputDeviceName;
    if (auto* dev = deviceManager.getCurrentAudioDevice())
    {
        snap.currentSampleRate = dev->getCurrentSampleRate();
        snap.currentBufferSize = dev->getCurrentBufferSizeSamples();
        snap.currentOutputChannels = dev->getActiveOutputChannels().countNumberOfSetBits();
        snap.currentBitDepth = dev->getCurrentBitDepth();
    }
    snap.outputLatencyMs = getOutputLatencyMs();
    snap.heuristicExtraLatencyMs = getHeuristicExtraLatencyMs();
    snap.fellBackToDefault = devicesSnapshot.fellBackToDefault;
    devicesSnapshot = std::move(snap);
}

void AudioEngine::setKeepAwakeEnabled(bool enabled)
{
    // Keep-awake is an explicit per-device user choice (default off): when enabled, the
    // keep-alive dither + first-play wake keep a sleep-prone USB output from clipping the
    // first beat. The renderer resolves the open device's setting and pushes it here.
    outputKeepAlive.setKeepAwakeEnabled(enabled);
    silverdaw::log::info("audio",
                         juce::String("keep-awake ") + (enabled ? "on" : "off"));
}

// Windows under-reports Bluetooth endpoint latency, so known headset names get a conservative
// visual offset.
static bool looksLikeBluetoothDevice(const juce::String& deviceName)
{
    if (deviceName.isEmpty()) return false;
    const auto lower = deviceName.toLowerCase();
    return lower.contains("bluetooth") || lower.contains(" bt ") || lower.endsWith(" bt") ||
           lower.startsWith("bt ") || lower.contains("airpods") || lower.contains("hands-free") ||
           lower.contains("hands free") || lower.contains("hfp") || lower.contains("a2dp") ||
           lower.contains("wireless head") || lower.contains("wireless earbud") ||
           lower.contains("earbuds");
}

double AudioEngine::getHeuristicExtraLatencyMs() const
{
    static constexpr double kHandsFreeLatencyMs = 400.0;
    static constexpr double kA2dpLatencyMs = 250.0;

    const auto setup = deviceManager.getAudioDeviceSetup();
    if (!looksLikeBluetoothDevice(setup.outputDeviceName)) return 0.0;

    const auto lower = setup.outputDeviceName.toLowerCase();
    if (lower.contains("hands-free") || lower.contains("hands free") || lower.contains("hfp"))
    {
        return kHandsFreeLatencyMs;
    }
    return kA2dpLatencyMs;
}

double AudioEngine::getOutputLatencyMs() const
{
    auto* dev = deviceManager.getCurrentAudioDevice();
    if (dev == nullptr) return 0.0;
    const double sr = dev->getCurrentSampleRate();
    if (sr <= 0.0) return 0.0;
    const auto driverSamples = juce::jmax(0, dev->getOutputLatencyInSamples());
    const double driverMs = (static_cast<double>(driverSamples) / sr) * 1000.0;
    return driverMs + getHeuristicExtraLatencyMs();
}

void AudioEngine::onDeviceListChanged()
{
    // Rescale sample positions on device-rate changes to preserve wall-clock time.
    rebuildDevicesSnapshot(/*rescan*/ false);

    if (deviceManager.getCurrentAudioDevice() == nullptr)
    {
        silverdaw::log::warn("audio", "current output device disappeared; falling back to default");
        openDefaultOutputOnly();
        rebuildDevicesSnapshot(/*rescan*/ false);
    }

    // JUCE re-opens the system default whenever it decides the current endpoint
    // went away, and a device-list change is fired by things as ordinary as a
    // capture device opening. Without this, playback quietly moves to the laptop
    // speakers mid-session even though nothing was unplugged.
    if (! restoringChosenOutput && chosenOutputDeviceName.isNotEmpty()
        && failedRestoreDeviceName != chosenOutputDeviceName)
    {
        const auto setup = deviceManager.getAudioDeviceSetup();
        // Only when the chosen endpoint is actually back: a device that really was
        // unplugged must not be chased on every list change.
        bool available = false;
        for (const auto& type : devicesSnapshot.types)
            if (type.typeName == chosenOutputTypeName)
                available = type.deviceNames.contains(chosenOutputDeviceName);

        if (available && setup.outputDeviceName != chosenOutputDeviceName)
        {
            const juce::String movedTo = setup.outputDeviceName;
            juce::String err;
            {
                const juce::ScopedValueSetter<bool> guard(restoringChosenOutput, true);
                closeScratchCueOutput();
                err = selectOutputDeviceBlocking(chosenOutputTypeName, chosenOutputDeviceName);
            }
            if (err.isNotEmpty()) failedRestoreDeviceName = chosenOutputDeviceName;
            silverdaw::log::warn("audio",
                                 "output moved to '" + movedTo + "'; restoring '"
                                     + chosenOutputDeviceName + "'"
                                     + (err.isEmpty() ? juce::String{} : (" failed: " + err)));
            rebuildDevicesSnapshot(/*rescan*/ false);
        }
    }
    rebuildBeatRepeatSnapshotsForCurrentSampleRate();

    refreshScratchCueOutput();
    if (deviceListChangedCallback)
    {
        deviceListChangedCallback();
    }
}

} // namespace silverdaw
