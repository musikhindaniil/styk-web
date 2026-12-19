import { analyzeStems } from './spectrum.js?v=20261220-1';
import { estimateKey, backingKey } from './tonality.js?v=20261220-1';
import { profiles, applyLevels, blendOriginal, activeRms } from './mixing.js?v=20261220-1';
import { fingerprint, readStems, saveStems } from './stem-cache.js?v=20261220-1';
const rate = 44100;
const audio = new Map();
const originals = new Map();
const gainByPart = { vocals: .12, drums: .09, bass: .08, other: .1, mix: .15 };
let worker, previewWorker, previewFailed = false;
const backendKey = 'styk-core-v1-' + globalThis.crossOriginIsolated;

function channelPair(buffer) {
  return [buffer.getChannelData(0).slice(), buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1)).slice()];
}

async function decode(bytes) {
  return new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes);
}

export function estimateTempo(samples) {
  const hop = 441;
  const count = Math.floor(samples.length / hop);
  const pulses = new Float32Array(count);
  let previous = 0;
  for (let frame = 0; frame < count; frame++) {
    let energy = 0;
    for (let i = frame * hop; i < (frame + 1) * hop; i += 4) energy += samples[i] ** 2;
    const next = Math.sqrt(energy);
    pulses[frame] = Math.max(0, next - previous);
    previous = next;
  }
  let best = 0, lag = 0;
  for (let candidate = 34; candidate <= 100; candidate++) {
    let dot = 0, x = 0, y = 0;
    for (let i = candidate; i < count; i++) {
      const a = pulses[i], b = pulses[i - candidate];
      dot += a * b; x += a * a; y += b * b;
    }
    const score = dot / (Math.sqrt(x * y) || 1);
    if (score > best + .005) { best = score; lag = candidate; }
  }
  if (best < .22 || !lag) return { bpm: 0, beats: [] };
  // A 10 ms lag rounded to a whole frame drifts by several beats on
  // long tracks. Fold onsets at nearby fractional periods and retain the
  // phase that consistently gathers the strongest attacks.
  let peak = 0, offset = 0, period = lag;
  const bins = new Float64Array(103);
  for (let k = -75; k <= 75; k++) {
    const candidate = lag + k / 100;
    const width = Math.round(candidate);
    bins.fill(0);
    for (let j = 0; j < count; j++) {
      const phase = Math.round(j - Math.floor(j / candidate) * candidate);
      bins[phase % width] += pulses[j];
    }
    for (let j = 0; j < width; j++) {
      const weight = bins[j] + .65 * (bins[(j+1)%width] + bins[(j+width-1)%width]);
      const score = weight / (1 + .0004 * Math.abs(k));
      if (score > peak) { peak = score; offset = j; period = candidate; }
    }
  }
  const beats = [], accents = [0, 0, 0, 0];
  for (let at = offset; at < count; at += period) {
    const i = Math.round(at);
    const onset = Math.max(pulses[i-1] || 0, pulses[i] || 0, pulses[i+1] || 0);
    accents[beats.length % 4] += onset;
    beats.push(Number((at/100).toFixed(4)));
  }
  const ranked = accents.map((value, phase) => ({value, phase})).sort((a, b) => b.value - a.value);
  const downbeatPhase = ranked[0].phase;
  const downbeatConfidence = (ranked[0].value - ranked[1].value) / (ranked[0].value || 1);
  return { bpm: Math.round(60000 / period) / 10, beats, beatConfidence: best, downbeatPhase, downbeatConfidence };
}

function peaks(samples) {
  return Array.from({ length: 600 }, (_, index) => {
    let peak = 0;
    const start = Math.floor(samples.length * index / 600);
    const end = Math.floor(samples.length * (index + 1) / 600);
    for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  });
}

// Score the whole excerpt, so an isolated loud hit followed by silence
// cannot win over a consistently active passage. Sample non-periodically
// with respect to the 100 Hz frame grid used for beat detection.
function loudStart(samples, seconds = 8) {
  const hop = rate / 4;
  const energy = [];
  for (let i = 0; i < samples.length; i += hop) {
    let sum = 0;
    for (let j = i; j < Math.min(i+hop,samples.length); j += 23) sum += samples[j] ** 2;
    energy.push(Math.sqrt(sum));
  }
  const width = Math.max(1,Math.round(seconds * 4));
  let best = 0, offset = 0;
  for (let i = 0; i <= energy.length - width; i++) {
    let score = 0;
    for (let j = 0; j < width; j++) score += energy[i+j] * (j < 8 ? 1.5 : 1);
    if (score > best) { best = score; offset = i; }
  }
  return offset / 4;
}

