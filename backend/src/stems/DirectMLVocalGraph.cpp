#include "DirectMLVocalGraph.h"

#include "Log.h"
#include "StemGpuFallback.h"

#include <onnxruntime_session_options_config_keys.h>
#include <protozero/pbf_reader.hpp>
#include <protozero/pbf_writer.hpp>
#include <windows.h>
// bcrypt.h needs the Windows SDK types above.
#include <bcrypt.h>

#pragma comment(lib, "bcrypt.lib")

namespace silverdaw::stems
{
namespace
{
// Only this exact export from melBandRoformerModel.ts has been verified for opset 21.
constexpr int graphBytes = 5'308'300;
constexpr auto graphSha256 = "dde2bfe8f85d2c12efa24ce4d45cc13e8709b8a72e277a93f130d496d948e918";

using Reader = protozero::pbf_reader;
using Writer = protozero::pbf_writer;

// Field numbers from onnx.proto. Preserve all unrelated fields verbatim,
// including the Microsoft domain, tensor metadata and external weight offsets.
enum ModelField
{
    graph = 7,
    opsetImport = 8
};
enum GraphField
{
    node = 1,
    initializer = 5
};
enum NodeField
{
    input = 1,
    output = 2,
    nodeName = 3,
    opType = 4
};
enum TensorField
{
    dims = 1,
    dataType = 2,
    floatData = 4,
    int64Data = 7,
    tensorName = 8
};
enum OpsetField
{
    domain = 1,
    version = 2
};

void addNormalisation(Writer& target, Reader source)
{
    std::vector<std::string> inputs;
    std::string result;
    while (source.next())
    {
        if (source.tag() == input)
            inputs.push_back(source.get_string());
        else if (source.tag() == output)
            result = source.get_string();
        else
            source.skip();
    }
    const auto add = [&](const char* op, const std::string& out, const std::string& x, const std::string& y = {})
    {
        Writer operation(target, node);
        operation.add_string(input, x);
        if (!y.empty())
            operation.add_string(input, y);
        operation.add_string(output, out);
        operation.add_string(nodeName, "sd_" + out);
        operation.add_string(opType, op);
    };
    // Preserve the surrounding FP32 casts and the learned scale.
    const auto& x = inputs.at(0);
    add("Mul", result + "_square", x, x);
    add("ReduceMean", result + "_mean", result + "_square", "sd_axis");
    add("Add", result + "_offset", result + "_mean", "sd_epsilon");
    add("Sqrt", result + "_rms", result + "_offset");
    add("Div", result + "_unit", x, result + "_rms");
    add("Mul", result, result + "_unit", inputs.at(1));
}

void lowerGraph(Writer& model, Reader source)
{
    Writer target(model, graph);
    while (source.next())
    {
        // All GraphProto fields in this export are strings or messages.
        const auto tag = source.tag();
        const auto bytes = source.get_view();
        if (tag != node)
        {
            target.add_bytes(tag, bytes);
            continue;
        }
        Reader op(bytes);
        if (op.next(opType) && op.get_string() == "RMSNormalization")
            addNormalisation(target, Reader(bytes));
        else
            target.add_message(node, bytes);
    }
    {
        Writer axis(target, initializer);
        axis.add_string(tensorName, "sd_axis");
        axis.add_int32(dataType, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64);
        axis.add_int64(dims, 1);
        axis.add_int64(int64Data, -1);
    }
    {
        Writer epsilon(target, initializer);
        epsilon.add_string(tensorName, "sd_epsilon");
        epsilon.add_int32(dataType, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT);
        epsilon.add_float(floatData, 1.0e-12f);
    }
}
} // namespace

std::string detail::lowerVocalGraphToOpset21(std::string_view model)
{
    Reader source(model.data(), model.size());
    std::string bytes;
    bytes.reserve(model.size());
    Writer target(bytes);
    while (source)
    {
        const auto field = source.data();
        source.next();
        if (source.tag() == graph)
        {
            lowerGraph(target, source.get_message());
            continue;
        }
        if (source.tag() == opsetImport)
        {
            auto opset = source.get_message();
            if (!opset.next(domain) || opset.get_string().empty())
            {
                Writer standard(target, opsetImport);
                standard.add_int64(version, 21);
                continue;
            }
        }
        else
            source.skip();
        bytes.append(field.data(), field.size() - source.data().size());
    }
    return bytes;
}

std::unique_ptr<Ort::Session> tryDirectMLVocalSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                      const juce::File& file)
{
    juce::FileInputStream stream(file);
    if (!stream.openedOk() || stream.getTotalLength() != graphBytes)
    {
        log::warn("stems", "Cannot verify the vocal graph size; using the original graph.");
        return {};
    }
    std::string source(graphBytes, '\0');
    std::array<UCHAR, 32> digest{};
    if (stream.read(source.data(), graphBytes) != graphBytes ||
        BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, reinterpret_cast<PUCHAR>(source.data()), graphBytes,
                   digest.data(), static_cast<ULONG>(digest.size())) != 0 ||
        juce::String::toHexString(digest.data(), static_cast<int>(digest.size()), 0) != graphSha256)
    {
        log::warn("stems", "Vocal graph not recognised; using the original graph.");
        return {};
    }

    const auto model = detail::lowerVocalGraphToOpset21(source);
    try
    {
        auto local = options.Clone();
        local.AddConfigEntry(kOrtSessionOptionsModelExternalInitializersFileFolderPath,
                             file.getParentDirectory().getFullPathName().toRawUTF8());
        auto session = std::make_unique<Ort::Session>(env, model.data(), model.size(), local);
        log::info("stems", "DirectML vocal graph loaded: opset=21");
        return session;
    }
    catch (const Ort::Exception& error)
    {
        // Device loss and memory pressure belong to the normal chunk retry path.
        if (classifyStemGpuFault(error.what()) != StemGpuFault::Other)
            throw;
        log::warn("stems",
                  "DirectML rejected the opset-21 vocal graph; loading the original: " + juce::String(error.what()));
        return {};
    }
}
} // namespace silverdaw::stems
