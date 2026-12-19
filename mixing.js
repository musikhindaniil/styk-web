// Relative RMS of each stem, measured over both channels. Keep the short
// profiles in project metadata so reopened mixes need no model or source.
export function profiles(parts) {
  const size = 600;
  const result = {};
  for (const name of ['vocals','drums','bass','other']) {
    const [left,right] = parts[name];
    result[name] = Array.from({length:size}, (_, i) => {
      const start = Math.floor(i * left.length / size);
      const end = Math.floor((i+1) * left.length / size);
      let energy = 0;
      for (let j = start; j < end; j += 8) energy += left[j]**2 + right[j]**2;
      return Math.round(10000 * Math.sqrt(energy / (2 * Math.ceil((end-start)/8))));
    });
  }
  return result;
}

// Equal-power crossfade for two independent tracks. A layered mashup keeps
// the backing audible, dipping it by about 2 dB while the voice is present.
export function envelope(fade, time) {
  if (!fade) return 1;
  const x = Math.max(0, Math.min(1, (time - fade.at) / fade.seconds));
  const rising = Math.sin(x * Math.PI / 2);
  if (fade.incoming) return rising;
  if (fade.mode === 'cross') return Math.cos(x * Math.PI / 2);
  if (fade.prepare && time<fade.at) {
    const remaining=Math.min(1,(fade.at-time)/fade.prepare);
    return 1+.20*remaining*remaining*(3-2*remaining);
  }
  const release = Math.max(0, Math.min(1, (fade.end - time) / fade.seconds));
  let activity = 1;
  if (fade.activity) {
    const at = Math.max(0, (time - fade.at) * 20);
    const index = Math.floor(at);
    const level = fade.activity[index] ?? 0;
    activity = level + ((fade.activity[index+1] ?? level) - level) * (at - index);
  }
  return 1 - .21 * activity * rising**2 * Math.sin(release * Math.PI / 2)**2;
}

// Apply automation after time stretching. Anchor it to the same mix clock as
// OfflineAudioContext and measure 20 Hz peak levels for the deck LEDs.
export function applyLevels(pair, track, sampleRate) {
  const block = Math.round(sampleRate / 20);
  const meter = new Float32Array(Math.ceil(pair[0].length / block));
  const edge = .012 * sampleRate;
  for (let i = 0; i < pair[0].length; i++) {
    const trim = Math.min(1, i / edge, (pair[0].length - 1 - i) / edge);
    const gain = track.vol / 100 * trim * envelope(track.fade, track.delay + i / sampleRate);
    const slot = Math.floor(i / block);
    meter[slot] = Math.max(meter[slot], Math.abs(pair[0][i] *= gain), Math.abs(pair[1][i] *= gain));
  }
  return meter;
}

// Smoothly hand off the lead, rhythm section and accompaniment at different
// points. The residual of the separator follows the accompaniment. Outside
// the overlap use the original PCM, including its phase and stereo image.
export function blendOriginal(pair, stems, from, track, sampleRate) {
  const {at, seconds, incoming} = track.fade;
  const origin = (at-track.delay)*track.speed*sampleRate;
  const duration = seconds*track.speed*sampleRate;
  const start = Math.max(0, Math.ceil(origin));
  const end = Math.min(pair[0].length, Math.ceil(origin+duration));
  if (!incoming) for (const ch of pair) ch.fill(0,end);
  const curve = x => Math.sin(Math.max(0,Math.min(1,x))*Math.PI/2);
  // Switch the kick and bass together in a short window around the downbeat.
  const width = Math.min(.36,.24/seconds);
  for (let i=start; i<end; i++) {
    const t=(i-origin)/duration;
    const x=incoming?t:1-t;
    const backing=curve(x);
    const vocal=curve((x-.58)/.42);
    const rhythm=curve((x-.5)/width+.5);
    for(let c=0;c<2;c++){
      const j=from+i;
      pair[c][i]=pair[c][i]*backing + stems.vocals[c][j]*(vocal-backing)
        + (stems.drums[c][j]+stems.bass[c][j])*(rhythm-backing);
    }
  }
}

// Silence between vocal lines should not drive automatic gain. Estimate
// level over active 100 ms blocks, still respecting the manual fader.
export function activeRms(channels) {
  const blocks=[];
  let maximum=0;
  for(let at=0;at<channels[0].length;at+=4410){
    const end=Math.min(at+4410,channels[0].length);
    let sum=0;
    for(let i=at;i<end;i+=8)sum+=channels[0][i]**2+channels[1][i]**2;
    const power=sum/(2*Math.ceil((end-at)/8));
    blocks.push(power);
    maximum=Math.max(maximum,power);
  }
  let total=0, count=0;
  for(const value of blocks)if(value>maximum*.01){total+=value;count++}
  return Math.sqrt(total/(count||1));
}
