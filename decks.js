// UI and arrangement share seconds on the rendered mix clock. Source offsets
// (a) stay in the original recording's seconds, including after a tempo change.
function deckName(index){return 'ABC'[index]}
// Major and relative minor share a signature. Adjacent fifths are a
// suggestion for listening, not a test of simultaneous chord changes.
function keyRelation(a,b){
 if(a===b)return 'same'
 if((a<12)!==(b<12)){
  const major=Math.min(a,b), minor=Math.max(a,b)-12
  return (major+9)%12===minor?'relative':'distant'
 }
 return [5,7].includes(Math.abs(a-b))?'neighbor':'distant'
}
function sourceTonality(t){
 if(Number.isInteger(t.manualKey)&&t.manualKey>=0&&t.manualKey<24)return {key:t.manualKey,confidence:1,manual:true}
 if((t.mask&8)&&!(t.mask&1)&&t.backing?.confidence>=.5)return t.backing
 return {key:t.key,confidence:t.confidence}
}
function transposeKey(key,steps){
 return (key>=12?12:0)+(key+steps+12)%12
}
function scaleRelation(a,b){
 const signature=k=>k<12?k:(k+3)%12
 if(a.relativePair||b.relativePair)return keyRelation(signature(a.key),signature(b.key))
 return keyRelation(a.key,b.key)
}
// Sample both recordings on the rendered clock. Each observation belongs to
// one source window, even when the BPMs, trims and entry offsets differ.
function overlapFrames(a,b,length,visit){
 if(!a.spectrum||!b.spectrum)return
 const from=Math.max(a.delay,b.delay),end=Math.min(length,trackEnd(a),trackEnd(b))
 const stepA=a.duration/a.spectrum.chords.length,stepB=b.duration/b.spectrum.chords.length
 const rateA=speed(a),rateB=speed(b)
 const interval=Math.max(stepA/rateA,stepB/rateB)
 if(!(interval>0)||!Number.isFinite(from+end)||from>=end)return
 // Keep the grid anchored to the backing when a user trims the singer.
 // Stretching the sampling grid to the overlap made a tiny edit change
 // the chord estimates at distant points of the same recording.
 const origin=b.delay-b.a/rateB
 const last=(end-origin)/interval-.5
 for(let i=Math.ceil((from-origin)/interval-.5);i<last;i++){
  const time=origin+(i+.5)*interval
  visit(Math.floor((a.a+(time-a.delay)*rateA)/stepA),Math.floor((b.a+(time-b.delay)*rateB)/stepB))
 }
}
function chordTones(chord,shift=0){
 return [0,chord<12?4:3,7].map(interval=>(chord+interval+shift+12)%12)
}
function chordFit(lead,bed,length,steps=0,dj=false){
 let total=0,count=0
 const sequence=[]
 overlapFrames(lead,bed,length,(i,j)=>{
  const chord=bed.spectrum.chords[j]
  if(!(chord>=0))return
  const target=chordTones(chord,steps)
  const note=lead.spectrum.melody[i],source=lead.spectrum.chords[i]
  // Prefer the actual vocal note. During an instrumental break or DJ
  // hand-off, compare the two local triads by their shared pitch classes.
  let score
  if(!dj&&note>=0){
   score=target.includes(note)?1:target.some(n=>[1,11].includes(Math.abs(note-n)))?-.7:0
  }else if(source>=0){
   score=chordTones(source).filter(n=>target.includes(n)).length*.5-.5
  }else return
  count++
  total+=score
  const shifted=transposeKey(chord,steps)
  if(sequence.at(-1)!==shifted&&sequence.length<6)sequence.push(shifted)
 })
 return {score:count>=4?total/count:0,count,sequence}
}

