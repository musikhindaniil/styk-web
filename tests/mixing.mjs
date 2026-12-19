import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
import {applyLevels, envelope, profiles} from '../mixing.js';
import {stretchPair} from '../stretch.js';

const fade = {at: 2, seconds: 1, mode: 'cross', end: 6};
for (let t = 0; t < 6; t += .01) {
  const a = envelope(fade, t);
  const b = envelope({...fade, incoming: true}, t);
  assert.ok(Math.abs(a*a + b*b - 1) < 1e-9);
}
const layer = {...fade, mode:'layer'};
assert.equal(envelope(layer, 1), 1);
assert.equal(envelope(layer, 3), .79);
assert.equal(envelope(layer, 6), 1);

const stereo = length => [new Float32Array(length).fill(.5), new Float32Array(length).fill(.25)];
const pair = stereo(4000);
const levels = applyLevels(pair, {delay:2, vol:80, fade:{...fade,incoming:true}}, 1000);
assert.equal(pair[0][0], 0);
assert.equal(pair[0].at(-1), 0);
assert.ok(Math.abs(levels[30] - .4)<1e-6);
assert.ok(levels[0] < levels[5] && levels[5] < levels[15]);
for (let i=1;i<pair[0].length;i++) {
  assert.ok(Math.abs(pair[0][i]-pair[0][i-1]) < .04);
  assert.equal(pair[0][i], 2*pair[1][i]);
}
const stretched = stretchPair(stereo(44100), 1.2, 36750);
assert.equal(stretched[0].length, 36750);
assert.ok(stretched[0].every((v,i) => v===2*stretched[1][i]));

const parts=['vocals','drums','bass','other'];
const source=Object.fromEntries(parts.map(name=>[name,stereo(48000)]));
source.vocals[0].fill(0);
source.vocals[1].fill(0,0,6000);
const track = id=>({id,sourceId:id,status:'ok',mask:id==='a'?1:14,profiles:profiles(source),
  wave:Array(600).fill(.5),duration:8,a:0,delay:0,sync:true,beats:Array.from({length:16},(_,i)=>i/2)});
const a=track('a'),b=track('b');
const state={ts:[a,b],mixSeconds:30,bpm:120};
const ctx={state,parts,speed:()=>1,active:()=>state.ts,requestedMixSeconds:()=>state.mixSeconds||600,
 trackEnd:t=>t.duration-t.a+t.delay};
runInNewContext(readFileSync(new URL('../decks.js',import.meta.url),'utf8'),ctx);
ctx.proposeEntry(a,b);
assert.ok(a.delay>0 && a.delay%0.5===0);
assert.ok(a.a>=.5);
assert.equal(ctx.timing().length,8);
assert.equal(ctx.timing([a]).fade,undefined);
assert.equal(ctx.mixRequest().tracks[0].fade.incoming,true);
a.id='higher-quality';
assert.equal(ctx.timing().lead,a);
assert.equal(state.transition.seconds,.12); // vocal starts immediately
state.transition.seconds=1;
a.delay=7.8;
assert.ok(Math.abs(ctx.timing().fade.seconds-.2)<1e-6);
state.mixSeconds=0;
assert.ok(ctx.timing().length>8);
state.transition.mode='cross';
a.duration=4;
a.delay=1;
assert.equal(ctx.timing().length,5-a.a);
a.profiles.vocals.fill(0);
ctx.proposeEntry(a,b);
assert.equal(a.mask,1); // never substitute instruments for a quiet vocal
assert.equal(b.mask,14); // usable backing stays separated
assert.equal(state.transition.mode,'layer');
const drums=track('a'),bass=track('b');
state.ts=[drums,bass];
ctx.arrangePair(drums,bass);
assert.equal(drums.mask,3);
assert.equal(bass.mask,12);
assert.deepEqual([...ctx.mixRequest().tracks[0].parts],['vocals','drums']);
assert.deepEqual([...ctx.mixRequest().tracks[1].parts],['bass','other']);
const reverse=ctx.placement(bass,4);
assert.equal(reverse.lead,bass);
assert.equal(reverse.fade.at,4);
assert.equal(bass.delay,0);
assert.equal(ctx.placement(bass,12).fade,null);
console.log('Mix envelopes, levels, stereo, entry timing and short tracks OK');

const {estimateTempo} = await import('../audio.js');
for(const bpm of [120,123,128,145]){
  const clicks=new Float32Array(45*44100);
  for(let at=.2;at<45;at+=60/bpm) {
    const start=Math.round(at*44100);
    clicks.fill(.8,start,start+800);
  }
  const detected=estimateTempo(clicks);
  assert.ok([1,2].some(k=>Math.abs(k*detected.bpm-bpm)<.2));
  assert.ok(Math.abs(detected.beats[0]-.2)<.02);
  const last=(detected.beats.at(-1)-.2)*bpm/60;
  assert.ok(Math.abs(last-Math.round(last))<.05);
}
assert.equal(estimateTempo(new Float32Array(44100)).bpm,0);
console.log('Tempo and onset grid OK');

// A trusted four-bar boundary, not an arbitrary loud beat, on longer clips.
const singer=track('singer'), music=track('music');
for(const t of [singer,music]){
  Object.assign(t,{duration:30,downbeatPhase:0,downbeatConfidence:.8,
    beats:Array.from({length:60},(_,i)=>i/2)});
}
state.ts=[singer,music];state.mixSeconds=30;
singer.profiles.vocals.fill(1000);
singer.profiles.vocals.fill(0,35,40);
singer.profiles.vocals.fill(0,120,200);
ctx.arrangePair(singer,music);
assert.equal(singer.delay,8);
assert.equal(singer.a,2); // take the vocal after the pause at source time 2
const bedFade=ctx.mixRequest().tracks[1].fade;
assert.ok(envelope(bedFade,10)<.81);
assert.ok(envelope(bedFade,15)>.99);
assert.ok(envelope(bedFade,18)<.81);
singer.mask=2;
assert.equal(ctx.mixRequest().tracks[1].fade.activity,undefined);
console.log('Bar boundaries, vocal onset and backing recovery OK');

