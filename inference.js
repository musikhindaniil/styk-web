import { Spectrogram } from './dsp/spectrogram.js';

const size = 343980;
const runtime = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
let session, ort, spectrum;

self.onmessage = async ({data}) => {
  try {
    if (data.bytes) {
      ort = await import(runtime + (data.gpu ? 'ort.webgpu.min.mjs' : 'ort.wasm.min.mjs'));
      ort.env.wasm.numThreads = data.threads;
      ort.env.wasm.wasmPaths = runtime;
      session = await ort.InferenceSession.create(data.bytes, {
        executionProviders: data.gpu ? ['webgpu','wasm'] : ['wasm'],
        graphOptimizationLevel: 'disabled',
      });
      spectrum = new Spectrogram(4096, 1024, 2, size);
    }
    const mag = new Float32Array(spectrum.itemSize);
    spectrum.forward(data.input, 1, mag);
    const feeds = {
      mix: new ort.Tensor('float32', data.input, [1,2,size]),
      mag: new ort.Tensor('float32', mag, [1,4,2048,336]),
    };
    const {xt, xs} = await session.run(feeds);
    const output = new Float32Array(8 * size);
    spectrum.inverse(xs.data, 4, output);
    const wave = xt.data;
    let peak = 0;
    for (let i = 0; i < output.length; i++) {
      output[i] += wave[i];
      peak = Math.max(peak, Math.abs(output[i]));
    }
    for (const tensor of [feeds.mix, feeds.mag, xt, xs]) tensor.dispose();
    if (!Number.isFinite(peak) || (!peak && data.input.some(x => x))) throw Error('Invalid model output');
    postMessage({output}, [output.buffer]);
  } catch (error) { postMessage({error: String(error)}); }
};
