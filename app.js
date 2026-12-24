import { classify, parseList, parsePhrases, phraseIndexes } from './words.js';
import { mergeRanges } from './censor.js';
import { guessSong, findLyrics, bestMatch } from './lyrics.js';
import { envelope, snap } from './timing.js';
import { toLines, toFlag, phraseFlags } from './suggest.js';

const $ = id => document.getElementById(id);
const el = (tag, props) => Object.assign(document.createElement(tag), props);
const button = (text, onclick, className = '') => el('button', { type: 'button', textContent: text, onclick, className });

let audio, music, env, songName;
let words = [], manual = [], suggested = [];
let job = 0, splitter, worker, rater, maker, url;
let from = null, stopAt = null, previewFrom = 0;

const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
for (const id of ['always', 'never']) {
  $(id).value = store.get(id);
  $(id).addEventListener('input', () => { store.set(id, $(id).value); reflag(); });
}
// Settings are remembered for next time.
for (const id of ['lang', 'model', 'split', 'ai', 'compat', 'pad']) {
  const box = $(id), key = box.type === 'checkbox' ? 'checked' : 'value', saved = store.get(id);
  if (saved) box[key] = key === 'checked' ? saved === 'true' : saved;
  box.addEventListener('change', () => store.set(id, box[key]));
}
const lists = () => [parseList($('always').value), parseList($('never').value)];

function fmt(t) {
  const tenths = Math.round(t * 10); // round first, so 59.97 shows as 1:00.0
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

// ---- status text and loading bars ----
let stage = '', since = 0;
function timeLeft(text) {
  const found = text.match(/(\d+)%/);
  if (!found) { stage = ''; return ''; } // the next percentage starts a new estimate
  const name = text.slice(0, found.index), done = found[1] / 100;
  if (name !== stage) { stage = name; since = Date.now(); return ''; }
  const spent = (Date.now() - since) / 1000, left = spent * (1 - done) / done;
  if (spent < 10 || done < 0.05 || left < 5) return '';
  return left < 90 ? ` (about ${Math.ceil(left / 10) * 10} seconds left)` : ` (about ${Math.round(left / 60)} minutes left)`;
}
// A percentage in the text fills the bar; otherwise it just moves.
function showProgress(bar, text, busy) {
  const percent = text.match(/(\d+)%/);
  bar.hidden = !busy;
  if (percent) bar.value = Number(percent[1]) / 100;
  else bar.removeAttribute('value');
}
const status = (text, busy = false) => {
  $('status').textContent = busy ? text + timeLeft(text) : text;
  showProgress($('findbar'), text, busy);
};
const makeStatus = (text, busy = false) => {
  $('makestatus').textContent = text;
  showProgress($('makebar'), text, busy);
};

// ---- picking a song ----
$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  stopMaking(); makeStatus(''); clearSuggestions(); status('');
  audio = music = env = null; words = []; manual = []; setMark(null);
  const guess = guessSong(file?.name || '');
  $('artist').value = guess.artist; $('title').value = guess.title;
  $('review').hidden = true;
  $('go').disabled = !file;
  const player = $('original');
  URL.revokeObjectURL(player.src);
  if (file) player.src = URL.createObjectURL(file);
  else player.removeAttribute('src');
});

async function readSong(file) {
  const ctx = new AudioContext({ sampleRate: 44100 }); // a rate MP3 supports
  try { return await ctx.decodeAudioData(await file.arrayBuffer()); }
  finally { ctx.close(); }
}

