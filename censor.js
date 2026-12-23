// Turns selected time ranges into edited audio.

export function mergeRanges(ranges, pad, duration) {
  const sorted = ranges
    .map(([s, e]) => [Math.max(0, s - pad), Math.min(duration, e + pad)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push(r);
  }
  return out;
}

// channels: array of Float32Array. Returns new arrays; the input is not changed.
// mode: 'mute' | 'bleep' | 'vocals' (cancels centre-panned sound, stereo only)
export function censor(channels, sampleRate, ranges, mode) {
  const out = channels.map(c => c.slice());
  const fade = Math.round(sampleRate * 0.01);
  for (const [s, e] of ranges) {
    const a = Math.floor(s * sampleRate);
    const b = Math.min(channels[0].length, Math.ceil(e * sampleRate));
    for (let i = a; i < b; i++) {
      const mix = Math.min(1, (i - a) / fade, (b - i) / fade); // short fade, no clicks
      let side = 0, tone = 0;
      if (mode === 'vocals' && channels.length > 1) side = (channels[0][i] - channels[1][i]) / 2;
      if (mode === 'bleep') tone = 0.2 * Math.sin(2 * Math.PI * 1000 * i / sampleRate);
      out.forEach((c, n) => {
        const repl = tone + (n === 1 ? -side : side);
        c[i] = channels[n][i] * (1 - mix) + repl * mix;
      });
    }
  }
  return out;
}