// Foreground and background jobs share one model at a time to bound memory use.
function separate(samples, onProgress, preview, signal) {
  signal?.throwIfAborted();
  if (worker && previewWorker !== preview) {
    worker.terminate();
    worker = undefined;
  }
  previewWorker = preview;
  const current = worker ||= new Worker(new URL(preview ? './preview.js?v=20261220-1' : './separator.js?v=20261220-1', import.meta.url), {type:'module'});
  const channels = samples.map(channel => channel.slice());
  return new Promise((resolve, reject) => {
    function cleanup() {
      current.removeEventListener('message', update);
      current.removeEventListener('error', failure);
      signal?.removeEventListener('abort', failure);
    }
    function failure() {
      cleanup();
      current.terminate();
      if (current === worker) worker = undefined;
      reject(signal?.reason || new Error('Не удалось разделить песню. Проверьте интернет и свободную память.'));
    }
    function update({data}) {
      if (data.progress) {
        if (data.progress.stage === 'backend') {
          try { localStorage.setItem(backendKey, data.progress.mode); } catch {}
        }
        onProgress(data.progress);
        return;
      }
      if (data.error) { console.warn(data.error); failure(); return; }
      cleanup();
      resolve(data.stems);
    }
    current.addEventListener('message', update);
    current.addEventListener('error', failure);
    signal?.addEventListener('abort', failure, {once:true});
    let preferred;
    try { preferred = localStorage.getItem(backendKey); } catch {}
    current.postMessage({channels, preferred}, channels.map(channel => channel.buffer));
  });
}

export async function inspectTrack(file, id) {
  const bytes = await file.arrayBuffer();
  const hash = fingerprint(bytes);
  const decoded = await decode(bytes).catch(() => { throw new Error('Браузер не смог открыть аудио. Попробуйте WAV или MP3.'); });
  if (decoded.duration < 1) throw new Error('Запись короче одной секунды. Выберите более длинный файл.');
  if (decoded.duration > 480) throw new Error('Длина записи должна быть не больше 8 минут.');
  const mix = channelPair(decoded);
  const wave = peaks(mix[0]);
  const right = peaks(mix[1]), leftPeak = Math.max(...wave);
  for (let i=0;i<wave.length;i++) wave[i] = Math.max(wave[i],right[i]);
  if (Math.max(...wave) < .0001) throw new Error('В файле нет слышимого звука.');
  const analysis = Math.max(...right) > leftPeak * 2 ? mix[1] : mix[0];
  const info = { ...estimateTempo(analysis), wave, duration: decoded.duration, start: loudStart(analysis, Math.min(30, decoded.duration)), ...estimateKey(analysis) };
  originals.set(id, { mix, info, analysisChannel:mix.indexOf(analysis), hash: await hash, fragments: new Map() });
  return info;
}

export function originalInfo(id) {
  return originals.get(id)?.info;
}

