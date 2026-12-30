import { addCats, arrange, CATS, clean, filled, mark, merge, placeOf, put, reframe, removeItem, unlink } from './model.js';
import * as store from './store.js';
import { VERSION } from './version.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const uid = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0'); // randomUUID needs HTTPS
const stage = $('#stage'), world = $('#world'), dlg = $('#dlg'), picker = $('#picker'), cats = $('#cats'), crop = $('#crop');

let S, rev, filter = 'todos', open = null;
let view = JSON.parse(localStorage.getItem('view') ?? 'null');
const boxOf = id => S.boxes.find(b => b.id === id);

// ---------- persistence and undo ----------
let dirty = false, saving = false, timer, lastKey;
const history = [];

// `key` groups consecutive keystrokes in one field into a single undo step.
function commit(change, { key, quiet } = {}) {
  if (!key || key !== lastKey) history.push(JSON.stringify(S));
  if (history.length > 100) history.shift();
  lastKey = key;
  if (!$('#toast').classList.contains('err')) $('#toast').hidden = true; // its Deshacer refers to the previous change
  change();
  quiet ? renderSide() : render();
  queueSave();
}
function undo() {
  if (!history.length) return;
  S = JSON.parse(history.pop());
  lastKey = null;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  render();
  queueSave();
}
function queueSave() {
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(save, 300);
}
async function save() {
  if (saving) return;
  saving = true;
  dirty = false;
  const sent = JSON.stringify(S);
  try {
    const next = await store.save(rev, S);
    if (next === null) {
      dirty = true;
      if (!store.local) { latest = Math.max(latest, rev + 1); return; } // another screen saved first: finally brings its changes in
      return toast('Hay cambios más nuevos en otra pestaña. Esta ya no guarda.', { err: true, label: 'Recargar', action: () => { dirty = false; location.reload(); } });
    }
    rev = next;
    base = sent;
    if ($('#toast').classList.contains('err')) $('#toast').hidden = true;
  } catch {
    dirty = true;
    toast(store.local ? 'No se pudo guardar. Fijate si queda espacio en el teléfono.' : 'No se pudo guardar. Fijate que el servidor esté corriendo.', { err: true });
    timer = setTimeout(save, 3000);
    return;
  } finally {
    saving = false;
    pull();
  }
  if (dirty) setTimeout(queueSave, latest > rev ? 300 : 0);
}

// ---------- changes made on another screen (PC and phone open at once) ----------
let base, latest = 0, pulling = false; // base: last state known to match the server's, as JSON
async function pull() {
  if (store.local || pulling || saving || drag || pinch || latest <= rev) return;
  pulling = true;
  try {
    const next = await store.load();
    if (saving || drag || pinch || next.rev <= rev) return;
    const old = JSON.parse(base), join = mine => clean(merge(old, mine, next.state));
    history.forEach((h, n) => history[n] = JSON.stringify(join(JSON.parse(h)))); // so undo never reverts the other screen
    S = join(S);
    rev = next.rev;
    base = JSON.stringify(next.state);
    lastKey = null;
    if (dirty) queueSave();
    render();
    refreshDialogs();
  } catch { // the next notice from the server retries
  } finally { pulling = false; }
}
function refreshDialogs() {
  if (dlg.open) {
    if (!S.items[open]) return dlg.close();
    keepFocus(() => edit(open, boxOf(from?.id)));
  }
  if ((picker.open || cats.open) && !boxOf(into)) { picker.close(); cats.close(); }
  if (picker.open) pickRows();
  if (cats.open) drawCats();
}
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) { clearTimeout(timer); save(); } });
addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });

let toastTimer;
function toast(text, { err, label, action } = {}) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('err', !!err);
  if (label) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { t.hidden = true; action(); };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  if (!err) toastTimer = setTimeout(() => t.hidden = true, 5000);
}

// ---------- rendering ----------
const KINDS = { equipaje: 'Equipaje', zona: 'Zona', lista: 'Lista' };
const called = o => o.name.trim() || KINDS[o.kind] || 'Sin nombre'; // names can be left empty
// Rotation (quarter turns) and framing are only view settings, so the stored photo never loses quality.
const framing = c => c ? `object-fit:contain;object-position:${c.x * 100}% ${c.y * 100}%;transform-origin:${c.x * 100}% ${c.y * 100}%;scale:${+c.z}` : '';
const img = i => `<span class="rot" style="rotate:${(i.rot || 0) * 90}deg"><img src="${esc(store.photoUrl(i.photo))}" alt="" draggable="false" style="${framing(i.crop)}"></span>`;
const pic = i => `<span class="pic">${i.photo ? img(i) : esc(i.emoji || i.name.slice(0, 2) || '📦')}</span>`;

const filters = {
  todos: ['Todos', () => true],
  sin: ['Sin lugar', i => !placeOf(S, i.id) && !i.worn],
  falta: ['Sin guardar', i => !i.packed && !i.worn],
  comprar: ['Comprar', i => i.buy],
  puesto: ['Puesto', i => i.worn],
};

const nowhere = i => i.worn ? 'Puesto' : 'Sin lugar';
function tile(id, box) {
  const i = S.items[id], place = placeOf(S, id);
  return `<div class="tile ${i.packed ? 'packed' : ''}" role="button" tabindex="0" data-id="${id}" data-box="${box.id}" data-k="${box.id}/${id}" title="${esc(i.note)}">
    ${pic(i)}
    ${i.qty > 1 || i.buy || i.worn ? `<span class="qty ${i.buy ? 'buy' : i.worn ? 'worn' : ''}">${i.buy ? 'Comprar ' : i.worn ? 'Puesto ' : ''}${i.qty > 1 ? '×' + i.qty : ''}</span>` : ''}
    <button class="ck" data-act="pack" data-k="${box.id}/${id}/p" aria-pressed="${i.packed}" aria-label="Guardado: ${esc(called(i))}">✓</button>
    <button class="out" data-act="unlink" aria-label="Sacar ${esc(called(i))} de ${esc(called(box))}" title="Sacar de ${esc(called(box))}">×</button>
    <span class="n">${esc(called(i))}</span>
    ${box.kind === 'zona' ? `<span class="where" style="${place ? `--p:${esc(place.color)}` : ''}">${place ? esc(called(place)) : nowhere(i)}</span>` : ''}
  </div>`;
}

function slot(cat, b) {
  const [name, emoji] = CATS[cat], n = filled(S, b, cat), want = b.want[cat];
  return `<button class="slot ${n >= want ? 'full' : ''}" data-act="slot" data-cat="${cat}" data-k="${b.id}/c/${cat}" aria-label="${name}: ${n} de ${want}">
    <span class="pic">${emoji}</span><span class="have">${n}/${want}</span><span class="n">${name}</span></button>`;
}

