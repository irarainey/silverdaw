#include "GpuRoformerGraph.h"

#include "GpuGraphCache.h"
#include "Log.h"
#include "StemGpuFallback.h"
#include "StemRunCancellation.h"
#include "StemStepTimer.h"

#include <algorithm>
#include <array>
#include <onnxruntime_session_options_config_keys.h>
#include <protozero/pbf_reader.hpp>
#include <protozero/pbf_writer.hpp>
#include <stdexcept>
#include <unordered_map>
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
constexpr Export originalRhythm{"rhythm", 269'457'840,
                                "4bac38e42c085b5d69964e2b7ff161318a1315122c10b025c718b20e94d85d6b"};
constexpr Export compactRhythm{"rhythm", compactRhythmBytes,
                               "3520c3ed27174bfdc63f527cb15d0a9cd9b881a1ed38bbaddc2620ddfa24f98d"};

const Export& graphExport(RoformerPack pack, const juce::File& file)
{
    if (pack == RoformerPack::Vocals) return vocalExport;
    return file.getSize() == compactRhythm.bytes ? compactRhythm : originalRhythm;
}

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

void addKeyTranspose(Writer& target, const std::string& key, const std::string& result)
{
    Writer transpose(target, node);
    transpose.add_string(opType, "Transpose");
    transpose.add_string(input, key);
    transpose.add_string(output, result);
    Writer attr(transpose, attribute);
    attr.add_string(attributeName, "perm");
    for (const int axis : {0, 1, 3, 2}) attr.add_int64(integerValues, axis);
    attr.add_int32(attributeType, 7); // AttributeProto::INTS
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
    addKeyTranspose(target, k, result + "_kt");
    addNode(target, "MatMul", result + "_scores", {q, result + "_kt"});
    addNode(target, "Mul", result + "_scaled", {result + "_scores", "sd_scale"});
    addNode(target, "Softmax", result + "_weights", {result + "_scaled"});
    addNode(target, "MatMul", result, {result + "_weights", v});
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

void addRhythmClip(Writer& target, Reader op)
{
    addNode(target, "Clip", nodeOutput(op), {nodeInputs(op).at(0), "sd_min_norm"});
}

// In both pinned rhythm exports every three-way Concat wraps a 64-wide
// rotary embedding in [0:0] and [64:] slices. HIP rejects the latter even
// when unused, so drop both slices and their private index constants.
std::unordered_set<std::string> hipEmptySlices(Reader source, const StemCancelFn& shouldCancel)
{
    std::unordered_map<std::string, std::vector<std::string>> slices;
    std::unordered_set<std::string> unused;
    while (source.next(node))
    {
        throwIfStemCancelled(shouldCancel);
        const auto bytes = source.get_view();
        Reader op(bytes);
        if (!op.next(opType)) continue;
        const auto type = op.get_string();
        if (type == "Slice")
            slices.emplace(nodeOutput(Reader(bytes)), nodeInputs(Reader(bytes)));
        else if (type == "Concat")
        {
            const auto inputs = nodeInputs(Reader(bytes));
            if (inputs.size() != 3) continue;
            for (const auto index : {0, 2})
            {
                const auto& slice = slices.at(inputs[index]);
                unused.insert(inputs[index]);
                unused.insert(slice.begin() + 1, slice.end());
            }
        }
    }
    return unused;
}

void addHipRhythmNode(Writer& target, protozero::data_view bytes, const std::string& type,
                      const std::unordered_set<std::string>& unused)
{
    if ((type == "Slice" || type == "Constant") && unused.count(nodeOutput(Reader(bytes)))) return;
    if (type == "Concat")
    {
        const auto inputs = nodeInputs(Reader(bytes));
        if (inputs.size() == 3)
        {
            addNode(target, "Identity", nodeOutput(Reader(bytes)), {inputs[1]});
            return;
        }
    }
    if (type == "Einsum")
    {
        Reader op(bytes);
        if (!op.next(attribute)) throw std::logic_error("Missing rhythm Einsum equation");
        auto attr = op.get_message();
        if (!attr.next(stringValue)) throw std::logic_error("Missing rhythm Einsum equation");
        const auto equation = attr.get_string();
        const auto inputs = nodeInputs(Reader(bytes));
        const auto result = nodeOutput(Reader(bytes));
        if (equation == "b h i d, b h j d -> b h i j")
        {
            addKeyTranspose(target, inputs.at(1), result + "_kt");
            addNode(target, "MatMul", result, {inputs.at(0), result + "_kt"});
            return;
        }
        if (equation == "b h i j, b h j d -> b h i d")
        {
            addNode(target, "MatMul", result, {inputs.at(0), inputs.at(1)});
            return;
        }
    }
    target.add_message(node, bytes);
}

void optimiseGraph(Writer& model, Reader source, RoformerPack pack, RoformerGpu gpu,
                   const StemCancelFn& shouldCancel)
{
    Writer target(model, graph);
    const bool hip = gpu == RoformerGpu::Hip;
    const auto unused = hip ? hipEmptySlices(source, shouldCancel) : std::unordered_set<std::string>{};
    const bool standardOps = gpu == RoformerGpu::OpenVINO || gpu == RoformerGpu::TensorRT;
    // The pinned vocal export alternates temporal and frequency attention.
    int vocalAttentionIndex = 0;
    while (source.next())
    {
        throwIfStemCancelled(shouldCancel);
        // All GraphProto fields in these exports are strings or messages.
        const auto tag = source.tag();
        const auto bytes = source.get_view();
        if (standardOps && pack == RoformerPack::Vocals && tag == valueInfo) continue;
        if (tag != node)
        {
            target.add_bytes(tag, bytes);
            continue;
        }
        Reader op(bytes);
        const auto type = op.next(opType) ? op.get_string() : std::string{};
        if (hip)
            addHipRhythmNode(target, bytes, type, unused);
        else if (pack == RoformerPack::Vocals && type == "RMSNormalization")
            addNormalisation(target, Reader(bytes));
        else if (standardOps && pack == RoformerPack::Vocals && type == "Transpose" &&
                 nodeOutput(Reader(bytes)).find("_q_bnhd") != std::string::npos)
            addStandardAttention(target, source, Reader(bytes));
        else if (standardOps && pack == RoformerPack::Vocals && type == "FastGelu")
            addStandardGelu(target, Reader(bytes));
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
    if (size == originalRhythm.bytes || size == compactRhythm.bytes) return RoformerPack::Rhythm;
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
        case RoformerGpu::Hip: return "AMD HIP";
        case RoformerGpu::OpenVINO: return "OpenVINO";
        case RoformerGpu::TensorRT: return "TensorRT RTX";
    }
    throw std::logic_error("Unknown RoFormer GPU provider");
}

juce::String hashModelStream(juce::FileInputStream& stream, std::string& source, const StemCancelFn& shouldCancel)
{
    BCRYPT_HASH_HANDLE hash = nullptr;
    if (BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &hash, nullptr, 0, nullptr, 0, 0) != 0) return {};
    const juce::ScopeGuard release{[&] { BCryptDestroyHash(hash); }};
    constexpr int blockBytes = 4 * 1024 * 1024;
    const auto length = stream.getTotalLength();
    if (!stream.openedOk() || length <= 0) return {};
    source.reserve(static_cast<size_t>(length));
    for (juce::int64 offset = 0; offset < length; offset += blockBytes)
    {
        throwIfStemCancelled(shouldCancel);
        const auto count = static_cast<int>(std::min<juce::int64>(blockBytes, length - offset));
        source.resize(static_cast<size_t>(offset + count));
        auto* block = source.data() + offset;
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
    if (stream.getTotalLength() != spec.bytes || hashModelStream(stream, source, shouldCancel) != spec.sha256)
        return {};
    return source;
}
} // namespace

