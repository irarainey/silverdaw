#pragma once

#include <juce_core/juce_core.h>
#include <tuple>

namespace silverdaw
{
inline auto stemFileStamp(const juce::File& file)
{
    return std::make_tuple(file.getFileIdentifier(), file.getSize(), file.getLastModificationTime().toMilliseconds());
}

struct StemModelStamp
{
    using Stamp = decltype(stemFileStamp(juce::File{}));
    juce::File file;
    Stamp graph, weights;

    StemModelStamp() = default;
    juce::int64 graphBytes() const { return std::get<1>(graph); }
    StemModelStamp(const juce::File& path, bool external) : file(path), graph(stemFileStamp(path))
    {
        if (external) weights = stemFileStamp(path.getSiblingFile(path.getFileName() + ".data"));
    }

    bool operator==(const StemModelStamp& other) const
    {
        return file == other.file && graph == other.graph && weights == other.weights;
    }
};
} // namespace silverdaw