function boxHtml(b) {
  const refs = b.refs ?? [], done = b.kind === 'lista' ? b.rows.filter(r => r.done).length : refs.filter(r => S.items[r].packed).length;
  const total = b.kind === 'lista' ? b.rows.length : refs.filter(r => !S.items[r].worn).length;
  const slots = Object.keys(CATS).filter(c => b.want?.[c]).map(c => slot(c, b)).join('');
  const body = b.kind === 'lista'
    ? `<div style="flex:1">${b.rows.map((r, n) => `<div class="todo ${r.done ? 'done' : ''}" data-n="${n}">
        <input type="checkbox" data-act="done" data-k="${b.id}/d${n}" ${r.done ? 'checked' : ''} aria-label="${esc(r.t)}">
        <textarea rows="1" data-text data-k="${b.id}/r${n}" aria-label="Texto">${esc(r.t)}</textarea>
        <button class="icon" data-act="delrow" aria-label="Borrar renglón">×</button></div>`).join('')}</div>`
    : `${slots ? `<div class="grid slots">${slots}</div>` : ''}<div class="grid">${refs.map(r => tile(r, b)).join('') || '<div class="empty">Arrastrá objetos o fotos acá</div>'}</div>`;
  return `<section class="box ${b.kind}" data-box="${b.id}" style="--c:${esc(b.color)};left:${+b.x}px;top:${+b.y}px;width:${+b.w}px;min-height:${+b.h}px">
    <div class="head">
      <span class="grip" aria-hidden="true">⠿</span>
      <input class="title" data-title data-k="${b.id}/t" value="${esc(b.name)}" placeholder="${KINDS[b.kind]}" aria-label="Nombre">
      <span class="count" title="${b.kind === 'lista' ? 'Listos' : 'Guardados'}">${done}/${total}</span>
      <input type="color" value="${esc(b.color)}" aria-label="Color">
      <button class="icon" data-act="delbox" aria-label="Borrar ${esc(called(b))}" title="Borrar">×</button>
    </div>
    ${b.kind === 'equipaje' ? `<div class="meter"><i style="width:${total ? done / total * 100 : 0}%"></i></div>` : ''}
    ${body}
    <div class="foot-add">
      ${b.kind === 'lista'
        ? `<input class="field add" data-add data-k="${b.id}/a" placeholder="Agregar renglón" aria-label="Agregar a ${esc(called(b))}">`
        : `<button class="field add" data-act="pick" data-k="${b.id}/a" aria-label="Agregar objeto a ${esc(called(b))}">+ Agregar objeto</button>`}
      ${b.kind === 'equipaje' ? `<button class="btn" data-act="cats" data-k="${b.id}/w" aria-label="Categorías de ${esc(called(b))}">Categorías</button>` : ''}
      ${b.kind === 'lista' ? '' : `<button class="btn cam" data-act="shoot" aria-label="Sacar foto para ${esc(called(b))}">📷</button>`}
    </div>
    <div class="rz"></div>
  </section>`;
}

const norm = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

function renderSide() {
  const all = Object.values(S.items);
  $('#filters').innerHTML = Object.entries(filters).map(([k, [label, f]]) =>
    `<button data-f="${k}" aria-pressed="${k === filter}">${label} ${all.filter(f).length}</button>`).join('');
  const q = norm($('#q').value);
  const shown = all.filter(i => filters[filter][1](i) && norm(i.name).includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  $('#rows').innerHTML = shown.map(i => {
    const p = placeOf(S, i.id);
    return `<div class="row ${i.packed ? 'packed' : ''}" role="button" tabindex="0" data-id="${i.id}" data-k="row/${i.id}">
      ${pic(i)}<span class="n">${esc(called(i))}${i.qty > 1 ? ` ×${i.qty}` : ''}${i.worn && p ? ' <small>puesto</small>' : ''}</span>
      ${p ? `<button class="where" data-go="${p.id}" style="--c:${esc(p.color)}" title="Ir a ${esc(called(p))}">${esc(called(p))}</button>` : `<span class="where">${nowhere(i)}</span>`}
      <button class="ck" data-act="pack" data-k="row/${i.id}/p" aria-pressed="${i.packed}" aria-label="Guardado: ${esc(called(i))}">✓</button></div>`;
  }).join('') || '<div class="empty">Nada por acá.</div>';
  $('#total').textContent = `${all.filter(i => i.packed).length} de ${all.filter(i => !i.worn).length} guardados`;
  $('#goto-list').innerHTML = S.boxes.map(b => `<button class="btn" data-go="${b.id}" style="color:${esc(b.color)}">${esc(called(b))}</button>`).join('');
  $('#undo').disabled = !history.length;
}

// Redrawing replaces the focused element: focus its new version, with the cursor where it was.
function keepFocus(draw) {
  const a = document.activeElement, { k, p } = a?.dataset ?? {}, at = a?.matches?.('textarea,input:not([type])') && [a.selectionStart, a.selectionEnd];
  draw();
  const now = k ? !$('dialog[open]') && document.querySelector(`[data-k="${CSS.escape(k)}"]`) : p && dlg.querySelector(`[data-p="${p}"]`);
  if (!now || now === a) return;
  now.focus({ preventScroll: true });
  if (at) now.setSelectionRange(...at);
}
const render = () => keepFocus(draw);
function draw() {
  $('#boxes').innerHTML = S.boxes.map(boxHtml).join('');
  document.querySelectorAll('[data-text]').forEach(grow);
  $('#empty').hidden = S.boxes.length > 0 || Object.keys(S.items).length > 0;
  renderSide();
  $('#links').innerHTML = '';
}
// Adds the categories to older data and moves down whatever sits under a suitcase that grew.
function showCats() {
  const height = b => document.querySelector(`.box[data-box="${b.id}"]`).offsetHeight;
  const before = S.boxes.map(height);
  addCats(S);
  render();
  const grew = S.boxes.map((b, n) => height(b) - before[n]);
  S.boxes.forEach((b, n) => {
    if (grew[n] > 0) for (const o of S.boxes) if (o.y > b.y && o.x < b.x + b.w && b.x < o.x + o.w) o.y += grew[n];
  });
  if (!grew.some(g => g > 0)) return;
  render();
  queueSave();
}
// Safari before field-sizing support: size the list rows by hand.
const sizes = CSS.supports('field-sizing', 'content');
function grow(t) {
  if (sizes) return;
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
}
const focusKey = k => document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });

