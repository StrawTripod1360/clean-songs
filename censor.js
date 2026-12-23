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
// mode: 'music' (play the music without the voice) | 'mute' | 'bleep'
export function censor(channels, sampleRate, ranges, mode, music) {
  const out = channels.map(c => c.slice());
  const fade = Math.round(sampleRate * 0.01);
  for (const [s, e] of ranges) {
    const a = Math.floor(s * sampleRate);
    const b = Math.min(channels[0].length, Math.ceil(e * sampleRate));
    for (let i = a; i < b; i++) {
      const mix = Math.min(1, (i - a) / fade, (b - i) / fade); // short fade, no clicks
      let tone = 0;
      if (mode === 'bleep') tone = 0.2 * Math.sin(2 * Math.PI * 1000 * i / sampleRate);
      out.forEach((c, n) => {
        let repl = tone;
        if (mode === 'music') repl = channels.length === 1 ? (music[0][i] + music[1][i]) / 2 : (music[n]?.[i] ?? 0);
        c[i] = channels[n][i] * (1 - mix) + repl * mix;
      });
    }
  }
  return out;
}
