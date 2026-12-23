// MP3 export using lamejs (LGPL-3.0, see lamejs-LICENSE.txt).
import { Mp3Encoder } from './lamejs.js';

function toInt16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

// channels: one (mono) or two (stereo) Float32Arrays. Returns a list of byte chunks.
export function encodeMp3(channels, sampleRate, kbps = 192, onProgress = () => {}) {
  const [left, right] = channels.slice(0, 2).map(toInt16);
  const encoder = new Mp3Encoder(right ? 2 : 1, sampleRate, kbps);
  const chunks = [];
  const BLOCK = 1152;
  for (let i = 0; i < left.length; i += BLOCK) {
    const chunk = encoder.encodeBuffer(left.subarray(i, i + BLOCK), right?.subarray(i, i + BLOCK));
    if (chunk.length) chunks.push(new Uint8Array(chunk));
    onProgress(Math.min(1, (i + BLOCK) / left.length));
  }
  const end = encoder.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  return chunks;
}
