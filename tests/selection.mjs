import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../separator.js', import.meta.url), 'utf8')
  .replace('import.meta.url', "'https://localhost/separator.js'");
const attempts = [];
const navigator = {
  hardwareConcurrency: 8, deviceMemory: 8, userAgent: 'desktop',
  gpu: {requestAdapter: async () => ({info:{vendor:'nvidia'}})},
};
class Worker {
  postMessage({gpu, threads}) {
    attempts.push(gpu ? 'gpu' : threads);
    this.onmessage({data:gpu || threads > 1 ? {error:'unavailable'} : {output:42}});
  }
  terminate() {}
}
const api = runInNewContext(source + '\n;({chooseBackend, infer})', {
  self:{crossOriginIsolated:true, addEventListener(){}}, navigator, Worker, URL,
  fetch:async () => ({ok:true, headers:new Headers(), arrayBuffer:async () => new ArrayBuffer(1)}),
  setTimeout, clearTimeout,
});
assert.equal((await api.chooseBackend()).gpu,true);
assert.equal((await api.chooseBackend('cpu')).threads,4);
navigator.userAgent = 'Android';
assert.equal((await api.chooseBackend()).gpu,false);
navigator.userAgent = 'desktop';
const events = [];
assert.equal(await api.infer([], null, event => events.push(event)),42);
assert.deepEqual(attempts,['gpu',4,1]);
assert.equal(events.at(-1).mode,'single');
assert.equal(await api.infer([], null, () => {}),42);
assert.deepEqual(attempts,['gpu',4,1,1]);
