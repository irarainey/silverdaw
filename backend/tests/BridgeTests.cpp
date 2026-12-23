// Bridge: AUTH token validation and the payload-helper guards that reject
// malformed wire values before they reach the engine, plus connection lifecycle.

#include "AudioConstants.h"
#include "AudioEngine.h"
#include "BridgeAuth.h"
#include "BridgeServer.h"
#include "DecodedCache.h"
#include "EdgeFadeSnapshot.h"
#include "Leveler.h"
#include "LibraryCommands.h"
#include "Log.h"
#include "LoudnessAnalyzer.h"
#include "MidiDeviceCommands.h"
#include "MixdownEngine.h"
#include "PayloadHelpers.h"
#include "PeaksCache.h"
#include "ProjectFile.h"
#include "ProjectState.h"
#include "SharedFx.h"
#include "TestRegistry.h"
#include "ToneEq.h"
#include "ValueTreeJson.h"
#include "WarpProcessor.h"

#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <exception>
#include <future>
#include <ixwebsocket/IXNetSystem.h>
#include <ixwebsocket/IXSocket.h>
#include <ixwebsocket/IXWebSocket.h>
#include <juce_events/juce_events.h>
#include <limits>
#include <string>
#include <thread>
#include <vector>

namespace silverdaw::tests
{
namespace
{

juce::var objectWithToken(const juce::String& token)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("token", token);
    return juce::var(obj);
}

juce::var makeBridgePayload(std::initializer_list<std::pair<const char*, juce::var>> fields)
{
    auto* obj = new juce::DynamicObject();
    for (const auto& f : fields)
    {
        obj->setProperty(juce::Identifier{f.first}, f.second);
    }
    return juce::var(obj);
}

struct ClientNetSystem
{
    ClientNetSystem()
    {
        require(ix::initNetSystem(), "client network system should initialise");
    }
    ~ClientNetSystem()
    {
        ix::uninitNetSystem();
    }
};

void testBridgeSocketReadSurvivesConcurrentWritePoll()
{
    const ClientNetSystem clientNetSystem;
    juce::StreamingSocket listener;
    require(listener.createListener(0, "127.0.0.1"), "should create a loopback listener");
    juce::StreamingSocket client;
    require(client.connect("127.0.0.1", listener.getBoundPort(), 1000), "client should connect");
    const auto accepted = ::accept(static_cast<ix::socket_t>(listener.getRawSocketHandle()), nullptr, nullptr);
    require(accepted != INVALID_SOCKET, "listener should accept the client");
    ix::Socket server(static_cast<int>(accepted));
    std::string error;
    require(server.init(error), "server socket should initialise");

    std::promise<void> started;
    auto ready = started.get_future();
    auto reader = std::async(std::launch::async,
                             [&]
                             {
                                 started.set_value();
                                 return server.isReadyToRead(1500);
                             });
    ready.wait();
    // Let the reader register its Windows event before the competing write poll.
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    const auto writable = server.isReadyToWrite(100);
    const auto sent = client.write("x", 1);
    const auto readable = reader.get();
    require(writable == ix::PollResultType::ReadyForWrite, "write poll should detect a writable socket");
    require(sent == 1, "client should send one byte");
    require(readable == ix::PollResultType::ReadyForRead,
            "write polling must not disable the pending read notification");
    char received{};
    require(server.recv(&received, 1) == 1 && received == 'x', "server should receive the pending byte");
}

void testBridgeReconnectAndShutdown()
{
    // Keep the client network system alive across server stop/start on Windows.
    const ClientNetSystem clientNetSystem;

    int port = 0;
    {
        juce::StreamingSocket reservation;
        require(reservation.createListener(0, "127.0.0.1"), "should reserve an available loopback port");
        port = reservation.getBoundPort();
    }

    silverdaw::BridgeServer server("bridge-lifecycle-test",
                                   [](silverdaw::BridgeServer&, const juce::String&, const juce::var&) {});
    require(server.start(port), "bridge should listen on the reserved port");

    std::atomic<int> readyCount{0};
    ix::WebSocket client;
    client.setUrl("ws://127.0.0.1:" + std::to_string(port));
    client.setMinWaitBetweenReconnectionRetries(10);
    client.setMaxWaitBetweenReconnectionRetries(100);
    client.setOnMessageCallback(
        [&](const ix::WebSocketMessagePtr& message)
        {
            if (message->type == ix::WebSocketMessageType::Open)
            {
                client.send(R"({"type":"AUTH","payload":{"token":"bridge-lifecycle-test"}})");
            }
            else if (message->type == ix::WebSocketMessageType::Message)
            {
                const auto envelope = juce::JSON::parse(juce::String(message->str));
                if (envelope.getProperty("type", {}).toString() == "READY")
                    readyCount.fetch_add(1, std::memory_order_relaxed);
            }
        });
    const auto waitForReady = [&](int expected)
    {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(5);
        while (readyCount.load(std::memory_order_relaxed) < expected && std::chrono::steady_clock::now() < deadline)
            std::this_thread::sleep_for(std::chrono::milliseconds(5));
        return readyCount.load(std::memory_order_relaxed) == expected;
    };

    client.start();
    require(waitForReady(1), "connected client should authenticate and receive READY");
    for (int reconnect = 0; reconnect < 3; ++reconnect)
    {
        server.stop();
        require(server.start(port), "bridge should restart on the same loopback port");
        require(waitForReady(reconnect + 2), "reconnected client must authenticate again and receive READY");
    }

    const auto stopStarted = std::chrono::steady_clock::now();
    server.stop();
    client.stop();
    require(std::chrono::steady_clock::now() - stopStarted < std::chrono::seconds(5),
            "stopping a live server and reconnecting client must not hang");
}

void testBridgeAuthTokenValidation()
{
    using silverdaw::bridge_auth::isTokenValid;

    require(!isTokenValid({}, juce::var()), "missing server and client tokens must not authenticate");
    require(!isTokenValid("   ", objectWithToken("   ")), "a blank server token must not authenticate");
    require(!isTokenValid("123", makeBridgePayload({{"token", 123}})), "AUTH must not coerce numeric tokens");
    require(isTokenValid("abc123", objectWithToken("abc123")), "matching token should pass");
    require(!isTokenValid("abc123", objectWithToken("abc124")), "same-length mismatch should fail");
    require(!isTokenValid("abc123", objectWithToken("abc1234")), "length mismatch should fail");

    auto* missingToken = new juce::DynamicObject();
    missingToken->setProperty("other", "abc123");
    require(!isTokenValid("abc123", juce::var(missingToken)), "missing token should fail");
    require(!isTokenValid("abc123", juce::var()), "non-object payload should fail");
}

void testBridgeRequiresTokenToListen()
{
    silverdaw::BridgeServer server({}, nullptr);
    require(!server.start(0), "an unconfigured bridge must refuse to listen");
}

void testLibraryAddOptionalKey()
{
    const auto dir = makeTempDir("stem-library-key");
    const auto path = dir.getChildFile("vocals.wav").getFullPathName();
    auto payload = makeBridgePayload({{"itemId", "vocals"}, {"kind", "stem"}, {"fileName", "vocals.wav"},
                                      {"filePath", path}, {"playbackFilePath", path}, {"durationMs", 1000.0}});
    AudioEngine engine;
    ProjectState state;
    BridgeServer bridge({}, nullptr);
    DecodedCache cache;
    juce::ThreadPool pool(1);
    log::initialise(dir.getFullPathName());
    juce::ScopeGuard closeLog{[] { log::shutdown(); }};
    const auto file = dir.getChildFile("backend.log");

    handleLibraryAdd(payload, engine, state, bridge, pool, cache);
    require(state.getLibraryItemFilePath("vocals") == path, "a stem without a musical key should be added");
    require(!file.loadFileAsString().contains("field 'key'"), "an absent musical key should not warn");

    payload.getDynamicObject()->setProperty("key", 42);
    handleLibraryAdd(payload, engine, state, bridge, pool, cache);
    require(file.loadFileAsString().contains("optional field 'key' present but non-string"),
            "a malformed musical key should still warn");
}

void testBridgePayloadHelpersRejectMalformed()
{
    using silverdaw::bridge::tryGetNumber;
    using silverdaw::bridge::tryGetRequiredString;
    using silverdaw::bridge::tryGetString;

    // Valid string.
    {
        const auto v = makeBridgePayload({{"libraryItemId", juce::var("lib-1")}});
        const auto got = tryGetRequiredString(v, "libraryItemId");
        require(got.has_value() && *got == "lib-1", "valid string should be accepted");
    }

    // Missing field — rejected.
    {
        const auto v = makeBridgePayload({});
        require(!tryGetString(v, "libraryItemId").has_value(), "missing string field should reject");
        require(!tryGetRequiredString(v, "libraryItemId").has_value(),
                "missing required-string field should reject");
        require(!tryGetNumber(v, "peaksPerSecond").has_value(), "missing number field should reject");
    }

    // Number passed where a string is expected — rejected (NOT coerced).
    // This is the original F-005 regression: `juce::var::toString()` on
    // an int returns "42", which silently became a bogus library id.
    {
        const auto v = makeBridgePayload({{"libraryItemId", juce::var(42)}});
        require(!tryGetString(v, "libraryItemId").has_value(),
                "numeric value should not be coerced into a string");
        require(!tryGetRequiredString(v, "libraryItemId").has_value(),
                "numeric value should not satisfy required-string");
    }

    // Object passed where a string is expected — rejected (NOT coerced
    // via JUCE's debug-stringification of an object).
    {
        auto* nested = new juce::DynamicObject();
        nested->setProperty(juce::Identifier{"x"}, juce::var(1));
        const auto v = makeBridgePayload({{"libraryItemId", juce::var(nested)}});
        require(!tryGetString(v, "libraryItemId").has_value(),
                "object value should not be coerced into a string");
        require(!tryGetRequiredString(v, "libraryItemId").has_value(),
                "object value should not satisfy required-string");
    }

    // Array passed where a string is expected — rejected.
    {
        juce::Array<juce::var> arr;
        arr.add(juce::var("a"));
        arr.add(juce::var("b"));
        const auto v = makeBridgePayload({{"libraryItemId", juce::var(arr)}});
        require(!tryGetString(v, "libraryItemId").has_value(),
                "array value should not be coerced into a string");
    }

    // `tryGetString` accepts the empty string (caller decides if meaningful);
    // `tryGetRequiredString` rejects it.
    {
        const auto v = makeBridgePayload({{"libraryItemId", juce::var("")}});
        const auto opt = tryGetString(v, "libraryItemId");
        require(opt.has_value() && opt->isEmpty(), "empty string should pass tryGetString");
        require(!tryGetRequiredString(v, "libraryItemId").has_value(),
                "empty string should be rejected by tryGetRequiredString");
    }

    // tryGetNumber accepts int / double / int64 alike.
    {
        const auto v1 = makeBridgePayload({{"peaksPerSecond", juce::var(500)}});
        const auto v2 = makeBridgePayload({{"peaksPerSecond", juce::var(500.0)}});
        const auto v3 = makeBridgePayload({{"peaksPerSecond", juce::var(static_cast<juce::int64>(500))}});
        require(tryGetNumber(v1, "peaksPerSecond").value_or(0.0) == 500.0, "int should be accepted as number");
        require(tryGetNumber(v2, "peaksPerSecond").value_or(0.0) == 500.0, "double should be accepted as number");
        require(tryGetNumber(v3, "peaksPerSecond").value_or(0.0) == 500.0, "int64 should be accepted as number");
    }

    // tryGetNumber rejects strings (no implicit numeric parse).
    {
        const auto v = makeBridgePayload({{"peaksPerSecond", juce::var("500")}});
        require(!tryGetNumber(v, "peaksPerSecond").has_value(),
                "string value should not be coerced into a number");
    }

    // tryGetNumber rejects booleans.
    {
        const auto v = makeBridgePayload({{"peaksPerSecond", juce::var(true)}});
        require(!tryGetNumber(v, "peaksPerSecond").has_value(),
                "boolean value should not be coerced into a number");
    }
}

// The optional readers are silent for absent fields (normal for fields like
// gestureId/clipId that only some envelope types carry) but must still reject —
// never coerce — present-but-wrong-typed values, matching the strict contract.
void testBridgeOptionalReadersRejectWrongType()
{
    using silverdaw::bridge::readOptionalBool;
    using silverdaw::bridge::readOptionalString;

    // Absent optional field — silently empty, not an error.
    {
        const auto v = makeBridgePayload({});
        require(!readOptionalString(v, "gestureId").has_value(),
                "absent optional string should yield nullopt");
        require(!readOptionalBool(v, "gestureEnd").has_value(),
                "absent optional bool should yield nullopt");
    }

    // Present, correctly typed — accepted.
    {
        const auto v = makeBridgePayload({{"gestureId", juce::var("g-1")},
                                          {"gestureEnd", juce::var(true)}});
        const auto s = readOptionalString(v, "gestureId");
        require(s.has_value() && *s == "g-1", "valid optional string should be accepted");
        require(readOptionalBool(v, "gestureEnd").value_or(false), "valid optional bool should be accepted");
    }

    // Present but wrong-typed — rejected (NOT coerced). A numeric clipId must not
    // become the string "5", and a string "true" must not become a boolean.
    {
        const auto v = makeBridgePayload({{"clipId", juce::var(5)},
                                          {"gestureEnd", juce::var("true")}});
        require(!readOptionalString(v, "clipId").has_value(),
                "numeric value should not be coerced into an optional string");
        require(!readOptionalBool(v, "gestureEnd").has_value(),
                "string value should not be coerced into an optional bool");
    }

    // Warp mode is a closed set on the wire ('rhythmic' | 'tonal' | 'complex').
    // An engaged optional holding "" is the dangerous case: ProjectState skips an
    // empty mode but AudioEngine does not, so the engine would rebuild its stretcher
    // against "" and store it, leaving engine and project tree permanently
    // disagreeing — the user sees "tonal" selected but hears rhythmic.
    {
        using silverdaw::bridge::readOptionalWarpMode;

        const auto absent = makeBridgePayload({});
        require(!readOptionalWarpMode(absent, "warpMode").has_value(),
                "absent warp mode should yield nullopt");

        for (const auto* valid : {"rhythmic", "tonal", "complex"})
        {
            const auto v2 = makeBridgePayload({{"warpMode", juce::var(valid)}});
            const auto got = readOptionalWarpMode(v2, "warpMode");
            require(got.has_value() && *got == valid, "a known warp mode should be accepted");
        }

        const auto empty = makeBridgePayload({{"warpMode", juce::var("")}});
        require(!readOptionalWarpMode(empty, "warpMode").has_value(),
                "an empty warp mode must not produce an engaged optional");

        const auto unknown = makeBridgePayload({{"warpMode", juce::var("bogus")}});
        require(!readOptionalWarpMode(unknown, "warpMode").has_value(),
                "an unknown warp mode should be rejected");

        const auto wrongType = makeBridgePayload({{"warpMode", juce::var(7)}});
        require(!readOptionalWarpMode(wrongType, "warpMode").has_value(),
                "a non-string warp mode should be rejected");
    }
}

// MIDI enumeration is host-dependent (a CI box may have zero devices), so the
// contract we can always assert is structural: an object with an `inputs` array
// of device objects. Contents are whatever the machine actually has.
void testMidiDevicesEnvelopeShape()
{
    const auto envelope = silverdaw::buildMidiDevicesListEnvelope();
    require(envelope.isObject(), "MIDI devices envelope should be an object");

    const auto inputs = envelope["inputs"];
    require(inputs.isArray(), "MIDI devices envelope should carry an inputs array");

    for (const auto& entry : *inputs.getArray())
    {
        require(entry.isObject(), "each MIDI input entry should be an object");
        require(entry["name"].isString(), "each MIDI input should have a name");
        require(entry["identifier"].isString(), "each MIDI input should have an identifier");
        require(entry["connected"].isBool(), "each MIDI input should report connection state");
        require(entry["enabled"].isBool(), "each MIDI input should report enabled state");
        require(entry.getDynamicObject()->hasProperty("manufacturer"),
                "each MIDI input should include nullable manufacturer metadata");
        const auto manufacturer = entry["manufacturer"];
        require(manufacturer.isVoid() || manufacturer.isString(),
                "MIDI input manufacturer should be null or a display name");
        require(entry.getDynamicObject()->hasProperty("controllerProfile"),
                "each MIDI input should include nullable controller mapping state");
        const auto controllerProfile = entry["controllerProfile"];
        require(controllerProfile.isVoid() || controllerProfile.isString(),
                "controller profile should be null or a display name");
        require(entry.getDynamicObject()->hasProperty("lastActivityMs"),
                "each MIDI input should include nullable activity state");
        const auto lastActivity = entry["lastActivityMs"];
        require(lastActivity.isVoid() || lastActivity.isDouble(),
                "MIDI input activity should be null or a millisecond timestamp");
    }
}

} // namespace

void addBridgeTests(std::vector<TestCase>& tests)
{
    tests.push_back(
        {"Bridge socket read survives concurrent write poll", testBridgeSocketReadSurvivesConcurrentWritePoll});
    tests.push_back({"Bridge reconnect and shutdown", testBridgeReconnectAndShutdown});
    tests.push_back({"Bridge auth token validation", testBridgeAuthTokenValidation});
    tests.push_back({"Bridge requires token to listen", testBridgeRequiresTokenToListen});
    tests.push_back({"Bridge accepts a stem without a musical key", testLibraryAddOptionalKey});
    tests.push_back({"Bridge payload helpers reject malformed values", testBridgePayloadHelpersRejectMalformed});
    tests.push_back({"Bridge optional readers reject wrong types", testBridgeOptionalReadersRejectWrongType});
    tests.push_back({"Bridge MIDI devices envelope shape", testMidiDevicesEnvelopeShape});
}

} // namespace silverdaw::tests
