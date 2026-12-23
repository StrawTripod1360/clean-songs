import { classify, parseList } from './words.js';
import { mergeRanges } from './censor.js';
import { guessSong, findLyrics, align } from './lyrics.js';
import { envelope, snap } from './timing.js';

const $ = id => document.getElementById(id);
let audio, words = [], manual = [], worker, url, songName;
let music, lyrics, env, notes = [];

const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
for (const id of ['always', 'never']) {
  $(id).value = store.get(id);
  $(id).addEventListener('input', () => { store.set(id, $(id).value); reflag(); });
}

const fmt = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
// Text plus a loading bar. A percentage in the text fills the bar; otherwise it just moves.
function showProgress(bar, text, busy) {
  const percent = text.match(/(\d+)%/);
  bar.hidden = !busy;
  if (percent) bar.value = Number(percent[1]) / 100;
  else bar.removeAttribute('value');
}
const status = (text, busy = false) => {
  $('status').textContent = text;
  showProgress($('findbar'), text, busy);
};
const makeStatus = (text, busy = false) => {
  $('makestatus').textContent = text;
  showProgress($('makebar'), text, busy);
};

$('file').addEventListener('change', () => {
  stopMaking(); makeStatus('');
  audio = null; music = null; env = null; words = []; manual = []; from = null;
  const guess = guessSong($('file').files[0]?.name || '');
  $('artist').value = guess.artist; $('title').value = guess.title;
  $('mark').textContent = 'Start censoring here';
  $('review').hidden = true;
  $('go').disabled = !$('file').files.length;
  status('');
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

function fail(text) {
  status('Something went wrong: ' + text);
  $('go').disabled = false; $('file').disabled = false;
  worker?.terminate(); worker = null;
}

// Returns the music without the voice, as [left, right].
function splitMusic(channels) {
  return new Promise((resolve, reject) => {
    const splitter = new Worker('./separate.js', { type: 'module' });
    const done = (fn, value) => { splitter.terminate(); fn(value); };
    splitter.onerror = () => done(reject, new Error('could not start'));
    splitter.onmessage = ({ data }) => {
      if (data.type === 'status') status(data.text, true);
      else if (data.type === 'error') done(reject, new Error(data.text));
      else done(resolve, data.music);
    };
    splitter.postMessage({ mix: channels, compat: $('compat').checked });
  });
}

// The voice on its own is what the song has minus the music.
function voiceOnly() {
  const voice = new AudioBuffer({ numberOfChannels: 2, length: audio.length, sampleRate: audio.sampleRate });
  for (let c = 0; c < 2; c++) {
    const mix = audio.getChannelData(Math.min(c, audio.numberOfChannels - 1));
    voice.copyToChannel(mix.map((v, i) => v - music[c][i]), c);
  }
  return voice;
}

$('go').addEventListener('click', async () => {
  $('go').disabled = true; $('file').disabled = true; $('review').hidden = true;
  try {
    const file = $('file').files[0];
    songName = file.name.replace(/\.[^.]+$/, '');
    status('Loading your song…', true);
    audio = await readSong(file);
    notes = []; music = null; lyrics = null; env = null;
    const title = $('title').value.trim();
    const search = title
      ? findLyrics($('artist').value.trim(), title, audio.duration).then(
          found => { lyrics = found; if (!found) notes.push('No lyrics found for that artist and title.'); },
          () => notes.push('The lyrics search could not be reached.'))
      : null;
    if ($('split').checked) {
      try {
        music = await splitMusic([0, 1].map(c => audio.getChannelData(Math.min(c, audio.numberOfChannels - 1))));
      } catch (err) {
        notes.push(`Voice separation did not work (${err.message}), so the music cannot be kept.`);
      }
    }
    status('Getting ready to listen…', true);
    const voice = music ? voiceOnly() : null;
    if (voice) env = envelope(voice.getChannelData(0), voice.getChannelData(1), voice.sampleRate);
    const samples = await mono16k(voice || audio);
    await search;
    worker ||= new Worker('./worker.js', { type: 'module' });
    worker.onerror = () => fail('could not start speech recognition. Check your internet connection and try again.');
    worker.onmessage = ({ data }) => {
      if (data.type === 'status') status(data.text, true);
      else if (data.type === 'error') fail(data.text);
      else finish(data.passes);
    };
    const lang = $('lang').value;
    worker.postMessage({
      audio: samples, model: $('model').value, compat: $('compat').checked,
      languages: lang === 'both' ? ['english', 'spanish'] : [lang],
    }, [samples.buffer]);
  } catch (err) {
    fail(err.name === 'EncodingError' ? 'this file type could not be read. Try MP3 or WAV.' : err.message);
  }
});

function toWord(chunk) {
  const [start, end] = chunk.timestamp;
  return { text: chunk.text.trim(), start, end: end ?? Math.min(start + 0.5, audio.duration), on: false, level: null };
}

function isBad(text) {
  return classify(text, parseList($('always').value), parseList($('never').value)) === 'bad';
}

function finish(passes) {
  words = passes[0].map(toWord);
  // Mixed songs: add anything bad that only the second language pass caught.
  for (const extra of (passes[1] || []).map(toWord)) {
    if (!classify(extra.text)) continue;
    const clash = words.filter(w => w.start < extra.end && extra.start < w.end);
    if (!clash.some(w => classify(w.text))) words.push(extra);
  }
  words.sort((a, b) => a.start - b.start);
  if (lyrics) {
    const result = align(lyrics.lines, words, audio.duration, { env, isBad });
    if (result.matched < 0.25) {
      notes.push(`Lyrics for "${lyrics.label}" did not match this song, so they were not used.`);
    } else {
      words = result.words.map(w => ({ ...w, on: false, level: null }));
      notes.push(`Using lyrics for "${lyrics.label}" (${Math.round(result.matched * 100)}% of the words matched).`);
    }
  }
  reflag();
  const keep = $('mode').querySelector('[value=music]');
  keep.disabled = !music;
  $('mode').value = music ? 'music' : 'mute';
  $('file').disabled = false; $('go').disabled = false;
  $('review').hidden = false;
  status([words.length ? 'Done. Check the words below, then download.' : 'No words were recognized. You can still add times by hand.', ...notes].join(' '));
}

function reflag() {
  const always = parseList($('always').value), never = parseList($('never').value);
  for (const w of words) {
    const level = classify(w.text, always, never);
    if (level !== w.level) { w.level = level; w.on = level === 'bad'; }
  }
  draw();
}

function draw() {
  $('transcript').replaceChildren(...words.map(w => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = w.text + (w.guessed ? ' ?' : '');
    b.title = `${fmt(w.start)} – ${fmt(w.end)}`;
    b.className = w.on ? 'cut' : w.level ? 'maybe' : '';
    b.setAttribute('aria-pressed', w.on);
    b.onclick = () => { w.on = !w.on; draw(); };
    return b;
  }));
  const picked = [
    ...words.filter(w => w.on || w.level).map(w => ({ ...w, label: w.text + (w.on ? '' : ' (not censored)') })),
    ...manual.map((m, i) => ({ ...m, label: 'Added by hand', i })),
  ].sort((a, b) => a.start - b.start);
  $('flags').replaceChildren(...picked.map(p => {
    const li = document.createElement('li');
    const play = document.createElement('button');
    play.type = 'button'; play.textContent = `▶ ${fmt(p.start)}`;
    play.onclick = () => { $('original').currentTime = Math.max(0, p.start - 1); $('original').play(); };
    li.append(play, ' ' + p.label);
    if (p.i !== undefined) {
      const del = document.createElement('button');
      del.type = 'button'; del.textContent = 'Remove';
      del.onclick = () => { manual.splice(p.i, 1); draw(); };
      li.append(' ', del);
    }
    return li;
  }));
  $('clean').hidden = $('download').hidden = true;
  $('clean').pause();
  stopMaking();
  makeStatus('');
}

$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  URL.revokeObjectURL($('original').src);
  if (file) $('original').src = URL.createObjectURL(file);
});

let from = null;
$('mark').addEventListener('click', () => {
  const t = $('original').currentTime;
  if (from === null) { from = t; $('mark').textContent = `Stop censoring here (started ${fmt(t)})`; return; }
  if (t !== from) manual.push({ start: Math.min(from, t), end: Math.max(from, t) });
  from = null; $('mark').textContent = 'Start censoring here';
  draw();
});

let maker;
function stopMaking() {
  maker?.terminate();
  maker = null;
  $('make').disabled = false;
  $('make').textContent = 'Make clean version';
}

$('make').addEventListener('click', () => {
  // Detected words are widened to where the voice pauses; spots marked by hand stay as marked.
  const picked = [
    ...words.filter(w => w.on).map(w => env ? snap(w.start, w.end, env) : [w.start, w.end]),
    ...manual.map(w => [w.start, w.end]),
  ];
  const ranges = mergeRanges(picked, Number($('pad').value) / 1000, audio.duration);
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
  $('clean').pause();
  $('clean').hidden = $('download').hidden = true;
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
