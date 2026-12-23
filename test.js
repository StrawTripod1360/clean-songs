import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, parseList } from './words.js';
import { censor, mergeRanges } from './censor.js';
import { encodeMp3 } from './mp3.js';
import { fft, separate, COMPENSATE } from './mdx.js';
import { align, parseLrc, guessSong } from './lyrics.js';
import { envelope, snap, spread } from './timing.js';

test('flags bad words in both languages', () => {
  for (const w of ['Fuck!', 'fuuuuck', "fuckin'", 'shit,', 'asss', 'f***', 'mierda', '¡Cabrón!', 'coño', 'puta', 'pendejos', 'chingada', 'PINCHE'])
    assert.equal(classify(w), 'bad', w);
});
test('flags questionable words as maybe', () => {
  for (const w of ['damn', 'hell', 'weed', 'perra', 'güey']) assert.equal(classify(w), 'maybe', w);
});
test('leaves ordinary words alone', () => {
  for (const w of ['as', 'class', 'hello', 'assume', 'Dickens', 'computadora', 'disputa', 'año', 'cono-cer', 'cocktail', '*', 'corazón', 'shell'])
    assert.equal(classify(w), null, w);
});
test('custom lists win', () => {
  assert.equal(classify('banana', parseList('banana')), 'bad');
  assert.equal(classify('hell', new Set(), parseList('Hell, damn')), null);
});
test('ranges are padded and merged', () => {
  assert.deepEqual(mergeRanges([[2, 3], [0.05, 1], [1.1, 1.5]], 0.1, 3), [[0, 1.6], [1.9, 3]]);
});
test('censor only changes the chosen range', () => {
  const ch = [new Float32Array(1000).fill(0.5), new Float32Array(1000).fill(0.5)];
  const [left] = censor(ch, 1000, [[0.2, 0.4]], 'mute');
  assert.equal(left[100], 0.5); assert.equal(left[300], 0); assert.equal(left[500], 0.5);
  assert.equal(ch[0][300], 0.5);
  const music = [new Float32Array(1000).fill(0.1), new Float32Array(1000).fill(0.2)];
  const kept = censor(ch, 1000, [[0.2, 0.4]], 'music', music);
  assert.equal(kept[0][300], music[0][300]); assert.equal(kept[1][300], music[1][300]); assert.equal(kept[0][100], 0.5);
});
test('writes MP3 data for mono and stereo', () => {
  for (const n of [1, 2]) {
    const tone = Float32Array.from({ length: 44100 }, (_, i) => 0.5 * Math.sin(i / 16));
    const [first] = encodeMp3(Array(n).fill(tone), 44100);
    assert.equal(first[0], 0xff); // MP3 frame header
    assert.equal(first[1] & 0xe0, 0xe0);
  }
});

test('FFT matches the slow formula', () => {
  const x = Float64Array.from({ length: 12 }, (_, i) => Math.sin(i * i));
  const [re, im] = fft(x, new Float64Array(12));
  for (let k = 0; k < 12; k++) {
    let a = 0, b = 0;
    x.forEach((v, i) => { a += v * Math.cos(-2 * Math.PI * i * k / 12); b += v * Math.sin(-2 * Math.PI * i * k / 12); });
    assert.ok(Math.abs(a - re[k]) < 1e-9 && Math.abs(b - im[k]) < 1e-9);
  }
});
test('splitting with a pass-through model rebuilds the song', async () => {
  const tone = step => Float32Array.from({ length: 300000 }, (_, i) => 0.4 * Math.sin(i * step));
  const mix = [tone(0.06), tone(0.11)];
  const out = await separate(mix, async spec => spec);
  for (const ch of [0, 1])
    for (let i = 0; i < 300000 - 4000; i += 997)
      assert.ok(Math.abs(out[ch][i] / COMPENSATE - mix[ch][i]) < 0.01, `${ch}:${i}`);
});
// Made-up lyrics, only for testing.
test('lyrics fix misheard words and fill in missed ones', () => {
  const lines = parseLrc('[00:01.00] the red fucking wagon\n[00:05.00] rolls down the hill');
  const h = (text, start) => ({ text, start, end: start + 0.4 });
  const heard = [h('the', 1), h('red', 1.5), h('ducking', 2), h('wagon', 2.5), h('rolls', 5), h('the', 6.2), h('hill', 6.8)];
  const { words, matched } = align(lines, heard, 10);
  assert.equal(words.map(w => w.text).join(' '), 'the red fucking wagon rolls down the hill');
  assert.equal(words[2].start, 2);
  assert.ok(words[5].guessed && words[5].start >= 5.4 && words[5].end <= 6.3);
  assert.ok(matched > 0.7);
});
test('song name is guessed from the file name', () => {
  assert.deepEqual(guessSong('03. Some Band - My Song (Official Video).mp3'), { artist: 'Some Band', title: 'My Song' });
});

const said = (text, start) => ({ text, start, end: start + 0.4 });
test('a late copy of the song is shifted to match the lyric times', () => {
  const lines = parseLrc('[00:01.00] blue kite flies\n[00:05.00] green frog jumps');
  const heard = [said('blue', 5), said('kite', 5.5), said('flies', 6), said('green', 9), said('frog', 9.5), said('jumps', 10)];
  const { words, shift } = align(lines, heard, 14);
  assert.equal(shift, 4);
  assert.ok(words.every(w => !w.guessed));
});
test('a heard bad word survives even when the lyrics say something else', () => {
  const lines = parseLrc('[00:01.00] the big shirt here');
  const { words } = align(lines, [said('the', 1), said('big', 1.5), said('shit', 2), said('here', 2.5)], 5);
  assert.ok(words.some(w => w.text === 'shit' && w.start === 2));
});
test('an extra unrelated word does not steal the timing', () => {
  const lines = parseLrc('[00:01.00] red damn wagon');
  const { words } = align(lines, [said('red', 1), said('um', 1.5), said('okay', 2), said('wagon', 3)], 6);
  assert.ok(words[1].guessed && words[1].start >= 1.4 && words[1].end <= 3.01);
});
test('cuts follow the voice', () => {
  const tone = new Float32Array(3000);
  tone.fill(0.5, 1000, 1700); // singing from 1.0 s to 1.7 s
  const env = envelope(tone, tone, 1000);
  const [a, b] = snap(1.1, 1.4, env);
  assert.ok(Math.abs(a - 1) < 0.02 && Math.abs(b - 1.7) < 0.02);
  const [[from, to]] = spread(1, 0, 3, env);
  assert.ok(Math.abs(from - 1) < 0.02 && Math.abs(to - 1.7) < 0.02);
});