export async function separateTrack(sourceId, id, range, update, {preview = false, signal} = {}) {
  signal?.throwIfAborted();
  const source = originals.get(sourceId);
  if (!source) throw new Error('Добавьте исходный файл снова.');
  const from = Math.max(0, Math.round(range.start * rate));
  const to = Math.min(source.mix[0].length, Math.ceil(range.end * rate));
  const rangeKey = `${from}:${to}`;
  const draftKey = 'preview:' + rangeKey;
  const cached = source.fragments.get(rangeKey) || (preview && source.fragments.get(draftKey));
  if (cached) {
    audio.set(id, audio.get(cached.id));
    return cached.info;
  }
  const mix = source.mix.map(channel => from === 0 && to === channel.length ? channel : channel.slice(from, to));
  const duration = mix[0].length / rate;
  update('Проверяю сохранённые партии…');
  let stems = await readStems(source.hash, from, to);
  signal?.throwIfAborted();
  let draft = false;
  if (stems) {
    update('Открываю готовые партии…');
  } else {
    const progressText = progress => {
      if (progress.stage === 'download') update('Загружаю модель · ' + (progress.total ? Math.round(100 * progress.loaded / progress.total) + '%' : (progress.loaded / 1024**2).toFixed(0) + ' МБ'));
      else if (progress.stage === 'prepare') update('Подготавливаю модель · ' + progress.backend);
      else if (progress.stage === 'separate') update('Разделяю партии · ' + progress.percent + '%' + (progress.backend ? ' · ' + progress.backend : ''));
    };
    if (preview && !previewFailed) {
      try {
        update('Готовлю черновик…');
        stems = await separate(mix, progressText, true, signal);
        draft = true;
      } catch (error) {
        signal?.throwIfAborted();
        console.warn(error);
        previewFailed = true;
        update('Быстрый режим недоступен. Готовлю улучшенные партии…');
      }
    }
    if (!draft) {
      stems = await separate(mix, progressText, false, signal);
      await saveStems(source.hash, from, to, stems);
    }
  }
  update('Анализирую аккорды и баланс частот…');
  const sourceStart = from / rate;
  const {beats, downbeatPhase = 0} = source.info;
  const firstBeat = beats.findIndex(beat => beat >= sourceStart);
  const localBeats = firstBeat < 0 ? [] : beats.slice(firstBeat).filter(beat => beat < sourceStart + duration).map(beat => beat - sourceStart);
  audio.set(id, { ...stems, mix });
  // Both separation passes use the same original audio and tonal estimate.
  const previous = source.fragments.get(draftKey)?.info;
  const tonality = previous ? {key:previous.key, confidence:previous.confidence}
    : from===0 && to===source.mix[0].length ? {} : estimateKey(mix[source.analysisChannel]);
  const info = { ...source.info, ...tonality, beats: localBeats, downbeatPhase: firstBeat < 0 ? 0 : (downbeatPhase - firstBeat % 4 + 4) % 4,
    spectrum: await analyzeStems(stems,source.analysisChannel,signal),
    backing: backingKey(stems.other[source.analysisChannel]),
    profiles: profiles(stems), wave: peaks(mix[0]), duration, start: loudStart(mix[0]), voice: loudStart(stems.vocals[0]),
    sourceStart, fullDuration: source.info.duration, status: 'ok', draft };
  source.fragments.set(draft ? draftKey : rangeKey, { id, info });
  return info;
}

export async function renderOriginal(track, seconds) {
  const original = originals.get(track.sourceId);
  const pair = original?.mix ?? (await samplesFor(track.id)).mix;
  const start = track.a + (original ? track.sourceStart || 0 : 0);
  const from = Math.round(start * rate);
  const length = Math.max(0, Math.min(Math.ceil(seconds * rate), pair[0].length - from));
  if (!length) throw new Error('Сдвиньте начало дорожки левее.');
  return wav({length, getChannelData: channel => pair[channel].subarray(from, from + length)});
}

const demoIds = ['e517babc1234e517babc123400112233', 'fa18cdef4321fa18cdef432100112233'];

export async function demoTracks() {
  const result = [];
  for (const [i,id] of demoIds.entries()) {
    const parts = await samplesFor(id);
    const duration = parts.mix[0].length / rate;
    result.push({ spectrum:await analyzeStems(parts), id, name: ['Неон', 'Полночь'][i], status: 'ok', duration, bpm: 120, ...estimateKey(parts.mix[0]),
      beats: Array.from({length: duration * 2}, (_, j) => j / 2), downbeatPhase: 0,
      downbeatConfidence: 1, sync: true, profiles: profiles(parts), wave: peaks(parts.mix[0]), mask: i ? 14 : 1,
      start: 0, voice: 0, a: 0, delay: 0, vol: 100 });
  }
  return result;
}

async function samplesFor(id) {
  if (audio.has(id)) return audio.get(id);
  const record = demoIds.includes(id) ? null : await trackRecord(id);
  if (record) return record;
  if (!demoIds.includes(id)) {
    throw new Error('Дорожка больше не доступна в этом браузере. Добавьте исходный файл снова.');
  }
  const recordEntries = await Promise.all(Object.keys(gainByPart).map(async part => {
    const response = await fetch(new URL('./demo/' + id + '/' + part + '.wav', import.meta.url));
    if (!response.ok) throw new Error('Не удалось загрузить учебную дорожку.');
    return [part, channelPair(await decode(await response.arrayBuffer()))];
  }));
  const demo = Object.fromEntries(recordEntries);
  audio.set(id, demo);
  return demo;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('styk-browser-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function trackRecord(id) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('tracks').objectStore('tracks').get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function persist(tracks) {
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('tracks', 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      for (const { id } of tracks) if (!demoIds.includes(id) && audio.has(id)) tx.objectStore('tracks').put(audio.get(id), id);
    });
  } finally { db.close(); }
}

