#include "GpuRoformerGraph.h"

#include "BsRoformerSpectral.h"
#include "GpuGraphCache.h"
#include "Log.h"
#include "StemGpuFallback.h"
#include "StemRunCancellation.h"
#include "StemStepTimer.h"

#include <algorithm>
#include <onnxruntime_session_options_config_keys.h>
#include <protozero/pbf_reader.hpp>
#include <protozero/pbf_writer.hpp>
#include <stdexcept>
#include <unordered_set>
#include <windows.h>
// bcrypt.h needs the Windows SDK types above.
#include <bcrypt.h>

#pragma comment(lib, "bcrypt.lib")

namespace silverdaw::stems
{
namespace
{
// The transforms depend on the exact graphs in melBandRoformerModel.ts and bsRoformerRhythmModel.ts.
struct Export
{
    const char* name;
    int bytes;
    const char* sha256;
};
constexpr Export vocalExport{"vocal", 5'308'300, "dde2bfe8f85d2c12efa24ce4d45cc13e8709b8a72e277a93f130d496d948e918"};
constexpr Export rhythmExport{"rhythm", 269'457'840,
                              "4bac38e42c085b5d69964e2b7ff161318a1315122c10b025c718b20e94d85d6b"};
constexpr int attentionGroups = 4;
constexpr float minNormalFp16 = 0x1p-14f;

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
    initializer = 5,
    graphOutput = 12,
    valueInfo = 13
};
enum NodeField
{
    input = 1,
    output = 2,
    nodeName = 3,
    opType = 4,
    attribute = 5
};
enum AttributeField
{
    attributeName = 1,
    integerValue = 3,
    stringValue = 4,
    integerValues = 8,
    attributeType = 20
};
enum TensorField
{
    dims = 1,
    dataType = 2,
    floatData = 4,
    int32Data = 5,
    int64Data = 7,
    tensorName = 8
};
enum OpsetField
{
    domain = 1,
    version = 2
};

void addIntegerAttribute(Writer& operation, const char* name, int value)
{
    Writer attr(operation, attribute);
    attr.add_string(attributeName, name);
    attr.add_int64(integerValue, value);
    attr.add_int32(attributeType, 2); // AttributeProto::INT
}

void addNode(Writer& target, const char* type, const std::string& result,
             std::initializer_list<std::string> inputs, const char* attr = nullptr, int value = 0)
{
    Writer operation(target, node);
    for (const auto& name : inputs) operation.add_string(input, name);
    operation.add_string(output, result);
    operation.add_string(nodeName, "sd_" + result);
    operation.add_string(opType, type);
    if (attr) addIntegerAttribute(operation, attr, value);
}

void addIntVector(Writer& target, const char* name, std::initializer_list<int64_t> values)
{
    Writer tensor(target, initializer);
    tensor.add_string(tensorName, name);
    tensor.add_int32(dataType, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64);
    tensor.add_int64(dims, static_cast<int64_t>(values.size()));
    for (const auto value : values) tensor.add_int64(int64Data, value);
}

void addFloat(Writer& target, const char* name, float value)
{
    Writer scalar(target, initializer);
    scalar.add_string(tensorName, name);
    scalar.add_int32(dataType, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT);
    scalar.add_float(floatData, value);
}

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
    // Preserve the surrounding FP32 casts and the learned scale.
    const auto& x = inputs.at(0);
    addNode(target, "Mul", result + "_square", {x, x});
    addNode(target, "ReduceMean", result + "_mean", {result + "_square", "sd_axis"});
    addNode(target, "Add", result + "_offset", {result + "_mean", "sd_epsilon"});
    addNode(target, "Sqrt", result + "_rms", {result + "_offset"});
    addNode(target, "Div", result + "_unit", {x, result + "_rms"});
    addNode(target, "Mul", result, {result + "_unit", inputs.at(1)});
}

std::string groupName(const std::string& tensor, int group)
{
    return tensor + "_sd_group_" + std::to_string(group);
}

