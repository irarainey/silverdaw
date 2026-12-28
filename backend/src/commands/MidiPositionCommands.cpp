#include "ActiveMidiInput.h"
#include "BridgeServer.h"

namespace silverdaw
{
void ActiveMidiInput::startIfReady(double now)
{
    if (!initDueMs || now < *initDueMs) return;
    initDueMs.reset();
    if (hasInteracted)
    {
        log::info("midi", controllerMapper.modelName() + ": skipped late setup after input activity");
        return;
    }
    const auto& frames = controllerMapper.initMessages();
    connection.recordRequest(now, frames);
    startupPending = true;
    controllerMapper.beginPositionRequest(now);
    sendFrames(frames);
}

bool ActiveMidiInput::capturePosition(const QueuedMidiMessage& raw)
{
    if (positionTest && positionTest->capture(raw.arrivalMs, raw.statusByte, raw.data1, raw.data2))
        return true;
    if (!connection.capture(raw.arrivalMs, raw.statusByte, raw.data1, raw.data2)
        || !connection.awaitingReply(raw.arrivalMs)) return false;
    const auto* query = controllerMapper.positionTest();
    // Only the ordered profile can safely route a reply through the live decoder.
    return !query || query->captureBurst;
}

void ActiveMidiInput::testPositions(BridgeServer& bridge, bool viewConnection, int frame, bool scratching)
{
    const auto now = juce::Time::getMillisecondCounterHiRes();
    const auto* query = controllerMapper.positionTest();
    const auto ready = !initDueMs && !startupPending && connection.expired(now);
    if (viewConnection && ready)
    {
        bridge.broadcast("MIDI_POSITION_RESULT", connection.result(identifier, &controllerMapper, "complete"));
        return;
    }
    if (!ready || positionTest || scratching)
    {
        bridge.broadcast("MIDI_POSITION_RESULT", MidiPositionTest(now).result(identifier, &controllerMapper, "busy"));
        return;
    }
    if (!query || !output || frame < 0 || frame > static_cast<int>(query->request.size()))
    {
        log::warn("midi", controllerMapper.modelName() + ": position test unavailable");
        bridge.broadcast("MIDI_POSITION_RESULT", MidiPositionTest(now).result(identifier, &controllerMapper, "unavailable"));
        return;
    }
    const auto frames = frame == 0 ? query->request : MidiFrames{query->request.at(static_cast<size_t>(frame - 1))};
    positionTest.emplace(now);
    positionTest->recordRequest(now, frames);
    sendFrames(frames);
}

void ActiveMidiInput::finishTest(BridgeServer& bridge, const juce::String& status)
{
    if (!positionTest) return;
    const auto report = positionTest->result(identifier, &controllerMapper, status);
    if (status != "complete" || positionTest->truncated || report["positions"].size() < 2)
        log::warn("midi", controllerMapper.modelName() + ": position test " + status
            + ", positions=" + juce::String(report["positions"].size()));
    bridge.broadcast("MIDI_POSITION_RESULT", report);
    positionTest.reset();
}
} // namespace silverdaw
