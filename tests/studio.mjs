// Optional integration check against a running local studio. No account,
// external model or access to the user's browser profile is needed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';

const {chromium} = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({channel:'chrome',args:['--disable-features=AudioServiceOutOfProcess']});
try {
  const page = await browser.newPage({viewport:{width:1360,height:830}});
  const errors = [];
  page.on('pageerror', error=>errors.push(error));
  await page.route('https://accounts.google.com/**',route=>route.abort());
  // Reproduce the old cached dependency that used to break every upload.
  await page.route('**/mixing.js',route=>route.fulfill({
    contentType:'text/javascript',body:'export function profiles(){}'
  }));
  await page.goto(process.env.STYK_URL || 'http://127.0.0.1:8314/');
  await page.evaluate(()=>browserAudio.then(()=>true));
  const chooseScreen=async index=>{
    const ready=page.waitForEvent('filechooser');
    await page.locator('.monitor').nth(index).click();
    const picker=await ready;
    assert.equal(picker.isMultiple(),false);
    return picker;
  };
  assert.ok(await page.evaluate(()=>{
    const css=getComputedStyle(document.querySelector('#saveStatus+footer'));
    return css.backgroundColor==='rgba(0, 0, 0, 0)'&&css.backgroundImage==='none'&&css.boxShadow==='none';
  }));
  assert.equal(await page.locator('.standby').count(),2);
  assert.equal(await page.locator('.standby .parts button:enabled').count(),0);
  assert.ok(await page.isDisabled('#play'));
  for (const name of ['Попробовать на примере','Мои миксы']) {
    const button=page.getByRole('button',{name,exact:true});
    assert.ok(await button.isVisible());
    assert.ok((await button.boundingBox()).width<=44);
    assert.equal(await button.getAttribute('title'),name);
  }
  assert.ok(!await page.isVisible('#entryActions'));
  assert.ok((await page.locator('[data-coach=add]').boundingBox()).x>680);
  assert.equal(await page.inputValue('#separationMode'),'quality');
  await (await chooseScreen(1)).setFiles({name:'empty.wav',mimeType:'audio/wav',buffer:Buffer.alloc(0)});
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>t.status)),['empty','error']);
  await page.click('.trackError [aria-label="Убрать"]');
  await page.click('#focusExample');
  await page.waitForSelector('.cue');
  const cue = page.locator('.cue').first();
  assert.equal(await page.locator('.cueHandle').count(),2);
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>t.mask)),[3,12]);
  for(const id of ['#tempo','#len','#tempoRecommendation'])assert.ok(await page.isVisible(id));
  assert.equal(await page.locator('#incoming,#entry,#fadeOptions,.channel input[type=checkbox]').count(),0);
  const start = Number(await cue.inputValue());
  assert.ok(start>0);
  assert.equal(await page.locator('.digital .monitor').count(),2);
  assert.ok((await page.locator('#transition').boundingBox()).height<65);
  await page.click('#harmony');
  assert.match(await page.innerText('#harmonyNotes'),/Ля минор.*До мажор/);
  const shifts=()=>page.evaluate(()=>mixRequest().tracks.map(t=>t.semitones));
  assert.ok(await page.isChecked('#autoKey'));
  assert.deepEqual(await shifts(),[0,0]);
  await page.selectOption('#keyB','2');
  assert.deepEqual(await shifts(),[0,-2]);
  await page.click('#keyListen');
  await page.waitForFunction(()=>!busy&&!player.paused);
  await page.uncheck('#autoKey');
  await page.waitForFunction(()=>!busy&&!player.paused);
  assert.deepEqual(await shifts(),[0,0]);
  await page.click('#keyListen');
  await page.check('#autoKey');
  await page.selectOption('#keyB','');
  await page.click('#harmonyDetails form button:first-child');
  await page.click('[aria-label="Стоп"]');
  await page.click('.deskTrack:first-child .settingsKey');
  const knob=page.locator('#eq-0-mid');
  await knob.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.equal(await knob.getAttribute('aria-valuenow'),'2');
  const {x:kx,y:ky}=await knob.boundingBox();
  await page.mouse.move(kx+22,ky+22);
  await page.mouse.down();
  await page.mouse.move(kx+22,ky+47,{steps:5});
  await page.mouse.up();
  assert.equal(await page.evaluate(()=>state.ts[0].eq.mid),-3);
  await page.click('#back');
  assert.equal(await knob.getAttribute('aria-valuenow'),'2');
  await page.click('#eq-0-mid~button');
  assert.equal(await knob.getAttribute('aria-valuenow'),'0');
  await page.click('.deskTrack:first-child .settingsKey');
  await page.click('.deskTrack:first-child .parts button:first-child');
  assert.ok(!await page.isVisible('#harmony'));
  await page.click('#back');
  assert.ok(await page.isVisible('#harmony'));
  const mashup=await page.evaluate(()=>state.ts.map(t=>[t.a,t.delay,t.mask]));
  await page.click('#djMode');
  assert.ok(await page.evaluate(()=>timing().fade.stems && timing().bed===state.ts[0] && timing().lead===state.ts[1]));
  await page.click('#audition');
  await page.waitForFunction(()=>!player.paused && player.currentTime>1);
  assert.ok(await page.evaluate(()=>{
    const {at,seconds}=timing().fade;
    const first=meters.get(state.ts[0].id),second=meters.get(state.ts[1].id);
    return first[20]>0 && first.slice(Math.ceil((at+seconds+.1)*20)).every(x=>x===0) && second.at(-3)>0;
  }));
  await page.click('[aria-label="Стоп"]');
  await page.click('#layerMode');
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>[t.a,t.delay,t.mask])),mashup);
  assert.equal(await page.evaluate(()=>automaticTempo([{manualBpm:true,bpm:170},{manualBpm:true,bpm:135}],120)),151.5);
  await page.click('#back');
  assert.equal(await page.getAttribute('#djMode','aria-pressed'),'true');
  await page.click('#back');
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>[t.a,t.delay,t.mask])),mashup);
  const rateInput=page.locator('.rateControl input').first();
  await rateInput.fill('90');
  assert.deepEqual(await page.evaluate(()=>state.ts.map(speed)),[.9,1]);
  assert.equal(await page.innerText('.deskTrack:first-child .rateValue'),'90%');
  assert.match(await page.innerText('#tempoRecommendation'),/108/);
  await page.click('#tempoApply');
  assert.deepEqual(await page.evaluate(()=>state.ts.map(speed)),[1,1]);
  await page.click('#back');
  await page.click('#back');
  await page.evaluate(()=>{ listen(); stopMix(); });
  await page.waitForFunction(()=>!busy);
  assert.ok(await page.evaluate(()=>player.paused && player.currentTime===0));
  await page.click('#play');
  await page.waitForFunction(()=>player.currentTime>.3);
  const original=await page.evaluate(()=>[JSON.stringify(state),url,localStorage.stykLook]);
  await page.click('header [aria-label="Тема студии"]');
  await page.click('#tryDeck');
  for(const style of ['orbit','vinyl']){
    await page.click('[data-deck-style='+style+']');
    assert.equal(await page.getAttribute('body','data-pult'),style);
    assert.equal(await page.locator('.wheel:visible').count(),2);
    assert.deepEqual(await page.evaluate(()=>[JSON.stringify(state),url,localStorage.stykLook]),original);
    assert.ok(await page.evaluate(()=>!player.paused));
  }
  await page.click('[aria-label="Закрыть примерку"]');
  await page.click('#play');
  assert.ok(await page.evaluate(()=>player.paused && player.currentTime>0));
  await page.click('#play');
  await page.waitForFunction(()=>player.currentTime>.7);
  await page.click('[aria-label="Стоп"]');
  const {x,y,width,height} = await page.locator('.draggableWave').first().boundingBox();
  const px = seconds=>x+width*seconds/30;
  const handle = await page.locator('.cueHandle').first().boundingBox();
  const grip = handle.x+handle.width/2;
  await page.mouse.move(grip,y+height/2);
  await page.mouse.down();
  await page.mouse.move(grip+px(7)-px(start),y+height/2,{steps:10});
  await page.mouse.up();
  assert.ok(Math.abs(Number(await cue.inputValue())-7)<.1);
  await page.click('#back');
  assert.equal(Number(await cue.inputValue()),start);

  // A drag away from the handle must preview continuously, commit just
  // once and leave the transport stopped. A tap must still seek.
  const historyBeforeDrag=await page.evaluate(()=>historyList.length);
  await page.mouse.move(px(12),y+height/2);
  await page.mouse.down();
  await page.mouse.move(px(15),y+height/2,{steps:8});
  assert.ok(Math.abs(Number(await cue.inputValue())-start-3)<.1);
  assert.equal(await page.evaluate(()=>state.ts[0].delay),start);
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(()=>[player.paused,historyList.length]),[true,historyBeforeDrag+1]);
  await page.click('#back');
  assert.equal(Number(await cue.inputValue()),start);
  await page.mouse.click(px(8),y+height/2);
  await page.waitForFunction(()=>!player.paused&&player.currentTime>=7.9);
  await page.click('[aria-label="Стоп"]');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.isVisible('#landscapeHint'));
  for (const [width,height] of [[1024,768],[667,375],[844,390]]) {
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  assert.ok((await page.locator('#audition').boundingBox()).y<700);
  // Touch the waveform itself, away from the arrow. A fifth of the
  // 30-second axis moves the entry six seconds, including on a phone.
  const client=await page.context().newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const box=await page.locator('.draggableWave').first().boundingBox();
  const touch=(type,fraction)=>client.send('Input.dispatchTouchEvent',{
    type,touchPoints:type==='touchEnd'?[]:[{x:box.x+box.width*fraction,y:box.y+box.height/2}]
  });
  await touch('touchStart',.5);
  for(let i=1;i<=8;i++)await touch('touchMove',.5+i/40);
  await touch('touchEnd');
  await page.waitForFunction(at=>Math.abs(state.ts[0].delay-at)<.15,start+6);
  assert.deepEqual(await page.evaluate(()=>[player.paused,historyList.length]),[true,historyBeforeDrag+1]);
  await client.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await client.detach();
  await page.click('#back');
  assert.equal(Number(await cue.inputValue()),start);
  // Reverse the entrance order by dragging the other lane. Neither drag
  // may silently reset the untouched track, even if both have an intro.
  await page.setViewportSize({width:1360,height:830});
  const b=await page.locator('.draggableWave').nth(1).boundingBox();
  await page.mouse.move(b.x+b.width*.4,b.y+b.height/2);
  await page.mouse.down();
  await page.mouse.move(b.x+b.width*.75,b.y+b.height/2,{steps:6});
  await page.mouse.up();
  assert.ok(await page.evaluate(start=>state.ts[0].delay===start&&Math.abs(state.ts[1].delay-10.5)<.15&&timing().lead===(start>10.5?state.ts[0]:state.ts[1]),start));
  await page.click('#trimStart');
  assert.ok(await page.evaluate(start=>Math.min(...state.ts.map(t=>t.delay))===0&&Math.abs(timing().fade.at-Math.abs(start-10.5))<.15,start));
  await page.click('#back');
  await page.click('#back');
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>t.delay)),[start,0]);
  await page.click('.deskTrack:nth-child(2) .parts button:nth-child(3)');
  assert.equal(await page.evaluate(()=>state.ts[1].mask),8);
  await page.click('#back');

  await page.selectOption('#len','60');
  await page.waitForFunction(()=>state.mixSeconds===60);
  await page.click('#back');
  assert.equal(await page.inputValue('#len'),'30');
  await page.click('.deskTrack:nth-child(2) .settingsKey');
  await page.fill('.deskTrack:nth-child(2) [data-coach-field=bpm] input','102');
  await page.keyboard.press('Tab');
  assert.equal(await page.innerText('#tempoApply'),'Подогнать к 110,6 BPM');
  await page.click('#tempoApply');
  assert.ok(await page.evaluate(()=>state.bpm===110.6&&state.ts.every(t=>t.sync&&Math.abs(t.bpm*speed(t)-110.6)<.01)));
  await page.click('#tempoRestore');
  assert.ok(await page.evaluate(()=>state.ts.every(t=>speed(t)===1)));
  await page.click('#back');
  await page.fill('#tempo','120');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(()=>state.bpm===120&&state.ts.every(t=>t.sync)));
  await page.click('.deskTrack:nth-child(2) .settingsKey');
  await cue.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  assert.equal(Number(await cue.inputValue()),.01);
  await page.click('#back');
  await page.click('#back');
  assert.equal(Number(await cue.inputValue()),start);
  await page.click('#audition');
  await page.waitForFunction(()=>!player.paused&&player.currentTime>4.4);
  assert.ok(await page.evaluate(()=>timing().fade.mode==='layer'&&meters.get(state.ts[1].id)[90]>0));
  await page.click('[aria-label="Стоп"]');
  await page.click('#save');
  const download = page.waitForEvent('download');
  await page.click('#localWav');
  const wav=await readFile(await (await download).path());
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  assert.equal(wav.readUInt16LE(22),2);
  assert.equal(wav.readUInt32LE(24),44100);
  assert.equal(wav.length,44+30*44100*4);
  for(const t of [1,2.5,4]){
    const from=44+t*44100*4;
    assert.ok(wav.subarray(from,from+44100).some(byte=>byte!==0));
  }
  await page.waitForFunction(()=>!dirty);
  await page.reload();
  await page.click('#mine');
  await page.click('.openMix');
  assert.equal(Number(await cue.inputValue()),start);
  assert.ok(await page.evaluate(()=>state.ts[1].bpm===102&&state.bpm===120&&timing().fade.mode==='layer'));
  await page.setInputFiles('#files',{name:'empty.wav',mimeType:'audio/wav',buffer:Buffer.alloc(0)});
  await page.waitForSelector('#replaceDeck[open]');
  await page.click('#replaceDeck .cancel');
  const ids=await page.evaluate(()=>state.ts.map(t=>t.id));
  await (await chooseScreen(0)).setFiles({name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.from('invalid')});
  await page.waitForFunction(()=>!separating&&notice.textContent.includes('без изменений'));
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>t.id)),ids);
  assert.ok(!await page.isVisible('#replaceDeck'));
  await page.setInputFiles('#files',{name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.from('invalid')});
  await page.click('#replaceDeck div button:nth-child(2)');
  await page.waitForFunction(()=>!separating&&notice.textContent.includes('без изменений'));
  assert.deepEqual(await page.evaluate(()=>state.ts.map(t=>t.id)),ids);
  await page.click('.deskTrack:first-child [aria-label="Убрать"]');
  assert.equal(await page.locator('.standby').count(),1);
  await page.setInputFiles('#files',{name:'empty.wav',mimeType:'audio/wav',buffer:Buffer.alloc(0)});
  await page.waitForSelector('.trackError');
  await page.click('.trackError [aria-label="Убрать"]');
  assert.equal(await page.evaluate(()=>state.ts[1].id),ids[1]);
  assert.equal(await page.locator('.deskTrack').count(),2);
  assert.deepEqual(errors,[]);
  console.log('Desktop and mobile studio, playback, transitions, WAV and reopen OK');
} finally {
  await browser.close();
}