void copyGroupedNode(Writer& target, Reader op, const std::vector<std::string>& tensors, int group)
{
    Writer copy(target, node);
    while (op.next())
    {
        const auto tag = op.tag();
        if (tag == input || tag == output || tag == nodeName)
        {
            const auto name = op.get_string();
            // Only the scalar attention scale is shared across groups.
            const bool shared = tag == input && std::find(tensors.begin(), tensors.end(), name) == tensors.end();
            copy.add_string(tag, shared ? name : groupName(name, group));
        }
        else
            copy.add_bytes(tag, op.get_view());
    }
}

std::vector<std::string> nodeInputs(Reader op)
{
    std::vector<std::string> inputs;
    while (op.next(input))
        inputs.push_back(op.get_string());
    return inputs;
}

// Temporal attention forms large square score matrices. Partition independent
// bands (vocals) or heads (rhythm), never the time axis used by softmax.
void addGroupedAttention(Writer& target, Reader& source, protozero::data_view first, RoformerPack pack)
{
    const bool vocals = pack == RoformerPack::Vocals;
    const int axis = vocals ? 0 : 1;
    std::vector<protozero::data_view> block{first};
    if (!vocals)
    {
        // The verified rhythm graph uses Einsum -> Mul -> Softmax -> Einsum.
        for (int i = 0; i < 3; ++i)
        {
            if (!source.next(node))
                throw std::logic_error("Incomplete rhythm attention block");
            block.push_back(source.get_view());
        }
    }

    // Q and K enter the first operation. V enters the last (the same op for vocals).
    auto tensors = nodeInputs(Reader(first));
    if (!vocals)
        tensors.push_back(nodeInputs(Reader(block.back())).at(1));
    for (const auto& tensor : tensors)
    {
        Writer split(target, node);
        split.add_string(opType, "Split");
        split.add_string(input, tensor);
        for (int i = 0; i < attentionGroups; ++i)
            split.add_string(output, groupName(tensor, i));
        addIntegerAttribute(split, "axis", axis);
        if (vocals)
            addIntegerAttribute(split, "num_outputs", attentionGroups);
    }
    for (const auto& bytes : block)
    {
        Reader op(bytes);
        if (!op.next(output))
            throw std::logic_error("Missing attention output");
        tensors.push_back(op.get_string());
    }
    for (int i = 0; i < attentionGroups; ++i)
        for (const auto& bytes : block)
            copyGroupedNode(target, Reader(bytes), tensors, i);

    Writer join(target, node);
    join.add_string(opType, "Concat");
    for (int i = 0; i < attentionGroups; ++i)
        join.add_string(input, groupName(tensors.back(), i));
    join.add_string(output, tensors.back());
    addIntegerAttribute(join, "axis", axis);
}

std::string nodeOutput(Reader op)
{
    if (!op.next(output)) throw std::logic_error("Missing RoFormer node output");
    return op.get_string();
}

Reader nextNode(Reader& source, const char* expected)
{
    if (!source.next(node)) throw std::logic_error("Incomplete vocal graph");
    const auto bytes = source.get_view();
    Reader op(bytes);
    if (!op.next(opType) || op.get_string() != expected)
        throw std::logic_error("Unexpected vocal graph operator");
    return Reader(bytes);
}

// Use [batch, heads, frames, 64] directly instead of flattening for Microsoft attention.
void addStandardAttention(Writer& target, Reader& source, Reader first)
{
    const auto next = [&](const char* expected) { return nextNode(source, expected); };
    const auto q = nodeInputs(first).at(0);
    next("Reshape");
    const auto k = nodeInputs(next("Transpose")).at(0);
    next("Reshape");
    const auto v = nodeInputs(next("Transpose")).at(0);
    next("Reshape");
    next("MultiHeadAttention");
    next("Reshape");
    const auto result = nodeOutput(next("Transpose"));
    {
        Writer transpose(target, node);
        transpose.add_string(opType, "Transpose");
        transpose.add_string(input, k);
        transpose.add_string(output, result + "_kt");
        Writer attr(transpose, attribute);
        attr.add_string(attributeName, "perm");
        for (const int axis : {0, 1, 3, 2}) attr.add_int64(integerValues, axis);
        attr.add_int32(attributeType, 7); // AttributeProto::INTS
    }
    addNode(target, "MatMul", result + "_scores", {q, result + "_kt"});
    addNode(target, "Mul", result + "_scaled", {result + "_scores", "sd_scale"});
    addNode(target, "Softmax", result + "_weights", {result + "_scaled"});
    addNode(target, "MatMul", result, {result + "_weights", v});
}

