import { getArtist, parseFile, selectCover, type IAudioMetadata, type IPicture } from 'music-metadata'
import type { AudioMetadata } from '../shared/types'

// Avoid large cover-art blobs in renderer state.
const MAX_COVER_ART_BYTES = 2 * 1024 * 1024

/** Keep slash-containing names intact in both the Files index and Library. */
export function parseAudioTags(filePath: string, options: { skipCovers: boolean }): Promise<IAudioMetadata> {
  return parseFile(filePath, { duration: true, id3v23Separator: '', ...options })
}

function pickCoverArt(
  pictures: IPicture[] | undefined
): { data: ArrayBuffer; mimeType: string } | undefined {
  const front = selectCover(pictures)
  if (!front?.data.length || front.data.length > MAX_COVER_ART_BYTES) {
    return undefined
  }
  // IPC should receive an owned buffer, not a parser arena view.
  const src = front.data
  const data = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer
  const mimeType = front.format || 'image/jpeg'
  return { data, mimeType }
}

export function normalizeMetadata(meta: IAudioMetadata): AudioMetadata {
  const { common, format } = meta
  const out: AudioMetadata = {}
  const artist = getArtist(common)
  const albumArtist = getArtist({ artist: common.albumArtist, artists: common.albumArtists })
  if (common.title) out.title = common.title
  if (artist) out.artist = artist
  if (albumArtist) out.albumArtist = albumArtist
  if (common.album) out.album = common.album
  if (typeof common.year === 'number') out.year = common.year
  if (common.genres?.length) out.genre = common.genres
  if (typeof common.trackNumber === 'number') out.trackNumber = common.trackNumber
  if (typeof common.trackTotal === 'number') out.trackTotal = common.trackTotal
  if (typeof common.discNumber === 'number') out.discNumber = common.discNumber
  if (typeof common.discTotal === 'number') out.discTotal = common.discTotal
  if (typeof common.bpm === 'number') out.bpm = common.bpm
  if (common.key) out.key = common.key
  if (common.composers?.length) out.composer = common.composers.join(', ')
  if (common.isrcs?.length) out.isrc = common.isrcs.join(', ')
  if (common.labels?.length) out.label = common.labels.join(', ')
  if (common.copyright) out.copyright = common.copyright
  const comment = common.comments?.[0]?.text
  if (comment !== undefined) out.comment = comment
  if (format.codec) out.codec = format.codec
  if (format.container) out.container = format.container
  if (typeof format.bitrate === 'number') out.bitrate = format.bitrate
  if (typeof format.duration === 'number') out.durationMs = format.duration * 1000
  if (typeof format.sampleRate === 'number') out.sampleRate = format.sampleRate
  if (typeof format.numberOfChannels === 'number') out.channelCount = format.numberOfChannels
  if (typeof format.lossless === 'boolean') out.lossless = format.lossless
  if (format.tagTypes && format.tagTypes.length > 0) out.tagTypes = [...format.tagTypes]
  const cover = pickCoverArt(common.picture)
  if (cover) out.coverArt = cover
  return out
}
