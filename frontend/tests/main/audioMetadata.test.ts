import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { normalizeMetadata, parseAudioTags } from '@main/audioMetadata'

it('preserves ID3v2.3 credits, numbering and tags in the Library metadata format', async () => {
  const tags = {
    TPE1: 'AC/DC', TPE2: 'Various', TRCK: '2/9', TPOS: '1/3', TCON: 'Dance',
    TCOM: 'Alex', TPUB: 'Label', TSRC: 'USABC2210001', COMM: 'eng\0Notes'
  }
  const frames = Buffer.concat(Object.entries(tags).map(([id, value]) => {
    const header = Buffer.alloc(10)
    header.write(id)
    header.writeUInt32BE(value.length + 1, 4)
    return Buffer.concat([header, Buffer.from(`\0${value}`, 'latin1')])
  }))
  // The ID3 header stores the tag length in seven-bit groups.
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, frames.length >> 7, frames.length & 0x7f])
  const dir = await mkdtemp(join(tmpdir(), 'silverdaw-id3-'))
  try {
    const file = join(dir, 'tagged.mp3')
    await writeFile(file, Buffer.concat([header, frames]))
    const parsed = await parseAudioTags(file, { skipCovers: false })
    expect(normalizeMetadata(parsed)).toMatchObject({
      artist: 'AC/DC', albumArtist: 'Various', trackNumber: 2, trackTotal: 9,
      discNumber: 1, discTotal: 3, genre: ['Dance'], composer: 'Alex',
      label: 'Label', isrc: 'USABC2210001', comment: 'Notes'
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
