// The studio and comparison displays read the same transport. No second player.
const deckDisplays=(()=>{
const variants={glass:'Стекло',matrix:'Матрица',pulse:'Импульс'}
const displays=new WeakMap()
let litDecks=[]

function mount(initial){
 const standalone=!Object.hasOwn(variants,initial)
 document.body.dataset.monitor=standalone?'studio':initial
 const nav=document.createElement('nav')
 nav.id='displayPicker'
 nav.setAttribute('aria-label','Варианты дисплеев')
 for(const [value,label] of Object.entries(variants)){
  const button=document.createElement('button')
  button.textContent=label
  button.value=value
  button.onclick=()=>select(value)
  nav.append(button)
 }
 if(!standalone)document.body.prepend(nav)
 const rotate=document.createElement('aside')
 rotate.id='landscapeHint'
 rotate.innerHTML=`<svg aria-hidden="true" width="78" height="62" viewBox="0 0 78 62" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="9" y="21" width="60" height="34" rx="6"/><path d="M15 33v10M18 14a30 30 0 0 1 42 0m-11 0h11V3"/></svg>
  <strong>Поверните телефон</strong><span>Пульт работает в горизонтальном положении</span>
  <button onclick="player.pause()">Пауза</button>`
 document.body.append(rotate)
 function select(value){
  document.body.dataset.monitor=value
  for(const b of nav.children)b.setAttribute('aria-pressed',b.value===value)
  const address=new URL(location.href)
  address.searchParams.set('monitor',value)
  history.replaceState(null,'',address)
  setLook('focus',true)
 }
 if(!standalone)select(initial)
}
function picker(t,i){
 const action=t?.status==='ok'?'Заменить песню':'Добавить песню'
 const label=action+' на деке '+deckName(i)
 return `<button type=button class=screenPicker title="${label}" aria-label="${label}"
  onclick="pickDeck(${i})" ${t?.status==='ok'&&(busy||separating||uploading)?'disabled':''}></button>`
}
function channel(t,i,{buttons,volume,actions,sync,fields,progress,tuning}){
 const inputTime=t.delay.toLocaleString('ru-RU',{maximumFractionDigits:2})
 const bpm=t.bpm?(t.manualBpm?'':'≈ ')+bpmText(t.bpm):'—'
 const tools=eqMode(t,i)+trackKeyLabel(t,tuning)+trackActions(t,i)
 const studio=document.body.dataset.monitor==='studio'
 const percent=+(speed(t)*100).toFixed(1)
 const label='Скорость деки '+deckName(i)
 const control=studio?`<label class=rateControl>Скорость
   <input type=range min=50 max=200 step=0.1 value="${percent}" aria-label="${label}, %"
    oninput="previewRate(this,${i})" onchange="setDeckRate(${i},+this.value)">
   </label>`:''
 if(studio)sync=`<button class=rateValue title="Вернуть исходную скорость" aria-label="${label}. Вернуть 100%" onclick="setDeckRate(${i},100)">${bpmText(percent)}%</button>`
 return `<div class="channel digital">
  <div class=monitor>${picker(t,i)}
   <div class=channelTop><span class=num>${deckName(i)}</span><h2>${esc(t.name)}</h2><small title="Темп оригинала">${bpm} BPM</small></div>
   <div class=scope aria-hidden=true><canvas width=960 height=144></canvas></div>
   <div class=readout><span class=lcdTime>0:00</span><span class=entry>Вход ${inputTime} с</span>${sync}</div>
  </div>
  <div class="line parts">${buttons}</div>${volume}
  <div class=channelActions>${actions}${control}
   <button class=settingsKey aria-expanded="${!!t.open}" aria-controls="panel${i}" onclick="toggleDisplayPanel(this,${i})">Настройки <i></i></button>
  </div>
  <div class=compactPanel id="panel${i}" ${t.open?'':'hidden'}>
   <div class=sourceFields>${fields}</div>
   <div class=eqFields aria-label="Эквалайзер" role=group>${eqFields(t,i,tuning)}</div>
   ${tools?'<div class=extras>'+tools+'</div>':''}
  </div>${progress}
 </div>`
}

function prepare(){
 const previous=litDecks
 litDecks=[]
 for(const [i,t] of state.ts.entries()){
  const deck=rows.children[i]
  const canvas=deck?.querySelector('.scope canvas')
  if(!canvas)continue
  litDecks[i]=deckId(t)
  if(previous[i]!==litDecks[i])deck.classList.add('powerOn')
  deck.querySelector('h2').title=t.name
  const wave=partWave(t)
  const color=getComputedStyle(deck).getPropertyValue('--deck').trim()
  const ctx=canvas.getContext('2d')
  const gradient=ctx.createLinearGradient(0,0,0,canvas.height)
  gradient.addColorStop(0,'#f6fcff')
  gradient.addColorStop(.5,color)
  gradient.addColorStop(1,color+'60')
  const slider=deck.querySelector('.fader input')
  const fill=()=>slider.style.setProperty('--fill',slider.value/slider.max*100+'%')
  slider.addEventListener('input',fill)
  fill()
  displays.set(deck,{wave,max:Math.max(1,...wave),color,ctx,gradient,
   clock:deck.querySelector('.lcdTime'),mode:document.body.dataset.monitor})
  update(deck,t,url?player.currentTime:0)
 }
}

function update(deck,t,time){
 const screen=displays.get(deck)
 if(!screen)return
 const {wave,max,color,ctx:g,clock,gradient,mode}=screen
 const elapsed=limit(time-t.delay,0,trackEnd(t)-t.delay)
 const playing=!player.paused&&time>=t.delay&&time<trackEnd(t)&&meters.has(t.id)
 const stamp=fmt(elapsed)
 if(stamp!==clock.textContent)clock.textContent=stamp
 if(screen.playing!==playing){
  clock.classList.toggle('lit',playing)
  screen.playing=playing
 }
 // Keep the elapsed time accessible even when animated graphics are disabled.
 const tick=fxMotion.matches?0:Math.floor(elapsed*24)
 if(screen.tick===tick)return
 screen.tick=tick
 const {width:w,height:h}=g.canvas
 const matrix=mode==='matrix', pulse=mode==='pulse'||mode==='studio'
 const bars=matrix?46:pulse?54:164
 const step=w/bars
 const at=tick/24
 const cursor=pulse ? .8 : .38
 const span=pulse?3:matrix?6:9
 const levels=pulse&&meters.get(t.id)
 g.clearRect(0,0,w,h)
 g.fillStyle=gradient
 for(let j=0;j<bars;j++){
  const seconds=at+(j/bars-cursor)*span
  if(seconds<0||seconds>trackEnd(t)-t.delay)continue
  const k=Math.floor((t.a+seconds*speed(t))*wave.length/t.duration)
  let v=(wave[k]||0)/max
  if(levels)v=Math.sqrt(levels[Math.floor(seconds*20)]||0)
  if(!t.mask)v=0
  const height=Math.max(2,Math.min(h-4,v*h*.96))
  g.globalAlpha=j/bars<=cursor?1:.62
  if(matrix){
   for(let y=0;y<height;y+=11)g.fillRect(j*step,h-9-y,step*.77,8)
  }else g.fillRect(j*step,(h-height)/2,step*(pulse ? .61 : .68),height)
 }
 g.globalAlpha=1
 g.fillStyle=color
 g.fillRect(0,matrix?h-2:h/2,w,1)
 g.fillStyle='#f4fafc'
 g.fillRect(w*cursor,0,3,h)
}

function standby(t,i){
 const error=t?.status==='error'
 const busy=t&&!error
 const heading=t?esc(t.name):'＋ Добавить песню'
 const status=t?trackStatus(t,i):'<span class=offStatus>MP3 · WAV · FLAC · M4A &nbsp; до 15 МБ</span>'
 const remove=error?'<button aria-label="Убрать" onclick="removeDeck('+i+')">'+icon('trash-2')+'</button>':''
 const buttons=[...names,'Музыка','Оригинал'].map(text=>'<button disabled>'+text+'</button>').join('')
 return `<section class="deskTrack standby ${busy?'loading':''} ${error?'trackError':''}" style="--lane:${i+4}">
 <div class="channel digital">
  <div class=monitor>${busy?'':picker(t,i)}<div class=channelTop><span class=num>${deckName(i)}</span><h2>${heading}</h2></div>${status}</div>
  <div class="line parts">${buttons}</div>
  <label class=fader><span>Громкость</span><input type=range disabled value=0><output>—</output></label>
  <div class=channelActions><button disabled>${icon('volume-x')}</button><button disabled>${icon('headphones')}</button>
   ${remove||'<button disabled>'+icon('trash-2')+'</button>'}
   <label class=rateControl>Скорость<input disabled type=range value=50></label><button disabled class=settingsKey>Настройки <i></i></button>
  </div>
 </div>
 <div class=trackLane><span class=laneName>${deckName(i)}</span><div class=idleWave></div></div></section>`
}
return {mount,channel,prepare,update,standby}
})()
