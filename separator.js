const sources = ['drums', 'bass', 'other', 'vocals'];
const size = 343980;
const stride = Math.floor(size * .75);
const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const model = 'https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx';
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

async function loadEngine(onProgress) {
  const [{ response, cached }, ort] = await Promise.all([
    modelResponse(),
    import(runtime + 'ort.wasm.min.mjs'),
  ]);
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.wasmPaths = runtime;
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
  onProgress({stage: 'prepare'});
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'disabled' });
  return { ort, session };
}

async function separate(channels, onProgress) {
  engine ||= loadEngine(onProgress).catch(error => { engine = undefined; throw error; });
  const { ort, session } = await engine;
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
    const tensor = new ort.Tensor('float32', input, [1, 2, size]);
    const output = (await session.run({ mix: tensor })).stems;
    const data = output.data;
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
    tensor.dispose();
    output.dispose();
    onProgress({stage: 'separate', percent: Math.min(100, Math.round(100 * (start + count) / length))});
    if (start + count >= length) break;
  }
  for (const pair of Object.values(result)) {
    for (const samples of pair) for (let i = 0; i < length; i++) samples[i] /= weights[i] || 1;
  }
  return result;
}

self.addEventListener('message', async ({ data: channels }) => {
  try {
    const stems = await separate(channels, progress => postMessage({ progress }));
    postMessage({ stems }, Object.values(stems).flat().map(channel => channel.buffer));
  } catch (error) {
    postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
});
