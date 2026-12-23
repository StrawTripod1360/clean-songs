// Runs the voice/music split off the main page.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.webgpu.min.mjs';
import { separate, BINS, FRAMES } from './mdx.js';

const MODEL = 'https://huggingface.co/seanghay/uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx';
const status = text => self.postMessage({ type: 'status', text });

async function download() {
  const store = await self.caches?.open('clean-songs').catch(() => null);
  let res = await store?.match(MODEL);
  if (!res) {
    status('Downloading the voice separation model (about 67 MB, first time only)…');
    res = await fetch(MODEL);
    if (!res.ok) throw new Error(`model download failed (${res.status})`);
    await store?.put(MODEL, res.clone()).catch(() => {});
  }
  return new Uint8Array(await res.arrayBuffer());
}

self.onmessage = async ({ data }) => {
  try {
    const bytes = await download();
    const gpu = !data.compat && !!(await navigator.gpu?.requestAdapter().catch(() => null));
    let session;
    try {
      session = await ort.InferenceSession.create(bytes, { executionProviders: [gpu ? 'webgpu' : 'wasm'] });
    } catch (err) {
      if (!gpu) throw err;
      session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    }
    const run = async spec => {
      const input = new ort.Tensor('float32', spec, [1, 4, BINS, FRAMES]);
      const result = await session.run({ [session.inputNames[0]]: input });
      return result[session.outputNames[0]].data;
    };
    status('Separating the voice from the music: 0%');
    const music = await separate(data.mix, run, p => status(`Separating the voice from the music: ${Math.round(p * 100)}%`));
    self.postMessage({ type: 'done', music }, music.map(c => c.buffer));
  } catch (err) {
    self.postMessage({ type: 'error', text: err.message || String(err) });
  }
};
