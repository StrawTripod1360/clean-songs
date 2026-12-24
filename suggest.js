// Flags lines that may be suggestive. These are only highlighted, never censored automatically.
import { normalize } from './words.js';

// Add your own here: lowercase, no accents or apostrophes.
export const PHRASES = [
  'netflix and chill', 'hook up', 'hooking up', 'one night stand', 'sneaky link', 'body count',
  'go down on', 'going down on', 'blow me', 'ride me', 'on your knees', 'between your legs',
  'in my bed', 'in your bed', 'in the sheets', 'between the sheets', 'clothes off', 'take it off',
  'birthday suit', 'from the back', 'from behind', 'turn me on', 'turns me on', 'get freaky',
  'so wet', 'get you wet', 'make you wet', 'bust a nut', 'eat the cake', 'lick it', 'suck it',
  'put it in', 'make it clap', 'drop it low', 'throw it back', 'make love', 'making love',
  'en mi cama', 'en tu cama', 'en la cama', 'sin ropa', 'quitate la ropa', 'entre las sabanas',
  'entre tus piernas', 'por detras', 'dame duro', 'dale duro', 'mas duro', 'te lo meto', 'te mojas',
  'bien mojada', 'comerte toda', 'comerte entera', 'hacerlo contigo', 'hacer el amor',
  'hasta abajo', 'contra la pared', 'encima de mi', 'arriba de mi', 'en cuatro',
];

// Groups words into lines: by lyric line when known, otherwise by pauses.
export function toLines(words) {
  const lines = [];
  for (const w of words) {
    const line = lines[lines.length - 1];
    const prev = line?.[line.length - 1];
    const lyric = line?.findLast(x => x.line)?.line;
    const split = !prev || (w.line && lyric
      ? w.line !== lyric
      : w.start - prev.end > 0.7 || /[.!?]$/.test(prev.text) || line.length >= 12);
    if (split) lines.push([w]);
    else line.push(w);
  }
  return lines;
}

export function toFlag(line, why) {
  return { start: line[0].start, end: Math.max(...line.map(w => w.end)), text: line.map(w => w.text).join(' '), why, on: false };
}

export function phraseFlags(lines) {
  return lines.filter(line => {
    const text = ` ${line.map(w => normalize(w.text)).filter(Boolean).join(' ')} `;
    return PHRASES.some(p => text.includes(` ${p} `));
  }).map(line => toFlag(line, 'suggestive phrase'));
}
