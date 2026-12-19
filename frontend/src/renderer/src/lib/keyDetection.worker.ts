import { detectMusicalKey } from './audioDecode'

self.onmessage = ({ data }: MessageEvent<Parameters<typeof detectMusicalKey>>) => {
  self.postMessage(detectMusicalKey(...data))
}
