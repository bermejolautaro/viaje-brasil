// Served by server.mjs (it marks the page), data lives in the PC's data/ folder, shared by every screen connected to it.
// Anywhere else (the installed phone app) it lives in this device's IndexedDB, with no server involved.
export const local = !('server' in document.documentElement.dataset);

const urls = new Map(); // photo name -> object URL, local mode only
export const photoUrl = name => local ? urls.get(name) ?? '' : 'fotos/' + name;

const done = r => new Promise((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
const committed = tx => new Promise((ok, bad) => { tx.oncomplete = () => ok(); tx.onabort = tx.onerror = () => bad(tx.error); });

let db;
async function open() {
  const r = indexedDB.open('viaje', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('doc'); r.result.createObjectStore('fotos'); };
  db = await done(r);
}

export async function load() {
  if (!local) return (await fetch('api/state')).json();
  await open();
  navigator.storage?.persist?.();
  const tx = db.transaction(['doc', 'fotos']), fotos = tx.objectStore('fotos');
  const [doc, names, data] = await Promise.all([done(tx.objectStore('doc').get('state')), done(fotos.getAllKeys()), done(fotos.getAll())]);
  names.forEach((n, i) => urls.set(n, URL.createObjectURL(new Blob([data[i]], { type: 'image/jpeg' }))));
  return doc ?? { rev: 0, state: { items: {}, boxes: [] } };
}

// Returns the new revision, or null when another tab saved first.
export async function save(rev, state) {
  if (local) {
    const tx = db.transaction('doc', 'readwrite'), doc = tx.objectStore('doc'), end = committed(tx);
    const old = await done(doc.get('state'));
    const stale = (old?.rev ?? 0) !== rev;
    if (!stale) doc.put({ rev: rev + 1, state }, 'state');
    await end;
    return stale ? null : rev + 1;
  }
  const r = await fetch('api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rev, state }) });
  if (r.status === 409) return null;
  if (!r.ok) throw new Error('save');
  return (await r.json()).rev;
}

// Calls back with the PC's current revision, on connecting and on every change made from any screen.
let events;
export function listen(changed) {
  events?.close();
  events = new EventSource('api/cambios');
  events.onmessage = e => changed(+e.data);
}

export async function savePhoto(blob) {
  if (local) {
    const name = crypto.randomUUID() + '.jpg';
    const data = await blob.arrayBuffer(); // Safari has a history of losing Blobs stored in IndexedDB
    const tx = db.transaction('fotos', 'readwrite'), end = committed(tx);
    tx.objectStore('fotos').put(data, name);
    await end;
    urls.set(name, URL.createObjectURL(blob));
    return name;
  }
  const r = await fetch('fotos', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob });
  if (!r.ok) throw new Error('photo');
  return (await r.json()).name;
}

const base64 = blob => new Promise((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => bad(r.error);
  r.readAsDataURL(blob);
});

export async function exportAll(state) {
  const fotos = {};
  for (const i of Object.values(state.items)) if (i.photo) {
    const r = await fetch(photoUrl(i.photo));
    if (!r.ok) throw new Error('Falta la foto de ' + i.name);
    fotos[i.photo] = await base64(await r.blob());
  }
  const name = `viaje-brasil-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ app: 'viaje-brasil', state, fotos })], name, { type: 'application/json' });
  // iPhone: the share sheet offers Files, AirDrop, WhatsApp. Downloads are unreliable in installed apps.
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] }))
    return navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') throw e; });
  const a = Object.assign(document.createElement('a'), { download: name, href: URL.createObjectURL(file) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
