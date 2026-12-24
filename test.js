import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, parseList, parsePhrases, phraseIndexes } from './words.js';
import { censor, mergeRanges } from './censor.js';
import { encodeMp3 } from './mp3.js';
import { makeFft, stft, separate, COMPENSATE, N_FFT, HOP, BINS, FRAMES } from './mdx.js';
import { align, parseLrc, guessSong, candidates, bestMatch } from './lyrics.js';
import { envelope, snap, spread } from './timing.js';
import { toLines, phraseFlags } from './suggest.js';

test('flags bad words in both languages', () => {
  for (const w of ['Fuck!', 'fuuuuck', "fuckin'", 'shit,', 'asss', 'f***', 'mierda', '¡Cabrón!', 'coño', 'puta', 'pendejos', 'chingada', 'PINCHE'])
    assert.equal(classify(w), 'bad', w);
});
test('catches joined and slang forms', () => {
  for (const w of ['smartass', 'bigass', 'half-assed', 'cocksucker', 'blowjob', 'güevón', 'mamahuevo', 'putada', 'cabronazo', 'jodío'])
    assert.equal(classify(w), 'bad', w);
  for (const w of ['cum', 'porn', 'culona', 'pinga']) assert.equal(classify(w), 'maybe', w);
  for (const w of ['passed', 'bass', 'glass', 'harass', 'assess', 'embarrassed', 'classic', 'assassin', 'huevos', 'cumbia', 'document'])
    assert.equal(classify(w), null, w);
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

const dft = (re, im, k) => {
  let a = 0, b = 0;
  for (let i = 0; i < re.length; i++) {
    const c = Math.cos(-2 * Math.PI * i * k / re.length), d = Math.sin(-2 * Math.PI * i * k / re.length);
    a += re[i] * c - im[i] * d; b += re[i] * d + im[i] * c;
  }
  return [a, b];
};
test('FFT matches the slow formula', () => {
  for (const n of [8, 12, N_FFT]) {
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i * i)), im = Float64Array.from({ length: n }, (_, i) => Math.cos(3 * i));
    const x = re.slice(), y = im.slice();
    makeFft(n)(x, y);
    for (const k of [0, 1, 3, 5, n - 1]) {
      const [a, b] = dft(re, im, k);
      assert.ok(Math.abs(a - x[k]) < 1e-7 && Math.abs(b - y[k]) < 1e-7, `${n}:${k}`);
    }
  }
});
test('the model gets left and right in the right places', () => {
  const noise = seed => Float32Array.from({ length: HOP * (FRAMES - 1) }, (_, i) => Math.sin(i * i * seed) * 0.3);
  const chunk = [noise(1.3), noise(2.9)];
  const spec = stft(chunk);
  const f = 100, k = 700; // one frame and frequency, checked by hand
  chunk.forEach((x, ch) => {
    const re = Float64Array.from({ length: N_FFT }, (_, i) => x[f * HOP - N_FFT / 2 + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT)));
    const [a, b] = dft(re, new Float64Array(N_FFT), k);
    assert.ok(Math.abs(spec[(2 * ch * BINS + k) * FRAMES + f] - a) < 1e-3);
    assert.ok(Math.abs(spec[((2 * ch + 1) * BINS + k) * FRAMES + f] - b) < 1e-3);
  });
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
test('a missed word is placed where the singing is, not at the start of a long gap', () => {
  const voice = new Float32Array(12000);
  voice.fill(0.5, 8000, 9000);
  const { words } = align(parseLrc('[00:01.00] damn\n[00:11.00] end'), [], 12, { env: envelope(voice, voice, 1000) });
  assert.ok(Math.abs(words[0].start - 8) < 0.02 && Math.abs(words[0].end - 9) < 0.02);
});
test('names are not mistaken for drug words', () => {
  assert.equal(classify('Mariana'), null);
  assert.equal(classify('marijuana'), 'maybe');
});
test('suggestive lines are flagged but not switched on', () => {
  const sentence = (text, from) => text.split(' ').map((t, i) => ({ text: t, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));
  const lines = toLines([...sentence('we walk the dog', 0), ...sentence('Quítate la ropa,', 5), ...sentence('Netflix and chill?', 10)]);
  assert.equal(lines.length, 3);
  const flags = phraseFlags(lines);
  assert.deepEqual(flags.map(f => [f.start, f.on]), [[5, false], [10, false]]);
});

test('more cuss words are caught, and look-alikes are not', () => {
  for (const w of ['dammit', 'goddam', 'cojones', 'boluda', 'a$$', 'hijodeputa', 'encabronado', 'sh*t', 'b*tch', 'follar', 'culiao', 'jodidamente'.slice(0, 6)])
    assert.equal(classify(w), 'bad', w);
  for (const w of ['**laughs**', 'mamá', 'mama', 'vergüenza', 'follaje', 'follow', 'culpa', 'putt', 'jota', 'computer'])
    assert.equal(classify(w), null, w);
});
test('phrases in the word list censor the whole phrase', () => {
  const hits = phraseIndexes(['Oh,', 'shut', 'UP!', 'shut', 'it'], parsePhrases('shut up, banana'));
  assert.deepEqual([...hits], [1, 2]);
});
test('lyric files with Windows line endings and repeated time stamps are read', () => {
  const lines = parseLrc('[00:01.00][00:09.00]la la\r\n[00:05.50] <00:05.50> mid\r\n');
  assert.deepEqual(lines.map(l => [l.start, l.text]), [[1, 'la la'], [5.5, 'mid'], [9, 'la la']]);
});
test('messy download names are cleaned up', () => {
  assert.deepEqual(guessSong('y2mate.com - Some Band ft. Guest - My Song [dQw4w9WgXcQ].mp3'), { artist: 'Some Band', title: 'My Song' });
  assert.deepEqual(guessSong('Band - Soft Rain (feat. Friend).m4a'), { artist: 'Band', title: 'Soft Rain' });
  assert.deepEqual(guessSong('Gift (Soft Version).mp3'), { artist: '', title: 'Gift (Soft Version)' });
});
test('unheard lines without time stamps stay in order', () => {
  const plain = ['red kite', 'blue frog jumps', 'green hill now', 'the end'].map(text => ({ text }));
  const { words } = align(plain, [said('red', 1), said('kite', 1.5), said('the', 20), said('end', 20.5)], 30);
  assert.equal(words.map(w => w.text).join(' '), 'red kite blue frog jumps green hill now the end');
});
test('the lyrics that fit the song are chosen', () => {
  const track = (name, plainLyrics, duration = 100) => ({ trackName: name, artistName: 'x', duration, plainLyrics });
  const list = candidates([track('Wrong', 'totally different words here'), track('Half', 'blue kite flies'), track('Right', 'blue kite flies\ngreen frog jumps', 140)], 100);
  const heard = ['blue', 'kite', 'flies', 'green', 'frog', 'jumps'].map((t, i) => said(t, i));
  const best = bestMatch(list, [[said('nonsense', 1)], heard], 100);
  assert.deepEqual([best.label, best.pass, best.matched], ['Right by x', 1, 1]);
});
test('a word timed in a pause moves to the singing next to it', () => {
  const tone = new Float32Array(10000);
  tone.fill(0.5, 2000, 2600);
  tone.fill(0.5, 5000, 9000);
  const env = envelope(tone, tone, 1000);
  const [a, b] = snap(1.6, 1.8, env); // just before the singing
  assert.ok(a <= 1.6 && b >= 2.2, `${a} ${b}`);
  const [c, d] = snap(3, 5.4, env); // over-long word that is mostly silence
  assert.ok(Math.abs(c - 5) < 0.3 && d >= 5.4 && d < 6, `${c} ${d}`);
});