void addAmdVocalMasks(Writer& target, Reader& source, Reader first)
{
    const auto inputs = nodeInputs(first);
    const auto second = nodeInputs(nextNode(source, "Gather"));
    for (const auto* type : {"Mul", "Mul", "Add", "Cast", "Cast"}) nextNode(source, type);
    const auto result = nodeOutput(nextNode(source, "Div"));

    // In this pinned export the second index is either larger or zero (no overlap).
    // Repeat a lone prediction so no per-bin weights have to broadcast over the output.
    addNode(target, "Max", "sd_second", {inputs.at(1), second.at(1)});
    addNode(target, "Concat", "sd_indices", {inputs.at(1), "sd_second"}, "axis", 0);
    addIntVector(target, "sd_pair_shape", {2, -1});
    addNode(target, "Reshape", "sd_pairs", {"sd_indices", "sd_pair_shape"});
    addNode(target, "Gather", "sd_predictions", {inputs.at(0), "sd_pairs"}, "axis", 1);
    addNode(target, "Cast", "sd_predictions_fp32", {"sd_predictions"}, "to", ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT);
    addIntVector(target, "sd_pair_axis", {1});
    addNode(target, "ReduceMean", result, {"sd_predictions_fp32", "sd_pair_axis"}, "keepdims", 0);
    // The original FP16 rounding and final FP32 output casts follow the replaced division.
}

bool isMaskWeight(Reader tensor)
{
    if (!tensor.next(tensorName)) return false;
    const auto name = tensor.get_string();
    return name == "valid0" || name == "valid1" || name == "denom";
}

void addStandardGelu(Writer& target, Reader op)
{
    Writer gelu(target, node);
    gelu.add_string(opType, "Gelu");
    gelu.add_string(input, nodeInputs(op).at(0));
    gelu.add_string(output, nodeOutput(op));
    Writer attr(gelu, attribute);
    attr.add_string(attributeName, "approximate");
    attr.add_string(stringValue, "tanh");
    attr.add_int32(attributeType, 3); // AttributeProto::STRING
}

void addSelectedRhythmOutputs(Writer& target)
{
    using Spec = BsRoformerSpectral;
    // Keep one preloadable graph and fetch the selected real/imaginary pairs in stem order.
    constexpr std::array stems{"sd_drums_", "sd_bass_"};
    constexpr std::array parts{"real", "imag"};
    for (const auto* part : parts)
    {
        Writer split(target, node);
        split.add_string(opType, "Split");
        split.add_string(input, std::string("out_spec_") + part);
        for (const auto* stem : stems)
            split.add_string(output, std::string(stem) + part);
        addIntegerAttribute(split, "axis", 1);
    }
    for (const auto* stem : stems)
    {
        for (const auto* part : parts)
        {
            Writer info(target, graphOutput);
            info.add_string(1, std::string(stem) + part);
            Writer type(info, 2);
            Writer tensor(type, 1);
            tensor.add_int32(1, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT);
            Writer shape(tensor, 2);
            for (const auto size : {1, 1, Spec::kChannels, Spec::kBins, Spec::kFrames})
            {
                Writer dimension(shape, 1);
                dimension.add_int64(1, size);
            }
        }
    }
}

void addRhythmClip(Writer& target, Reader op)
{
    addNode(target, "Clip", nodeOutput(op), {nodeInputs(op).at(0), "sd_min_norm"});
}

