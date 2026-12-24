// Looks up lyrics on lrclib.net and lines them up with the words that were heard.
import { normalize, classify } from './words.js';
import { spread } from './timing.js';

export function guessSong(filename) {
  const name = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ')
    .replace(/^[\w-]+\.(com|app|cc|net|io|org|to|co)\s*[-–—]\s*/i, '') // downloader site names
    .replace(/\[[\w-]{11}\]/g, '') // video IDs
    .replace(/[([][^)\]]*\b(official|oficial|video|audio|lyrics?|letra|explicit|clean|hq|hd|visualizer|remaster(ed)?|feat|ft|prod)\b[^)\]]*[)\]]/gi, '')
    .replace(/^\d+\s*[.)-]\s+/, '').trim();
  const [first, ...rest] = name.split(/\s+[-–—]\s+/).map(part => part.replace(/\s+(feat|ft)\b\.?\s.*$/i, '').trim());
  return rest.length ? { artist: first, title: rest.join(' - ') } : { artist: '', title: first };
}

// Returns a list of possible lyrics, best guesses first. bestMatch() picks the one that fits.
export async function findLyrics(artist, title, duration) {
  const search = async params => {
    const res = await fetch('https://lrclib.net/api/search?' + new URLSearchParams(params), { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`lyrics search failed (${res.status})`);
    return (await res.json()).filter(r => r.syncedLyrics || r.plainLyrics);
  };
  let found = await search(artist ? { track_name: title, artist_name: artist } : { track_name: title });
  if (!found.length) found = await search({ q: `${artist} ${title}`.trim() }); // looser search
  return candidates(found, duration);
}

export function candidates(results, duration, limit = 3) {
  const gap = r => Math.abs((r.duration || 0) - duration);
  const sorted = [...results].sort((a, b) => (gap(a) > 3) - (gap(b) > 3) || !a.syncedLyrics - !b.syncedLyrics || gap(a) - gap(b));
  const seen = new Set(), out = [];
  for (const r of sorted) {
    const plain = r.plainLyrics || r.syncedLyrics.replace(/\[[^\]]*\]/g, '');
    if (seen.has(normalize(plain))) continue; // same words uploaded twice
    seen.add(normalize(plain));
    const label = `${r.trackName} by ${r.artistName}`;
    if (r.syncedLyrics && gap(r) <= 10) out.push({ label, lines: parseLrc(r.syncedLyrics), timed: true });
    out.push({ label, lines: parsePlain(plain), timed: false });
    if (seen.size === limit) break;
  }
  return out;
}

export function parseLrc(text) {
  const lines = [];
  for (const row of text.split(/\r?\n/)) {
    const stamps = row.match(/^(\s*\[\d+:\d+(?:[.:]\d+)?\])+/)?.[0];
    if (!stamps) continue;
    const said = row.slice(stamps.length).replace(/<\d+:[\d.]+>/g, '').trim();
    for (const [, min, sec] of stamps.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)) // a repeated line has several
      lines.push({ start: Number(min) * 60 + Number(sec.replace(':', '.')), text: said });
  }
  lines.sort((a, b) => a.start - b.start);
  lines.forEach((l, i) => { l.end = lines[i + 1]?.start ?? l.start + 8; });
  return lines.filter(l => l.text);
}

const parsePlain = text => text.split(/\r?\n/).filter(t => t.trim()).map(t => ({ text: t.trim() }));

// Lyric timestamps can be a few seconds off from the user's copy of the song.
// Find the shift that most line openings agree on.
export function findOffset(lines, heard) {
  const said = heard.map(h => normalize(h.text));
  const shifts = [];
  for (const line of lines) {
    if (line.start === undefined) continue;
    const [a, b] = line.text.split(/\s+/).map(normalize).filter(Boolean);
    heard.forEach((h, j) => {
      const d = h.start - line.start;
      if (Math.abs(d) <= 20 && said[j] === a && (!b || said[j + 1] === b)) shifts.push(d);
    });
  }
  let best = [];
  for (const d of shifts) {
    const near = shifts.filter(x => Math.abs(x - d) <= 0.6);
    if (near.length > best.length || (near.length === best.length && Math.abs(d) < Math.abs(best[0]))) best = near;
  }
  if (best.length < 2) return 0;
  best.sort((x, y) => x - y);
  return best[Math.floor(best.length / 2)];
}

function similarity(a, b) {
  if (a === b) return 1;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length, 1);
}

