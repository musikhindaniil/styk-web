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

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({data: {pair, speed, length}}) => {
    const output = stretchPair(pair, speed, length);
    self.postMessage(output, output.map(channel => channel.buffer));
  };
}