void writeSelectedRhythm(Writer& target, Reader source, bool protectNorm, const StemCancelFn& shouldCancel)
{
    using Spec = BsRoformerSpectral;
    constexpr auto masks = "/Concat_17_output_0";
    constexpr int64_t stereoBins = static_cast<int64_t>(Spec::kChannels) * Spec::kBins;
    constexpr int keptStems = 2;
    std::array<std::string, keptStems> maskInputs;
    std::vector<protozero::data_view> nodes;
    auto scan = source;
    while (scan.next(node))
        nodes.push_back(scan.get_view());

    // Walk backwards from the two spectra, stopping at the first two mask heads.
    std::unordered_set<std::string> needed{"out_spec_real", "out_spec_imag"};
    for (auto it = nodes.rbegin(); it != nodes.rend(); ++it)
    {
        throwIfStemCancelled(shouldCancel);
        Reader op(*it);
        bool live = false;
        while (op.next(output))
            if (needed.count(op.get_string()))
                live = true;
        if (!live)
        {
            *it = {};
            continue;
        }
        const auto inputs = nodeInputs(Reader(*it));
        if (nodeOutput(Reader(*it)) == masks)
        {
            maskInputs = {inputs.at(Spec::kDrumsIndex), inputs.at(Spec::kBassIndex)};
            needed.insert(maskInputs.begin(), maskInputs.end());
        }
        else
            needed.insert(inputs.begin(), inputs.end());
    }
    for (const auto& bytes : nodes)
    {
        if (bytes.empty())
            continue;
        const auto name = nodeOutput(Reader(bytes));
        Reader op(bytes);
        if (protectNorm && op.next(opType) && op.get_string() == "Clip")
            addRhythmClip(target, Reader(bytes));
        else if (name == masks)
            addNode(target, "Concat", name, {maskInputs[0], maskInputs[1]}, "axis", 1);
        else if (name == "/Constant_106_output_0")
            addIntVector(target, name.c_str(), {1, keptStems, Spec::kFrames, stereoBins, 2});
        else if (name == "/Constant_108_output_0" || name == "/Constant_109_output_0")
            addIntVector(target, name.c_str(), {1, keptStems, Spec::kBins, Spec::kChannels, Spec::kFrames});
        else
            target.add_message(node, bytes);
    }
    while (source.next())
    {
        throwIfStemCancelled(shouldCancel);
        const auto tag = source.tag();
        const auto bytes = source.get_view();
        if (tag == node || tag == graphOutput)
            continue;
        if (tag == initializer)
        {
            Reader tensor(bytes);
            if (tensor.next(tensorName) && !needed.count(tensor.get_string()))
                continue;
        }
        target.add_bytes(tag, bytes);
    }

    if (protectNorm) addFloat(target, "sd_min_norm", minNormalFp16);
    addSelectedRhythmOutputs(target);
}

void optimiseGraph(Writer& model, Reader source, RoformerPack pack, RoformerGpu gpu,
                   const StemCancelFn& shouldCancel)
{
    Writer target(model, graph);
    if (pack == RoformerPack::Rhythm && (gpu == RoformerGpu::WebGpu || gpu == RoformerGpu::AMD))
    {
        writeSelectedRhythm(target, source, gpu == RoformerGpu::AMD, shouldCancel);
        return;
    }
    const bool standardOps = gpu != RoformerGpu::DirectML;
    const bool amdVocals = gpu == RoformerGpu::AMD && pack == RoformerPack::Vocals;
    // The pinned vocal export alternates temporal and frequency attention.
    int vocalAttentionIndex = 0;
    while (source.next())
    {
        throwIfStemCancelled(shouldCancel);
        // All GraphProto fields in these exports are strings or messages.
        const auto tag = source.tag();
        const auto bytes = source.get_view();
        if (standardOps && pack == RoformerPack::Vocals && tag == valueInfo) continue;
        if (amdVocals && tag == initializer && isMaskWeight(Reader(bytes))) continue;
        if (tag != node)
        {
            target.add_bytes(tag, bytes);
            continue;
        }
        Reader op(bytes);
        const auto type = op.next(opType) ? op.get_string() : std::string{};
        if (pack == RoformerPack::Vocals && type == "RMSNormalization")
            addNormalisation(target, Reader(bytes));
        else if (standardOps && pack == RoformerPack::Vocals && type == "Transpose" &&
                 nodeOutput(Reader(bytes)).find("_q_bnhd") != std::string::npos)
            addStandardAttention(target, source, Reader(bytes));
        else if (standardOps && pack == RoformerPack::Vocals && type == "FastGelu")
            addStandardGelu(target, Reader(bytes));
        else if (amdVocals && type == "Gather" && nodeOutput(Reader(bytes)) == "index_select")
            addAmdVocalMasks(target, source, Reader(bytes));
        else if (standardOps && pack == RoformerPack::Rhythm && type == "Clip")
            addRhythmClip(target, Reader(bytes));
        else if (!standardOps && pack == RoformerPack::Vocals && type == "MultiHeadAttention" && vocalAttentionIndex++ % 2 == 0)
            addGroupedAttention(target, source, bytes, pack);
        else if (!standardOps && pack == RoformerPack::Rhythm && type == "Einsum")
        {
            Reader named(bytes);
            if (named.next(nodeName) && named.get_string().find(".0/layers.0.0/attend/Einsum") != std::string::npos)
                addGroupedAttention(target, source, bytes, pack);
            else
                target.add_message(node, bytes);
        }
        else
            target.add_message(node, bytes);
    }
    if (pack != RoformerPack::Vocals)
    {
        // Keep both the L2 denominator and its reciprocal representable in FP16.
        if (standardOps) addFloat(target, "sd_min_norm", minNormalFp16);
        return;
    }
    addIntVector(target, "sd_axis", {-1});
    addFloat(target, "sd_epsilon", 1.0e-12f);
    if (standardOps)
    {
        Writer scale(target, initializer);
        scale.add_string(tensorName, "sd_scale");
        scale.add_int32(dataType, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT16);
        scale.add_int32(int32Data, Ort::Float16_t(0.125f).val);
    }
}
} // namespace

