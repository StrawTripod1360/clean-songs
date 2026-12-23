// Speech recognition (Whisper) runs here so the page stays responsive.
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

let asr, loaded;

async function load(model, compat) {
  const key = model + compat;
  if (key === loaded) return;
  await asr?.dispose();
  loaded = null;
  const progress_callback = p => {
    if (p.status === 'progress') self.postMessage({ type: 'status', text: `Downloading speech model: ${p.file} ${Math.round(p.progress)}%` });
  };
  const gpu = !compat && !!(await navigator.gpu?.requestAdapter().catch(() => null));
  const cpu = { device: 'wasm', dtype: 'q8', progress_callback };
  try {
    asr = await pipeline('automatic-speech-recognition', model,
      gpu ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback } : cpu);
  } catch (err) {
    if (!gpu) throw err;
    asr = await pipeline('automatic-speech-recognition', model, cpu);
  }
  loaded = key;
}

self.onmessage = async ({ data }) => {
  try {
    await load(data.model, data.compat);
    const passes = [];
    for (const language of data.languages) {
      self.postMessage({ type: 'status', text: `Listening for words (${language})… this can take a few minutes.` });
      const result = await asr(data.audio, {
        language, task: 'transcribe', return_timestamps: 'word',
        chunk_length_s: 29, stride_length_s: 5,
      });
      passes.push(result.chunks);
    }
    self.postMessage({ type: 'done', passes });
  } catch (err) {
    self.postMessage({ type: 'error', text: err.message || String(err) });
  }
};