async function mono16k(buffer) {
  const ctx = new OfflineAudioContext(1, Math.ceil(buffer.duration * 16000), 16000);
  const src = ctx.createBufferSource();
  src.buffer = buffer; src.connect(ctx.destination); src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

// ---- finding the words ----
function setBusy(on) {
  $('go').disabled = on || !$('file').files.length;
  $('file').disabled = on;
  $('cancel').hidden = !on;
}

function stopWork() {
  job++;
  splitter?.terminate(); worker?.terminate();
  splitter = worker = null;
  setBusy(false);
}
$('cancel').addEventListener('click', () => { stopWork(); status('Cancelled.'); });
addEventListener('beforeunload', e => { if (!$('cancel').hidden) { e.preventDefault(); e.returnValue = ''; } });

function fail(text) {
  stopWork();
  status('Something went wrong: ' + text);
}

// Sends a job to a background worker and waits for the answer.
function ask(task, message, cannotStart) {
  return new Promise((resolve, reject) => {
    task.onerror = () => reject(new Error(cannotStart));
    task.onmessage = ({ data }) => {
      if (data.type === 'status') status(data.text, true);
      else if (data.type === 'error') reject(Object.assign(new Error(data.text), { gpu: data.gpu }));
      else resolve(data);
    };
    task.postMessage(message);
  });
}

// The AI libraries cannot recover from a graphics chip error inside the same
// worker, so the retry without the chip has to start a fresh one.
const noGpu = {};
async function retryWithoutGpu(part, attempt) {
  try { return await attempt($('compat').checked || !!noGpu[part]); }
  catch (err) {
    if (!err.gpu) throw err;
    noGpu[part] = true; // remembered until the page is reloaded
    status('The graphics chip had a problem. Trying again without it…', true);
    return attempt(true);
  }
}

// Returns the music without the voice, as [left, right].
const splitMusic = channels => retryWithoutGpu('split', async compat => {
  splitter = new Worker('./separate.js', { type: 'module' });
  try { return (await ask(splitter, { mix: channels, compat }, 'it could not start')).music; }
  finally { splitter?.terminate(); splitter = null; }
});

// The speech worker is kept, so the next song does not reload the model.
const listen = (samples, languages) => retryWithoutGpu('listen', async compat => {
  worker ||= new Worker('./worker.js', { type: 'module' });
  const message = { audio: samples, model: $('model').value, compat, languages };
  try { return (await ask(worker, message, 'speech recognition could not start. Check your internet connection and try again.')).passes; }
  catch (err) { worker?.terminate(); worker = null; throw err; }
});

const stereo = buffer => [0, 1].map(c => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));

// The voice on its own is what the song has minus the music.
function voiceOnly() {
  const voice = new AudioBuffer({ numberOfChannels: 2, length: audio.length, sampleRate: audio.sampleRate });
  stereo(audio).forEach((mix, c) => voice.copyToChannel(mix.map((v, i) => v - music[c][i]), c));
  return voice;
}

$('go').addEventListener('click', async () => {
  const run = ++job;
  const stale = () => run !== job; // cancelled while we were waiting
  const problems = [];
  setBusy(true); $('review').hidden = true; stage = '';
  try {
    const file = $('file').files[0];
    songName = file.name.replace(/\.[^.]+$/, '');
    status('Loading your song…', true);
    const song = await readSong(file);
    if (stale()) return;
    audio = song; music = env = null; words = [];
    clearSuggestions(); stopMaking(); makeStatus('');
    const title = $('title').value.trim();
    const search = title
      ? findLyrics($('artist').value.trim(), title, audio.duration)
          .catch(() => { problems.push('The lyrics search could not be reached.'); return null; })
      : null;
    if ($('split').checked) {
      try {
        music = await splitMusic(stereo(audio));
      } catch (err) {
        problems.push(`Voice separation did not work (${err.message}), so the music cannot be kept.`);
      }
    }
    if (stale()) return;
    status('Getting ready to listen…', true);
    const voice = music ? voiceOnly() : null;
    if (voice) env = envelope(voice.getChannelData(0), voice.getChannelData(1), voice.sampleRate);
    const samples = await mono16k(voice || audio);
    if (stale()) return;
    const lang = $('lang').value;
    const passes = await listen(samples, lang === 'both' ? ['english', 'spanish'] : [lang]);
    if (stale()) return;
    if (search) status('Looking up the lyrics…', true);
    const found = await search;
    if (stale()) return;
    if (found && !found.length) problems.push('No lyrics found for that artist and title.');
    status('Matching the words…', true);
    await new Promise(r => setTimeout(r, 30)); // let the page update first
    if (stale()) return;
    finish(passes, found, problems);
  } catch (err) {
    if (!stale()) fail(err.name === 'EncodingError' ? 'this file type could not be read. Try MP3 or WAV.' : err.message);
  }
});

function toWord(chunk) {
  const [a, b] = chunk.timestamp;
  const start = Math.min(Math.max(a ?? 0, 0), audio.duration);
  const end = Math.min(Math.max(b ?? start + 0.5, start + 0.2), audio.duration); // never zero length
  return { text: chunk.text.trim(), start, end };
}
// Leaves out "♪", "..." and tags like [Music].
const isWord = w => /[\p{L}\p{N}*]/u.test(w.text) && !/^\[.*\]$/.test(w.text);

