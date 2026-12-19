// Change this namespace when the model, sample rate or stem layout changes.
const version = 'htdemucs-1ef01bc9-44100-v1';
const parts = ['drums', 'bass', 'other', 'vocals'];
const budget = 512 * 1024 ** 2;
let connection;

export async function fingerprint(bytes) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return version + ':' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

function openCache() {
  return connection ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('styk-stems', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('clips', {keyPath: 'key'});
    request.onerror = request.onblocked = () => reject(new Error('Cache unavailable'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  });
}

async function transaction(mode, action) {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('clips', mode);
    const store = tx.objectStore('clips');
    // IndexedDB returns Blob handles here. Only read samples for the selected range.
    const request = store.getAll();
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    request.onsuccess = () => {
      try { result = action(store, request.result); }
      catch (error) { tx.abort(); reject(error); }
    };
  });
}

export async function readStems(hash, from, to) {
  if (!hash) return;
  try {
    const clip = await transaction('readonly', (_, clips) => clips
      .filter(c => c.hash === hash && c.from <= from && c.to >= to)
      .sort((a,b) => a.bytes - b.bytes)[0]);
    if (!clip || clip.channels.length !== 8) return;
    const stems = {};
    for (const [i, part] of parts.entries()) {
      stems[part] = [];
      for (const blob of clip.channels.slice(i*2, i*2+2)) {
        if (blob.size !== 4 * (clip.to - clip.from)) return;
        const bytes = await blob.slice(4*(from-clip.from), 4*(to-clip.from)).arrayBuffer();
        if (bytes.byteLength !== 4*(to-from)) return;
        stems[part].push(new Float32Array(bytes));
      }
    }
    return stems;
  } catch { return undefined; }
}

export async function saveStems(hash, from, to, stems) {
  if (!hash) return;
  try {
    const bytes = 32 * (to - from);
    const channels = parts.flatMap(part => stems[part].map(samples => new Blob([samples])));
    await transaction('readwrite', (store, clips) => {
      let total = bytes;
      for (const clip of clips.sort((a,b) => b.created - a.created)) {
        if ((clip.hash === hash && clip.from >= from && clip.to <= to) || total + clip.bytes > budget)
          store.delete(clip.key);
        else total += clip.bytes;
      }
      store.put({key: hash + ':' + from + ':' + to, hash, from, to, bytes, channels, created: Date.now()});
    });
  } catch { /* Storage is optional, including in private browsing. */ }
}
