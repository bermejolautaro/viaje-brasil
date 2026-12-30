// Boxes only hold item ids (refs); items live once in state.items.
export const placeOf = (s, id) => s.boxes.find(b => b.kind === 'equipaje' && b.refs.includes(id));

// Adds a reference. An item is physically in one "equipaje" at most, so placing it in another moves it.
export function put(s, id, boxId, beforeId) {
  const box = s.boxes.find(b => b.id === boxId);
  if (!box || box.kind === 'lista' || !s.items[id] || beforeId === id) return;
  for (const b of s.boxes)
    if (b === box || (box.kind === 'equipaje' && b.kind === 'equipaje')) b.refs = b.refs.filter(r => r !== id);
  const at = box.refs.indexOf(beforeId);
  box.refs.splice(at < 0 ? box.refs.length : at, 0, id);
}

// Clothing categories: each luggage box says how many of each it should hold (box.want), items say which one they fill (item.cat).
export const CATS = {
  calzoncillos: ['Calzoncillos', '🩲'],
  medias: ['Medias', '🧦'],
  'remera-dormir': ['Remera para dormir', '😴'],
  'remera-aventura': ['Remera (aventura)', '👕'],
  'remera-salida': ['Remera (salida)', '👚'],
  'remera-termica': ['Remera térmica', '🌡️'],
  'pantalon-dormir': ['Pantalón para dormir', '🌙'],
  'largo-aventura': ['Pantalones largos (aventura)', '🥾'],
  'largo-salida': ['Pantalones largos (salida)', '👖'],
  'corto-aventura': ['Pantalones cortos (aventura)', '🧗'],
  'corto-salida': ['Pantalones cortos (salida)', '🩳'],
  'short-bano': ['Short de baño', '🏊'],
  toallones: ['Toallones', '🏖️'],
  'zapatillas-salida': ['Zapatillas (salida)', '👞'],
  'zapatillas-aventura': ['Zapatillas (aventura)', '👟'],
  ojotas: ['Ojotas/Crocs', '🩴'],
  abrigo: ['Abrigo', '🧥'],
  piloto: ['Piloto de lluvia', '☔'],
};
export const filled = (s, box, cat) => box.refs.reduce((n, r) => n + (s.items[r].cat === cat ? s.items[r].qty : 0), 0);

// Suitcases start with one of each. Those that already had the full original set (17) also get the ones added since;
// a chosen 0 stays 0.
export function addCats(s) {
  for (const b of s.boxes) if (b.kind === 'equipaje' && /valija/i.test(b.name) && (!b.want || Object.keys(b.want).length >= 17))
    b.want = { ...Object.fromEntries(Object.keys(CATS).map(c => [c, 1])), ...b.want };
  return s;
}

// Worn on the trip: keeps its box, but there is nothing to pack or buy, so those marks exclude each other.
export function mark(item, field, on) {
  item[field] = on;
  if (on && field === 'worn') item.packed = item.buy = false;
  if (on && field !== 'worn') delete item.worn;
}

export function unlink(s, id, boxId) {
  const box = s.boxes.find(b => b.id === boxId);
  box.refs = box.refs.filter(r => r !== id);
}

export function removeItem(s, id) {
  for (const b of s.boxes) if (b.refs) b.refs = b.refs.filter(r => r !== id);
  delete s.items[id];
}

const limit = (v, min, max) => Math.min(max, Math.max(min, v));

// Framing of a photo in its square thumbnail: z = zoom (1 shows it whole), x and y = 0..1 from one edge to the other.
// Moves by dx, dy and zooms to z around the centre. All in units of the square's side; w and h are the photo's size at zoom 1.
export function reframe({ x, y, z }, { dx = 0, dy = 0, to = z }, w, h) {
  to = limit(to, 1, 8);
  const axis = (p, size, d) => {
    const middle = (.5 - p * (1 - z * size) - d) / (z * size), room = 1 - to * size;
    if (Math.abs(room) < .001) return .5;
    if (room > 0) return limit(p + d / room, 0, 1);
    return limit((.5 - middle * to * size) / room, 0, 1);
  };
  return { x: axis(x, w, dx), y: axis(y, h, dy), z: to };
}