function finish(raw, candidates, problems) {
  const passes = raw.map(p => p.map(toWord).filter(isWord));
  const [always, never] = lists();
  const flagged = w => classify(w.text, always, never);
  let main = 0, found = null;
  if (candidates?.length) {
    const isBad = text => classify(text, always, never) === 'bad';
    const best = bestMatch(candidates, passes, audio.duration, { env, isBad });
    if (best.matched >= 0.25) {
      found = best.words; main = best.pass;
      problems.push(`Using lyrics for "${best.label}" (${Math.round(best.matched * 100)}% of the words matched).`);
    } else problems.push('The lyrics that were found did not match this song, so they were not used.');
  }
  const merged = [...(found || passes[0] || [])];
  // Mixed songs: add anything bad that only the other language caught.
  passes.forEach((pass, i) => {
    if (i === main) return;
    for (const extra of pass) {
      if (flagged(extra) && !merged.some(w => flagged(w) && w.start < extra.end && extra.start < w.end)) merged.push(extra);
    }
  });
  words = merged.sort((a, b) => a.start - b.start).map(w => ({ ...w, on: false, level: null }));
  reflag();
  findSuggestive();
  $('mode').querySelector('[value=music]').disabled = !music;
  const wanted = store.get('mode') || 'music';
  $('mode').value = wanted === 'music' && !music ? 'mute' : wanted;
  setBusy(false);
  $('review').hidden = false;
  const count = words.filter(w => w.on).length;
  status([words.length ? `Done! ${count} word(s) marked to censor. Check them below.` : 'No words were recognized. You can still add times by hand.', ...problems].join(' '));
}

// ---- suggestive lines ----
function clearSuggestions() {
  rater?.terminate();
  suggested = [];
  $('linestatus').textContent = '';
}

function findSuggestive() {
  const lines = toLines(words);
  suggested = phraseFlags(lines);
  const ai = $('ai').checked && lines.length > 0;
  const note = text => { $('linestatus').textContent = text; };
  if (ai) note('Starting the AI check…');
  draw();
  if (!ai) return;
  worker?.terminate(); worker = null; // free memory before loading another model
  rater = new Worker('./rate.js', { type: 'module' });
  rater.onerror = () => note('The AI check could not start.');
  rater.onmessage = ({ data }) => {
    if (data.type === 'status') return note(data.text);
    rater.terminate();
    if (data.type === 'error') return note('The AI check failed: ' + data.text);
    for (const { i, why } of data.hits) {
      const flag = toFlag(lines[i], why);
      if (!suggested.some(s => s.start === flag.start)) suggested.push(flag);
    }
    suggested.sort((a, b) => a.start - b.start);
    note(suggested.length ? 'AI check finished.' : 'AI check finished. None found.');
    drawLines(); // not draw(), so a clean version already made stays on screen
  };
  rater.postMessage({ lines: lines.map(l => l.map(w => w.text).join(' ')) });
}

// ---- checking the words ----
function preview(start, end) {
  const player = $('original');
  previewFrom = Math.max(0, start - 1.5);
  stopAt = end + 1;
  player.currentTime = previewFrom;
  player.play();
}
$('original').addEventListener('timeupdate', () => {
  if (stopAt !== null && $('original').currentTime >= stopAt) { stopAt = null; $('original').pause(); }
});
$('original').addEventListener('seeking', () => { // moved by hand: let it keep playing
  if (Math.abs($('original').currentTime - previewFrom) > 0.1) stopAt = null;
});

const empty = text => [el('li', { textContent: text })];

function drawLines() {
  const items = suggested.map(s => {
    const li = el('li');
    li.append(
      button(`▶ ${fmt(s.start)}`, () => preview(s.start, s.end)),
      ` ${s.text} (${s.why}) `,
      button(s.on ? '✓ Censoring line' : 'Censor line', () => { s.on = !s.on; draw(); }, s.on ? 'picked' : ''),
    );
    return li;
  });
  // While the AI check is running or done, its own message says what happened.
  $('lines').replaceChildren(...(items.length || $('linestatus').textContent ? items : empty('None found.')));
}

function reflag() {
  const [always, never] = lists();
  const inPhrase = phraseIndexes(words.map(w => w.text), parsePhrases($('always').value));
  words.forEach((w, i) => {
    const level = inPhrase.has(i) ? 'bad' : classify(w.text, always, never);
    if (level !== w.level) { w.level = level; w.on = level === 'bad'; }
  });
  draw();
}

