// Speech recognition (Whisper) runs here so the page stays responsive.
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
import { downloadReporter } from './progress.js';

const RATE = 16000, CHUNK_S = 29, STRIDE_S = 5;
let asr, loaded, onGpu;

async function load(model, compat) {
  onGpu = !compat && !!(await navigator.gpu?.requestAdapter().catch(() => null));
  const key = `${model} ${onGpu}`;
  if (key === loaded) return;
  await asr?.dispose();
  asr = loaded = null;
  const progress_callback = downloadReporter('Downloading speech model');
  asr = await pipeline('automatic-speech-recognition', model, onGpu
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback }
    : { device: 'wasm', dtype: 'q8', progress_callback });
  loaded = key;
}

async function listen({ audio, model, compat, languages }) {
  self.postMessage({ type: 'status', text: 'Loading the speech model…' });
  await load(model, compat);
  // The song is heard in overlapping pieces; count them to show real progress.
  const jump = RATE * (CHUNK_S - 2 * STRIDE_S);
  const pieces = languages.length * (1 + Math.max(0, Math.ceil((audio.length - RATE * CHUNK_S) / jump)));
  let done = 0;
  const report = () => self.postMessage({ type: 'status', text: `Listening for words: ${Math.floor(done / pieces * 100)}%` });
  const streamer = { put() {}, end() { done++; report(); } }; // end() runs once per piece
  report();
  const passes = [];
  for (const language of languages) {
    const result = await asr(audio, {
      language, task: 'transcribe', return_timestamps: 'word',
      chunk_length_s: CHUNK_S, stride_length_s: STRIDE_S, streamer,
    });
    passes.push(result.chunks);
  }
  return passes;
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ type: 'done', passes: await listen(data) });
  } catch (err) {
    // After a graphics chip error the page starts a new worker without it.
    self.postMessage({ type: 'error', text: err.message || String(err), gpu: onGpu });
  }
};