// Rebuilds an imported state from known fields only: drops broken refs, throws if it is not ours.
export function clean(raw) {
  if (!raw?.items || !Array.isArray(raw.boxes)) throw new Error('Formato inválido');
  const okId = v => { if (!/^[\w-]+$/.test(v)) throw new Error('Id inválido'); return v; };
  const text = v => String(v ?? ''), num = (v, d) => Number.isFinite(+v) ? +v : d;
  const color = v => /^#[0-9a-f]{6}$/i.test(v) ? v : '#0b7a5c';
  const s = { items: {}, boxes: [] };
  for (const i of Object.values(raw.items)) s.items[okId(i.id)] = {
    id: i.id, name: text(i.name), emoji: text(i.emoji), note: text(i.note), qty: Math.max(1, num(i.qty, 1)),
    buy: !!i.buy, packed: !!i.packed && !i.worn, photo: /^[\w-]+\.jpg$/.test(i.photo) ? i.photo : null,
    ...([1, 2, 3].includes(i.rot) && { rot: i.rot }),
    ...(Object.hasOwn(CATS, i.cat) && { cat: i.cat }),
    ...(i.worn && { worn: true }),
    ...(i.crop && { crop: { z: limit(num(i.crop.z, 1), 1, 8), x: limit(num(i.crop.x, .5), 0, 1), y: limit(num(i.crop.y, .5), 0, 1) } }),
  };
  const placed = new Set();
  for (const b of raw.boxes) {
    if (!['equipaje', 'zona', 'lista'].includes(b.kind)) throw new Error('Contenedor inválido');
    const box = { id: okId(b.id), kind: b.kind, name: text(b.name), color: color(b.color), x: num(b.x, 0), y: num(b.y, 0), w: num(b.w, 360), h: num(b.h, 200) };
    if (b.kind === 'lista') box.rows = (b.rows ?? []).map(r => ({ t: text(r.t), done: !!r.done }));
    else box.refs = [...new Set(b.refs)].filter(r => Object.hasOwn(s.items, r) && !(b.kind === 'equipaje' && placed.has(r)));
    if (b.kind === 'equipaje') box.refs.forEach(r => placed.add(r));
    if (b.kind === 'equipaje' && b.want) box.want = Object.fromEntries(Object.keys(CATS).filter(c => Object.hasOwn(b.want, c)).map(c => [c, Math.min(99, Math.max(0, Math.floor(num(b.want[c], 0))))]));
    s.boxes.push(box);
  }
  return s;
}

// Combines two sets of changes made since `base`. When both touched the very same field, mine wins.
export function merge(base, mine, theirs) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (same(mine, base)) return theirs;
  if (same(theirs, base) || !mine || !theirs || typeof mine !== 'object' || typeof theirs !== 'object') return mine;
  if (!Array.isArray(mine)) {
    const all = Object.keys({ ...theirs, ...mine }).map(k => [k, merge(base?.[k], mine[k], theirs[k])]);
    return Object.fromEntries(all.filter(([, v]) => v !== undefined));
  }
  base ??= [];
  if ([...mine, ...theirs].every(v => typeof v === 'string'))
    return [...theirs.filter(v => mine.includes(v) || !base.includes(v)), ...mine.filter(v => !theirs.includes(v) && !base.includes(v))];
  if ([...mine, ...theirs].every(v => v.id)) {
    const get = (list, id) => list.find(v => v.id === id);
    return [...new Set([...theirs, ...mine].map(v => v.id))].map(id => merge(get(base, id), get(mine, id), get(theirs, id))).filter(Boolean);
  }
  return mine.length === theirs.length && mine.length === base.length ? mine.map((v, n) => merge(base[n], v, theirs[n])) : mine;
}

// Packs boxes in columns without overlaps: luggage first, then zones, then lists.
// Tries every column count and keeps the one that shows biggest for the given screen aspect (w / h).
export function arrange(boxes, size, aspect, gap = 50) {
  const order = ['equipaje', 'zona', 'lista'];
  const sorted = [...boxes].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || size[b.id].h - size[a.id].h || (a.id < b.id ? -1 : 1));
  let best;
  for (let n = 1; n <= boxes.length; n++) {
    const cols = Array.from({ length: n }, () => ({ h: 0, w: 0, at: [] }));
    for (const b of sorted) {
      const c = cols.reduce((m, c) => c.h < m.h ? c : m);
      c.at.push([b.id, c.h]);
      c.h += size[b.id].h + gap;
      c.w = Math.max(c.w, size[b.id].w);
    }
    const w = cols.reduce((s, c) => s + c.w + gap, 0), h = Math.max(...cols.map(c => c.h));
    const cost = Math.max(w, h * aspect);
    if (!best || cost < best.cost) best = { cost, cols };
  }
  const spots = {};
  let x = 0;
  for (const c of best?.cols ?? []) {
    for (const [id, y] of c.at) spots[id] = { x: Math.round(x), y: Math.round(y) };
    x += c.w + gap;
  }
  return spots;
}