// ---------- viewport ----------
function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  const g = 28 * view.z * (view.z < .5 ? 2 : 1);
  stage.style.backgroundSize = `${g}px ${g}px`;
  world.style.setProperty('--inv', Math.min(3, Math.max(1, 1 / view.z))); // keeps touch targets finger-sized when zoomed out
  stage.style.backgroundPosition = `${view.x}px ${view.y}px`;
  localStorage.setItem('view', JSON.stringify(view));
}
function toWorld(x, y) {
  const r = stage.getBoundingClientRect();
  return { x: (x - r.left - view.x) / view.z, y: (y - r.top - view.y) / view.z };
}
function frame(els) {
  if (!els.length) { view = { x: 80, y: 100, z: 1 }; return applyView(); }
  const x0 = Math.min(...els.map(e => e.offsetLeft)), y0 = Math.min(...els.map(e => e.offsetTop)) - 20;
  const x1 = Math.max(...els.map(e => e.offsetLeft + e.offsetWidth)), y1 = Math.max(...els.map(e => e.offsetTop + e.offsetHeight));
  const W = stage.clientWidth, H = stage.clientHeight - 60;
  const pad = Math.min(48, W * .06), wide = (W - pad) / (x1 - x0);
  const z = els.length > 1 ? Math.min(1, wide, (H - 32) / (y1 - y0)) : Math.min(1, wide);
  view = { z, x: (W - (x1 - x0) * z) / 2 - x0 * z, y: 60 + Math.max(8, (H - (y1 - y0) * z) / 2) - y0 * z };
  applyView();
}
const fit = () => frame([...document.querySelectorAll('.box')]);
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const r = stage.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const delta = e.deltaY * (e.deltaMode ? 30 : 1) * (e.ctrlKey ? 6 : 1);
  const z = Math.min(3, Math.max(.1, view.z * Math.exp(-delta * .0014)));
  view = { z, x: px - (px - view.x) * z / view.z, y: py - (py - view.y) * z / view.z };
  applyView();
}, { passive: false });

// Focusing a field makes the browser scroll the stage; turn that into panning so coordinates stay true.
stage.addEventListener('scroll', () => {
  if (!stage.scrollLeft && !stage.scrollTop) return;
  view.x -= stage.scrollLeft;
  view.y -= stage.scrollTop;
  stage.scrollTo(0, 0);
  applyView();
});

// Hovering an item lights up its other appearances and draws lines to them.
function showLinks(id, from) {
  document.querySelectorAll('.same').forEach(e => e.classList.remove('same'));
  $('#links').innerHTML = '';
  if (!id) return;
  const same = [...document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)];
  same.forEach(e => e.classList.add('same'));
  if (!from?.matches('.tile')) return;
  const mid = e => { const r = e.querySelector('.pic').getBoundingClientRect(); return toWorld(r.left + r.width / 2, r.top + r.height / 2); };
  const a = mid(from);
  $('#links').innerHTML = same.filter(e => e !== from && e.matches('.tile')).map(e => {
    const b = mid(e), bend = Math.abs(b.x - a.x) * .15 + 40;
    return `<path d="M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${Math.min(a.y, b.y) - bend} ${b.x} ${b.y}"/>`;
  }).join('');
}
document.addEventListener('pointerover', e => {
  if (drag) return;
  const el = e.target.closest?.('[data-id]');
  showLinks(el?.dataset.id, el);
});

// ---------- dragging (pan, move, resize, items) ----------
// Mouse: grab and drag. Touch: one finger pans, two zoom, long press picks up an item or a box.
let drag = null, justDragged = false, pinch = null;
const fingers = new Map();
const two = () => {
  const [a, b] = [...fingers.values()], r = stage.getBoundingClientRect();
  return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
};
document.addEventListener('pointerdown', e => {
  justDragged = false;
  if (e.button !== 0 || $('dialog[open]')) return;
  // First finger down: forget any finger whose release never arrived (iOS drops it when the camera or a menu opens).
  if (e.isPrimary) {
    fingers.clear();
    pinch = null;
    if (drag) endDrag({ pointerId: drag.pid }, true);
    justDragged = false;
  }
  const t = e.target, touch = e.pointerType === 'touch', onStage = !!t.closest('#stage') && !t.closest('.bar-top');
  if (touch && onStage) {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 2 && !drag?.held && !['move', 'size'].includes(drag?.type)) {
      clearTimeout(drag?.timer);
      drag = null;
      pinch = { ...two(), view: { ...view } };
      return;
    }
  }
  if (drag || pinch) return;
  const item = t.closest('[data-id]'), box = t.closest('.box');
  // On touch, holding the title drags its box; a tap still edits it.
  const control = t.closest(touch ? 'button,textarea,input:not([data-title])' : 'button,input,textarea');
  const start = { px: e.clientX, py: e.clientY, pid: e.pointerId, moved: false };
  if (control && !(touch && onStage)) return;
  const pan = { ...start, type: 'pan', x: view.x, y: view.y };
  let grab = null;
  if (item && !control) grab = { ...start, type: 'item', id: item.dataset.id };
  else if (box && !control && t.closest('.rz,.head')) {
    const b = boxOf(box.dataset.box);
    grab = { ...start, type: t.closest('.rz') ? 'size' : 'move', b, el: box, x: b.x, y: b.y, w: b.w, h: box.offsetHeight };
  }
  if (touch && grab && !t.closest('.rz,.grip')) {
    drag = onStage ? pan : { ...start, type: 'wait' };
    const waiting = drag;
    drag.timer = setTimeout(() => {
      if (drag !== waiting || drag.moved) return;
      if (t.matches('[data-title]')) t.readOnly = true; // no text selection while dragging; render() restores it
      drag = { ...grab, held: true };
      begin();
      if (drag.type === 'move') drag.el.classList.add('over');
      navigator.vibrate?.(25);
    }, 350);
  } else drag = grab ?? (onStage && (touch || !box) ? pan : null);
  if (drag && !item && !touch) { document.activeElement?.blur(); e.preventDefault(); }
});
document.addEventListener('touchmove', e => { if (drag?.held) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', e => { if (e.pointerType === 'touch' && !e.target.closest('input,textarea')) e.preventDefault(); });

function begin() {
  drag.moved = true;
  showLinks();
  if (drag.type === 'pan') stage.classList.add('pan');
  if (drag.type === 'item') {
    const g = document.createElement('div');
    g.id = 'ghost';
    g.innerHTML = pic(S.items[drag.id]);
    Object.assign(g.style, { left: drag.px + 'px', top: drag.py + 'px' });
    document.body.append(g);
  }
}

// Holding an item near the edge of the canvas scrolls it, to reach boxes that are off screen.
setInterval(() => {
  if (drag?.type !== 'item' || !drag.at) return;
  const r = stage.getBoundingClientRect(), { clientX: x, clientY: y } = drag.at, edge = 36;
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;
  const dx = x < r.left + edge ? 9 : x > r.right - edge ? -9 : 0, dy = y < r.top + edge ? 9 : y > r.bottom - edge ? -9 : 0;
  if (dx || dy) { view.x += dx; view.y += dy; applyView(); }
}, 16);

function dropAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const box = el?.closest('.box:not(.lista)');
  const over = el?.closest('.tile'), slot = el?.closest('.slot');
  return { box, over, slot, cat: slot?.dataset.cat };
}
function clearDrop() { document.querySelectorAll('.over,.ins').forEach(e => e.classList.remove('over', 'ins')); }

document.addEventListener('pointermove', e => {
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && fingers.size === 2) {
    const n = two(), z = Math.min(3, Math.max(.1, pinch.view.z * n.d / pinch.d)), k = z / pinch.view.z;
    view = { z, x: n.x - (pinch.x - pinch.view.x) * k, y: n.y - (pinch.y - pinch.view.y) * k };
    return applyView();
  }
  if (!drag || e.pointerId !== drag.pid) return;
  const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 10 : 5)) return;
    clearTimeout(drag.timer);
    if (drag.type === 'wait') { drag = null; return; }
    begin();
  }
  if (drag.type === 'pan') { view.x = drag.x + dx; view.y = drag.y + dy; applyView(); }
  if (drag.type === 'move') { drag.el.style.left = drag.x + dx / view.z + 'px'; drag.el.style.top = drag.y + dy / view.z + 'px'; }
  if (drag.type === 'size') {
    drag.el.style.width = Math.max(210, drag.w + dx / view.z) + 'px';
    drag.el.style.minHeight = Math.max(120, drag.h + dy / view.z) + 'px';
  }
  if (drag.type === 'item') {
    drag.at = e;
    Object.assign($('#ghost').style, { left: e.clientX + 'px', top: e.clientY + 'px' });
    clearDrop();
    const { box, over, slot } = dropAt(e.clientX, e.clientY);
    box?.classList.add('over');
    (slot ?? over)?.classList.add('ins');
  }
});

