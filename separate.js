// Runs the voice/music split off the main page.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.webgpu.min.mjs';
import { separate, BINS, FRAMES } from './mdx.js';
import { downloadReporter } from './progress.js';

const MODEL = 'https://huggingface.co/seanghay/uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx';
const status = text => self.postMessage({ type: 'status', text });

async function download(store) {
  const saved = await store?.match(MODEL);
  if (saved) return new Uint8Array(await saved.arrayBuffer());
  status('Downloading the voice separation model (about 67 MB, first time only)…');
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error(`model download failed (${res.status})`);
  const report = downloadReporter('Downloading the voice separation model');
  const total = Number(res.headers.get('content-length'));
  const parts = [];
  let loaded = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    report({ status: 'progress', file: MODEL, loaded: Math.min(loaded, total), total });
  }
  if (total && loaded < total) throw new Error('model download was cut off, please try again');
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
  await store?.put(MODEL, new Response(bytes)).catch(() => {});
  return bytes;
}

self.onmessage = async ({ data }) => {
  let gpu = false;
  try {
    const store = await self.caches?.open('clean-songs').catch(() => null);
    const bytes = await download(store);
    status('Starting the voice separation…');
    gpu = !data.compat && !!(await navigator.gpu?.requestAdapter().catch(() => null));
    let session;
    try {
      session = await ort.InferenceSession.create(bytes, { executionProviders: [gpu ? 'webgpu' : 'wasm'] });
    } catch (err) {
      if (!gpu) await store?.delete(MODEL); // a damaged saved copy gets downloaded again next time
      throw err;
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
    self.postMessage({ type: 'error', text: err.message || String(err), gpu });
  }
};