std::optional<RoformerPack> roformerPackCandidate(const juce::File& file)
{
    const auto size = file.getSize();
    if (size == vocalExport.bytes) return RoformerPack::Vocals;
    if (size == rhythmExport.bytes) return RoformerPack::Rhythm;
    return std::nullopt;
}

std::string detail::optimiseRoformerGraph(std::string_view model, RoformerPack pack, RoformerGpu gpu,
                                          const StemCancelFn& shouldCancel)
{
    throwIfStemCancelled(shouldCancel);
    Reader source(model.data(), model.size());
    std::string bytes;
    // Leave space for the extra nodes without reallocating the embedded rhythm weights.
    constexpr size_t graphHeadroom = 128ULL * 1024;
    bytes.reserve(model.size() + graphHeadroom);
    Writer target(bytes);
    while (source)
    {
        const auto field = source.data();
        source.next();
        if (source.tag() == graph)
        {
            optimiseGraph(target, source.get_message(), pack, gpu, shouldCancel);
            continue;
        }
        if (pack == RoformerPack::Vocals && source.tag() == opsetImport)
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

namespace
{
const char* graphProviderName(RoformerGpu gpu)
{
    switch (gpu)
    {
        case RoformerGpu::DirectML: return "DirectML";
        case RoformerGpu::OpenVINO: return "OpenVINO";
        case RoformerGpu::AMD: return "AMD";
        case RoformerGpu::AmdLegacyRhythm: return "AMD-legacy";
        case RoformerGpu::TensorRT: return "TensorRT RTX";
        case RoformerGpu::WebGpu:
            return "WebGPU";
        }
    throw std::logic_error("Unknown RoFormer GPU provider");
}

juce::String hashModelStream(juce::FileInputStream& stream, std::string* source, const StemCancelFn& shouldCancel)
{
    BCRYPT_HASH_HANDLE hash = nullptr;
    if (BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &hash, nullptr, 0, nullptr, 0, 0) != 0) return {};
    const juce::ScopeGuard release{[&] { BCryptDestroyHash(hash); }};
    constexpr int blockBytes = 4 * 1024 * 1024;
    const auto length = stream.getTotalLength();
    if (!stream.openedOk() || length <= 0) return {};
    std::string scratch;
    auto& buffer = source ? *source : scratch;
    if (source) buffer.reserve(static_cast<size_t>(length));
    for (juce::int64 offset = 0; offset < length; offset += blockBytes)
    {
        throwIfStemCancelled(shouldCancel);
        const auto count = static_cast<int>(std::min<juce::int64>(blockBytes, length - offset));
        const auto start = source ? static_cast<size_t>(offset) : 0;
        buffer.resize(start + static_cast<size_t>(count));
        auto* block = buffer.data() + start;
        if (stream.read(block, count) != count) return {};
        throwIfStemCancelled(shouldCancel);
        if (BCryptHashData(hash, reinterpret_cast<PUCHAR>(block), static_cast<ULONG>(count), 0) != 0) return {};
    }
    std::array<UCHAR, 32> digest{};
    if (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) != 0) return {};
    return juce::String::toHexString(digest.data(), static_cast<int>(digest.size()), 0);
}

std::string readVerifiedGraph(const juce::File& file, const Export& spec, const StemCancelFn& shouldCancel)
{
    throwIfStemCancelled(shouldCancel);
    juce::FileInputStream stream(file);
    std::string source;
    if (stream.getTotalLength() != spec.bytes || hashModelStream(stream, &source, shouldCancel) != spec.sha256)
        return {};
    return source;
}
} // namespace

