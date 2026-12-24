// Experimental: an AI model guesses which lines have a double meaning.
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
import { downloadReporter } from './progress.js';

const MODEL = 'Xenova/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7'; // English and Spanish
const LABELS = { 'sex or flirting': 'sexual', 'drugs': 'drugs', 'everyday things': null };

self.onmessage = async ({ data }) => {
  try {
    const rate = await pipeline('zero-shot-classification', MODEL, {
      dtype: 'q8',
      progress_callback: downloadReporter('Downloading AI model'),
    });
    const hits = [], seen = new Map(); // choruses repeat, so remember answers
    for (const [i, text] of data.lines.entries()) {
      self.postMessage({ type: 'status', text: `AI check: line ${i + 1} of ${data.lines.length}` });
      if (text.split(' ').length < 3) continue;
      if (!seen.has(text)) seen.set(text, await rate(text, Object.keys(LABELS), { hypothesis_template: 'This song line is about {}.' }));
      const { labels, scores } = seen.get(text);
      if (LABELS[labels[0]] && scores[0] > 0.7) hits.push({ i, why: `AI guess: ${LABELS[labels[0]]}` });
    }
    self.postMessage({ type: 'done', hits });
  } catch (err) {
    self.postMessage({ type: 'error', text: err.message || String(err) });
  }
};
