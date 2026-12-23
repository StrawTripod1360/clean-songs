// Looks up lyrics on lrclib.net and lines them up with the words that were heard.
import { normalize, classify } from './words.js';

export function guessSong(filename) {
  const name = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ')
    .replace(/[([][^)\]]*(official|video|audio|lyrics?|explicit|hq|visualizer)[^)\]]*[)\]]/gi, '')
    .replace(/^\d+\s*[.)-]\s+/, '').trim();
  const [first, ...rest] = name.split(/\s+[-–—]\s+/);
  return rest.length ? { artist: first, title: rest.join(' - ') } : { artist: '', title: first };
}

// Returns the best match or null. Timed lyrics are only trusted if the song length agrees.
export async function findLyrics(artist, title, duration) {
  const query = new URLSearchParams({ track_name: title });
  if (artist) query.set('artist_name', artist);
  const res = await fetch('https://lrclib.net/api/search?' + query);
  if (!res.ok) throw new Error(`lyrics search failed (${res.status})`);
  const gap = r => Math.abs((r.duration || 0) - duration);
  const found = (await res.json()).filter(r => r.syncedLyrics || r.plainLyrics)
    .sort((a, b) => (gap(a) > 3) - (gap(b) > 3) || !a.syncedLyrics - !b.syncedLyrics || gap(a) - gap(b));
  const best = found[0];
  if (!best) return null;
  const timed = best.syncedLyrics && gap(best) <= 3;
  return {
    label: `${best.trackName} by ${best.artistName}`,
    lines: timed ? parseLrc(best.syncedLyrics) : parsePlain(best.plainLyrics || best.syncedLyrics.replace(/\[[^\]]*\]/g, '')),
  };
}

export function parseLrc(text) {
  const lines = [];
  for (const row of text.split('\n')) {
    const m = row.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (m) lines.push({ start: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() });
  }
  lines.sort((a, b) => a.start - b.start);
  lines.forEach((l, i) => { l.end = lines[i + 1]?.start ?? l.start + 8; });
  return lines.filter(l => l.text);
}

const parsePlain = text => text.split('\n').filter(t => t.trim()).map(t => ({ text: t.trim() }));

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

// heard: [{text, start, end}]. Returns { words, matched } where matched is the share of lyrics that were heard.
export function align(lines, heard, duration) {
  const lyric = lines.flatMap(line => line.text.replace(/\[[^\]]*\]/g, '').replace(/[()"]/g, ' ')
    .split(/\s+/).filter(t => normalize(t)).map(text => ({ text, line })));
  const n = lyric.length, m = heard.length;
  const said = heard.map(h => normalize(h.text));

  const score = (i, j) => {
    const { line } = lyric[i], h = heard[j];
    if (line.start !== undefined && (h.start < line.start - 2 || h.start > line.end + 2)) return -Infinity;
    const s = similarity(normalize(lyric[i].text), said[j]);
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
  const used = new Set();
  for (let i = n, j = m; i || j;) {
    if (move[i][j] === 1) { pair[--i] = --j; used.add(j); }
    else if (move[i][j] === 2) i--;
    else j--;
  }

  let exact = 0;
  const words = lyric.map((w, i) => {
    const h = heard[pair[i]];
    if (h && similarity(normalize(w.text), said[pair[i]]) >= 0.5) exact++;
    return { text: w.text, start: h?.start, end: h?.end, guessed: !h };
  });

  // Estimate times for lyric words that were not heard.
  for (let i = 0; i < n;) {
    if (!words[i].guessed) { i++; continue; }
    const { line } = lyric[i];
    let j = i;
    while (j < n && words[j].guessed && lyric[j].line === line) j++;
    let from = words[i - 1]?.end ?? 0, to = words[j]?.start ?? duration;
    if (line.start !== undefined) { from = Math.max(from, line.start); to = Math.min(to, line.end); }
    const slot = Math.min(Math.max(to - from, 0) / (j - i), 1.5);
    for (let k = i; k < j; k++) {
      words[k].start = from + (k - i) * slot;
      words[k].end = words[k].start + Math.max(slot, 0.3);
    }
    i = j;
  }

  // Keep bad words that were heard but are not in the lyrics (ad-libs, other versions).
  heard.forEach((h, j) => {
    if (used.has(j) || !classify(h.text)) return;
    if (!words.some(w => classify(w.text) && w.start < h.end && h.start < w.end)) words.push({ text: h.text, start: h.start, end: h.end });
  });
  words.sort((a, b) => a.start - b.start);
  return { words, matched: n ? exact / n : 0 };
}