juce::String modelFileSha256(const juce::File& file)
{
    juce::FileInputStream stream(file);
    return hashModelStream(stream, nullptr, {});
}

std::string prepareGpuGraph(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                            const StemCancelFn& shouldCancel, const juce::String& jobId)
{
    const auto& spec = pack == RoformerPack::Vocals ? vocalExport : rhythmExport;
    const StemStepTimer timer(jobId, "gpu-graph", "model=" + juce::String(spec.name) +
                              " provider=" + graphProviderName(gpu) + " bytes=" + juce::String(spec.bytes));
    const juce::ScopeGuard finish{[&] { timer.finish(); }};
    const auto source = readVerifiedGraph(file, spec, shouldCancel);
    return source.empty() ? std::string{} : detail::optimiseRoformerGraph(source, pack, gpu, shouldCancel);
}

std::unique_ptr<Ort::Session> tryGpuRoformerSession(Ort::Env& env, const Ort::SessionOptions& options,
                                                   const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                                                   const std::function<bool()>& shouldCancel,
                                                   const juce::String& jobId, GpuGraphCache* cache)
{
    const auto& spec = pack == RoformerPack::Vocals ? vocalExport : rhythmExport;
    const bool directML = gpu == RoformerGpu::DirectML;
    const bool allowOriginal = directML || gpu == RoformerGpu::WebGpu;
    const auto label = juce::String(graphProviderName(gpu)) + " " + spec.name + " graph";
    const auto model = cache ? cache->get(file, pack, gpu, shouldCancel, jobId)
                             : std::make_shared<const std::string>(prepareGpuGraph(file, pack, gpu, shouldCancel, jobId));
    throwIfStemCancelled(shouldCancel);
    if (model->empty())
    {
        if (!allowOriginal)
            throw Ort::Exception("Could not verify the Windows ML RoFormer graph", ORT_EP_FAIL);
        log::warn("stems", label + " could not be verified; using the original graph.");
        return {};
    }

    try
    {
        auto local = options.Clone();
        // Keep ORT from fusing the standard operations back into vendor extensions.
        if (gpu == RoformerGpu::AMD || gpu == RoformerGpu::AmdLegacyRhythm || gpu == RoformerGpu::TensorRT)
            local.SetGraphOptimizationLevel(ORT_DISABLE_ALL);
        if (pack == RoformerPack::Vocals)
            local.AddConfigEntry(kOrtSessionOptionsModelExternalInitializersFileFolderPath,
                                 file.getParentDirectory().getFullPathName().toRawUTF8());
        const StemStepTimer timer(jobId, "gpu-session", "model=" + juce::String(spec.name) +
                                  " provider=" + graphProviderName(gpu));
        auto session = loadCancellable(env, local, shouldCancel, model->data(), model->size());
        timer.finish();
        log::info("stems", label + " loaded: opset=" + (pack == RoformerPack::Vocals ? "21" : "17") +
                               (directML ? " attentionGroups=" + juce::String(attentionGroups) : juce::String{}));
        return session;
    }
    catch (const Ort::Exception& error)
    {
        // Device loss and memory pressure belong to the normal chunk retry path.
        if (!allowOriginal)
            throw Ort::Exception(error.what(), ORT_EP_FAIL);
        if (classifyStemGpuFault(error.what()) != StemGpuFault::Other)
            throw;
        log::warn("stems", label + " conversion rejected; loading the original: " + juce::String(error.what()));
        return {};
    }
}
} // namespace silverdaw::stems
