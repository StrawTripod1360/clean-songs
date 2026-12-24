// Word lists for English and Spanish. "bad" words are censored automatically.
// "maybe" words are only highlighted so you can decide. Edit these freely.
// Patterns are matched against a whole word: lowercase, no accents (ñ is kept).

const BAD = [
  // English
  /fuck/, /fuk(in|ing|er|ed)?$/, /shit/, /bitch/, /biatch/, /cunt/, /asshole/, /^(dumb|jack|bad|smart|kiss|big|fat|lazy|hard|half|punk|cheap)?a(ss|zz)(es|ed)?$/,
  /^bastards?$/, /^dick(s|head|heads)?$/, /^puss(y|ies)$/, /^whores?$/, /^sluts?$/, /^piss(ed|ing|es)?$/, /^twats?$/, /^wankers?$/,
  /cocksuck/, /^blowjobs?$/, /^jizz(ed)?$/, /^arseholes?$/, /nigg(a|er)/, /^fag(s|got|gots)?$/, /^retard(ed|s)?$/, /^(god)?dam[nm]?it$/, /^goddamn?(ed)?$/, /^mf(s|er|ers)?$/,
  // Spanish
  /^(hijue)?put([ao]s?|ita|ito|azo|iza)$/, /^put(ea|ear|eada|eado|eando|eria|ero|eros|itas|itos|ada|adas)$/, /^mama(gu|hu|w)e[vb]os?$/, /hij[oa](de)?put[ao]/, /^hijueputa/, /^hp$/,
  /mierd/, /pendej/, /encabron/, /^cabr(on|ona|ones|onas|oncito|oncita|onazo)$/, /^cojon(es|azo|udo|uda|udos|udas)?$/,
  /^ching(a|o|ue|ad|an|ar|as|on)/, /^verg(a|as|azo|on|ona)$/, /^(cono|coño)(s|azo)?$/, /^carajos?$/,
  /^jod(er(te|me|se|lo|la|nos)?|e|es|an|io|ido|ida|idos|idas|iendo|ete)$/, /^gilipollas?$/, /^culer[oa]s?$/, /^cul(o|os|azo|azos|ote|otes)$/,
  /^foll(a|o|as|ar|ame|ada|ado|adas|ados|amos|ando|arte|arme|arla|arlo|amela)$/, /^mam(on|ona|ones|ada|adas)$/, /mamabich/,
  /^pinches?$/, /^[hg]uev(on|ona|ones|onas)$/, /^we(on|ona|ones)$/, /^zorras?$/, /^maric(a|on|ones)$/, /^jotos?$/, /^pajer[oa]s?$/,
  /^bolud[oa]s?$/, /^pelotud[oa]s?$/, /^malparid[oa]s?$/, /^gonorrea$/, /^comemierdas?$/, /^ojetes?$/,
  /^culi(ao|ado|ada|aos|ados|adas)$/, /^conch[ae](tu|su)m/, /^puñet(a|as|ero|era|eros|eras)$/, /^crica$/,
];

const MAYBE = [
  // English: mild language, sex, drugs, violence
  /^damn(ed)?$/, /^hell$/, /^crap(py)?$/, /^hoes?$/, /^cock(s)?$/, /^thots?$/, /^tit(s|ties)$/, /^boob(s|ies)$/, /^booty$/,
  /^freak(y)?$/, /^sex(y)?$/, /^horny$/, /^naked$/, /^strippers?$/, /^suck(s|ed|ing)?$/, /^pricks?$/, /^skank(s|y)?$/, /^bollocks$/, /^jackoff$/,
  /^cum(ming|s)?$/, /^porn(o)?$/, /^orgasms?$/, /^wank(ed|ing|s)?$/,
  /^(weed|blunts?|molly|percs?|percocets?|xans?|xanax|coke|cocaine|lean|dope|stoned|drunk)$/,
  /^(kill(s|ed|ing|a|er)?|murder(s|ed|er)?|shoot(s|ing|er)?|guns?|glocks?|choppas?|opps?)$/,
  // Spanish
  /^perr(a|as|eo|ear)$/, /^coj(o|e|es|er|emos|iendo)$/, /^cog(er|iendo)$/, /^concha$/, /^pollas?$/, /^bichos?$/, /^chocha$/,
  /^tetas?$/, /^nalgas?$/, /^guey$/, /^wey$/, /^idiotas?$/, /^estupid[oa]s?$/, /^sexo$/, /^mari(juana|huana|guana)$/,
  /^(perico|yerba|hierba|blunt|borrach[oa]s?|matar|mato|matamos|pistolas?|balas?|glock)$/, /^maldit[oa]s?$/, /^infierno$/,
  /^mam(ar|alo|ame|ando|amela|amelo|arla|arlo|arte|aste)$/, /^culit[oa]s?$/, /^bellac[oa]s?$/, /^bellaquer/, /^hostias?$/, /^emputad[oa]s?$/, /^pijas?$/, /^pingas?$/, /^culon(a|as|es)?$/,
];

export function normalize(word) {
  return word.toLowerCase()
    .replace(/\$/g, 's') // "a$$"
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

// "Always censor" entries with spaces are phrases: every word in the run gets censored.
export function parsePhrases(text) {
  return String(text || '').split(/[,\n]/).map(p => p.trim().split(/\s+/).map(normalize).filter(Boolean)).filter(p => p.length > 1);
}

export function phraseIndexes(texts, phrases) {
  const said = texts.map(normalize), hits = new Set();
  for (const p of phrases)
    for (let i = 0; i + p.length <= said.length; i++)
      if (p.every((w, k) => said[i + k] === w)) p.forEach((_, k) => hits.add(i + k));
  return hits;
}

// Returns 'bad', 'maybe' or null.
export function classify(word, always = new Set(), never = new Set()) {
  const w = normalize(word);
  if (!w || never.has(w)) return null;
  if (always.has(w)) return 'bad';
  if (/^[a-zñ]+(\*{2,}[a-zñ]*|\*[a-zñ]+)$|^\*{3,}$/.test(w)) return 'bad'; // already masked: "f***", "sh*t"
  const v = variants(w);
  if (v.some(x => BAD.some(r => r.test(x)))) return 'bad';
  if (v.some(x => MAYBE.some(r => r.test(x)))) return 'maybe';
  return null;
}