function endDrag(e, cancelled) {
  fingers.delete(e.pointerId);
  if (pinch && fingers.size < 2) pinch = null;
  if (!drag || e.pointerId !== drag.pid) return;
  const d = drag;
  drag = null;
  clearTimeout(d.timer);
  stage.classList.remove('pan');
  $('#ghost')?.remove();
  clearDrop();
  if (!d.moved) return;
  justDragged = true;
  setTimeout(() => justDragged = false); // only swallow the click fired by this same release
  if (cancelled) return render();
  if (d.type === 'move') commit(() => {
    d.b.x = Math.round(parseFloat(d.el.style.left));
    d.b.y = Math.round(parseFloat(d.el.style.top));
    S.boxes.push(...S.boxes.splice(S.boxes.indexOf(d.b), 1)); // last one paints on top
  });
  if (d.type === 'size') commit(() => {
    d.b.w = Math.round(parseFloat(d.el.style.width));
    d.b.h = Math.round(parseFloat(d.el.style.minHeight));
  });
  if (d.type === 'item') {
    const { box, over, cat } = dropAt(e.clientX, e.clientY);
    if (box) place(d.id, box.dataset.box, over?.dataset.id, cat);
  }
}
document.addEventListener('pointerup', e => { endDrag(e); pull(); });
document.addEventListener('pointercancel', e => { endDrag(e, true); pull(); });

// With a category, an item already in the box keeps its position and only changes category.
function fill(id, boxId, cat, before) {
  if (!cat || !boxOf(boxId).refs.includes(id)) put(S, id, boxId, before);
  if (cat) S.items[id].cat = cat;
}
function place(id, boxId, before, cat) {
  if (before === id) return;
  const was = placeOf(S, id), box = boxOf(boxId);
  commit(() => fill(id, boxId, cat, before));
  if (box.kind === 'equipaje' && was && was !== box) toast(`${called(S.items[id])}: de ${called(was)} a ${called(box)}`, { label: 'Deshacer', action: undo });
}

// ---------- actions ----------
function newItem(name, props) {
  const i = { id: uid(), name, emoji: '', note: '', qty: 1, buy: false, packed: false, photo: null, ...props };
  S.items[i.id] = i;
  return i.id;
}
const findByName = name => Object.values(S.items).find(i => norm(i.name) === norm(name))?.id;

function takeOut(id, box) {
  commit(() => unlink(S, id, box.id));
  toast(`${called(S.items[id])} salió de ${called(box)}. Sigue en la lista.`, { label: 'Deshacer', action: undo });
}