// Rebalance competing bands where the selected stems actually overlap.
// Keep positive headroom. Manual changes override only their own band.
function automaticEQ(tracks,length){
 const result=new Map()
 if(tracks.length!==2||state.transition?.dj||tracks.some(t=>t.mask===16||!t.spectrum?.bands))return result
 const levels=tracks.map(t=>{
  const selected=parts.filter((_,i)=>t.mask&(1<<i))
  return selected.map(name=>{
   const bands=t.spectrum.bands[name]
   const peak=bands.reduce((max,row)=>Math.max(max,...row),-100)
   return {bands,peak}
  })
 })
 const energy=(deck,i,band)=>levels[deck].reduce((sum,{bands,peak})=>{
  const db=bands[i]?.[band]
  return db>-63&&db>peak-30?sum+10**((db-peak)/10):sum
 },0)
 const shared=[0,0,0],power=[[0,0,0],[0,0,0]]
 let count=0
 overlapFrames(...tracks,length,(i,j)=>{
  count++
  for(let k=0;k<3;k++){
   const a=energy(0,i,k),b=energy(1,j,k)
   power[0][k]+=a
   power[1][k]+=b
   if(Math.min(a,b)>.004)shared[k]++
  }
 })
 if(count<4)return result
 const correction=[{},{}]
 for(const [band,key] of ['low','mid','high'].entries()){
  const overlap=shared[band]/count
  if(overlap<.12)continue
  const [a,b]=power.map(p=>p[band])
  const priority=band===0?4:1 // keep bass in the lows and speech in the mids
  const keep=tracks.map(t=>!!(t.mask&priority))
  const cut=keep[0]!==keep[1]?Number(keep[0]):a>b?0:1
  const balance=10*Math.log10(cut?b/a:a/b)
  if(balance < -10 || (keep[0]===keep[1]&&balance<3))continue
  const amount=Math.min(band===1?3:2,Math.max(1,Math.round(2*overlap+balance/9)))
  correction[cut][key]=-amount
 }
 tracks.forEach((t,i)=>result.set(t,correction[i]))
 return result
}
function deckEQ(track,auto){
 return {...(track.autoEQ===false?{}:auto.get(track)),...track.eq}
}
function harmonyPlan(live,length){
 const keys=live.map(sourceTonality)
 const plan={keys,steps:0,index:-1}
 if(live.length!==2||live.some(t=>t.mask===2)||
    Math.max(...live.map(t=>t.delay))>=Math.min(length,...live.map(trackEnd)))return plan
 plan.visible=true
 const index=live.findIndex(t=>(t.mask&12)&&!(t.mask&1))
 plan.eligible=index>=0&&(live[1-index].mask===1||live[1-index].mask===3)&&!state.transition?.dj
 if(!plan.eligible||keys.some(k=>!Number.isInteger(k.key)||k.key<0||k.key>23||!(k.confidence>=.55)))return plan
 const backing=keys[index], voice=keys[1-index]
 // Ambiguous relative keys describe a scale, not a choice of mode.
 const relation=k=>scaleRelation(voice,{...backing,key:k})
 if(relation(backing.key)!=='distant')return plan
 // Prefer the singer's scale, then a neighbouring fifth. Limit the change
 // to a whole tone to avoid large timbral shifts on separated instruments.
 const options=[-1,1,-2,2].map(steps=>({steps,key:transposeKey(backing.key,steps)}))
 let choice=options.find(o=>['same','relative'].includes(relation(o.key)))||
              options.find(o=>relation(o.key)==='neighbor')
 if(!choice||!state.autoKey)return plan
 // Use local agreement to choose between compatible shifts. A clear
 // regression across several windows vetoes the global key suggestion.
 if((live[index].mask&8)&&!voice.manual&&!backing.manual){
  const fit=steps=>chordFit(live[1-index],live[index],length,steps)
  const base=fit(0)
  if(base.count>=8){
   const score=o=>o.fit.score+(relation(o.key)==='neighbor'?0:.18)-.04*Math.abs(o.steps)
   choice.fit=fit(choice.steps)
   for(const option of options){
    if(option===choice||relation(option.key)==='distant')continue
    option.fit=fit(option.steps)
    if(score(option)>score(choice)+.05)choice=option
   }
   if(choice.fit.score<base.score-.15)return {...plan,veto:true}
  }
 }
 keys[index]={...backing,key:choice.key}
 return {...plan,index,steps:choice.steps,original:backing}
}
function overlapDescription(live,length,plan){
 const dj=state.transition?.dj
 if(!plan.eligible&&!dj)return ''
 const index=dj?live.indexOf(timing(live).lead):live.findIndex(t=>t.mask&8)
 if(index<0||!(live[index].mask&8||live[index].mask===16))return ''
 const bed=live[index],voice=live[1-index]
 const end=dj?Math.min(length,bed.delay+state.transition.seconds):length
 const {sequence,count}=chordFit(voice,bed,end,plan.steps,dj)
 if(count<4)return 'На стыке мало различимых аккордов.'
 const names=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']
 const chords=sequence.map(c=>names[c%12]+(c>=12?'m':''))
 return 'Аккорды '+deckName(index)+' на стыке ≈ '+chords.join(' → ')
}
function removeDeck(index){
 change(()=>{
  const removed=state.ts[index]
  if(index===0&&state.ts[1])state.ts[0]={status:'empty'}
  else state.ts.splice(index,1)
  if(state.ts[0]?.status==='empty'&&!state.ts[1])state.ts=[]
  if(state.autoIds?.includes(removed.id))delete state.autoIds
  if(state.transition?.pair.includes(deckId(removed))){
   const remaining=state.ts.filter(t=>t.status==='ok')
   if(remaining.length===1)remaining[0].delay=0
   delete state.transition
   delete state.autoHint
  }
 })
}
function deckId(t){return t.sourceId||t.id}
function partWave(t){
 if(!t.profiles||t.mask===16)return t.wave
 const selected=parts.filter((_,i)=>t.mask&(1<<i))
 return t.wave.map((_,i)=>Math.sqrt(selected.reduce((sum,name)=>sum+t.profiles[name][i]**2,0)))
}
function strength(t,wave,from,span){
 const first=Math.max(0,Math.floor(from*wave.length/t.duration))
 const end=Math.min(wave.length,Math.ceil((from+span)*wave.length/t.duration))
 let sum=0
 for(let i=first;i<end;i++)sum+=wave[i]
 return sum/Math.max(1,end-first)
}
// vocals + drums / bass + other. The "music" shortcut (14) also
// contains drums, so using it here would double the beat.
function quiet(wave){
 return !wave?.length||Math.max(...wave)<20||wave.reduce((sum,v)=>sum+v,0)/wave.length<8
}
function arrangePair(a,b,full=false){
 state.autoKey??=true
 // Keep A on lead unless its vocal is effectively absent and the reverse
 // pairing has a voice and a backing. Never substitute an entire song.
 if(a.profiles&&b.profiles&&quiet(a.profiles.vocals)&&!quiet(b.profiles.vocals)
    &&(!quiet(a.profiles.bass)||!quiet(a.profiles.other))){
  const first=a
  a=b
  b=first
 }
 a.mask=3
 b.mask=12
 b.delay=0
 proposeEntry(a,b,full)
}
function proposeEntry(a,b,full=false){
 const available=Math.min(requestedMixSeconds(),trackEnd(a),trackEnd(b))
 const beat=60/state.bpm
 const grid=a.sync&&b.sync
 const voice=a.profiles?.vocals||partWave(a)
 // A weak or missing stem must never turn into the full recording.
 // Only move the drums when the requested beat is effectively silent.
 if(a.mask===3&&b.mask===12&&a.profiles&&b.profiles&&quiet(a.profiles.drums)&&!quiet(b.profiles.drums)){
  a.mask=1
  b.mask=14
 }
 const music=partWave(b)
 const weakA=quiet(partWave(a)),weakB=quiet(music)
 const weak=weakA||weakB
 // A 4/4 phrase is a preference, not a claim to recognise a chorus.
 // Do not spend more than a third of a short excerpt on the intro.
 const phrased=grid&&a.downbeatConfidence>=.1&&b.downbeatConfidence>=.1&&available>=48*beat
 const phrase=available>=96*beat?32:16
 const unit=a.sync||b.sync?beat*(available>=beat*20?4:1):.1
 const ideal=phrased?phrase*beat:Math.min(available*.18,8*beat)
 let delay=ideal, best=-Infinity
 const scale=Math.max(...music,.001)
 for(let i=1;i*unit<=Math.min(available/3,ideal*1.8);i++){
  const at=i*unit
  if(phrased?i%4!==0:at<ideal*.55)continue
  const before=strength(b,music,b.a+(at-unit)*speed(b),unit*speed(b))
  const after=strength(b,music,b.a+at*speed(b),beat*speed(b))
  const body=strength(b,music,b.a+at*speed(b),4*beat*speed(b))
  const candidate={...a,delay:at}
  const tuning=harmonyPlan([candidate,b],available)
  const local=chordFit(candidate,b,Math.min(available,at+8*beat),tuning.steps)
  const score=.32*local.score+(before-after+.45*body)/scale-.32*Math.abs(at/ideal-1)
  if(score>best){best=score;delay=at}
 }
 if(!weak&&!full&&!quiet(voice)){
  // Spend the intro's time budget skipping weak vocal lead-in. Do not
  // shorten the requested section or move off a reliable accent grid.
  const latest=Math.max(a.a,a.duration-(Math.min(requestedMixSeconds(),trackEnd(a))-delay)*speed(a))
  const downbeat=a.downbeatConfidence>=.1
  const candidates=a.sync?a.beats.filter((_,i)=>!downbeat||i%4===a.downbeatPhase):
   Array.from({length:Math.ceil((latest-a.a)*10)},(_,i)=>a.a+i/10)
  const peak=Math.max(...voice), initial=a.a
  let score=-Infinity
  for(const at of [a.a,...candidates]){
   if(at<initial||at>latest)continue
   const early=strength(a,voice,at,beat*speed(a))
   const body=strength(a,voice,at+beat*speed(a),2*beat*speed(a))
   // Prefer a breath before a sustained line over a loud mid-word cut.
   // Coarse long-song profiles cannot resolve a short pause reliably.
   const window=.25*speed(a)
   const prior=a.duration/voice.length>window?0:at<window?early*.2:strength(a,voice,at-window,window)
   // Reject a vocal spike that immediately disappears. Compare the next
   // two bars to avoid choosing the tail end of a line as the hook.
   const sustain=strength(a,voice,at,8*beat*speed(a))
   const value=early*.5+body+.65*sustain-1.15*prior-(at-initial)*.01*peak
   if(value>score){a.a=at;score=value}
  }
 }
 // Do not fade away a consonant that falls right on the first beat.
 const immediate=!weak&&strength(a,voice,a.a,.18*speed(a))>Math.max(...voice)*.18
 a.delay=+delay.toFixed(3)
 state.transition={pair:[deckId(b),deckId(a)],mode:'layer',
  seconds:+Math.min(available*.2,immediate ? .12 : beat*(weak?4:2)).toFixed(2)}
 if(grid&&Math.abs(delay/beat-Math.round(delay/beat))<.001)state.transition.entryBeats=Math.round(delay/beat)
 state.autoHint=weak?'Слишком тихие партии на '+(weakA&&weakB?'обеих деках':weakA?'деке A':'деке B')+'. Выберите другой фрагмент или другие партии.':
  grid?'Вступление подобрано по ритму и громкости партий.':'Ритм определён приблизительно. Проверьте вступление на слух.'
}
// Inspect a region in mix seconds, relative to the beginning of this deck.
// Values are relative to that stem, so mastering level does not pick the cue.
function region(t,part,start,span){
 const wave=t.profiles?.[part]
 if(!wave)return 0
 return strength(t,wave,t.a+start*speed(t),span*speed(t))/Math.max(20,...wave)
}
function proposeDJ(a,b,full){
 // In a short preview leave a recognisable solo passage on each side.
 // For whole songs aim for the last phrase of A, retaining the rest of B.
 const beat=60/state.bpm, bar=4*beat
 const span=Math.min(requestedMixSeconds(),trackEnd(a))
 const incoming=trackEnd(b)
 const locked=a.sync&&b.sync
 const distant=[a,b].every(t=>t.key!=null&&t.confidence>=.45)&&keyRelation(a.key,b.key)==='distant'
 const budget=Math.min(span,incoming)*(full ? .5 : .32)
 const bars=locked?[8,4,2,1].find(n=>n*bar<=budget&&n<=(distant?1:8)):0
 const seconds=bars?bars*bar:Math.min(budget,locked?beat*2:1.2)
 const earliest=Math.max(0,span-incoming)
 const ideal=full?span-seconds:Math.max(earliest,(span-seconds)/2)
 const step=bars?bar:locked?beat:.1
 let best=-Infinity, delay=ideal
 for(let at=step;at<=span-seconds+.0001;at+=step){
  if(at<earliest||Math.abs(at-ideal)>(full?step:span*.23))continue
  // Vocal hand-off at a breath, with a beat and bass arriving under it.
  const exit=region(a,'vocals',at+seconds*.18,seconds*.28)
  const tail=region(a,'drums',at,seconds*.5)+region(a,'other',at,seconds*.5)
  // Prefer a four-bar phrase for the bass change when a reliable
  // grid leaves room on both sides of the transition.
  const center=(at+seconds/2)/bar
  const phrase=bars&&a.downbeatConfidence>=.1&&Math.abs(center/4-Math.round(center/4))<.001
  const local=chordFit(a,{...b,delay:at},at+seconds,0,true)
  const score=.34*local.score+.35*tail-exit-Math.abs(at-ideal)/span*2+(phrase ? .22 : 0)
  if(score>best){best=score;delay=at}
 }
 // When both tracks are short, don't spend the entire second track fading in.
 if(!full&&bars&&b.beats?.length){
  const latest=Math.min(incoming*.4,Math.max(0,incoming-(requestedMixSeconds()-delay)))
  let winner=b.a, quality=-Infinity
  for(const at of [b.a,...b.beats]){
   const skip=(at-b.a)/speed(b)
   if(skip<0||skip>latest||Math.abs(skip/bar-Math.round(skip/bar))>.02)continue
   const pickup=region(b,'vocals',skip+seconds*.72,seconds*.22)
   const groove=region(b,'drums',skip+seconds*.5,seconds*.5)+region(b,'bass',skip+seconds*.5,seconds*.5)
   const after=region(b,'vocals',skip+seconds,bar)
   const local=chordFit(a,{...b,a:at,delay},delay+seconds,0,true)
   const value=.34*local.score+.45*groove+.4*after-pickup-.12*skip/bar
   if(value>quality){quality=value;winner=at}
  }
  b.a=winner
 }
 b.delay=+delay.toFixed(3)
 const tr={pair:[deckId(a),deckId(b)],mode:'cross',dj:true,automatic:true,seconds}
 if(bars)tr.fadeBeats=bars*4
 if(locked&&Math.abs(delay/beat-Math.round(delay/beat))<.001)tr.entryBeats=Math.round(delay/beat)
 return tr
}
function planDJ(layer){
 const [a,b]=state.ts
 state.ts.forEach((t,i)=>{
  t.delay=0
  const start=state.mixSeconds===0?0:layer.tracks[i].start-(t.sourceStart||0)
  t.a=limit(start,0,Math.max(0,t.duration-.05))
 })
 state.transition={...proposeDJ(a,b,state.mixSeconds===0),layer}
}
function startDJ(){
 const layer={transition:state.transition,hint:state.autoHint,
  tracks:state.ts.map(t=>({mask:t.mask,delay:t.delay,start:(t.sourceStart||0)+t.a,muted:t.muted}))}
 for(const t of state.ts){t.mask=16;t.muted=false}
 planDJ(layer)
 delete state.autoHint
}
function setArrangement(dj){
 if(dj===!!state.transition?.dj||busy||separating||uploading||state.ts.length!==2||state.ts.some(t=>t.status!=='ok'))return
 remix(()=>{
  if(dj){
   startDJ()
  }else{
   const layer=state.transition.layer
   state.ts.forEach((t,i)=>{
    const {mask,delay,start,muted}=layer.tracks[i]
    Object.assign(t,{mask,delay,muted,a:limit(start-(t.sourceStart||0),0,Math.max(0,t.duration-.05))})
   })
   state.transition=layer.transition
   state.autoHint=layer.hint
  }
 })
}
function transitionPair(){
 const tracks=state.ts.filter(t=>t.status==='ok')
 if(tracks.length<2)return []
 if(state.transition){
  const pair=state.transition.pair.map(id=>tracks.find(t=>deckId(t)===id))
  if(pair.every(Boolean))return pair
 }
 return tracks.slice(0,2).sort((a,b)=>a.delay-b.delay)
}
function timing(live=active()){
 const [bed,lead]=transitionPair()
 const tr=state.transition
 const end=Math.min(requestedMixSeconds(),Math.max(0,...live.map(trackEnd)))
 if(!tr||!tr.seconds||!live.includes(bed)||!live.includes(lead))return {length:end}
 const at=lead.delay
 const overlap=Math.min(trackEnd(lead),trackEnd(bed),end)-at
 if(overlap<=0||bed.delay>at)return {length:end}
 const seconds=Math.min(tr.seconds,overlap)
 // A short backing should not leave a dangling vocal tail in a preview.
 // Full-length mixes keep all source material unless it was faded out.
 const cut=tr.mode==='cross'?bed:state.mixSeconds>0&&lead.mask===1&&bed.mask===14?lead:null
 const length=Math.min(end,Math.max(...live.filter(t=>t!==cut).map(trackEnd)))
 return {length,bed,lead,fade:{at,seconds,mode:tr.mode,stems:!!tr.dj&&bed.mask===16&&lead.mask===16,end:trackEnd(lead)}}
}
// A smooth, bounded control signal for the backing track. Only duck for an
// actual vocal selection with an adequately detailed stem profile. Each point
// is 50 ms of the mix clock. Trims and speed are in source seconds.
function vocalActivity(t,seconds){
 const voice=t.profiles?.vocals
 if(!voice||t.duration/voice.length>.25)return
 const peak=Math.max(...voice)
 const curve=new Float32Array(Math.ceil(seconds*20)+1)
 if(peak<20)return curve
 const range=Math.max(20,peak*.18)
 let level=0
 for(let i=0;i<curve.length;i++){
  const start=t.a+(i/20+.04)*speed(t)
  const energy=strength(t,voice,start,.1*speed(t))
  const target=Math.min(1,Math.max(0,(energy-peak*.035)/range))
  level+=(target-level)*(target>level ? .62 : .095)
  curve[i]=level
 }
 return curve
}
// Solo monitors the same transposition as the two-deck mix.
function mixTuning(live){
 const tracks=state.solo==null?live:state.ts.filter(t=>t.status==='ok'&&!t.muted&&t.mask&&t.vol)
 const {length}=timing(tracks)
 return {tracks,plan:harmonyPlan(tracks,length),auto:automaticEQ(tracks,length)}
}
function mixRequest(meters){
 const live=active()
 const {length,bed,lead,fade}=timing(live)
 const {tracks,plan,auto}=mixTuning(live)
 if(fade?.stems){
  // If neither excerpt has an instrumental bed around the change, use
  // an ordinary equal-power fade so two a cappellas don't leave a hole.
  const hasMusic=(t,at)=>['drums','bass','other'].some(part=>
   t.profiles?.[part]&&strength(t,t.profiles[part],t.a+at*speed(t),fade.seconds*speed(t))>=8)
  fade.stems=hasMusic(bed,fade.at-bed.delay)||hasMusic(lead,0)
 }
 if(fade?.mode==='layer'&&(lead.mask&1)&&!(bed.mask&1)&&bed.mask!==16){
  fade.activity=vocalActivity(lead,length-fade.at)
  // Make the backing-only intro a little fuller, returning to the normal
  // fader level over the last beat before the singer comes in.
  if(lead.mask===3&&bed.mask===12&&fade.at-bed.delay>=1)fade.prepare=60/state.bpm
 }
 return {length,meters,tracks:live.map(t=>({...t,eq:deckEQ(t,auto),speed:speed(t),semitones:t===tracks[plan.index]?plan.steps:0,
  fade:t===bed||t===lead?{...fade,incoming:t===lead}:null,
  parts:t.mask===16?['mix']:parts.filter((_,i)=>t.mask&(1<<i))}))}
}
// Build a proposed placement without changing the playing mix. The same
// pair and overlap drive the transient waveform and the committed edit.
function placement(track,at){
 const tracks=state.ts.filter(t=>t.status==='ok')
 const others=tracks.filter(t=>t!==track)
 const start=t=>t===track?at:t.delay
 const end=t=>trackEnd(t)+start(t)-t.delay
 function distance(t){
  const gap=Math.max(start(t),at)-Math.min(end(t),end(track))
  return (t.muted||!t.mask||!t.vol?2000:0)+(gap>0?1000:0)+Math.abs(t.delay-at)
 }
 const partner=others.sort((x,y)=>distance(x)-distance(y))[0]
 if(!partner)return {track,at}
 const [bed,lead]=partner.delay<=at?[partner,track]:[track,partner]
 const samePair=state.transition?.pair.every(id=>[deckId(bed),deckId(lead)].includes(id))
 const transition=samePair&&state.transition.dj?
  {...state.transition,pair:[deckId(bed),deckId(lead)]}:
  {pair:[deckId(bed),deckId(lead)],mode:'layer',seconds:samePair?state.transition.seconds:1}
 delete transition.entryBeats
 delete transition.automatic
 const live=active()
 const seconds=Math.min(transition.seconds,Math.min(end(bed),end(lead),requestedMixSeconds())-start(lead))
 const fade=seconds>0&&live.includes(bed)&&live.includes(lead)?
  {at:start(lead),seconds,mode:transition.mode,end:end(lead)}:null
 return {track,at,bed,lead,fade,transition}
}
function positionTrack(t,at){
 if(t.delay===at)return
 const {transition}=placement(t,at)
 remix(()=>{
  t.delay=at
  t.edited=true
  if(transition)state.transition=transition
  delete state.autoHint
 })
}
function auditionEntry(){
 const [,lead]=transitionPair()
 if(!lead||busy)return
 const pos=Math.max(0,lead.delay-2)
 if(url)player.currentTime=pos
 render(false,pos)
}
function drawDecks(n){
 const grid=rows.parentElement
 grid.style.setProperty('--columns',studioMode()?2:state.ts.length)
 grid.classList.toggle('three',state.ts.length===3)
 $('mixInfo').textContent=n?fmt(n):'–:––'
 $('mixInfo').dataset.now=fmt(player.currentTime||0)
 const [,lead]=transitionPair()
 const desk=document.body.classList.contains('console')
 const visible=desk&&(studioMode()||state.ts.some(t=>t.status==='ok'))
 $('transition').hidden=!visible
 const actions=$('entryActions')
 if(visible&&back.parentElement!==actions)actions.append(back)
 if(!visible&&back.parentElement===actions)$('ab').before(back)
 const master=$('master')
 const focus=document.body.classList.contains('focus')
 const parent=focus?$('transition'):document.querySelector('.mixBody')
 if(master.parentElement!==parent)parent.prepend(master)
 $('mixSettings').hidden=focus
 if(!visible)return
 const canMove=!!lead&&state.solo==null&&n>0
 $('moveHint').hidden=!canMove
 $('audition').hidden=!canMove
 const cueIcon='<svg class="uiIcon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M4 4v16m5-15 12 7-12 7z"/></svg>'
 $('audition').innerHTML=cueIcon+'Слушать переход'
 $('audition').disabled=busy||!timing().fade
 const first=Math.min(...active().map(t=>t.delay))
 $('trimStart').hidden=!canMove||!Number.isFinite(first)||first<=0
 $('trimStart').onclick=()=>remix(()=>state.ts.forEach(t=>t.delay=Math.max(0,+(t.delay-first).toFixed(3))))
 if(!canMove)return
 const channels=[]
 state.ts.forEach((track,index)=>{
  const lane=rows.children[index].querySelector('.signal')
  if(!lane)return
  const band=document.createElement('span')
  lane.append(band)
  channels.push({track,index,band})
  enableWaveDrag(lane,n,track,index,paint)
 })
 function paint(proposal){
  const {bed,lead,fade}=proposal||timing()
  for(const {track,index,band} of channels){
   band.className='band '+(track===lead?'rise':fade?.mode==='cross'?'fall':'dip')
   band.hidden=!fade||track!==lead&&track!==bed
   if(!band.hidden){
    band.style.left=100*fade.at/n+'%'
    band.style.width=100*fade.seconds/n+'%'
   }
   drawDeskWave(track,index,n,proposal)
  }
 }
 paint()
}