// heard: [{text, start, end}]. matched is the share of lyric words that were heard.
export function align(input, heard, duration, { env, isBad = text => classify(text) === 'bad' } = {}) {
  const shift = findOffset(input, heard);
  const lines = input.map(l => l.start === undefined ? l : { ...l, start: l.start + shift, end: l.end + shift });
  const lyric = lines.flatMap(line => line.text.replace(/\[[^\]]*\]/g, '').replace(/[()"]/g, ' ')
    .split(/\s+/).map(text => ({ text, line, key: normalize(text) })).filter(w => w.key));
  const n = lyric.length, m = heard.length;
  const said = heard.map(h => normalize(h.text));
  const memo = new Map(); // songs repeat words, so compare each pair once
  const like = (i, j) => {
    const key = `${lyric[i].key} ${said[j]}`;
    if (!memo.has(key)) memo.set(key, similarity(lyric[i].key, said[j]));
    return memo.get(key);
  };

  const score = (i, j) => {
    const { line } = lyric[i], h = heard[j];
    if (line.start !== undefined && (h.start < line.start - 2 || h.start > line.end + 2)) return -Infinity;
    const s = like(i, j);
    return s === 1 ? 3 : s >= 0.5 ? 1 : -0.5;
  };

  // Standard sequence alignment (Needleman-Wunsch).
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (!i && !j) continue;
      const diag = i && j ? best[i - 1][j - 1] + score(i - 1, j - 1) : -Infinity;
      const skipLyric = i ? best[i - 1][j] - 1 : -Infinity;
      const skipHeard = j ? best[i][j - 1] - 1 : -Infinity;
      best[i][j] = Math.max(diag, skipLyric, skipHeard);
      move[i][j] = best[i][j] === diag ? 1 : best[i][j] === skipLyric ? 2 : 3;
    }
  }
  const pair = new Array(n).fill(-1);
  for (let i = n, j = m; i || j;) {
    if (move[i][j] === 1) pair[--i] = --j;
    else if (move[i][j] === 2) i--;
    else j--;
  }

  // Only words that sound alike are trusted as fixed points.
  const alike = i => pair[i] >= 0 && like(i, pair[i]) >= 0.5;
  const words = lyric.map((w, i) => alike(i)
    ? { text: w.text, line: w.line, start: heard[pair[i]].start, end: heard[pair[i]].end, guessed: false }
    : { text: w.text, line: w.line, guessed: true });
  const exact = words.filter(w => !w.guessed).length;

  // Fill the stretches between fixed points.
  let used = -1; // last heard word that has been accounted for
  for (let i = 0; i < n;) {
    if (alike(i)) { used = pair[i]; i++; continue; }
    let next = i;
    while (next < n && !alike(next)) next++;
    const until = next < n ? pair[next] : m;
    const between = heard.slice(used + 1, until);
    if (between.length === next - i) {
      // Same number of words, just misheard: take their times one for one.
      between.forEach((h, k) => Object.assign(words[i + k], { start: h.start, end: h.end, guessed: false }));
    } else {
      for (let k = i; k < next;) {
        const { line } = lyric[k];
        const timed = line.start !== undefined;
        // Untimed lines share the stretch, so they must be spread out together, not on top of each other.
        let stop = k + 1;
        while (stop < next && (!timed || lyric[stop].line === line)) stop++;
        let from = heard[used]?.end ?? 0, to = heard[until]?.start ?? duration;
        if (between.length > next - i) { from = Math.max(from, between[0].start); to = Math.min(to, between.at(-1).end); }
        if (timed) { from = Math.max(from, line.start); to = Math.min(to, line.end); }
        to = Math.max(to, from);
        spread(stop - k, from, to, env).forEach(([start, end], x) => Object.assign(words[k + x], { start, end }));
        k = stop;
      }
    }
    i = next;
  }

  // A bad word that was heard is never dropped, even if the lyrics disagree.
  for (const h of heard.filter(h => isBad(h.text))) {
    const same = words.find(w => isBad(w.text) && w.start < h.end && h.start < w.end);
    if (same) Object.assign(same, { start: Math.min(same.start, h.start), end: Math.max(same.end, h.end), guessed: false });
    else words.push({ text: h.text, start: h.start, end: h.end });
  }
  words.sort((a, b) => a.start - b.start);
  return { words, matched: n ? exact / n : 0, exact, total: n, shift };
}

// Tries every candidate against every listening pass and keeps the closest fit.
export function bestMatch(list, passes, duration, options) {
  let best = null;
  for (const candidate of list) {
    for (const [pass, heard] of passes.entries()) {
      const result = align(candidate.lines, heard, duration, options);
      // Count both sides, so a half-finished lyric sheet can't beat a full one. Timed wins near-ties.
      const score = 2 * result.exact / (result.total + heard.length || 1) + (candidate.timed ? 0.03 : 0);
      if (!best || score > best.score) best = { ...result, score, pass, label: candidate.label };
    }
  }
  return best;
}
