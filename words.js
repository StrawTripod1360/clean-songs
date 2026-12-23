// Word lists for English and Spanish. "bad" words are censored automatically.
// "maybe" words are only highlighted so you can decide. Edit these freely.
// Patterns are matched against a whole word: lowercase, no accents (ñ is kept).

const BAD = [
  // English
  /fuck/, /fuk(in|ing|er|ed)?$/, /shit/, /bitch/, /biatch/, /cunt/, /asshole/, /^(dumb|jack|bad)?ass(es)?$/,
  /^bastards?$/, /^dick(s|head|heads)?$/, /^puss(y|ies)$/, /^whores?$/, /^sluts?$/, /^piss(ed|ing|es)?$/,
  /nigg(a|er)/, /^fag(s|got|gots)?$/, /^retard(ed|s)?$/, /^(god)?damn?it$/, /^goddamn(ed)?$/,
  // Spanish
  /^(hijue)?put([ao]s?|ita|ito|azo|iza)$/, /^hijueputa/, /^hp$/, /mierd/, /pendej/, /^cabr(on|ona|ones|onas)$/,
  /^ching(a|o|ue|ad|an|ar|as|on)/, /^verg(a|as|azo|on|ona)$/, /^(cono|coño)(s|azo)?$/, /^carajo$/,
  /^jod(er|e|es|an|ido|ida|idos|idas|iendo|ete)$/, /^gilipollas?$/, /^culer[oa]s?$/, /^culos?$/, /^mam(on|ona|ones|ada|adas)$/,
  /^pinches?$/, /^huev(on|ona|ones)$/, /^we(on|ona|ones)$/, /^zorras?$/, /^maric(a|on|ones)$/, /^pajer[oa]s?$/,
  /^boludo?s?$/, /^pelotud[oa]s?$/, /^malparid[oa]s?$/, /^gonorrea$/, /^comemierdas?$/, /^ojetes?$/,
];

const MAYBE = [
  // English: mild language, sex, drugs, violence
  /^damn(ed)?$/, /^hell$/, /^crap(py)?$/, /^hoes?$/, /^cock(s)?$/, /^thots?$/, /^tit(s|ties)$/, /^boob(s|ies)$/, /^booty$/,
  /^freak(y)?$/, /^sex(y)?$/, /^horny$/, /^naked$/, /^strippers?$/, /^suck(s|ed|ing)?$/,
  /^(weed|blunts?|molly|percs?|percocets?|xans?|xanax|coke|cocaine|lean|dope|stoned|drunk)$/,
  /^(kill(s|ed|ing|a|er)?|murder(s|ed|er)?|shoot(s|ing|er)?|guns?|glocks?|choppas?|opps?)$/,
  // Spanish
  /^perr(a|as|eo|ear)$/, /^coj(o|e|es|er|emos|iendo)$/, /^cog(er|iendo)$/, /^concha$/, /^pollas?$/, /^bichos?$/, /^chocha$/,
  /^tetas?$/, /^nalgas?$/, /^guey$/, /^wey$/, /^idiotas?$/, /^estupid[oa]s?$/, /^sexo$/, /^mari(a|juana|huana)na$/, /^marihuana$/,
  /^(perico|yerba|hierba|blunt|borrach[oa]s?|matar|mato|matamos|pistolas?|balas?|glock)$/, /^maldit[oa]s?$/, /^infierno$/,
];

export function normalize(word) {
  return word.toLowerCase()
    .replace(/ñ/g, '\u0001')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0001/g, 'ñ')
    .replace(/[^a-zñ*]/g, '');
}

// "fuuuuck" -> try "fuuck" and "fuck". Only runs of 3+ are touched, so "as" never becomes "ass".
function variants(w) {
  return [w, w.replace(/(.)\1{2,}/g, '$1$1'), w.replace(/(.)\1{2,}/g, '$1')];
}

export function parseList(text) {
  return new Set(String(text || '').split(/[,\n]/).map(normalize).filter(Boolean));
}

// Returns 'bad', 'maybe' or null.
export function classify(word, always = new Set(), never = new Set()) {
  const w = normalize(word);
  if (!w || never.has(w)) return null;
  if (always.has(w)) return 'bad';
  if (/[a-z]\*{2,}|\*+[a-z]+$|^\*{3,}$/.test(w)) return 'bad'; // already masked, e.g. "f***"
  const v = variants(w);
  if (v.some(x => BAD.some(r => r.test(x)))) return 'bad';
  if (v.some(x => MAYBE.some(r => r.test(x)))) return 'maybe';
  return null;
}