document.addEventListener('click', e => {
  if (justDragged) { justDragged = false; return; }
  const t = e.target, act = t.closest('[data-act]')?.dataset.act;
  const box = boxOf(t.closest('.box')?.dataset.box), id = t.closest('[data-id]')?.dataset.id;
  if (act === 'shoot') return shoot({ box: box?.id });
  if (act === 'pack') return commit(() => mark(S.items[id], 'packed', !S.items[id].packed));
  if (act === 'unlink') return takeOut(id, box);
  if (act === 'pick') return pick(box);
  if (act === 'slot') return pick(box, t.closest('.slot').dataset.cat);
  if (act === 'cats') return editCats(box);
  if (act === 'done') { const r = box.rows[t.closest('.todo').dataset.n]; return commit(() => r.done = t.checked); }
  if (act === 'delrow') return commit(() => box.rows.splice(t.closest('.todo').dataset.n, 1));
  if (act === 'delbox') {
    commit(() => S.boxes.splice(S.boxes.indexOf(box), 1));
    return toast(`${called(box)} borrado.${box.kind === 'lista' ? '' : ' Los objetos siguen en la lista.'}`, { label: 'Deshacer', action: undo });
  }
  const go = t.closest('[data-go]')?.dataset.go;
  if (go) { closeSheet(); $('#goto').hidePopover(); return frame([document.querySelector(`.box[data-box="${CSS.escape(go)}"]`)]); }
  const f = t.closest('[data-f]')?.dataset.f;
  if (f) { filter = f; return renderSide(); }
  const kind = t.closest('[data-new]')?.dataset.new;
  if (kind) {
    $('#create').hidePopover();
    const c = toWorld(stage.getBoundingClientRect().left + stage.clientWidth / 2, stage.getBoundingClientRect().top + stage.clientHeight / 2);
    const b = { id: uid(), kind, name: '', color: { equipaje: '#0b7a5c', zona: '#c98a00', lista: '#5a6b7b' }[kind],
      x: Math.round(c.x - 180), y: Math.round(c.y - 120), w: 360, h: 220, ...(kind === 'lista' ? { rows: [] } : { refs: [] }), ...(kind === 'equipaje' && { want: {} }) };
    commit(() => S.boxes.push(b));
    return focusKey(b.id + '/t');
  }
  if (id) edit(id, box);
});
$('#undo').onclick = undo;
$('#fit').onclick = () => { $('#goto').hidePopover(); fit(); };
const closeSheet = () => document.body.classList.remove('sheet');
$('#sheet').onclick = () => document.body.classList.toggle('sheet');
$('#export').onclick = async () => {
  $('#more').hidePopover();
  try { await store.exportAll(S); } catch (e) { toast('No se pudo exportar. ' + e.message); }
};
$('#import').onclick = () => { $('#more').hidePopover(); $('#file-import').click(); };
$('#file-import').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'viaje-brasil') throw new Error();
    const next = clean(data.state);
    if (!confirm(`Esto reemplaza lo que ves por lo del archivo (${Object.keys(next.items).length} objetos). Podés deshacerlo hasta que cierres la app.`)) return;
    for (const i of Object.values(next.items)) if (i.photo) {
      const b64 = data.fotos?.[i.photo];
      i.photo = b64 ? await store.savePhoto(await (await fetch('data:image/jpeg;base64,' + b64)).blob()) : null;
    }
    commit(() => S = next);
    showCats();
    fit();
    toast('Importado.', { label: 'Deshacer', action: undo });
  } catch { toast('No se pudo importar. Elegí un archivo exportado desde esta app.'); }
};
$('#empty-import').onclick = () => $('#file-import').click();
// iOS leaves the page shifted after closing the keyboard.
document.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches('input,textarea')) scrollTo(0, 0); }, 50));
$('#tidy').onclick = () => {
  const size = Object.fromEntries([...document.querySelectorAll('.box')].map(e => [e.dataset.box, { w: e.offsetWidth, h: e.offsetHeight }]));
  const spots = arrange(S.boxes, size, stage.clientWidth / (stage.clientHeight - 60));
  commit(() => S.boxes.forEach(b => Object.assign(b, spots[b.id])));
  fit();
  toast('Ordenado.', { label: 'Deshacer', action: undo });
};
$('#q').oninput = renderSide;