std::string prepareGpuGraph(const juce::File& file, RoformerPack pack, RoformerGpu gpu,
                            const StemCancelFn& shouldCancel, const juce::String& jobId)
{
    const auto& spec = graphExport(pack, file);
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
    const auto& spec = graphExport(pack, file);
    const bool directML = gpu == RoformerGpu::DirectML;
    const auto label = juce::String(graphProviderName(gpu)) + " " + spec.name + " graph";
    const auto model = cache ? cache->get(file, pack, gpu, shouldCancel, jobId)
                             : std::make_shared<const std::string>(prepareGpuGraph(file, pack, gpu, shouldCancel, jobId));
    throwIfStemCancelled(shouldCancel);
    if (model->empty())
    {
        if (!directML)
            throw Ort::Exception("Could not verify the Windows ML RoFormer graph", ORT_EP_FAIL);
        log::warn("stems", label + " could not be verified; using the original graph.");
        return {};
    }

    try
    {
        auto local = options.Clone();
        // Keep ORT from fusing the standard operations back into vendor extensions.
        if (gpu == RoformerGpu::TensorRT)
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
        if (!directML)
            throw Ort::Exception(error.what(), ORT_EP_FAIL);
        if (classifyStemGpuFault(error.what()) != StemGpuFault::Other)
            throw;
        log::warn("stems", label + " conversion rejected; loading the original: " + juce::String(error.what()));
        return {};
    }
}
} // namespace silverdaw::stems
