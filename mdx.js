// Splits a song into music and voice using the UVR-MDX-NET Inst HQ 3 model.
// The model takes a spectrogram and returns the music without the voice.
export const N_FFT = 6144, HOP = 1024, BINS = 3072, FRAMES = 256, COMPENSATE = 1.022;
const CHUNK = HOP * (FRAMES - 1), TRIM = N_FFT / 2, STEP = CHUNK - 2 * TRIM;

// In-place complex FFT for sizes 2^k or 3 x 2^k (6144 = 3 x 2048). Built once, then reused.
export function makeFft(n) {
  const thirds = n % 3 === 0, m = thirds ? n / 3 : n;
  const order = new Uint32Array(m); // bit-reversed positions
  for (let i = 1, j = 0; i < m; i++) {
    let bit = m >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    order[i] = j ^= bit;
  }
  const table = size => [
    Float64Array.from({ length: size }, (_, k) => Math.cos(-2 * Math.PI * k / size)),
    Float64Array.from({ length: size }, (_, k) => Math.sin(-2 * Math.PI * k / size)),
  ];
  const [cm, sm] = table(m), [cn, sn] = table(n);
  const work = thirds ? [0, 1, 2].map(() => [new Float64Array(m), new Float64Array(m)]) : null;

  function radix2(re, im) {
    for (let i = 0; i < m; i++) {
      const j = order[i];
      if (j > i) {
        const a = re[i], b = im[i];
        re[i] = re[j]; im[i] = im[j]; re[j] = a; im[j] = b;
      }
    }
    for (let half = 1; half < m; half *= 2) {
      const step = m / (2 * half);
      for (let k = 0; k < half; k++) {
        const c = cm[k * step], s = sm[k * step];
        for (let i = k; i < m; i += 2 * half) {
          const j = i + half;
          const x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
          re[j] = re[i] - x; im[j] = im[i] - y;
          re[i] += x; im[i] += y;
        }
      }
    }
  }

  return (re, im) => {
    if (!thirds) return radix2(re, im);
    for (let r = 0; r < 3; r++) {
      const [a, b] = work[r];
      for (let i = 0; i < m; i++) { a[i] = re[3 * i + r]; b[i] = im[3 * i + r]; }
      radix2(a, b);
    }
    const [[a0, b0], [a1, b1], [a2, b2]] = work;
    for (let k = 0; k < n; k++) {
      const j = k % m, t = (2 * k) % n;
      re[k] = a0[j] + a1[j] * cn[k] - b1[j] * sn[k] + a2[j] * cn[t] - b2[j] * sn[t];
      im[k] = b0[j] + a1[j] * sn[k] + b1[j] * cn[k] + a2[j] * sn[t] + b2[j] * cn[t];
    }
  };
}

const WINDOW = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT));
const NORM = new Float64Array(CHUNK + N_FFT); // how much window overlaps at each sample
for (let f = 0; f < FRAMES; f++) for (let i = 0; i < N_FFT; i++) NORM[f * HOP + i] += WINDOW[i] ** 2;
const fft = makeFft(N_FFT);
const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);

function reflectPad(x) { // mirror the edges, like torch.stft(center=True)
  const n = x.length, out = new Float64Array(n + N_FFT);
  out.set(x, TRIM);
  for (let i = 1; i <= TRIM; i++) { out[TRIM - i] = x[i]; out[TRIM + n - 1 + i] = x[n - 1 - i]; }
  return out;
}

// [left, right] chunk -> model input of shape [4, BINS, FRAMES] (L real, L imag, R real, R imag)
export function stft([left, right]) {
  const out = new Float32Array(4 * BINS * FRAMES);
  const l = reflectPad(left), r = reflectPad(right);
  for (let f = 0; f < FRAMES; f++) {
    // One complex transform carries both channels: left as real, right as imaginary.
    for (let i = 0; i < N_FFT; i++) { re[i] = l[f * HOP + i] * WINDOW[i]; im[i] = r[f * HOP + i] * WINDOW[i]; }
    fft(re, im);
    for (let k = 3; k < BINS; k++) {
      const j = N_FFT - k, at = k * FRAMES + f, plane = BINS * FRAMES;
      out[at] = (re[k] + re[j]) / 2;
      out[plane + at] = (im[k] - im[j]) / 2;
      out[2 * plane + at] = (im[k] + im[j]) / 2;
      out[3 * plane + at] = (re[j] - re[k]) / 2;
    }
  }
  return out;
}

export function istft(spec) {
  const left = new Float64Array(CHUNK + N_FFT), right = new Float64Array(CHUNK + N_FFT);
  const plane = BINS * FRAMES;
  for (let f = 0; f < FRAMES; f++) {
    // Pack both channels into one conjugated spectrum, so a forward FFT inverts it.
    re.fill(0); im.fill(0);
    re[0] = spec[f]; im[0] = -spec[2 * plane + f];
    for (let k = 1; k < BINS; k++) {
      const at = k * FRAMES + f, j = N_FFT - k;
      const a = spec[at], b = spec[plane + at], c = spec[2 * plane + at], d = spec[3 * plane + at];
      re[k] = a - d; im[k] = -(b + c);
      re[j] = a + d; im[j] = b - c;
    }
    fft(re, im);
    for (let i = 0; i < N_FFT; i++) {
      const w = WINDOW[i] / N_FFT;
      left[f * HOP + i] += re[i] * w;
      right[f * HOP + i] -= im[i] * w;
    }
  }
  return [left, right].map(sum => {
    const out = new Float32Array(CHUNK);
    for (let i = 0; i < CHUNK; i++) out[i] = sum[i + TRIM] / (NORM[i + TRIM] || 1);
    return out;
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