for(let key=0;key<12;key++){
  const parallel=12+(key+9)%12;
  assert.equal(ctx.keyRelation(key,key),'same');
  assert.equal(ctx.keyRelation(key,parallel),'relative');
  assert.equal(ctx.keyRelation(parallel,key),'relative');
  for(const mode of [0,12]){
    assert.equal(ctx.keyRelation(mode+key,mode+(key+7)%12),'neighbor');
    assert.equal(ctx.keyRelation(mode+key,mode+(key+5)%12),'neighbor');
    assert.equal(ctx.keyRelation(mode+key,mode+(key+6)%12),'distant');
  }
}
console.log('Key relationships OK');

const {activeRms,blendOriginal}=await import('../mixing.js');
const sparse=stereo(44100);
sparse.forEach(c=>c.fill(0,4410));
assert.equal(activeRms(sparse),activeRms(stereo(44100)));
assert.equal(activeRms([new Float32Array(10),new Float32Array(10)]),0);

// Different envelopes share a common midpoint for bass and kick. A and B
// should never sing over one another. Check the two sides of a speed change.
for(const speed of [.8,1,1.2]){
  const length=Math.round(6000*speed), offset=200;
  const silence=()=>[new Float32Array(length+offset),new Float32Array(length+offset)];
  const point=seconds=>Math.round(seconds*speed*1000);
  function render(part,incoming){
    const pair=stereo(length);
    const stems={bass:silence(),drums:silence(),vocals:silence(),[part]:stereo(length+offset)};
    blendOriginal(pair,stems,offset,{speed,delay:incoming?1:0,fade:{at:1,seconds:4,incoming}},1000);
    assert.ok(pair[0].every((x,i)=>Number.isFinite(x)&&x===2*pair[1][i]));
    return pair[0];
  }
  for(const part of ['vocals','drums','bass','other']){
    const out=render(part,false),entry=render(part,true);
    assert.equal(out[0],.5);
    assert.equal(out.at(-1),0);
    assert.equal(entry.at(-1),.5);
    for(let i=0;i<point(4);i+=4){
      const a=out[i+point(1)], b=entry[i];
      if(part==='vocals')assert.ok(Math.abs(a*b)<1e-7);
      else assert.ok(Math.abs(a*a+b*b-.25)<1e-6);
    }
  }
}
console.log('DJ vocals, rhythm hand-off, active RMS, stereo and mix clock OK');

// With no usable voice in A, prefer B over leaking A's entire recording.
const instrumental=track('instrumental'), lead=track('lead');
instrumental.profiles.vocals.fill(0);
state.ts=[instrumental,lead];
ctx.arrangePair(instrumental,lead);
assert.deepEqual([instrumental.mask,lead.mask],[12,3]);
assert.equal(ctx.timing().lead,lead);
const prep = ctx.mixRequest().tracks[0].fade;
assert.ok(envelope(prep,0)>1 && envelope(prep,prep.at)===1);
lead.profiles.drums.fill(0);
ctx.arrangePair(instrumental,lead);
assert.deepEqual([instrumental.mask,lead.mask],[14,1]);

// A short incoming track shouldn't prematurely truncate a long preview.
const outgoing=track('outgoing'),incoming=track('incoming');
outgoing.duration=30;
incoming.duration=4;
state.ts=[outgoing,incoming];
state.transition=ctx.proposeDJ(outgoing,incoming,false);
assert.equal(ctx.timing().length,30);
assert.ok(incoming.delay>=26);
assert.ok(ctx.placement(incoming,17).transition.dj);
assert.equal(ctx.placement(incoming,17).transition.entryBeats,undefined);
console.log('Automatic role selection and short DJ clips OK');

// Only shift an overlapping instrumental deck, preserving the vocal source
// and its measured key when the role, correction or arrangement changes.
const testVocal={...track('voice'),mask:3,key:0,confidence:.8};
const testBed={...track('testBed'),mask:12,key:2,confidence:.8};
state.ts=[testVocal,testBed];
state.autoKey=true;
delete state.transition;
const shifts=()=>Array.from(ctx.mixRequest().tracks,t=>t.semitones);
assert.deepEqual(shifts(),[0,-2]);
assert.equal(testBed.key,2);
state.autoKey=false;
assert.deepEqual(shifts(),[0,0]);
state.autoKey=true;
testBed.confidence=.51;
assert.deepEqual(shifts(),[0,0]);
testBed.manualKey=11;
assert.deepEqual(shifts(),[0,1]);
testBed.manualKey=21;
assert.deepEqual(shifts(),[0,0]);
testBed.manualKey=7;
assert.deepEqual(shifts(),[0,0]);
testBed.manualKey=1;
testBed.delay=9;
assert.deepEqual(shifts(),[0,0]);
testBed.delay=0;
for(const mask of [0,1,2,3,9,16]){
  testBed.mask=mask;
  assert.deepEqual(shifts(),[0,0]);
}
testBed.mask=14;
state.ts.reverse();
assert.deepEqual(shifts(),[-1,0]);
state.transition={dj:true,pair:['testBed','voice']};
assert.deepEqual(shifts(),[0,0]);
console.log('Harmony correction, confidence, overrides, overlap and reversed roles OK');