document.addEventListener('keydown', e => {
  const t = e.target, typing = t.matches('input:not([type=checkbox],[type=color]),textarea');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !typing) { e.preventDefault(); return undo(); }
  if (t.matches('[data-id]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return edit(t.dataset.id, boxOf(t.dataset.box)); }
  if (e.key !== 'Enter' || e.isComposing) return;
  if (t.matches('[data-text]')) { e.preventDefault(); return t.closest('.box').querySelector('[data-add]').focus(); }
  if (t.matches('[data-title]')) return t.blur();
  const name = t.value?.trim();
  if (!name) return;
  if (t.id === 'new') {
    const old = findByName(name);
    if (old) return toast(`${called(S.items[old])} ya está en la lista.`, { label: 'Abrir', action: () => edit(old) });
    commit(() => newItem(name));
    t.value = '';
  }
  if (t.matches('[data-add]')) {
    const box = boxOf(t.closest('.box').dataset.box);
    commit(() => box.rows.push({ t: name, done: false }));
  }
});

$('#boxes').addEventListener('input', e => {
  const t = e.target, b = boxOf(t.closest('.box').dataset.box);
  if (t.matches('[data-title]')) commit(() => b.name = t.value, { key: 'title' + b.id, quiet: true });
  if (t.type === 'color') { t.closest('.box').style.setProperty('--c', t.value); commit(() => b.color = t.value, { key: 'color' + b.id, quiet: true }); }
  if (t.matches('[data-text]')) { grow(t); const n = t.closest('.todo').dataset.n; commit(() => b.rows[n].t = t.value, { key: 'text' + b.id + n, quiet: true }); }
});
$('#boxes').addEventListener('focusin', () => lastKey = null);
// Titles appear on other boxes' tiles; refresh those once the edit ends.
$('#boxes').addEventListener('change', e => { if (e.target.matches('[data-title],[type=color]')) setTimeout(render); });

// ---------- item editor ----------
let from = null; // box whose tile was tapped, so the editor can offer to take the item out of it
function edit(id, box = from) {
  from = box?.refs?.includes(id) ? box : null;
  const i = S.items[id];
  open = id;
  lastKey = null;
  showLinks();
  const targets = S.boxes.filter(b => b.kind !== 'lista');
  const group = (kind, label) => `<fieldset><legend>${label}</legend><div class="checks">${targets.filter(b => b.kind === kind).map(b =>
    `<label><input type="checkbox" data-in="${b.id}" ${b.refs.includes(id) ? 'checked' : ''}>${esc(called(b))}</label>`).join('') || 'Ninguno todavía'}</div></fieldset>`;
  dlg.innerHTML = `<div class="ed">
    <div class="top">
      <button class="big pic" data-big aria-label="Cambiar foto">${i.photo ? img(i) : esc(i.emoji || '📷')}</button>
      <div class="ed" style="flex:1;align-content:start">
        <label>Nombre<input class="field" data-p="name" value="${esc(i.name)}" placeholder="Objeto nuevo" autocomplete="off"></label>
        <div class="two">
          <label>Cantidad<input class="field" type="number" min="1" inputmode="numeric" data-p="qty" value="${i.qty > 1 ? +i.qty : ''}" placeholder="1"></label>
          <label>Emoji<input class="field" data-p="emoji" value="${esc(i.emoji)}"></label>
        </div>
      </div>
    </div>
    <div class="photo-bar">
      <button class="btn cam" data-shoot>📷 Sacar foto</button>
      <button class="btn" data-photo>Elegir imagen</button>
      ${i.photo ? '<button class="btn" data-crop>Encuadrar</button><button class="btn" data-rotate>↻ Girar</button><button class="btn" data-nophoto>Quitar foto</button>' : ''}
      <span class="hint">También podés arrastrarla o pegarla con Ctrl+V.</span></div>
    <div class="checks">
      <label><input type="checkbox" data-p="packed" ${i.packed ? 'checked' : ''}>Guardado</label>
      <label><input type="checkbox" data-p="buy" ${i.buy ? 'checked' : ''}>Falta comprar</label>
      <label><input type="checkbox" data-p="worn" ${i.worn ? 'checked' : ''}>Lo llevo puesto</label>
    </div>
    <label>Categoría<select class="field" data-p="cat"><option value="">Ninguna</option>${Object.entries(CATS).map(([c, [name, emoji]]) =>
      `<option value="${c}" ${i.cat === c ? 'selected' : ''}>${emoji} ${name}</option>`).join('')}</select></label>
    ${group('equipaje', 'Dónde va (un solo lugar)')}
    ${group('zona', 'Aparece en')}
    <label>Nota<textarea class="field" rows="2" data-p="note">${esc(i.note)}</textarea></label>
    ${from ? `<button class="btn" data-out>Sacar de ${esc(called(from))} <small>(no lo borra)</small></button>` : ''}
    <div class="foot"><button class="btn danger" data-del>Borrar del todo</button><button class="btn" data-close>Listo</button></div>
  </div>`;
  if (!dlg.open) dlg.showModal();
}
dlg.addEventListener('close', () => open = from = null);
dlg.addEventListener('input', e => {
  const t = e.target, i = S.items[open], p = t.dataset.p;
  if (t.dataset.in) {
    commit(() => t.checked ? put(S, open, t.dataset.in) : unlink(S, open, t.dataset.in));
    dlg.querySelectorAll('[data-in]').forEach(c => c.checked = boxOf(c.dataset.in).refs.includes(open));
  } else if (t.type === 'checkbox') {
    commit(() => mark(i, p, t.checked));
    for (const c of dlg.querySelectorAll('[type=checkbox][data-p]')) c.checked = !!i[c.dataset.p];
  } else if (p) commit(() => i[p] = p === 'qty' ? Math.max(1, Math.floor(+t.value) || 1) : t.value, { key: p + open });
});
dlg.addEventListener('focusin', () => lastKey = null);
dlg.addEventListener('click', e => {
  const t = e.target;
  if (t.closest('[data-shoot]') || (t.closest('[data-big]') && matchMedia('(pointer:coarse)').matches)) shoot({ item: open });
  else if (t.closest('[data-photo],[data-big]')) $('#file').click();
  if (t.closest('[data-rotate]')) {
    const i = S.items[open];
    commit(() => i.rot = ((i.rot || 0) + 1) % 4);
    dlg.querySelector('.big .rot').style.rotate = i.rot * 90 + 'deg';
  }
  if (t.closest('[data-nophoto]')) { commit(() => Object.assign(S.items[open], { photo: null, crop: undefined })); edit(open); }
  if (t.closest('[data-crop]')) startCrop(S.items[open]);
  if (t.closest('[data-out]')) {
    const id = open, box = boxOf(from.id);
    dlg.close();
    return takeOut(id, box);
  }
  if (t.closest('[data-del]')) {
    const id = open, name = called(S.items[id]);
    dlg.close();
    commit(() => removeItem(S, id));
    toast(`${name} borrado.`, { label: 'Deshacer', action: undo });
  }
  if (t === dlg || t.closest('[data-close]')) dlg.close();
});

// ---------- category quantities ----------
const stepper = (kind, key, value, min, name) => `<span class="step" data-${kind}="${key}">
  <button class="btn" data-step="-1" ${value <= min ? 'disabled' : ''} aria-label="Menos ${esc(name)}">−</button><b>${value}</b>
  <button class="btn" data-step="1" ${value >= 99 ? 'disabled' : ''} aria-label="Más ${esc(name)}">+</button></span>`;
// Handles a click on a stepper: data-want changes how many the box needs, data-qty how many of an item there are.
function step(e, box, redraw) {
  const b = e.target.closest('[data-step]');
  if (!b) return false;
  const { want, qty } = b.parentElement.dataset, by = +b.dataset.step;
  commit(() => {
    if (want) box.want = { ...box.want, [want]: Math.min(99, Math.max(0, (box.want?.[want] ?? 0) + by)) };
    else S.items[qty].qty = Math.max(1, S.items[qty].qty + by);
  }, { key: 'step' + (want ?? qty) });
  redraw();
  const again = e.currentTarget.querySelector(`[data-${want ? 'want' : 'qty'}="${want ?? qty}"]`);
  (again?.querySelector(`[data-step="${by}"]:enabled`) ?? again?.querySelector(':enabled'))?.focus();
  return true;
}
let into = null, cat = null; // box and category the open dialog is filling
function editCats(box) {
  into = box.id;
  lastKey = null;
  drawCats();
  cats.showModal();
}
function drawCats() {
  const box = boxOf(into), top = $('#cat-rows')?.scrollTop;
  cats.innerHTML = `<div class="pick-head"><h2>Cuántos llevar en ${esc(called(box))}</h2><button class="btn" data-close>Listo</button></div>
    <div class="hint-all">Con 0 no aparece.</div>
    <div id="cat-rows">${Object.entries(CATS).map(([c, [name, emoji]]) =>
      `<div class="row"><span class="pic">${emoji}</span><span class="n">${name}</span>${stepper('want', c, box.want?.[c] ?? 0, 0, name)}</div>`).join('')}</div>`;
  $('#cat-rows').scrollTop = top ?? 0;
}
cats.addEventListener('click', e => {
  if (e.target === cats || e.target.closest('[data-close]')) return cats.close();
  step(e, boxOf(into), drawCats);
});

// ---------- photo framing ----------
let framed = null; // { id, photo, turns, c: framing being tried, w, h }
async function startCrop(i) {
  crop.innerHTML = `<div class="pick-head"><h2>Encuadrar foto</h2></div>
    <div id="frame" class="pic" tabindex="0" role="group" aria-label="Foto. Flechas para mover, más y menos para acercar">${img(i)}</div>
    <label>Tamaño<input type="range" min="1" max="8" step="0.01"></label>
    <div class="hint-all">Arrastrá la foto para moverla.</div>
    <div class="photo-bar"><button class="btn" data-z="whole">Ver entera</button><button class="btn" data-z="cover">Llenar</button></div>
    <div class="foot"><button class="btn" data-close>Cancelar</button><button class="btn" data-save>Guardar</button></div>`;
  crop.showModal();
  const photo = $('#frame img');
  framed = null;
  if (!photo.complete) await new Promise(r => photo.onload = photo.onerror = r);
  if (!photo.naturalWidth || !photo.isConnected) return;
  const ratio = photo.naturalWidth / photo.naturalHeight, w = Math.min(1, ratio), h = Math.min(1, 1 / ratio);
  framed = { id: i.id, photo: i.photo, turns: i.rot || 0, w, h, c: i.crop ?? { x: .5, y: .5, z: Math.min(8, 1 / Math.min(w, h)) } };
  drawCrop();
}
function drawCrop() {
  $('#frame img').style.cssText = framing(framed.c);
  crop.querySelector('[type=range]').value = framed.c.z;
}
// dx, dy in screen pixels; the photo may be turned, so convert them to its own axes.
function moveCrop(dx, dy, zoom = 1) {
  if (!framed) return;
  for (let n = 0; n < framed.turns; n++) [dx, dy] = [dy, -dx];
  const side = $('#frame').clientWidth;
  framed.c = reframe(framed.c, { dx: dx / side, dy: dy / side, to: framed.c.z * zoom }, framed.w, framed.h);
  drawCrop();
}
const touches = new Map();
const spread = () => {
  const p = [...touches.values()], x = p.reduce((s, a) => s + a.x, 0) / p.length, y = p.reduce((s, a) => s + a.y, 0) / p.length;
  return { x, y, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1 : 1 };
};
crop.addEventListener('pointerdown', e => {
  if (!e.target.closest('#frame') || e.button) return;
  if (e.isPrimary) touches.clear();
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  $('#frame').setPointerCapture(e.pointerId);
});
crop.addEventListener('pointermove', e => {
  if (!touches.has(e.pointerId)) return;
  const a = spread();
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const b = spread();
  moveCrop(b.x - a.x, b.y - a.y, b.d / a.d);
});
for (const type of ['pointerup', 'pointercancel']) crop.addEventListener(type, e => touches.delete(e.pointerId));
crop.addEventListener('wheel', e => {
  if (!e.target.closest('#frame')) return;
  e.preventDefault();
  moveCrop(0, 0, Math.exp(-e.deltaY * (e.deltaMode ? 30 : 1) * .0014));
}, { passive: false });
crop.addEventListener('keydown', e => {
  const by = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8], '+': [0, 0, 1.1], '-': [0, 0, 1 / 1.1] }[e.key];
  if (by && e.target.id === 'frame') { e.preventDefault(); moveCrop(...by); }
});
crop.addEventListener('input', e => { if (framed) moveCrop(0, 0, e.target.value / framed.c.z); });
// The event arrives late: by then the dialog may already be open again for another photo.
crop.addEventListener('close', () => { if (!crop.open) { touches.clear(); framed = null; } });
crop.addEventListener('click', e => {
  const t = e.target, z = t.closest('[data-z]')?.dataset.z;
  if (z && framed) { framed.c = { x: .5, y: .5, z: z === 'whole' ? 1 : Math.min(8, 1 / Math.min(framed.w, framed.h)) }; drawCrop(); }
  if (t.closest('[data-save]') && framed) {
    const { id, photo, c } = framed;
    // The other screen may have changed the photo meanwhile.
    if (S.items[id]?.photo === photo) { commit(() => S.items[id].crop = c); if (open === id) edit(id); }
    else toast('La foto cambió en otra pantalla. Encuadrala de nuevo.');
  }
  if (t.closest('[data-close],[data-save]')) crop.close();
});