// A tap seeks. Dragging updates the visual preview only, then commits
// once on release. The transparent native range supports keyboard edits.
function enableWaveDrag(lane,n,track,index,paint){
 const slider=document.createElement('input')
 slider.type='range'
 slider.className='cue'
 slider.setAttribute('aria-label','Вступление деки '+deckName(index)+' в секундах')
 slider.setAttribute('aria-describedby','moveHint')
 slider.min=0;slider.max=Math.max(track.delay,Math.floor((n-.05)*100)/100);slider.step=.01
 const handle=document.createElement('span')
 handle.className='cueHandle'
 handle.setAttribute('aria-hidden','true')
 handle.innerHTML='<svg viewBox="0 0 30 18" width="28" height="18" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2"><path d="m9 3-6 6 6 6m12-12 6 6-6 6M3 9h24"/></svg><b></b>'
 lane.append(slider,handle)
 const canvas=lane.querySelector('canvas')
 canvas.title=$('moveHint').textContent
 lane.classList.add('draggableWave')
 function preview(at,repaint=true){
  slider.value=at
  const time=at.toLocaleString('ru-RU')+' с'
  slider.setAttribute('aria-valuetext',time)
  lane.style.setProperty('--cue',Math.min(100,100*at/n)+'%')
  handle.querySelector('b').textContent=time
  if(repaint)paint(at===track.delay?null:placement(track,at))
 }
 preview(track.delay,false)
 slider.oninput=()=>preview(+slider.value)
 slider.onchange=()=>{
  positionTrack(track,+slider.value)
  rows.children[index].querySelector('.cue')?.focus({preventScroll:true})
 }
 let drag=null
 lane.onpointerdown=event=>{
  if(!event.isPrimary||event.button!==0||drag)return
  drag={id:event.pointerId,x:event.clientX,width:lane.getBoundingClientRect().width,at:track.delay,moved:false}
  lane.setPointerCapture(event.pointerId)
 }
 lane.onpointermove=event=>{
  if(event.pointerId!==drag?.id)return
  const delta=event.clientX-drag.x
  if(!drag.moved&&Math.abs(delta)<5)return
  drag.moved=true
  lane.classList.add('dragging')
  drag.at=limit(+(track.delay+delta*n/drag.width).toFixed(2),0,+slider.max)
  preview(drag.at)
 }
 lane.onpointerup=event=>{
  if(event.pointerId!==drag?.id)return
  const {moved,at}=drag
  drag=null
  lane.classList.remove('dragging')
  if(moved)positionTrack(track,at)
  else{
   const grip=handle.getBoundingClientRect()
   if(event.clientX>=grip.left&&event.clientX<=grip.right)return
   const rect=lane.getBoundingClientRect()
   seekFraction(limit((event.clientX-rect.left)/rect.width,0,1))
  }
 }
 lane.onpointercancel=lane.onlostpointercapture=event=>{
  if(event.pointerId!==drag?.id)return
  drag=null
  lane.classList.remove('dragging')
  preview(track.delay)
 }
 canvas.onclick=null
}
function vinyl(index){
 return `<span class="wheel">
   <span class="paper"><b>СТЫК</b><strong>${deckName(index)}</strong><span class="rpm">33⅓</span></span>
   <i class="pin"></i>
  </span><i class="arm"></i>`
}

// Compare finishes without changing the saved theme, transport or arrangement.
function previewDeck(style,restore=true){
 const address=new URL(location.href)
 $('pultPicker').hidden=!style
 if(style&&document.body.dataset.monitor){
  document.body.dataset.restoreDisplay=document.body.dataset.monitor
  delete document.body.dataset.monitor
 }else if(!style&&document.body.dataset.restoreDisplay){
  document.body.dataset.monitor=document.body.dataset.restoreDisplay
  delete document.body.dataset.restoreDisplay
 }
 if(style){
  if(!document.body.classList.contains('focus'))setLook('focus',true)
  document.body.dataset.pult=style
  address.searchParams.set('pult',style)
  for(const option of $('pultPicker').querySelectorAll('[data-deck-style]')){
   option.setAttribute('aria-pressed',String(option.dataset.deckStyle===style))
  }
 }else{
  delete document.body.dataset.pult
  address.searchParams.delete('pult')
  address.searchParams.delete('demo')
  if(restore)setLook(localStorage.stykLook||'focus',true)
 }
 history.replaceState(null,'',address)
 draw()
}
