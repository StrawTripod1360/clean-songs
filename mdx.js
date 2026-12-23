// Splits a song into music and voice using the UVR-MDX-NET Inst HQ 3 model.
// The model takes a spectrogram and returns the music without the voice.
export const N_FFT = 6144, HOP = 1024, BINS = 3072, FRAMES = 256, COMPENSATE = 1.022;
const CHUNK = HOP * (FRAMES - 1), TRIM = N_FFT / 2, STEP = CHUNK - 2 * TRIM;

// Complex FFT for sizes made of 2s and 3s (6144 = 3 x 2048). Returns new arrays.
export function fft(re, im) {
  const n = re.length;
  if (n === 1) return [Float64Array.from(re), Float64Array.from(im)];
  const p = n % 2 === 0 ? 2 : 3, m = n / p;
  const parts = [];
  for (let r = 0; r < p; r++) {
    const a = new Float64Array(m), b = new Float64Array(m);
    for (let i = 0; i < m; i++) { a[i] = re[i * p + r]; b[i] = im[i * p + r]; }
    parts.push(fft(a, b));
  }
  const { cos, sin } = twiddles(n);
  const outRe = new Float64Array(n), outIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let x = 0, y = 0;
    for (let r = 0; r < p; r++) {
      const t = (r * k) % n, a = parts[r][0][k % m], b = parts[r][1][k % m];
      x += a * cos[t] - b * sin[t];
      y += a * sin[t] + b * cos[t];
    }
    outRe[k] = x; outIm[k] = y;
  }
  return [outRe, outIm];
}

const cache = new Map();
function twiddles(n) {
  if (!cache.has(n)) {
    cache.set(n, {
      cos: Float64Array.from({ length: n }, (_, i) => Math.cos(-2 * Math.PI * i / n)),
      sin: Float64Array.from({ length: n }, (_, i) => Math.sin(-2 * Math.PI * i / n)),
    });
  }
  return cache.get(n);
}

const WINDOW = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT));

// [left, right] chunk -> model input of shape [4, BINS, FRAMES] (L real, L imag, R real, R imag)
export function stft(chunk) {
  const out = new Float32Array(4 * BINS * FRAMES);
  chunk.forEach((x, ch) => {
    const n = x.length;
    const at = i => x[i < 0 ? -i : i >= n ? 2 * n - 2 - i : i]; // reflect at the edges
    for (let f = 0; f < FRAMES; f++) {
      const re = new Float64Array(N_FFT);
      for (let i = 0; i < N_FFT; i++) re[i] = at(f * HOP - TRIM + i) * WINDOW[i];
      const [a, b] = fft(re, new Float64Array(N_FFT));
      for (let k = 3; k < BINS; k++) {
        out[(ch * 2 * BINS + k) * FRAMES + f] = a[k];
        out[((ch * 2 + 1) * BINS + k) * FRAMES + f] = b[k];
      }
    }
  });
  return out;
}

export function istft(spec) {
  return [0, 1].map(ch => {
    const sum = new Float64Array(CHUNK + N_FFT), norm = new Float64Array(CHUNK + N_FFT);
    for (let f = 0; f < FRAMES; f++) {
      const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
      for (let k = 0; k < BINS; k++) {
        re[k] = spec[(ch * 2 * BINS + k) * FRAMES + f];
        im[k] = -spec[((ch * 2 + 1) * BINS + k) * FRAMES + f]; // conjugate = inverse transform
        if (k > 0) { re[N_FFT - k] = re[k]; im[N_FFT - k] = -im[k]; }
      }
      const [a] = fft(re, im);
      for (let i = 0; i < N_FFT; i++) {
        sum[f * HOP + i] += a[i] / N_FFT * WINDOW[i];
        norm[f * HOP + i] += WINDOW[i] * WINDOW[i];
      }
    }
    return Float32Array.from({ length: CHUNK }, (_, i) => sum[i + TRIM] / (norm[i + TRIM] || 1));
  });
}

// mix: [left, right] at 44100 Hz. runModel: async spectrogram -> spectrogram. Returns the music only.
export async function separate(mix, runModel, onProgress = () => {}) {
  const length = mix[0].length;
  const total = Math.ceil(length / STEP);
  const out = [new Float32Array(length), new Float32Array(length)];
  for (let part = 0; part < total; part++) {
    const start = part * STEP;
    const chunk = mix.map(x => {
      const c = new Float32Array(CHUNK);
      const piece = x.subarray(Math.max(0, start - TRIM), Math.min(length, start - TRIM + CHUNK));
      c.set(piece, Math.max(0, TRIM - start));
      return c;
    });
    const result = istft(await runModel(stft(chunk)));
    for (let ch = 0; ch < 2; ch++) {
      for (let i = 0; i < STEP && start + i < length; i++) out[ch][start + i] = result[ch][TRIM + i] * COMPENSATE;
    }
    onProgress((part + 1) / total);
  }
  return out;
}
