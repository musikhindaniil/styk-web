// Open-Unmix UMX-HQ. Keep the phase of the stereo mix and normalize all
// four magnitude estimates together, without an iterative Wiener filter.
import { RealFft } from './dsp/fft.js';
import { hannPeriodic } from './dsp/spectrogram.js';

const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const revisions = {
  drums: '47785d6b58acbda9a4db7f37f63703ac512e45aa',
  bass: '1e980d2915fe2c822925b2608d6d8e815d8d90e2',
  other: '5b743f7c74e1949ab43ba12077b357850bc75754',
  vocals: 'e06097d3193a4c3168b5ddd2a479a680b1176c16',
};
const names = Object.keys(revisions);
const size = 4096, hop = 1024, bins = 2049;
const fft = new RealFft(size), window = hannPeriodic(size);
const scratch = new Float32Array(fft.scratchLength);
const frame = new Float32Array(size), real = new Float32Array(bins), imag = new Float32Array(bins);
const progress = data => postMessage({progress: data});
let ort, sessions;

async function load() {
  ort = await import(runtime + 'ort.wasm.min.mjs');
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.wasmPaths = runtime;
  const cache = await self.caches?.open('styk-preview-umx').catch(() => null);
  const models = [];
  let loaded = 0;
  const sizes = {drums:35623507, bass:35623502, other:35623507, vocals:35623512};
  const total = Object.values(sizes).reduce((a, b) => a + b);
  async function request(name) {
    const url = 'https://huggingface.co/MixDirective/open-unmix-umxhq-' + name +
      '-onnx/resolve/' + revisions[name] + '/model.onnx';
    const cached = await cache?.match(url).catch(() => null);
    const response = cached || await fetch(url, {signal: AbortSignal.timeout(90000)});
    if (!response.ok) throw Error('Open-Unmix HTTP ' + response.status);
    return {url, cached, response};
  }
  // Start the next HTTP request while the desktop processes this model.
  // Keep a single download in flight on phones and low-memory devices.
  const overlap = navigator.deviceMemory >= 8 && !/Android|iPhone|iPad/.test(navigator.userAgent);
  let pending;
  for (const [index,name] of names.entries()) {
    const {url,cached,response} = await (pending || request(name));
    pending = overlap && names[index+1] ? request(names[index+1]) : null;
    pending?.catch(() => {}); // awaited on next iteration
    const bytes = new Uint8Array(sizes[name]);
    const reader = response.body.getReader();
    let offset = 0, last = -1;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes.set(value, offset);
      offset += value.length;
      loaded += value.length;
      const percent = Math.floor(100 * loaded / total);
      if (!cached && last !== percent) progress({stage:'download', loaded, total});
      last = percent;
    }
    if (offset !== bytes.length) throw Error('Incomplete Open-Unmix model');
    if (!cached && cache) void cache.put(url, new Response(bytes)).catch(() => {});
    progress({stage:'prepare', backend:'Open-Unmix · ' + (models.length + 1) + ' из 4'});
    models.push(await ort.InferenceSession.create(bytes, {executionProviders:['wasm'], graphOptimizationLevel:'all'}));
  }
  return models;
}

function analyze(channels, base, count) {
  const length = channels[0].length;
  const re = new Float32Array(2 * bins * count), im = new Float32Array(re.length);
  const input = new Float32Array(re.length);
  for (let c = 0; c < 2; c++) for (let t = 0; t < count; t++) {
    const offset = (base + t) * hop - size / 2, ptr = (c * count + t) * bins;
    for (let j = 0; j < size; j++) {
      let k = Math.abs(offset + j);
      if (k >= length) k = 2 * length - 2 - k;
      frame[j] = channels[c][k] * window[j];
    }
    fft.forward(frame, real, imag, scratch);
    re.set(real, ptr);
    im.set(imag, ptr);
    for (let b = 0; b < bins; b++) {
      input[(c * bins + b) * count + t] = Math.sqrt(real[b] ** 2 + imag[b] ** 2);
    }
  }
  return {re, im, input};
}

async function separate(channels) {
  sessions ||= await load();
  const length = channels[0].length, frames = Math.floor(length / hop) + 1;
  const outputs = names.map(() => [new Float32Array(length), new Float32Array(length)]);
  const weights = new Float32Array(length);
  for (let base = 0; base < frames; base += 512) {
    const count = Math.min(frames - base, 512);
    const {re, im, input} = analyze(channels, base, count);
    const tensor = new ort.Tensor('float32', input, [1, 2, bins, count]);
    const estimates = [], sum = new Float32Array(input.length).fill(1e-10);
    for (const session of sessions) {
      const result = await session.run({[session.inputNames[0]]:tensor});
      const out = result[session.outputNames[0]];
      if (out.data.length !== input.length) throw Error('Invalid Open-Unmix output');
      const estimate = out.data.slice();
      estimates.push(estimate);
      out.dispose();
      for (let i = 0; i < estimate.length; i++) sum[i] += estimate[i];
    }
    tensor.dispose();
    for (const [stem, estimate] of estimates.entries()) {
      for (let c = 0; c < 2; c++) for (let t = 0; t < count; t++) {
        const ptr = (c * count + t) * bins, offset = (base + t) * hop - size / 2;
        for (let b = 0; b < bins; b++) {
          const i = (c * bins + b) * count + t;
          const mask = (estimate[i] + 2.5e-11) / sum[i];
          real[b] = re[ptr+b] * mask;
          imag[b] = im[ptr+b] * mask;
        }
        fft.inverse(real, imag, frame, scratch);
        const end = Math.min(size, length - offset), target = outputs[stem][c];
        for (let j = Math.max(0, -offset); j < end; j++) {
          target[offset+j] += frame[j] * window[j];
          if (!stem && !c) weights[offset+j] += window[j] ** 2;
        }
      }
    }
    progress({stage:'separate', percent:Math.round(100 * (base + count) / frames)});
  }
  for (const ch of outputs.flat()) for (let i = 0; i < length; i++) {
    ch[i] /= weights[i];
    if (!Number.isFinite(ch[i])) throw Error('Invalid Open-Unmix samples');
  }
  const stems = Object.fromEntries(names.map((name, i) => [name, outputs[i]]));
  postMessage({stems}, outputs.flat().map(ch => ch.buffer));
}

self.onmessage = ({data}) => separate(data.channels).catch(error => postMessage({error:String(error)}));
