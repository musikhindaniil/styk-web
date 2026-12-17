const rate = 44100;
const audio = new Map();
const gainByPart = { vocals: .12, drums: .09, bass: .08, other: .1, mix: .15 };
let worker;

function channelPair(buffer) {
  return [buffer.getChannelData(0).slice(), buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1)).slice()];
}

async function decode(bytes) {
  return new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes);
}

function estimateTempo(samples) {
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
  let peak = 0, offset = 0;
  for (let i = 0; i < lag; i++) {
    let sum = 0;
    for (let j = i; j < count; j += lag) sum += pulses[j];
    if (sum > peak) { peak = sum; offset = i; }
  }
  const beats = [];
  for (let i = offset; i < count; i += lag) beats.push(i / 100);
  return { bpm: Math.round(60000 / lag) / 10, beats };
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

function loudStart(samples) {
  let best = 0, offset = 0;
  const stop = Math.max(0, samples.length - rate * 8);
  for (let a = 0; a <= stop; a += rate) {
    let energy = 0;
    for (let j = a; j < Math.min(samples.length, a + rate * 8); j += 441) energy += samples[j] ** 2;
    if (energy > best) { best = energy; offset = a; }
  }
  return offset / rate;
}

function separate(samples, onProgress) {
  worker ||= new Worker(new URL('./separator.js', import.meta.url), { type: 'module' });
  const channels = samples.map(channel => channel.slice());
  return new Promise((resolve, reject) => {
    const cleanup = () => { worker.removeEventListener('message', update); worker.removeEventListener('error', failure); };
    function failure() { cleanup(); worker.terminate(); worker = undefined; reject(new Error('Не удалось запустить разделение в браузере.')); }
    function update({data}) {
      if ('progress' in data) { onProgress(data.progress); return; }
      cleanup();
      if (data.error) { console.warn(data.error); reject(new Error('Модель не загрузилась или браузеру не хватило памяти. Попробуйте Chrome на компьютере.')); }
      else resolve(data.stems);
    }
    worker.addEventListener('message', update);
    worker.addEventListener('error', failure);
    worker.postMessage(channels, channels.map(channel => channel.buffer));
  });
}

export async function importTrack(file, id, update) {
  const decoded = await decode(await file.arrayBuffer()).catch(() => { throw new Error('Браузер не смог открыть аудио. Попробуйте WAV или MP3.'); });
  if (decoded.duration < 1) throw new Error('Запись короче одной секунды. Выберите более длинный файл.');
  if (decoded.duration > 480) throw new Error('Длина записи должна быть не больше 8 минут.');
  const mix = channelPair(decoded);
  const wave = peaks(mix[0]);
  if (Math.max(...wave) < .0001) throw new Error('В файле нет слышимого звука.');
  const timing = estimateTempo(mix[0]);
  update('Готовлю модель. При первом запуске скачивается около 166 МБ.');
  const stems = await separate(mix, progress => {
    if (progress.stage === 'download') update('Загружаю модель · ' + (progress.total ? Math.round(100 * progress.loaded / progress.total) + '%' : (progress.loaded / 1024**2).toFixed(0) + ' МБ'));
    else if (progress.stage === 'prepare') update('Подготавливаю модель…');
    else if (progress.stage === 'separate') update('Разделяю партии · ' + progress.percent + '%');
  });
  audio.set(id, { ...stems, mix });
  return { ...timing, wave, duration: decoded.duration, start: loudStart(mix[0]), voice: loudStart(stems.vocals[0]), key: null, confidence: 0, status: 'ok' };
}

async function samplesFor(id) {
  if (audio.has(id)) return audio.get(id);
  const record = await trackRecord(id);
  if (record) return record;
  if (!['e517babc1234e517babc123400112233', 'fa18cdef4321fa18cdef432100112233'].includes(id)) {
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
      for (const { id } of tracks) if (audio.has(id)) tx.objectStore('tracks').put(audio.get(id), id);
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

export async function renderMix({ length, tracks }) {
  const ctx = new OfflineAudioContext(2, Math.round(rate * Math.max(1, length)), rate);
  for (const track of tracks) {
    const parts = await samplesFor(track.id);
    for (const part of track.parts) {
      const pair = parts[part];
      const from = Math.round(track.a * rate);
      const playbackRate = track.speed;
      const count = Math.min(pair[0].length - from, Math.ceil((length - track.delay) * rate * playbackRate));
      if (count < 1) continue;
      const buffer = ctx.createBuffer(2, count, rate);
      let energy = 0;
      for (let ch = 0; ch < 2; ch++) {
        const data = pair[ch].subarray(from, from + count);
        buffer.copyToChannel(data, ch);
        for (let j = 0; j < data.length; j += 8) energy += data[j] ** 2;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = playbackRate;
      const gain = ctx.createGain();
      gain.gain.value = Math.min(3, gainByPart[part] / Math.max(.001, Math.sqrt(energy / (count / 4)))) * track.vol / 100;
      source.connect(gain).connect(ctx.destination);
      source.start(track.delay);
    }
  }
  return wav(await ctx.startRendering());
}
