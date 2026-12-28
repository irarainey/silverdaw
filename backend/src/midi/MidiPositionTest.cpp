#include "MidiPositionTest.h"

#include "MidiControllerProfiles.h"

namespace silverdaw
{
bool MidiPositionTest::capture(double arrivalMs, int status, int data1, int data2)
{
    if (arrivalMs < startMs || expired(arrivalMs)) return false;
    // The callback queues short messages only. Never present a SysEx prefix as a reply.
    if (status >= 0x80 && status < 0xf0 && data1 >= 0 && data2 >= 0)
    {
        if (replies.size() < 256)
            replies.add(juce::var(juce::Array<juce::var>{status, data1, data2}));
        else
            truncated = true;
    }
    return true;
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
    if (mapper && mapper->positionTest() && (status == "complete" || status == "interrupted"))
    {
        for (const auto& frame : mapper->positionTest()->request)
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
    obj->setProperty("replies", juce::var(replies));
    obj->setProperty("positions", juce::var(positions));
    obj->setProperty("truncated", truncated);
    return {obj};
}
} // namespace silverdaw