function draw() {
  drawLines();
  const inLine = w => suggested.some(s => s.on && w.start >= s.start && w.start < s.end);
  $('transcript').replaceChildren(...words.map((w, i) => {
    const b = button(w.text + (w.guessed ? ' ?' : ''), () => { w.on = !w.on; draw(); $('transcript').children[i].focus(); },
      w.on ? 'cut' : inLine(w) ? 'linecut' : w.level ? 'maybe' : '');
    b.title = `${fmt(w.start)} – ${fmt(w.end)}`;
    b.setAttribute('aria-pressed', w.on);
    return b;
  }));
  const rows = [
    ...words.filter(w => w.on || w.level).map(word => ({ start: word.start, end: word.end, word })),
    ...manual.map(spot => ({ start: spot.start, end: spot.end, spot })),
  ].sort((a, b) => a.start - b.start);
  const items = rows.map(({ start, end, word, spot }) => {
    const li = el('li');
    li.append(button(`▶ ${fmt(start)}`, () => preview(start, end)), ' ');
    if (spot) {
      li.append(`Added by hand (until ${fmt(end)}) `, button('Remove', () => { manual.splice(manual.indexOf(spot), 1); draw(); }));
    } else {
      const longer = word.extra ? ` (+${word.extra.toFixed(1)}s)` : '';
      li.append(`${word.text}${word.on ? longer : ' (not censored)'} `,
        button(word.on ? 'Keep it' : 'Censor it', () => { word.on = !word.on; draw(); }));
      if (word.on) li.append(' ', button('Cut longer', () => { word.extra = (word.extra || 0) + 0.2; draw(); }));
    }
    return li;
  });
  $('flags').replaceChildren(...(items.length ? items : empty('No bad words found.')));
  $('guessnote').hidden = !words.some(w => w.guessed);
  $('allmaybe').hidden = !words.some(w => w.level === 'maybe' && !w.on);
  outdated();
}
$('allmaybe').addEventListener('click', () => {
  for (const w of words) if (w.level === 'maybe') w.on = true;
  draw();
});

function setMark(time) {
  from = time;
  $('mark').textContent = time === null ? 'Start censoring here' : `Stop censoring here (started ${fmt(time)})`;
}
$('mark').addEventListener('click', () => {
  const t = $('original').currentTime;
  if (from === null) { stopAt = null; return setMark(t); }
  if (t !== from) manual.push({ start: Math.min(from, t), end: Math.max(from, t) });
  setMark(null);
  draw();
});

// ---- making the clean song ----
function stopMaking() {
  maker?.terminate();
  maker = null;
  $('make').disabled = false;
  $('make').textContent = 'Make clean version';
}

// A finished MP3 no longer matches once anything changes.
function outdated() {
  stopMaking(); makeStatus('');
  $('clean').pause();
  $('clean').hidden = $('download').hidden = true;
}
$('pad').addEventListener('input', outdated);
$('mode').addEventListener('change', () => { store.set('mode', $('mode').value); outdated(); });

$('make').addEventListener('click', () => {
  // Found words are widened to where the voice pauses; spots marked by hand stay as marked.
  const widen = w => {
    const [a, b] = env ? snap(w.start, w.end, env) : [w.start, w.end];
    return [a - (w.extra || 0), b + (w.extra || 0)];
  };
  const picked = [
    ...[...words, ...suggested].filter(w => w.on).map(widen),
    ...manual.map(m => [m.start, m.end]),
  ];
  const pad = Math.min(Math.max(Number($('pad').value) || 0, 0), 1000) / 1000;
  const ranges = mergeRanges(picked, pad, audio.duration);
  outdated();
  if (!ranges.length) return makeStatus('Nothing is selected yet. Click a word above, or mark a spot by hand.');
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
  $('make').disabled = true;
  $('make').textContent = 'Working…';
  makeStatus('Making your clean song…', true);
  const failed = text => { stopMaking(); makeStatus('Something went wrong: ' + text); };
  maker = new Worker('./make.js', { type: 'module' });
  maker.onerror = () => failed('could not start. Refresh the page and try again.');
  maker.onmessage = ({ data }) => {
    if (data.type === 'progress') return makeStatus(`Making your clean song: ${data.percent}%`, true);
    if (data.type === 'error') return failed(data.text);
    stopMaking();
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(data.blob);
    $('clean').src = url; $('clean').hidden = false;
    $('download').href = url; $('download').download = `${songName} (clean).mp3`; $('download').hidden = false;
    makeStatus(`Done! ${ranges.length} spot(s) censored. Listen to it before you share it.`);
  };
  maker.postMessage({ channels, music, sampleRate: audio.sampleRate, ranges, mode: $('mode').value });
});

window.appReady = true; // index.html shows a warning if this is never reached
