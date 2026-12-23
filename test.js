import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, parseList } from './words.js';
import { censor, mergeRanges } from './censor.js';
import { encodeMp3 } from './mp3.js';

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
  assert.equal(censor(ch, 1000, [[0.2, 0.4]], 'vocals')[0][300], 0);
});
test('writes MP3 data for mono and stereo', () => {
  for (const n of [1, 2]) {
    const tone = Float32Array.from({ length: 44100 }, (_, i) => 0.5 * Math.sin(i / 16));
    const [first] = encodeMp3(Array(n).fill(tone), 44100);
    assert.equal(first[0], 0xff); // MP3 frame header
    assert.equal(first[1] & 0xe0, 0xe0);
  }
});
