import { RealFft } from './dsp/fft.js';

// The decoder supplies 44.1 kHz PCM. Inspect at most 80 short windows per
// excerpt, so even an eight-minute song has bounded CPU and scratch space.
const size = 4096, stride = 4, binHz = 44100 / stride / size;
const fft = new RealFft(size);
const hann = Float32Array.from({length:size}, (_,i) => .5 - .5*Math.cos(2*Math.PI*i/size));
const unknown = () => ({key:null, confidence:0});

// Krumhansl-Kessler major/minor pitch-class profiles, rotated to each tonic.
// Keys 0..11 start at C major, 12..23 at C minor.
const major = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const minor = [6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function normalized(values) {
  const mean = values.reduce((a,b)=>a+b,0)/12;
  const centered = values.map(v=>v-mean);
  const norm = Math.hypot(...centered) || 1;
  return centered.map(v=>v/norm);
}
const templates = Array.from({length:24}, (_,key) => {
  const profile = key < 12 ? major : minor;
  return normalized(profile.map((_,n)=>profile[(n+24-key)%12]));
});

export function estimateKey(samples) {
  if (samples.length < 44100*3) return unknown();
  const count = Math.min(80,Math.floor(samples.length/11025));
  const frame = new Float32Array(size), scratch = new Float32Array(fft.scratchLength);
  const re = new Float32Array(fft.bins), im = new Float32Array(fft.bins);
  const power = new Float32Array(Math.ceil(1600/binHz)+1);
  const chroma = new Float64Array(12), notes = new Float64Array(12);
  let usable = 0;
  for (let n=0; n<count; n++) {
    const start = Math.floor(n*(samples.length-size*stride)/(count-1));
    for (let j=0,i=start; j<size; j++,i+=stride) {
      frame[j] = hann[j]*(samples[i]+samples[i+1]+samples[i+2]+samples[i+3])*.25;
    }
    fft.forward(frame,re,im,scratch);
    let peak = 0, total = 0;
    for (let k=1; k<power.length; k++) {
      power[k] = re[k]**2+im[k]**2;
      total += power[k];
      peak = Math.max(peak,power[k]);
    }
    if (peak < .01 || peak < total*.025) continue;
    notes.fill(0);
    let sum = 0;
    for (let k=20; k<power.length-1; k++) {
      const a=power[k-1], b=power[k], c=power[k+1];
      if (b<peak*.009 || b<=a || b<=c) continue;
      // Interpolate the peak within the FFT bin before rounding to a note.
      const offset = .5*Math.log((a+1e-12)/(c+1e-12))/Math.log((a+1e-12)*(c+1e-12)/(b*b));
      const pitch = 69+12*Math.log2((k+offset)*binHz/440);
      const note = Math.round(pitch);
      const weight = Math.sqrt(b)*(1-Math.abs(pitch-note));
      notes[note%12] += weight;
      sum += weight;
    }
    if (!sum) continue;
    usable++;
    for (let i=0; i<12; i++) chroma[i] += notes[i]/sum;
  }
  if (usable < Math.max(8,count*.25)) return unknown();
  const ranked = [...chroma].sort((a,b)=>b-a);
  if (ranked[2]<usable*.055 || ranked[0]>usable*.69) return unknown();
  const vector = normalized(chroma);
  const [best,next] = templates.map((profile,key)=>({
    key, score:profile.reduce((sum,v,i)=>sum+v*vector[i],0)
  })).sort((a,b)=>b.score-a.score);
  // A relative major/minor tie is common. Abstain rather than guess a mode.
  const margin = best.score-next.score;
  if (best.score<.63 || margin<.045) return unknown();
  return {key:best.key, confidence:Math.min(best.score,.4+margin*2)};
}

// Singing and kicks can dominate the original. Check the harmonic
// accompaniment independently. Require agreement across both halves,
// allowing a relative major/minor pair without claiming a unique tonic.
export function backingKey(samples) {
  if (samples.length < 6 * 44100) return null;
  const half = Math.floor(samples.length / 2);
  const a = estimateKey(samples.subarray(0, half));
  const b = estimateKey(samples.subarray(half));
  if (a.key == null || b.key == null || Math.min(a.confidence,b.confidence)<.5) return null;
  const signature = k => k < 12 ? k : (k + 3) % 12;
  if (signature(a.key) !== signature(b.key)) return null;
  return {key: Math.min(a.key, b.key), relativePair: a.key !== b.key,
    confidence: (a.confidence + b.confidence) / 2};
}