// ---------- add an existing item, or fill a category ----------
function pick(box, category = null) {
  into = box.id;
  cat = category;
  lastKey = null;
  picker.innerHTML = `<div class="pick-head"><h2>${cat ? CATS[cat].toReversed().join(' ') : 'Agregar a ' + esc(called(box))}</h2><button class="btn" data-close>Listo</button></div>
    <div id="pick-slot"></div>
    <div class="pick-find"><input class="field" type="search" id="pick-q" placeholder="Buscar o escribir uno nuevo" aria-label="Buscar objeto" autocomplete="off" enterkeyhint="done">
      ${cat ? '<button class="btn cam" data-shoot aria-label="Sacar foto">📷</button>' : ''}</div>
    <div id="pick-status" role="status"></div><div id="pick-rows"></div>`;
  pickRows();
  picker.showModal();
  // A category is often filled from the visible rows, so do not cover them with the phone keyboard.
  if (!cat || !matchMedia('(pointer:coarse)').matches) $('#pick-q').focus();
}
// First letters of the words that matter, so "Remera térmica" suggests every "remera…" item first.
const hints = c => norm(CATS[c][0].replace(/\(.*/, '')).split(/\W+/).filter(w => w.length > 4).map(w => w.slice(0, 5));
function pickRows() {
  const box = boxOf(into), typed = $('#pick-q').value.trim(), q = norm(typed), text = typed || (cat ? CATS[cat][0] : '');
  const inside = i => box.refs.includes(i.id) && (!cat || i.cat === cat), words = cat ? hints(cat) : [];
  const rank = i => [norm(i.name) === q ? 0 : norm(i.name).startsWith(q) ? 1 : 2, -words.filter(w => norm(i.name).includes(w)).length, placeOf(S, i.id) ? 1 : 0];
  const found = Object.values(S.items).filter(i => !inside(i) && norm(i.name).includes(q)).map(i => [rank(i), i])
    .sort(([a, i], [b, j]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || i.name.localeCompare(j.name, 'es')).map(r => r[1]);
  const same = text && findByName(text), here = typed && same && inside(S.items[same]);
  const create = text && !same ? `<button class="row" data-create><span class="pic">+</span><span class="n">Crear "${esc(text)}"</span></button>` : '';
  if (cat) $('#pick-slot').innerHTML = `<div class="row"><span class="n"><b>${filled(S, box, cat)} de ${box.want?.[cat] ?? 0}</b> en ${esc(called(box))}</span><span>Llevar</span>${stepper('want', cat, box.want?.[cat] ?? 0, 0, 'para llevar')}</div>`
    + box.refs.map(r => S.items[r]).filter(inside).map(i => `<div class="row">${pic(i)}<span class="n">${esc(called(i))}</span>${stepper('qty', i.id, i.qty, 1, called(i))}</div>`).join('');
  $('#pick-rows').innerHTML = (typed ? '' : create) + found.map(i => {
    const p = placeOf(S, i.id);
    if (p === box) return `<button class="row" data-pick="${i.id}">${pic(i)}<span class="n">${esc(called(i))}</span><span class="where" style="--c:${esc(box.color)}">${i.cat ? CATS[i.cat][0] : 'Ya en ' + esc(called(box))}</span></button>`;
    return `<button class="row" data-pick="${i.id}">${pic(i)}<span class="n">${esc(called(i))}</span>
      <span class="where" style="${p ? `--c:${esc(p.color)}` : ''}">${p ? (box.kind === 'equipaje' ? 'Mover de ' : '') + esc(called(p)) : nowhere(i)}</span></button>`;
  }).join('') + (typed ? create : '')
    + (here ? `<div class="empty">${esc(called(S.items[same]))} ya está acá.</div>` : '')
    || '<div class="empty">Ya están todos tus objetos acá.</div>';
}
picker.addEventListener('input', pickRows);
picker.addEventListener('click', e => {
  const t = e.target;
  if (t === picker || t.closest('[data-close]')) return picker.close();
  if (t.closest('[data-shoot]')) { picker.close(); return shoot({ box: into, cat }); }
  if (step(e, boxOf(into), pickRows)) return;
  const row = t.closest('[data-pick],[data-create]');
  if (!row) return;
  const box = boxOf(into), was = row.dataset.pick && placeOf(S, row.dataset.pick);
  let id = row.dataset.pick;
  if (id) commit(() => fill(id, into, cat));
  else { const name = $('#pick-q').value.trim() || CATS[cat][0]; commit(() => fill(id = newItem(name, cat ? { emoji: CATS[cat][1] } : {}), into, cat)); }
  $('#pick-status').textContent = `${called(S.items[id])}: ${box.kind === 'equipaje' && was && was !== box ? `de ${called(was)} a ${called(box)}` : 'agregado'}`;
  $('#pick-q').value = '';
  pickRows();
  if (!matchMedia('(pointer:coarse)').matches || e.detail === 0) $('#pick-q').focus();
});
picker.addEventListener('keydown', e => {
  if (e.isComposing) return;
  const rows = [...picker.querySelectorAll('[data-pick],[data-create]')], at = rows.indexOf(document.activeElement);
  if (e.key === 'Enter' && e.target.id === 'pick-q') { e.preventDefault(); if (e.target.value.trim()) rows[0]?.click(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    (rows[at + (e.key === 'ArrowDown' ? 1 : -1)] ?? $('#pick-q')).focus();
  }
});
// iOS draws the keyboard over the page; keep dialogs inside what is still visible.
visualViewport?.addEventListener('resize', () => document.body.style.setProperty('--seen', visualViewport.height + 'px'));

// ---------- photos ----------
async function upload(file) {
  // <img> instead of createImageBitmap: Safari then handles HEIC and the camera's rotation.
  const img = new Image(), url = URL.createObjectURL(file);
  let blob;
  try {
    // Not img.decode(): it can wait forever while the page is hidden, as when returning from the camera.
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85)); // Safari cannot encode WebP
  } finally { URL.revokeObjectURL(url); }
  if (!blob) throw new Error('encode');
  return store.savePhoto(blob);
}
// One image on an item sets its photo; anything else creates one item per image.
async function addPhotos(list, itemId, boxId, camera, cat) {
  const imgs = [...list].filter(f => camera || f.type.startsWith('image/'));
  if (!imgs.length) return;
  if (imgs.length > 1) itemId = null;
  let made;
  for (const f of imgs) {
    try {
      const photo = await upload(f);
      if (itemId) {
        if (S.items[itemId]) commit(() => Object.assign(S.items[itemId], { photo, rot: 0, crop: undefined }));
        if (open === itemId) edit(itemId);
      } else commit(() => { // camera and pasted images (image.png) have no useful file name
        const id = newItem(camera || /^image\.\w+$/i.test(f.name) ? '' : f.name.replace(/\.[^.]+$/, ''), { photo });
        if (boxId) fill(id, boxId, cat);
        made = id;
      });
    } catch { toast(`No pude cargar ${f.name}. Probá con JPG o PNG.`); }
  }
  if (camera && made) { edit(made); return dlg.querySelector('[data-p=name]').select(); }
  if (made && !boxId) toast('Agregado a la lista, sin lugar todavía.');
}
let target = {};
function shoot(to) {
  target = to;
  $('#cam').click();
}
$('#shoot').onclick = () => shoot({});
$('#cam').onchange = e => { const files = [...e.target.files]; e.target.value = ''; addPhotos(files, S.items[target.item] ? target.item : null, boxOf(target.box) ? target.box : null, true, target.cat); };
$('#file').onchange = e => { const files = [...e.target.files]; e.target.value = ''; addPhotos(files, open); };
document.addEventListener('dragover', e => {
  e.preventDefault();
  clearDrop();
  if (!open) dropAt(e.clientX, e.clientY).box?.classList.add('over');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) clearDrop(); });
