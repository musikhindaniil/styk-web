// Align overlapping grains to the same waveform phase. Grain samples are
// copied at their original rate so changing the tempo does not transpose them.
export function stretchPair(pair, speed, outputLength) {
  const overlap = 441;
  const hop = 882;
  const search = 330;
  const output = pair.map(() => new Float32Array(outputLength));
  const sourceLength = pair[0].length;
  let previous = 0;

  for (let at = 0; at < outputLength; at += hop) {
    const expected = Math.round(at * speed);
    const reference = previous + hop;
    let selected = expected;
    if (at && reference + overlap < sourceLength) {
      let best = -Infinity;
      for (let candidate = Math.max(0, expected - search); candidate <= Math.min(sourceLength - overlap, expected + search); candidate += 4) {
        let dot = 0, energyA = 0, energyB = 0;
        for (let j = 0; j < overlap; j += 8) {
          const a = pair[0][reference + j] + pair[1][reference + j];
          const b = pair[0][candidate + j] + pair[1][candidate + j];
          dot += a * b;
          energyA += a * a;
          energyB += b * b;
        }
        const similarity = energyA && energyB ? dot / Math.sqrt(energyA * energyB) : 0;
        const score = similarity - .015 * Math.abs(candidate - expected) / search;
        if (score > best) { best = score; selected = candidate; }
      }
    }
    for (let j = 0; j < hop + overlap && at + j < outputLength; j++) {
      const blend = at && j < overlap ? j / overlap : 1;
      for (let ch = 0; ch < 2; ch++) {
        const sample = pair[ch][selected + j] ?? 0;
        output[ch][at + j] = output[ch][at + j] * (1 - blend) + sample * blend;
      }
    }
    previous = selected;
  }
  return output;
}

// Change pitch by resampling, then compensate its tempo change in the same
// WSOLA pass that locks the decks. Both channels use identical sample times.
// A small bank of windowed sinc filters limits aliasing when pitching up.
function resample(pair, ratio) {
  const phases = 256, radius = 12, cutoff = Math.min(1, 1 / ratio);
  const kernels = Array.from({length: phases + 1}, (_, phase) => {
    const weights = new Float32Array(2 * radius);
    let sum = 0;
    for (let j = 0; j < weights.length; j++) {
      const x = j - radius + 1 - phase / phases;
      const a = Math.PI * x * cutoff;
      const window = .5 + .5 * Math.cos(Math.PI * x / radius);
      sum += weights[j] = window * (a ? Math.sin(a) / a : 1);
    }
    return weights.map(w => w / sum);
  });
  const n = pair[0].length;
  const out = pair.map(() => new Float32Array(Math.ceil(n / ratio)));
  for (let i = 0; i < out[0].length; i++) {
    const pos = i * ratio, center = Math.floor(pos), start = center - radius + 1;
    const weights = kernels[Math.round((pos - center) * phases)];
    const end = Math.min(weights.length, n - start);
    let left = 0, right = 0;
    for (let j = Math.max(0, -start); j < end; j++) {
      left += weights[j] * pair[0][start + j];
      right += weights[j] * pair[1][start + j];
    }
    out[0][i] = left;
    out[1][i] = right;
  }
  return out;
}

export function tunePair(pair, speed, length, semitones = 0) {
  if (!semitones) return stretchPair(pair, speed, length);
  const ratio = 2 ** (semitones / 12);
  const shifted = resample(pair, ratio);
  return stretchPair(shifted, speed / ratio, length);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({data: {pair, speed, length, semitones}}) => {
    const output = tunePair(pair, speed, length, semitones);
    self.postMessage(output, output.map(channel => channel.buffer));
  };
}