function wav(buffer) {
  const length = buffer.length;
  const wavData = new ArrayBuffer(44 + length * 4);
  const header = new DataView(wavData);
  for (const [offset, string] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
    for (let i = 0; i < 4; i++) header.setUint8(offset + i, string.charCodeAt(i));
  }
  for (const [offset, value] of [[4, 36 + length * 4], [16, 16], [24, rate], [28, rate * 4], [40, length * 4]]) header.setUint32(offset, value, true);
  for (const [offset, value] of [[20, 1], [22, 2], [32, 4], [34, 16]]) header.setUint16(offset, value, true);
  const pair = [buffer.getChannelData(0), buffer.getChannelData(1)];
  let peak = 0;
  for (const data of pair) for (const sample of data) peak = Math.max(peak, Math.abs(sample));
  if (peak < .00005) throw new Error('Выбранные партии здесь не слышны. Попробуйте другой фрагмент.');
  const gain = Math.min(1, .96 / peak);
  for (let i = 0; i < length; i++) {
    const fade = Math.min(1, i / 4410, (length - i - 1) / 4410);
    for (let ch = 0; ch < 2; ch++) header.setInt16(44 + i * 4 + ch * 2, pair[ch][i] * gain * fade * 32767, true);
  }
  return new Blob([wavData], { type: 'audio/wav' });
}

function changeTempo(worker, pair, speed, length, semitones = 0) {
  return new Promise((resolve, reject) => {
    worker.onmessage = event => resolve(event.data);
    worker.onerror = () => reject(new Error('Не удалось изменить темп или тональность дорожки.'));
    worker.postMessage({pair, speed, length, semitones}, pair.map(channel => channel.buffer));
  });
}

function applyEQ(ctx, source, eq = {}) {
  for (const [key, type, frequency] of [['low', 'lowshelf', 250], ['mid', 'peaking', 1000], ['high', 'highshelf', 4000]]) {
    if (!eq[key]) continue;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.gain.value = eq[key];
    source.connect(filter);
    source = filter;
  }
  source.connect(ctx.destination);
}

export async function renderMix({ length, tracks, meters }) {
  const ctx = new OfflineAudioContext(2, Math.round(rate * Math.max(1, length)), rate);
  let worker;
  try {
    for (const track of tracks) {
      const parts = await samplesFor(track.id);
      const from = Math.round(track.a * rate);
      const playbackRate = track.speed;
      const count = Math.min(parts.mix[0].length - from, Math.ceil((length - track.delay) * rate * playbackRate));
      if (count < 1) continue;
      const semitones = track.semitones || 0;
      const emptyPair = () => [new Float32Array(count), new Float32Array(count)];
      let pair = emptyPair(), drums;
      for (const part of track.parts) {
        const samples = parts[part].map(channel => channel.subarray(from, from + count));
        const handoff = part==='mix' && track.fade?.stems;
        const level = Math.min(3, gainByPart[part] / Math.max(.001, activeRms(samples)));
        if (handoff) {
          pair = samples.map(channel => channel.slice());
          blendOriginal(pair, parts, from, track, rate);
          for (const channel of pair) for (let i=0;i<count;i++) channel[i] *= level;
        } else {
          const target = semitones && part === 'drums' ? (drums = emptyPair()) : pair;
          for (let ch = 0; ch < 2; ch++) for (let i = 0; i < count; i++) target[ch][i] += samples[ch][i] * level;
        }
      }
      const stretch = Math.abs(playbackRate - 1) > .00001;
      if (stretch || semitones) {
        worker ||= new Worker(new URL('./stretch.js?v=20261220-1', import.meta.url), {type: 'module'});
        const frames = stretch ? Math.max(1, Math.round(count / playbackRate)) : count;
        pair = await changeTempo(worker, pair, playbackRate, frames, semitones);
        if (drums) {
          if (stretch) drums = await changeTempo(worker, drums, playbackRate, frames);
          for (let ch = 0; ch < 2; ch++) for (let i = 0; i < frames; i++) pair[ch][i] += drums[ch][i];
        }
      }
      const meter = applyLevels(pair, track.fade?.stems ? {...track,fade:null} : track, rate);
      meters?.set(track.id, meter);
      const buffer = ctx.createBuffer(2, pair[0].length, rate);
      pair.forEach((samples, channel) => buffer.copyToChannel(samples, channel));
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      applyEQ(ctx, source, track.eq);
      source.start(track.delay);
    }
  } finally { worker?.terminate(); }
  return wav(await ctx.startRendering());
}