document.addEventListener('drop', e => {
  e.preventDefault();
  clearDrop();
  if (open) return addPhotos(e.dataTransfer.files, open);
  const id = e.target.closest?.('[data-id]')?.dataset.id;
  const { box, cat } = dropAt(e.clientX, e.clientY);
  addPhotos(e.dataTransfer.files, id, box?.dataset.box, false, cat);
});
document.addEventListener('paste', e => {
  if (!e.clipboardData.files.length) return;
  e.preventDefault();
  const tileId = document.querySelector('.tile:hover,.row:hover')?.dataset.id;
  addPhotos(e.clipboardData.files, open ?? tileId, document.querySelector('.box:not(.lista):hover')?.dataset.box);
});

const usedBefore = !!view;
({ rev, state: S } = await store.load());
base = JSON.stringify(S);
render();
showCats();
if (view) applyView();
else if (innerWidth <= 700) frame([document.querySelector('.box.equipaje') ?? document.querySelector('.box')].filter(Boolean));
else fit();

// ---------- PC and phone at once ----------
if (!store.local) {
  const connect = () => store.listen(r => { latest = r; pull(); });
  connect();
  // iOS silently drops the connection of a page in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) connect(); });
  $('#phone').hidden = location.hostname !== 'localhost';
  $('#phone').onclick = () => {
    $('#more').hidePopover();
    $('#qr img').src = 'api/qr?' + Date.now(); // the PC's address can change
    $('#qr').showModal();
  };
}

// ---------- version ----------
$('#version').textContent = 'Versión ' + VERSION;
const seen = localStorage.getItem('version');
localStorage.setItem('version', VERSION);
if (seen ? +seen < VERSION : usedBefore) toast(`App actualizada a la versión ${VERSION}`);

if (store.local && navigator.serviceWorker) {
  const sw = navigator.serviceWorker;
  let running = !!sw.controller; // false on the very first install, which is not an update
  sw.addEventListener('controllerchange', () => {
    if (running) $('#update').hidden = false;
    running = true;
  });
  $('#update-now').onclick = async () => {
    clearTimeout(timer);
    if (dirty) await save();
    location.reload();
  };
  $('#update-later').onclick = () => $('#update').hidden = true;
  const reg = await sw.register('sw.js');
  // An installed app is resumed, not reloaded, so ask for updates each time it comes back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
