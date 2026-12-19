import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const code = html.slice(html.indexOf('const versions=new Map()'), html.indexOf('const originalPlayer='));
const tick = () => new Promise(resolve => setImmediate(resolve));

function scenario() {
  const ui = {}, requests = [];
  const state = {ts:['a','b'].map(id => ({
    id, sourceId:id, sourceAvailable:true, status:'ok', draft:true, mask:1
  })), autoIds:['a','b']};
  const ctx = {
    state, crypto, AbortController, busy:false, separating:false,
    active:()=>state.ts, $:key => ui[key] ||= {classList:{toggle(){}}}, player:{paused:true},
    change:fn=>{fn();ctx.drawQuality()},
    browserAudio:Promise.resolve({
      separateTrack(source,id,range,update,{signal}) {
        return new Promise((resolve,reject)=>requests.push({source,id,signal,resolve,reject}));
      }
    })
  };
  runInNewContext(code + `
    for(const {id} of state.ts) versions.set(id,{preview:{id,draft:true},range:{start:0,end:5}})
    this.retry=()=>{improvement=null;drawQuality()}
  `,ctx);
  ctx.drawQuality();
  return {ctx,ui,state,requests};
}

{
  const {ctx,ui,state,requests}=scenario();
  await tick();
  assert.equal(ui.qualitySwitch.hidden,true);
  assert.equal(ui.exportQuality.hidden,false);
  state.ts[0].vol=72;
  requests[0].resolve({voice:1});
  await tick();
  ctx.drawQuality();
  assert.equal(requests.length,2);
  assert.equal(requests[1].signal.aborted,false);
  assert.equal(ui.qualitySwitch.hidden,true);
  requests[1].resolve({voice:2});
  await tick();
  assert.equal(ui.qualitySwitch.hidden,false);
  assert.equal(state.ts[0].draft,true);
  ctx.toggleQuality();
  assert.equal(state.ts[0].vol,72);
  assert.equal(ui.exportQuality.hidden,true);
  assert.deepEqual(state.autoIds,requests.map(r=>r.id));
  ctx.toggleQuality();
  assert.deepEqual(state.autoIds,['a','b']);
  assert.equal(requests.length,2);
}
{
  const {ctx,ui,state,requests}=scenario();
  await tick();
  state.ts=[];
  ctx.drawQuality();
  assert.equal(requests[0].signal.aborted,true);
  requests[0].resolve({voice:0});
  await tick();
  assert.equal(ui.quality.hidden,true);
  assert.equal(requests.length,1);
}
{
  const {ctx,ui,requests}=scenario();
  await tick();
  requests[0].reject(Error('offline'));
  await tick();
  assert.equal(ui.qualityRetry.hidden,false);
  ctx.retry();
  await tick();
  assert.equal(requests.length,2);
  assert.equal(ui.qualityRetry.hidden,true);
}
