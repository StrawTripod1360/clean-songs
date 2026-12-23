// Builds the clean MP3 off the main page, so the loading bar can move.
import { censor } from './censor.js';
import { encodeMp3 } from './mp3.js';

self.onmessage = ({ data }) => {
  try {
    const out = censor(data.channels, data.sampleRate, data.ranges, data.mode, data.music);
    let last = -1;
    const chunks = encodeMp3(out, data.sampleRate, 192, done => {
      const percent = Math.floor(done * 100);
      if (percent > last) self.postMessage({ type: 'progress', percent: (last = percent) });
    });
    self.postMessage({ type: 'done', blob: new Blob(chunks, { type: 'audio/mpeg' }) });
  } catch (err) {
    self.postMessage({ type: 'error', text: err.message || String(err) });
  }
};
