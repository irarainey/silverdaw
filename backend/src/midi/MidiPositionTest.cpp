#include "MidiPositionTest.h"

#include "MidiControllerProfiles.h"
#include "Log.h"

namespace silverdaw
{
void MidiPositionTest::recordRequest(double nowMs, const MidiFrames& frames)
{
    requestMs = nowMs;
    sent = frames;
}

bool MidiPositionTest::capture(double arrivalMs, int status, int data1, int data2)
{
    if (arrivalMs < startMs || expired(arrivalMs)) return false;
    // The callback queues short messages only. Never present a SysEx prefix as a reply.
    if (status >= 0x80 && status < 0xf0 && data1 >= 0 && data1 <= 127 && data2 >= 0 && data2 <= 127)
    {
        if (replies.size() < 256)
        {
            replies.add(juce::var(juce::Array<juce::var>{status, data1, data2}));
            offsetsMs.add(arrivalMs - startMs);
        }
        else
            truncated = true;
    }
    return true;
}

std::vector<MidiControllerEvent> MidiPositionTest::finishStartup(MidiControllerMapper& mapper) const
{
    if (!connection || !requestMs || !mapper.requestsPositions()) return {};
    std::vector<MidiControllerEvent> events;
    const bool buffered = mapper.positionTest()->captureBurst;
    if (buffered && !truncated)
    {
        juce::Array<juce::var> afterRequest;
        for (int i = 0; i < replies.size(); ++i)
            if (static_cast<double>(offsetsMs[i]) >= *requestMs - startMs)
                afterRequest.add(replies[i]);
        events = mapper.acceptPositionBurst(afterRequest);
    }
    if (truncated || (buffered && events.empty()))
        log::warn("midi", mapper.modelName() + (truncated ? ": startup capture truncated"
            : replies.isEmpty() ? ": no startup reply" : ": incomplete or unstable startup positions"));
    else if (log::isEnabled(log::Level::Warn))
    {
        const auto* profile = findMidiControllerProfile(mapper.modelName());
        if (!profile) return events;
        for (const auto& input : profile->inputs)
        {
            if (input.model.isNotEmpty() && input.model != mapper.modelName()) continue;
            if (isSharedMidiPosition(input.action) && !mapper.position(input.action))
                log::warn("midi", mapper.modelName() + ": missing startup " + midiControllerActionName(input.action));
        }
    }
    return events;
}

juce::var MidiPositionTest::result(const juce::String& identifier,
                                    const MidiControllerMapper* mapper,
                                    const juce::String& status) const
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("deviceIdentifier", identifier);
    obj->setProperty("model", mapper ? mapper->modelName() : juce::String{});
    obj->setProperty("status", status);
    juce::Array<juce::var> request;
    juce::Array<juce::var> positions;
    if (mapper && (status == "complete" || status == "interrupted"))
    {
        for (const auto& frame : sent)
        {
            juce::Array<juce::var> bytes;
            for (auto byte : frame) bytes.add(static_cast<int>(byte));
            request.add(juce::var(bytes));
        }
        for (const auto& [key, value] : mapper->decodePositionReport(replies))
        {
            auto* position = new juce::DynamicObject();
            position->setProperty("control", midiControllerActionName(key.first));
            position->setProperty("deck", key.second);
            position->setProperty("value", value);
            positions.add(juce::var(position));
        }
    }
    obj->setProperty("request", juce::var(request));
    obj->setProperty("connection", connection);
    if (requestMs) obj->setProperty("requestOffsetMs", *requestMs - startMs);
    obj->setProperty("offsetsMs", juce::var(offsetsMs));
    obj->setProperty("replies", juce::var(replies));
    obj->setProperty("positions", juce::var(positions));
    obj->setProperty("truncated", truncated);
    return {obj};
}
} // namespace silverdaw
