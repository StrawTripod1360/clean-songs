// Uses the separated voice to work out where singing really starts and stops.
const STEP = 0.01; // seconds per loudness reading

export function envelope(left, right, sampleRate) {
  const size = Math.round(sampleRate * STEP);
  const values = new Float32Array(Math.ceil(left.length / size));
  for (let f = 0; f < values.length; f++) {
    let sum = 0;
    const end = Math.min(left.length, (f + 1) * size);
    for (let i = f * size; i < end; i++) sum += ((left[i] + right[i]) / 2) ** 2;
    values[f] = Math.sqrt(sum / size);
  }
  const loud = Float32Array.from(values).sort()[Math.floor(values.length * 0.95)] || 0;
  return { values, threshold: Math.max(loud * 0.1, 0.002) };
}

const sung = (env, f) => (env.values[f] || 0) > env.threshold;

// Widens a word until the voice pauses, by at most `back` and `ahead` seconds.
export function snap(start, end, env, back = 0.25, ahead = 0.45) {
  let a = Math.round(start / STEP), b = Math.round(end / STEP);
  const min = a - Math.round(back / STEP), max = b + Math.round(ahead / STEP);
  while (a > Math.max(0, min) && sung(env, a - 1)) a--;
  while (b < Math.min(env.values.length, max) && sung(env, b)) b++;
  return [Math.min(start, a * STEP), Math.max(end, b * STEP)];
}

// Places `count` words between two times, using only the moments with singing.
export function spread(count, from, to, env) {
  let frames = [];
  if (env) for (let f = Math.ceil(from / STEP); f < Math.floor(to / STEP); f++) if (sung(env, f)) frames.push(f);
  if (frames.length < count * 5) {
    const slot = Math.max(to - from, 0) / count;
    return Array.from({ length: count }, (_, i) => [from + i * slot, from + i * slot + Math.max(slot, 0.3)]);
  }
  return Array.from({ length: count }, (_, i) => {
    const first = frames[Math.floor(i * frames.length / count)];
    const last = frames[Math.floor((i + 1) * frames.length / count) - 1];
    return [first * STEP, (last + 1) * STEP];
  });
}
