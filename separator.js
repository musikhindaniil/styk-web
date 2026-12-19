const sources = ['drums', 'bass', 'other', 'vocals'];
const size = 343980;
const stride = Math.floor(size * .75);
const model = 'https://huggingface.co/Healthykid/htdemucs-onnx/resolve/1ef01bc955771d21af8c344fdfd1f38b14cabd3e/htdemucs_htd_core_L343980_f16w.onnx';
const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
let engine;

async function modelResponse() {
  const cache = await self.caches?.open('styk-separation-model').catch(() => undefined);
  const cached = await cache?.match(model).catch(() => undefined);
  if (cached) return { response: cached, cached: true };
  const response = await fetch(model);
  if (!response.ok) throw new Error('Model HTTP ' + response.status);
  if (cache) void cache.put(model, response.clone()).catch(() => {});
  return { response, cached: false };
}

async function loadModel(onProgress) {
  const {response, cached} = await modelResponse();
  let bytes;
  const total = Number(response.headers.get('content-length')) || 0;
  if (response.body && !cached) {
    const reader = response.body.getReader(), chunks = [];
    let loaded = 0, lastReported = -1;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      chunks.push(value); loaded += value.byteLength;
      const marker = total ? Math.floor(100 * loaded / total) : Math.floor(loaded / 1024**2);
      if (marker !== lastReported) { lastReported = marker; onProgress({stage: 'download', loaded, total}); }
    }
    bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    bytes = bytes.buffer;
  } else bytes = await response.arrayBuffer();
  return bytes;
}

async function chooseBackend(preferred) {
  if (preferred === 'single') return {gpu:false, threads:1};
  const cpu = {gpu:false, threads};
  if (preferred === 'cpu' || !navigator.gpu || navigator.hardwareConcurrency < 6 ||
      navigator.deviceMemory < 8 || navigator.userAgentData?.mobile ||
      /Android|iPhone|iPad/.test(navigator.userAgent)) return cpu;
  try {
    const adapter = await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
    // Avoid software adapters and integrated GPUs with costly shader compilation.
    if (adapter && !adapter.info?.isFallbackAdapter && !adapter.isFallbackAdapter &&
        /nvidia|amd/i.test(adapter.info?.vendor)) return {gpu:true, threads:1};
  } catch { /* GPU access may be disabled in the browser. */ }
  return cpu;
}

function run(candidate, input, bytes) {
  return new Promise((resolve, reject) => {
    const worker = candidate.worker ||= new Worker(new URL('./inference.js?v=20261220-1', import.meta.url), {type:'module'});
    const timer = candidate.gpu && setTimeout(() => reject(Error('Slow GPU')), 15000);
    worker.onerror = event => { clearTimeout(timer); reject(Error(event.message)); };
    worker.onmessage = ({data}) => {
      clearTimeout(timer);
      if (data.error) reject(Error(data.error));
      else resolve(data.output);
    };
    worker.postMessage({input, bytes, gpu:candidate.gpu, threads:candidate.threads}, bytes ? [bytes] : []);
  });
}

async function infer(input, preferred, report) {
  let candidate = engine || await chooseBackend(preferred);
  while (true) {
    const bytes = candidate.worker ? undefined : await loadModel(report);
    candidate.label = candidate.gpu ? 'WebGPU' : 'CPU ×' + candidate.threads;
    if (bytes) report({stage:'prepare', backend:candidate.label});
    try {
      const output = await run(candidate, input, bytes);
      if (!engine) report({stage:'backend', mode:candidate.gpu ? 'gpu' : candidate.threads < threads ? 'single' : 'cpu'});
      engine = candidate;
      return output;
    } catch (error) {
      candidate.worker?.terminate();
      engine = undefined;
      if (!candidate.gpu && candidate.threads === 1) throw error;
      candidate = {gpu:false, threads:candidate.gpu ? threads : 1};
    }
  }
}

async function separate(channels, preferred, onProgress) {
  onProgress({stage: 'separate', percent: 0});
  const length = channels[0].length;
  const result = Object.fromEntries(sources.map(key => [key, [new Float32Array(length), new Float32Array(length)]]));
  const weights = new Float32Array(length);
  const input = new Float32Array(size * 2);
  const overlap = size - stride;
  for (let start = 0; start < length; start += stride) {
    const count = Math.min(size, length - start);
    input.fill(0);
    for (let ch = 0; ch < 2; ch++) input.set(channels[ch].subarray(start, start + count), ch * size);
    const data = await infer(input, preferred, onProgress);
    for (let i = 0; i < count; i++) {
      const fadeIn = start ? i / overlap : 1;
      const fadeOut = start + count < length ? (size - i) / overlap : 1;
      const weight = Math.min(1, fadeIn, fadeOut);
      weights[start + i] += weight;
      for (let stem = 0; stem < sources.length; stem++) {
        const pair = result[sources[stem]];
        pair[0][start + i] += weight * data[(stem * 2) * size + i];
        pair[1][start + i] += weight * data[(stem * 2 + 1) * size + i];
      }
    }
    onProgress({stage: 'separate', backend: engine.label, percent: Math.min(100, Math.round(100 * (start + count) / length))});
    if (start + count >= length) break;
  }
  for (const pair of Object.values(result)) {
    for (const samples of pair) for (let i = 0; i < length; i++) samples[i] /= weights[i] || 1;
  }
  return result;
}

self.addEventListener('message', async ({ data: {channels, preferred} }) => {
  try {
    const stems = await separate(channels, preferred, progress => postMessage({ progress }));
    postMessage({ stems }, Object.values(stems).flat().map(channel => channel.buffer));
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
