import {RealFft} from './dsp/fft.js';

// 44.1 kHz decoded stems. Keep only quantised descriptors in the project.
// Sample four times per second, bounded for long recordings.
const size = 8192, hz = 44100 / size;
const fft = new RealFft(size);
const hann = Float32Array.from({length:size}, (_,i)=>.5-.5*Math.cos(2*Math.PI*i/size));
const triads = Array.from({length:24}, (_,i)=>[i%12,(i+(i<12?4:3))%12,(i+7)%12]);

function chord(notes) {
  let best = 0, second = 0, index = -1;
  for (const [i,[root,third,fifth]] of triads.entries()) {
    // Insist on a third to tell minor from major. Abstain on power chords.
    if (notes[root]<.1 || notes[third]<.09 || notes[fifth]<.07) continue;
    const score = notes[root]+notes[third]+notes[fifth];
    if (score>best) {second=best; best=score; index=i;}
    else second=Math.max(second,score);
  }
  return best>.54 && best-second>.065 ? index : -1;
}

function pitchClasses(power) {
  const notes = new Float32Array(12);
  const end = Math.floor(1600/hz);
  let max = 0, sum = 0;
  for (let k=12;k<end;k++) max=Math.max(max,power[k]);
  for (let k=12;k<end;k++) {
    const a=power[k-1], b=power[k], c=power[k+1];
    if (b<=a || b<=c || b<max*.015) continue;
    const x=.5*Math.log((a+1e-15)/(c+1e-15))/Math.log((a+1e-15)*(c+1e-15)/(b*b));
    const pitch=69+12*Math.log2((k+x)*hz/440);
    const weight=Math.sqrt(b)*(1-Math.abs(pitch-Math.round(pitch)));
    notes[Math.round(pitch)%12]+=weight;
    sum+=weight;
  }
  return notes.map(n=>n/(sum||1));
}

export async function analyzeStems(stems,channel=0,signal) {
  const length=stems.other[0].length;
  const count=Math.min(600,Math.ceil(length/11025));
  const frame=new Float32Array(size), scratch=new Float32Array(fft.scratchLength);
  const re=new Float32Array(fft.bins), im=new Float32Array(fft.bins);
  const power=new Float32Array(fft.bins);
  const chords=[], melody=[], bands={};
  for (const name of ['vocals','drums','bass','other']) {
    const samples=stems[name][channel];
    const levels=bands[name]=[];
    for (let i=0;i<count;i++) {
      if (i && i%80===0) {
        await new Promise(resolve=>setTimeout(resolve,0));
        signal?.throwIfAborted();
      }
      const start=Math.max(0,Math.min(length-size,Math.round((i+.5)*length/count)-size/2));
      for (let j=0;j<size;j++) frame[j]=hann[j]*(samples[start+j]||0);
      fft.forward(frame,re,im,scratch);
      const energy=[0,0,0];
      for (let k=4;k<fft.bins;k++) {
        power[k]=re[k]**2+im[k]**2;
        energy[k*hz<250?0:k*hz<4000?1:2]+=power[k];
      }
      const db=energy.map(e=>Math.round(10*Math.log10(1e-10+e*2/(size*size*.375))));
      levels.push(db);
      if (name!=='other' && name!=='vocals') continue;
      const notes=Math.max(...db)>-53?pitchClasses(power):null;
      if (name==='other') chords.push(notes?chord(notes):-1);
      else {
        const peak=notes?Math.max(...notes):0;
        melody.push(peak>.4?notes.indexOf(peak):-1);
      }
    }
  }
  return {chords,melody,bands};
}
