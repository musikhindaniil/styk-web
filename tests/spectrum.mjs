import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {analyzeStems} from '../spectrum.js';

const notes=[[0,4,7],[5,9,12],[7,11,14],[9,12,16],[0,7],[0],[]];
const samples=Float32Array.from({length:notes.length*44100},(_,i)=>
  notes[Math.floor(i/44100)].reduce((s,n)=>s+.12*Math.sin(Math.PI*2*440*2**((n-9)/12)*i/44100),0));
const silence=new Float32Array(samples.length);
const synth=await analyzeStems({vocals:[samples],drums:[silence],bass:[silence],other:[samples]});
assert.deepEqual(synth.chords,[0,5,7,21,-1,-1,-1].flatMap(n=>Array(4).fill(n)));
assert.ok(synth.bands.drums.every(frame=>frame.every(x=>x<=-90)));

const state={ts:[],autoKey:true};
const context={state,parts:['vocals','drums','bass','other'],speed:t=>t.rate,
  trackEnd:t=>t.delay+(t.duration-t.a)/t.rate};
runInNewContext(readFileSync(new URL('../decks.js',import.meta.url),'utf8'),context);
function deck(mask,key,chords){
  const bands=Object.fromEntries(context.parts.map(name=>[name,chords.map(()=>[-22,-16,-90])]));
  return {mask,key,confidence:.8,a:0,delay:0,rate:1,duration:chords.length/4,
    spectrum:{bands,chords,melody:chords.map(()=>-1)}};
}
const repeat=(n,count=8)=>Array(count).fill(n);
const voice=deck(3,0,[...repeat(0),...repeat(5)]);
const music=deck(12,2,[...repeat(2),...repeat(7)]);
const tracks=[voice,music];
assert.equal(context.harmonyPlan(tracks,4).steps,-2);
assert.equal(context.chordFit(voice,music,4,-2).score,1);
assert.ok(context.chordFit(voice,music,4,0).score<0);
assert.equal(context.chordFit(voice,music,4,0,true).count,16);
music.spectrum.chords=[...voice.spectrum.chords];
assert.equal(context.harmonyPlan(tracks,4).veto,true);
assert.equal(context.harmonyPlan(tracks,4).steps,0);
voice.delay=2;
assert.deepEqual([...context.chordFit(voice,music,4).sequence],[5]);
voice.a=2;
assert.equal(context.chordFit(voice,music,4).score,1);
voice.rate=2;
assert.equal(context.chordFit(voice,music,4).count,4);
voice.rate=1;
const auto=context.automaticEQ(tracks,4);
assert.equal(auto.get(voice).low,-2);
assert.equal(auto.get(music).mid,-2);
assert.equal(auto.get(music).high,undefined);
music.eq={mid:0,high:1};
assert.equal(context.deckEQ(music,auto).mid,0);
assert.equal(context.deckEQ(music,auto).high,1);
voice.autoEQ=false;
assert.equal(context.deckEQ(voice,auto).low,undefined);
voice.delay=4;
assert.equal(context.chordFit(voice,music,4).count,0);
assert.equal(context.automaticEQ(tracks,4).size,0);
console.log('Chord progression, key veto, clock alignment, silence and automatic/manual EQ OK');
