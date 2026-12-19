import assert from 'node:assert/strict';
import {tunePair} from '../stretch.js';
import {estimateKey,backingKey} from '../tonality.js';

function tones(chords, root=0) {
  const pcm = new Float32Array(44100*chords.length);
  chords.forEach((chord,sec)=>{
    for (const note of chord) {
      const step = 2*Math.PI*440*2**((root+note-9)/12)/44100;
      for (let i=0; i<44100; i++) pcm[44100*sec+i] += .14*Math.sin(step*i);
    }
  });
  return pcm;
}
for (const root of Array.from({length:12},(_,i)=>i-12)) {
  for (const third of [3,4]) {
    const tonic = [0,third,7];
    const pcm = tones([tonic,tonic,[5,5+third,12],[7,11,14],tonic],root);
    assert.equal(estimateKey(pcm).key,root+12+(third===3?12:0));
  }
}
assert.equal(estimateKey(tones([[0,4,7]])).key,null);
assert.equal(estimateKey(tones([[0],[0],[0],[0]])).key,null);
assert.equal(estimateKey(new Float32Array(44100*5)).key,null);
let seed=123;
const noise=Float32Array.from({length:44100*6},()=>((seed=seed*16807%2147483647)/2147483647-.5));
assert.equal(estimateKey(noise).key,null);
console.log('24 major/minor progressions, short clip, single note, silence and noise OK');

// Stable accompaniment, including a relative-major/minor ambiguity.
const progression = [[0,4,7],[0,4,7],[5,9,12],[7,11,14],[0,4,7]];
const minor = [[-3,0,4],[-3,0,4],[2,5,9],[4,8,11],[-3,0,4]];
const relative = backingKey(tones([...progression,...minor]));
assert.equal(relative.key,0);
assert.equal(relative.relativePair,true);
assert.equal(backingKey(tones([...progression,...progression.map(chord=>chord.map(n=>n+2))])),null);
assert.equal(backingKey(noise),null);

for (const steps of [-2,-1,1,2]) for (const speed of [.9,1,1.1]) {
  const sine=Float32Array.from({length:44100*3},(_,i)=>Math.sin(2*Math.PI*440*i/44100));
  const length=Math.round(sine.length/speed);
  const [l,r]=tunePair([sine,sine.map(v=>v*.5)],speed,length,steps);
  assert.equal(l.length,length);
  assert.ok(l.every((v,i)=>Number.isFinite(v)&&v===r[i]*2));
  let rises=0;
  for(let i=4411;i<length-4410;i++)if(l[i-1]<0&&l[i]>=0)rises++;
  assert.ok(Math.abs(rises*44100/(length-8820)-440*2**(steps/12))<.6);
}
console.log('Backing consistency, pitch at three speeds, exact length and stereo alignment OK');
