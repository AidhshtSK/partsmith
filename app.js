{
const $ = id => document.getElementById(id);
const LI = (n, s = 14) => `<svg class="li" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><use href="#l-${n}"/></svg>`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = Core.TYPES;
const toast = (t) => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 2200); };
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

/* ---------- state ---------- */
let markObjs = null, markEls = [], mode = null, rulerA = null, printSel = null, multi = new Set(), clip = null, xray = new Set(); const collapsedGroups = new Set(); // xray: part ids shown see-through (view only, not saved) // printSel: Set of part ids to print, null = all
let model = null, sel = null, hist = [], fut = [], printMode = false, bodies = [], layout = [];
let tabs_ = [], active = null;
const idb = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('partsmith', 1); r.onupgradeneeded = () => r.result.createObjectStore('meshes'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = (mode, fn) => open().then(d => new Promise((res, rej) => { const t = d.transaction('meshes', mode), s = t.objectStore('meshes'); const out = fn(s); t.oncomplete = () => res(out && out.v); t.onerror = () => rej(t.error); }));
  return {
    put: (k, v) => tx('readwrite', s => { s.put(v, k); }),
    all: () => tx('readonly', s => { const o = { v: {} }; const c = s.openCursor(); c.onsuccess = () => { const r = c.result; if (r) { o.v[r.key] = r.value; r.continue(); } }; return o; }),
  };
})();
const idbSaved = new Set();
try { const legacy = store.get('partsmith.meshes'); if (legacy) { Core.importMeshes(JSON.parse(legacy)); localStorage.removeItem('partsmith.meshes'); } } catch (e) {}
try { const s = JSON.parse(store.get('partsmith.projects') || 'null'); if (s && s.tabs && s.tabs.length) { tabs_ = s.tabs.map(t => ({ id: t.id, chat: Array.isArray(t.chat) ? t.chat.slice(-60) : [], model: Core.sanitizeModel(t.model), hist: [], fut: [], sel: null, saved: t.saved, cloudId: t.cloudId || null, ts: t.ts || 0 })); active = s.active; } } catch (e) {}
if (!tabs_.length) { let m = null; try { const s = store.get('partsmith.model'); if (s) m = Core.sanitizeModel(JSON.parse(s)); } catch (e) {} tabs_ = [{ id: 'p1', model: m && m.features.length ? m : Core.sanitizeModel(SAMPLE), hist: [], fut: [], sel: null }]; }
let cur = tabs_.find(t => t.id === active) || tabs_[0];
model = cur.model; hist = cur.hist; fut = cur.fut;
const snap = () => JSON.stringify(model);
function commit(mut, keepRedo) {
  hist.push(snap()); if (hist.length > 120) hist.shift(); if (!keepRedo) fut = [];
  mut(); model = Core.sanitizeModel(model); changed();
}
let persistT = 0, warnedFull = false; const closedIds = new Set();
function persist() { cur.model = model; clearTimeout(persistT); persistT = setTimeout(persistNow, 900); }
function persistNow() {
  try {
    // merge with what another open copy of Partsmith may have saved: newer edits win, tabs we don't know about are kept
    let stored = []; try { stored = (JSON.parse(localStorage.getItem('partsmith.projects') || '{}').tabs) || []; } catch (e) {}
    const mine = tabs_.map(t => ({ id: t.id, chat: (t.chat || []).slice(-60), model: t.model, saved: t.saved, cloudId: t.cloudId || null, ts: t.ts || 0 }));
    for (const s of stored) {
      if (closedIds.has(s.id)) continue;
      const m = mine.find(x => x.id === s.id);
      if (!m) mine.push(s); else if ((s.ts || 0) > (m.ts || 0)) Object.assign(m, s);
    }
    localStorage.setItem('partsmith.projects', JSON.stringify({ active: cur.id, tabs: mine }));
  }
  catch (e) { if (!warnedFull) { warnedFull = true; toast('Browser storage is full, save to your Claude account or a file'); } }
  if (window.indexedDB) for (const [k, v] of Core.meshes) if (!idbSaved.has(k)) { idbSaved.add(k); idb.put(k, v).catch(() => idbSaved.delete(k)); }
}
addEventListener('pagehide', persistNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) persistNow(); });
function changed() { cur.model = model; cur.dirty = true; cur.ts = Date.now(); persist(); renderTabs(); if (typeof autoSave === 'function') autoSave(); $('mname').value = model.name; $('undo').disabled = !hist.length; $('redo').disabled = !fut.length; renderFeats(); renderMarkup(); drawMarks(); renderTimeline(); renderBrowser(); renderEmpty(); schedule(); }
function undo() { if (!hist.length) return; fut.push(snap()); model = JSON.parse(hist.pop()); changed(); }
function redo() { if (!fut.length) return; hist.push(snap()); model = JSON.parse(fut.pop()); changed(); }
$('undo').onclick = undo; $('redo').onclick = redo;

/* ---------- project tabs ---------- */
function switchTo(id) {
  cur.printSel = printSel ? [...printSel] : null; xray.clear();
  cur.model = model; cur.sel = sel;
  const prevTab = cur; cur = tabs_.find(t => t.id === id) || tabs_[0];
  if (prevTab !== cur && typeof swapChat === 'function') swapChat(prevTab, cur);
  model = cur.model; hist = cur.hist; fut = cur.fut; sel = cur.sel; printSel = cur.printSel ? new Set(cur.printSel) : null;
  rebuild.once = 0; const wasDirty = cur.dirty; changed(); cur.dirty = !!wasDirty && !cur.cloudId; clearTimeout(autoT); renderTabs(); if (db) cloudStatus(cur.cloudId ? 'Saved to account' : '');
}
function newProject(m) {
  let n = tabs_.length + 1;
  const t = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), model: Core.sanitizeModel(m || { name: 'Untitled ' + n, features: [] }), ts: Date.now(), hist: [], fut: [], sel: null };
  tabs_.push(t); switchTo(t.id); return t;
}
function closeProject(id) {
  const t = tabs_.find(x => x.id === id); if (!t) return;
  if (t.dirty && !t.saved) { if (!confirmClose.armed || confirmClose.armed !== id) { confirmClose.armed = id; toast('Not saved to a file, close again to discard'); setTimeout(() => confirmClose.armed = null, 3000); return; } }
  tabs_ = tabs_.filter(x => x !== t); closedIds.add(t.id);
  if (!tabs_.length) tabs_.push({ id: 'p1', model: Core.sanitizeModel({ name: 'Untitled 1', features: [] }), hist: [], fut: [], sel: null });
  if (t === cur) { cur = tabs_[0]; if (typeof swapChat === 'function') swapChat(t, cur); model = cur.model; hist = cur.hist; fut = cur.fut; sel = null; rebuild.once = 0; changed(); } else { persist(); renderTabs(); }
}
const confirmClose = {};
function renderTabs() {
  $('ptabs').innerHTML = tabs_.map(t => `<div class="ptab${t === cur ? ' on' : ''}" data-tab="${esc(t.id)}" role="tab" aria-selected="${t === cur}"><span>${esc(t === cur ? model.name : t.model.name)}</span>${t.dirty ? '<i class="dirty" title="Unsaved changes"></i>' : ''}<button class="ib" data-close="${esc(t.id)}" aria-label="Close project">${LI('close', 11)}</button></div>`).join('') + `<button class="ib newtab" data-cmd="new" aria-label="New project" title="New project">${LI('plus')}</button>`;
}
{ // drag project tabs to reorder
  let pd = null;
  $('ptabs').addEventListener('pointerdown', e => { const t = e.target.closest('.ptab'); if (!t || e.target.closest('button')) return; pd = { id: t.dataset.tab, x0: e.clientX, on: false, el: t }; });
  document.addEventListener('pointermove', e => { if (!pd) return; if (!pd.on && Math.abs(e.clientX - pd.x0) > 8) { pd.on = true; pd.el.classList.add('dragging'); } });
  document.addEventListener('pointerup', e => {
    if (!pd) return; const d = pd; pd = null; d.el.classList.remove('dragging'); if (!d.on) return;
    const els = [...$('ptabs').querySelectorAll('.ptab')]; let idx = els.length;
    for (let i = 0; i < els.length; i++) { const r = els[i].getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { idx = i; break; } }
    const from = tabs_.findIndex(t => t.id === d.id); if (from < 0) return; const [t] = tabs_.splice(from, 1); tabs_.splice(idx > from ? idx - 1 : idx, 0, t);
    persist(); renderTabs(); ptabDragged = Date.now();
  });
}
let ptabDragged = 0;
$('ptabs').onclick = e => { if (Date.now() - ptabDragged < 300) return;
  const c = e.target.closest('[data-close]'); if (c) return closeProject(c.dataset.close);
  const t = e.target.closest('[data-tab]'); if (t && t.dataset.tab !== cur.id) switchTo(t.dataset.tab);
};

/* ---------- menu bar ---------- */
const MENUS = {
  File: [['new', 'New project'], ['open', 'Open project…', 'Ctrl+O'], ['import', 'Import STL / OBJ…'], ['-'], ['syncDir', 'Choose sync folder…'], ['cloudSave', 'Save to account', 'Ctrl+S'], ['cloudOpen', 'Open from account…'], ['save', 'Save project file'], ['merge', 'Import parts from a project…'], ['dupProj', 'Duplicate project'], ['rename', 'Rename project'], ['-'], ['drawing', 'New drawing…'], ['print', 'Download print kit'], ['fusion', 'Download Fusion 360 package'], ['copyPy', 'Copy Fusion script'], ['-'], ['close', 'Close project']],
  Edit: [['undo', 'Undo', 'Ctrl+Z'], ['redo', 'Redo', 'Ctrl+Shift+Z'], ['-'], ['selAll', 'Select all features', 'Ctrl+A'], ['copy', 'Copy', 'Ctrl+C'], ['cut', 'Cut', 'Ctrl+X'], ['paste', 'Paste', 'Ctrl+V'], ['-'], ['dup', 'Duplicate feature'], ['mirror', 'Mirror feature (X)'], ['hide', 'Hide / show feature'], ['del', 'Delete feature', 'Del'], ['-'], ['deselect', 'Select none', 'Esc'], ['clear', 'Clear all features']],
  View: [['fit', 'Fit to view'], ['iso', 'Iso'], ['top', 'Top'], ['front', 'Front'], ['printv', 'Toggle print layout'], ['-'], ['keys', 'Keyboard shortcuts', '?'], ['resetLayout', 'Reset panel layout'], ['-'], ['tAsk', 'Assistant'], ['tFeat', 'Browser'], ['tExp', 'Print & export']],
};
$('menubar').innerHTML = Object.entries(MENUS).map(([m, items]) => `<div class="mwrap"><button class="mbtn" data-menu="${m}" aria-haspopup="true" aria-expanded="false">${m}</button><div class="menu" role="menu">${items.map(([c, l, k]) => c === '-' ? '<hr>' : `<button role="menuitem" data-cmd="${c}"><span>${l}</span>${k ? `<kbd>${k}</kbd>` : ''}</button>`).join('')}</div></div>`).join('');
$('mpanel').innerHTML = Object.entries(MENUS).map(([m, items]) => `<div class="lbl">${m}</div>` + items.filter(([c]) => c !== '-').map(([c, l, k]) => `<button data-cmd="${c}"><span>${l}</span>${k ? `<kbd>${k}</kbd>` : ''}</button>`).join('')).join('');
const menuHTML = $('mpanel').innerHTML;
$('menuBtn').onclick = () => {
  $('mpanel').innerHTML = '<div class="lbl">Open projects</div>' + tabs_.map(t => `<button data-swtab="${esc(t.id)}"${t === cur ? ' style="background:#3a3a3a"' : ''}><span>${esc(t === cur ? model.name : t.model.name)}</span>${t.dirty ? '<i class="dirty" title="Unsaved changes"></i>' : ''}${t === cur ? '<kbd style="display:inline">open</kbd>' : ''}</button>`).join('') + menuHTML;
  $('msheet').hidden = false;
};
$('mscrim').onclick = () => { $('msheet').hidden = true; };
$('mpanel').addEventListener('click', e => { const s = e.target.closest('[data-swtab]'); if (s && s.dataset.swtab !== cur.id) switchTo(s.dataset.swtab); $('msheet').hidden = true; });
function closeMenus() { document.querySelectorAll('.mwrap.open').forEach(w => { w.classList.remove('open'); w.firstChild.setAttribute('aria-expanded', 'false'); }); }
document.addEventListener('click', e => {
  const mb = e.target.closest('.mbtn');
  if (mb) { const w = mb.parentNode, was = w.classList.contains('open'); closeMenus(); if (!was) { w.classList.add('open'); mb.setAttribute('aria-expanded', 'true'); } return; }
  const c = e.target.closest('[data-cmd]'); closeMenus(); if (c) run(c.dataset.cmd);
});
document.addEventListener('mouseover', e => { const mb = e.target.closest('.mbtn'); if (mb && document.querySelector('.mwrap.open') && !mb.parentNode.classList.contains('open')) { closeMenus(); mb.parentNode.classList.add('open'); } });
function featAct(act) { if (!sel) return toast('Select a feature first'); const b = document.querySelector(`[data-act="${act}"][data-f="${CSS.escape(sel)}"]`); if (b) b.click(); else { showTab('browserPane'); setTimeout(() => { const x = document.querySelector(`[data-act="${act}"][data-f="${CSS.escape(sel)}"]`); x && x.click(); }, 0); } }
function run(cmd) {
  ({
    new: () => newProject(), open: () => $('jsonIn').click(), import: () => $('meshIn').click(),
    save: () => saveProject(), cloudSave: () => cloudSave(), cloudOpen: () => cloudOpen(), syncDir: () => chooseSyncFolder(), drawing: () => openDrawing(), selAll: () => selectMany(model.features.map(f => f.id)), copy: () => copySel(false), cut: () => copySel(true), paste: () => pasteClip(0), keys: () => showShortcuts(), resetLayout: () => resetLayout(), merge: () => mergeOpen(), dupProj: () => newProject({ ...JSON.parse(snap()), name: model.name + ' copy' }),
    rename: () => { $('mname').focus(); $('mname').select(); }, print: () => $('dlPrint').click(), fusion: () => $('dlFusion').click(), copyPy: () => $('cpScript').click(),
    close: () => closeProject(cur.id), undo, redo,
    dup: () => dupSel(), mirror: () => featAct('mirror'), hide: () => hideSel(), del: () => deleteSel(),
    deselect: () => select(null), clear: () => { if (!model.features.length) return; commit(() => { model.features = []; }); sel = null; toast('Cleared. Undo brings it back'); },
    fit: () => $('vFit').click(), iso: () => $('vIso').click(), top: () => $('vTop').click(), front: () => $('vFront').click(), printv: () => $('vPrint').click(),
    tAsk: () => showTab('chatPane'), tFeat: () => showTab('browserPane'), tExp: () => showTab('expPane'),
  }[cmd] || (() => {}))();
}
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (e.key === 'Escape' && mode) setMode(mode);
  if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); run('cloudSave'); }
  if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); run('open'); }
  if (e.key === 'Escape') { closeMenus(); $('dlg').hidden = true; if (!e.target.matches('input,textarea')) select(null); }
});
$('mname').onchange = e => commit(() => { model.name = e.target.value.trim() || 'Untitled part'; });
addEventListener('keydown', e => {
  if (e.target.matches('input,textarea') || e.target.closest('.uisel-pop,.ctxm,.radial')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); (e.shiftKey ? $('redo') : $('undo')).click(); }
  if (false) { const id = sel; commit(() => { model.features = model.features.filter(f => f.id !== id); }); sel = null; }
});
const newId = () => { let n = model.features.length + 1; while (model.features.some(f => f.id === 'f' + n)) n++; return 'f' + n; };

/* ---------- tabs ---------- */
/* ---------- workspace: panel groups (desktop) / bottom sheet (phone) ---------- */
const dock = $('dock');
const isPhone = () => matchMedia('(max-width:899px)').matches;
function dockState(s) { dock.classList.remove('min', 'half', 'full'); dock.classList.add(s); dock.style.removeProperty('--dockH'); setTimeout(() => window.dispatchEvent(new Event('resize')), 280); }
const PANES = { chatPane: 'Assistant', browserPane: 'Browser', propsPane: 'Properties', markPane: 'Markup', expPane: 'Print & export' };
const DEFAULT_LAYOUT = { groups: { gA: ['chatPane'], gB: ['propsPane', 'markPane', 'expPane'] }, active: { gA: 'chatPane', gB: 'propsPane' }, floats: [{ pane: 'browserPane', x: 52, y: 38, w: 290, h: 470 }] };
let layoutD; try { layoutD = JSON.parse(localStorage.getItem('partsmith.layout') || 'null'); } catch (e) {}
function validLayout(L) { if (!L || !L.groups) return false; const all = [...L.groups.gA || [], ...L.groups.gB || [], ...(L.floats || []).map(f => f.pane)]; return Object.keys(PANES).every(p => all.filter(x => x === p).length === 1) && all.length === 5; }
if (!validLayout(layoutD)) layoutD = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
const saveLayout = () => { try { localStorage.setItem('partsmith.layout', JSON.stringify(layoutD)); } catch (e) {} };
let phoneActive = 'chatPane';
function renderDock() {
  const phone = isPhone();
  // remove old floating windows (panes are moved back below)
  document.querySelectorAll('.fwin').forEach(w => { w.querySelectorAll('.pane').forEach(p => $('gB').appendChild(p)); w.remove(); });
  if (phone) {
    for (const p of Object.keys(PANES)) $('gB').appendChild($(p));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === phoneActive));
    document.querySelectorAll('.mtabs [data-t]').forEach(t => t.setAttribute('aria-selected', t.dataset.t === phoneActive));
    return;
  }
  for (const g of ['gA', 'gB']) {
    const list = layoutD.groups[g], grp = $(g);
    if (!list.includes(layoutD.active[g])) layoutD.active[g] = list[0];
    grp.querySelector('.dtabs').innerHTML = list.map(p => `<button role="tab" data-t="${p}" data-dt="${g}" aria-selected="${p === layoutD.active[g]}">${PANES[p]}</button>`).join('');
    for (const p of list) { grp.appendChild($(p)); $(p).classList.toggle('on', p === layoutD.active[g]); }
    grp.classList.toggle('empty', !list.length);
  }
  for (const f of layoutD.floats) {
    const w = document.createElement('div'); w.className = 'fwin'; w.dataset.pane = f.pane;
    const wr = document.querySelector('.work').getBoundingClientRect(); f.x = Math.max(0, Math.min(f.x, wr.width - 200)); f.y = Math.max(0, Math.min(f.y, wr.height - 120)); f.h = Math.min(f.h, wr.height - f.y - 8);
    w.style.cssText = `left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px`;
    w.innerHTML = `<div class="fwh"><span>${PANES[f.pane]}</span><span class="sp"></span><button data-dock="gB" title="Dock it back">Dock</button></div><div class="fwb"></div>`;
    const pe = $(f.pane); document.querySelector('.work').appendChild(w); w.querySelector('.fwb').appendChild(pe); pe.classList.add('on');
  }
  saveLayout();
}
function locate(p) { for (const g of ['gA', 'gB']) if (layoutD.groups[g].includes(p)) return g; return layoutD.floats.some(f => f.pane === p) ? 'float' : null; }
function removePane(p) { for (const g of ['gA', 'gB']) layoutD.groups[g] = layoutD.groups[g].filter(x => x !== p); layoutD.floats = layoutD.floats.filter(f => f.pane !== p); }
function dockPane(p, g, idx) { removePane(p); const l = layoutD.groups[g]; l.splice(idx === undefined ? l.length : Math.max(0, Math.min(idx, l.length)), 0, p); layoutD.active[g] = p; renderDock(); }
function floatPane(p, x, y) { const w = document.querySelector('.work').getBoundingClientRect(); removePane(p); const fy = Math.max(8, Math.min(y - w.top - 12, w.height - 260)); layoutD.floats.push({ pane: p, x: Math.max(8, Math.min(x - w.left - 60, w.width - 360)), y: fy, w: 340, h: Math.max(220, Math.min(460, w.height - fy - 16)) }); renderDock(); }
function showTab(id) {
  if (isPhone()) {
    phoneActive = id; renderDock(); if (dock.classList.contains('min')) dockState('half');
  } else {
    const g = locate(id);
    if (g === 'float') { const w = document.querySelector(`.fwin[data-pane="${id}"]`); if (w) document.querySelector('.work').appendChild(w); }
    else if (g) { layoutD.active[g] = id; $(g).classList.remove('col'); renderDock(); }
    if (id === 'chatPane') $('prompt').focus({ preventScroll: true });
  }
  if (id === 'expPane') renderExport();
}
document.querySelectorAll('.mtabs [data-t]').forEach(t => t.onclick = () => {
  if (t.getAttribute('aria-selected') === 'true' && !dock.classList.contains('min')) return dockState('min');
  showTab(t.dataset.t);
});
document.querySelectorAll('[data-col]').forEach(b => b.onclick = () => { const g = $(b.dataset.col); g.classList.toggle('col'); b.innerHTML = LI(g.classList.contains('col') ? 'chev-right' : 'chev-down', 12); });
function syncLayout() { renderDock(); }
matchMedia('(max-width:899px)').addEventListener('change', syncLayout);

// drag panel tabs: reorder, move between groups, or drop on the 3D view to float
{
  let drag = null; const mark = document.createElement('div'); mark.className = 'dropmark'; mark.hidden = true; document.body.appendChild(mark);
  const ghost = document.createElement('div'); ghost.className = 'dghost'; ghost.hidden = true; document.body.appendChild(ghost);
  function target(x, y) {
    for (const bar of document.querySelectorAll('.ptabbar[data-g]')) {
      const grp = bar.closest('.pgroup'), r = (grp.classList.contains('empty') ? $('dock') : bar).getBoundingClientRect();
      const br = bar.getBoundingClientRect(), hit = grp.classList.contains('empty') ? (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) : (x >= br.left && x <= br.right && y >= br.top - 6 && y <= br.bottom + 6);
      if (!hit) continue;
      const tabsEl = [...bar.querySelectorAll('.dtabs button')].filter(b => !drag || b.dataset.t !== drag.p);
      let idx = tabsEl.length, mx = tabsEl.length ? tabsEl[tabsEl.length - 1].getBoundingClientRect().right : br.left + 4;
      for (let i = 0; i < tabsEl.length; i++) { const rr = tabsEl[i].getBoundingClientRect(); if (x < rr.left + rr.width / 2) { idx = i; mx = rr.left; break; } }
      return { kind: 'dock', g: bar.dataset.g, idx, mx, top: br.top, h: br.height };
    }
    const v = $('view').getBoundingClientRect(); if (x >= v.left && x <= v.right && y >= v.top && y <= v.bottom) return { kind: 'float' };
    return null;
  }
  function show(t) {
    document.querySelectorAll('.ptabbar.drop').forEach(b => b.classList.remove('drop')); $('floatzone').classList.remove('on'); mark.hidden = true;
    if (!t) return;
    if (t.kind === 'dock') { mark.hidden = false; mark.style.left = (t.mx - 1) + 'px'; mark.style.top = t.top + 'px'; mark.style.height = t.h + 'px'; document.querySelector(`.ptabbar[data-g="${t.g}"]`).classList.add('drop'); }
    else $('floatzone').classList.add('on');
  }
  document.addEventListener('pointerdown', e => {
    if (isPhone() || e.button !== 0) return;
    const tab = e.target.closest('.dtabs button[data-t]'), head = e.target.closest('.fwh');
    if (head && e.target.closest('button')) return;
    if (!tab && !head) return;
    const p = tab ? tab.dataset.t : head.parentNode.dataset.pane;
    drag = { p, x0: e.clientX, y0: e.clientY, on: false, el: tab, win: head ? head.parentNode : null, ox: 0, oy: 0 };
    if (drag.win) { const r = drag.win.getBoundingClientRect(); drag.ox = e.clientX - r.left; drag.oy = e.clientY - r.top; }
  });
  document.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.on && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    if (!drag.on) { drag.on = true; if (drag.el) drag.el.classList.add('dragging'); ghost.innerHTML = `${PANES[drag.p]}<small>Drop on a tab bar to dock · on the view to float</small>`; }
    if (drag.win) { const w = document.querySelector('.work').getBoundingClientRect(); drag.win.style.left = (e.clientX - w.left - drag.ox) + 'px'; drag.win.style.top = Math.max(0, e.clientY - w.top - drag.oy) + 'px'; const t = target(e.clientX, e.clientY); show(t && t.kind === 'dock' ? t : null); return; }
    ghost.hidden = false; ghost.style.left = (e.clientX + 12) + 'px'; ghost.style.top = (e.clientY + 10) + 'px';
    show(target(e.clientX, e.clientY));
  });
  document.addEventListener('pointerup', e => {
    if (!drag) return; const d = drag; drag = null; ghost.hidden = true; show(null);
    if (d.el) d.el.classList.remove('dragging');
    if (!d.on) { if (d.el) { layoutD.active[d.el.dataset.dt] = d.p; renderDock(); if (d.p === 'expPane') renderExport(); } return; }
    const t = target(e.clientX, e.clientY);
    if (d.win) {
      if (t && t.kind === 'dock') return dockPane(d.p, t.g, t.idx);
      const f = layoutD.floats.find(x => x.pane === d.p); if (f) { const r = d.win.getBoundingClientRect(), w = document.querySelector('.work').getBoundingClientRect(); f.x = r.left - w.left; f.y = r.top - w.top; saveLayout(); }
      return;
    }
    if (!t) return;
    if (t.kind === 'dock') dockPane(d.p, t.g, t.idx); else floatPane(d.p, e.clientX, e.clientY);
  });
  // remember floating window sizes after a resize
  document.addEventListener('pointerup', () => { document.querySelectorAll('.fwin').forEach(w => { const f = layoutD.floats.find(x => x.pane === w.dataset.pane); if (f) { f.w = w.offsetWidth; f.h = w.offsetHeight; } }); saveLayout(); });
  document.addEventListener('click', e => { const b = e.target.closest('.fwh [data-dock]'); if (b) dockPane(b.closest('.fwin').dataset.pane, 'gB'); });
}
function resetLayout() { layoutD = JSON.parse(JSON.stringify(DEFAULT_LAYOUT)); renderDock(); toast('Panel layout reset'); }
renderDock();
// drag the sheet handle (phone)
{
  let y0 = null, h0 = 0, moved = false;
  $('grab').addEventListener('pointerdown', e => { y0 = e.clientY; h0 = dock.getBoundingClientRect().height; moved = false; dock.classList.add('drag'); $('grab').setPointerCapture(e.pointerId); });
  $('grab').addEventListener('pointermove', e => { if (y0 === null) return; const dy = y0 - e.clientY; if (Math.abs(dy) > 4) moved = true; dock.style.setProperty('--dockH', Math.max(58, Math.min(innerHeight - 90, h0 + dy)) + 'px'); });
  $('grab').addEventListener('pointerup', e => {
    if (y0 === null) return; dock.classList.remove('drag');
    const h = dock.getBoundingClientRect().height, H = innerHeight; y0 = null;
    if (!moved) return dockState(dock.classList.contains('half') ? 'full' : dock.classList.contains('full') ? 'min' : 'half');
    dockState(h < H * 0.25 ? 'min' : h < H * 0.68 ? 'half' : 'full');
  });
}
$('expBtn').onclick = () => showTab('expPane');

/* ---------- three.js viewport ---------- */
const cv = $('cv'), view = $('view');
let renderer, scene, camera, controls, group, ghost;
const hasGL = typeof THREE !== 'undefined';
if (hasGL) {
  renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); renderer.localClippingEnabled = false;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000); camera.up.set(0, 0, 1); camera.position.set(160, -200, 150);
  controls = new THREE.OrbitControls(camera, cv); controls.enableDamping = true; controls.dampingFactor = 0.12; controls.screenSpacePanning = true;
  // orbit pivot = where the centre of the screen meets the ground plane (z = 0), so rotation always turns about the middle of the view
  function pivotToScreenCentre() {
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    const p = camera.position; let t = null;
    if (Math.abs(dir.z) > 1e-4) { t = -p.z / dir.z; if (!(t > 0)) t = null; }
    if (t === null) t = camera.position.distanceTo(controls.target); // looking level or away from the plane: keep the current distance on the same line
    controls.target.copy(p).addScaledVector(dir, Math.min(t, camera.far * 0.5));
  }
  cv.addEventListener('pointerdown', e => { if (hasGL && e.button === 0 && !e.shiftKey && !mode && !sketch) pivotToScreenCentre(); }, true);
  window._pivotToScreenCentre = pivotToScreenCentre;
  // zoom toward the cursor at a steady pace: the step is based on the distance to the surface under the cursor
  // (with a floor tied to model size), and the orbit centre travels with the camera, so zoom never stalls near the target
  cv.addEventListener('wheel', e => {
    if (!hasGL) return; e.preventDefault(); e.stopImmediatePropagation();
    const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
    const hit = ray.intersectObjects(group.children.filter(o => o.isMesh && o.visible), false)[0];
    const bb = new THREE.Box3().setFromObject(group), size = bb.isEmpty() ? 100 : bb.getSize(new THREE.Vector3()).length();
    const dist = hit ? hit.distance : camera.position.distanceTo(controls.target);
    const amt = Math.min(1, Math.abs(e.deltaY) * (e.deltaMode ? 33 : 1) / 100) * (e.shiftKey ? 0.3 : 1), zin = e.deltaY < 0;
    // fraction of the distance to the surface per notch: zooms smoothly and keeps slowing gently right up to the surface
    const frac = 0.03 + zoomSpeed() * 0.025; // speed 1 ≈ 5.5%, 4 ≈ 13%, 10 ≈ 28%
    let step = Math.max(dist * frac, size * 0.0004) * amt;
    if (zin) step = Math.min(step, dist * 0.6);
    const v = ray.ray.direction.clone().multiplyScalar(zin ? step : -step);
    camera.position.add(v); controls.target.add(v);
    const near = Math.max(0.01, Math.min((hit ? hit.distance : dist) / 60, size / 200)); camera.near = near; camera.far = Math.max(near * 1e5, size * 50); camera.updateProjectionMatrix();
    controls.update();
  }, { passive: false, capture: true });
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7280, 0.75));
  const d1 = new THREE.DirectionalLight(0xffffff, 0.75); d1.position.set(1, -2, 3); scene.add(d1);
  const d2 = new THREE.DirectionalLight(0xffffff, 0.3); d2.position.set(-2, 1, 1); scene.add(d2);
  // infinite ground grid: one quad that follows the camera; lines are drawn per-pixel in the shader (anti-aliased with fwidth),
  // spacing adapts to zoom (1 → 10 → 100 mm …) with a smooth blend, and it fades out toward the horizon
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, extensions: { derivatives: true },
    uniforms: { uS: { value: 10 }, uBlend: { value: 0 }, uC: { value: new THREE.Vector2() }, uFade: { value: 1000 } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform float uS, uBlend, uFade; uniform vec2 uC; varying vec3 vW;
      float line(vec2 p, float s, float w){ vec2 c = p / s; vec2 d = fwidth(c); vec2 g = abs(fract(c - 0.5) - 0.5) / (d * w); return 1.0 - min(min(g.x, g.y), 1.0); }
      void main(){
        vec2 p = vW.xy;
        float fade = 1.0 - smoothstep(uFade * 0.35, uFade, length(p - uC));
        float minor = line(p, uS, 1.0) * (1.0 - uBlend);
        float mid = line(p, uS * 10.0, 1.0);
        float major = line(p, uS * 100.0, 1.4);
        float a = max(max(minor * 0.22, mid * 0.38), major * 0.55);
        vec3 col = vec3(0.55);
        vec2 dw = fwidth(p) * 1.6;
        float ax = 1.0 - min(abs(p.y) / dw.y, 1.0), ay = 1.0 - min(abs(p.x) / dw.x, 1.0);
        if (ax > 0.0) { col = mix(col, vec3(0.9, 0.3, 0.28), ax); a = max(a, ax * 0.85); }
        if (ay > 0.0) { col = mix(col, vec3(0.35, 0.8, 0.4), ay); a = max(a, ay * 0.85); }
        a *= fade; if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
      }`,
  }));
  grid.frustumCulled = false; grid.renderOrder = -1; scene.add(grid); window._grid = grid;
  let gridKey = '';
  window._gridUpdate = () => { // cheap: only when the camera actually moved
    const d = camera.position.distanceTo(controls.target), k = d.toFixed(2) + controls.target.x.toFixed(1) + controls.target.y.toFixed(1);
    if (k === gridKey) return; gridKey = k;
    const lg = Math.log10(Math.max(d, 1) / 40), base = Math.floor(lg), u = grid.material.uniforms;
    u.uS.value = Math.pow(10, base); u.uBlend.value = lg - base;
    const R = Math.max(d * 12, 500); u.uFade.value = R; u.uC.value.set(controls.target.x, controls.target.y);
    grid.scale.set(R, R, 1); grid.position.set(controls.target.x, controls.target.y, 0);
  };
  const axes = new THREE.AxesHelper(20); axes.position.z = 0.02; scene.add(axes); window._grid = grid; window._axes = axes;
  group = new THREE.Group(); scene.add(group); ghost = new THREE.Group(); scene.add(ghost);
  new ResizeObserver(() => { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix(); }).observe(view);
  const loop = () => { requestAnimationFrame(loop); try { controls.update(); window._gridUpdate(); if (typeof xfScale === 'function') xfScale(); renderer.render(scene, camera); placeMarks(); updateCube(); } catch (e) { if (!loop.err) { loop.err = 1; console.error(e); } } };
  requestAnimationFrame(loop);
} else { $('vstat').textContent = '3-D view needs WebGL and the three.js library to load.'; }

const PALETTE = [0xb9bec4, 0x8fb0e8, 0xd9b38c, 0x9ccfb8, 0xc9a5d8, 0xe0c46c];
function geoFromPolys(polys) {
  const pos = [], nor = [];
  Core.tris(polys, (a, b, c) => { for (const v of [a, b, c]) { pos.push(...v.p); nor.push(...v.n); } });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
function edgesFromPolys(polys, deg = 32) {  // sharp edges shared by two faces (ignores CSG T-junctions)
  const k = p => p.map(x => Math.round(x * 1e3)).join(','), m = new Map(), out = [], cos = Math.cos(deg * Math.PI / 180);
  for (const p of polys) for (let i = 0; i < p.v.length; i++) {
    const a = p.v[i].p, b = p.v[(i + 1) % p.v.length].p, ka = k(a), kb = k(b);
    if (ka === kb) continue;
    const key = ka < kb ? ka + '|' + kb : kb + '|' + ka, o = m.get(key);
    if (o) { if (o.n[0] * p.plane.n[0] + o.n[1] * p.plane.n[1] + o.n[2] * p.plane.n[2] < cos) out.push(...a, ...b); m.delete(key); }
    else m.set(key, { n: p.plane.n });
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); return g;
}
function clear(gr) { while (gr.children.length) { const c = gr.children.pop(); c.geometry && c.geometry.dispose(); c.material && c.material.dispose(); } }
function draw() {
  if (!hasGL) return;
  clear(group);
  const list = printMode ? layout : bodies;
  list.forEach((b, i) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(b.nor, 3));
    const see = xray.has(b.id), off = !printMode && printSel && !printSel.has(b.id), pi = bodies.findIndex(x => x.id === b.id), col = PALETTE[(pi < 0 ? i : pi) % PALETTE.length];
    const xr = shading === 'xray', wire = shading === 'wire';
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: off ? 0x5a5a5a : col, metalness: 0.25, roughness: 0.55, wireframe: wire, transparent: off || see || xr, opacity: off ? 0.18 : see ? 0.22 : xr ? 0.38 : 1, depthWrite: !(off || see || xr), side: xr ? THREE.DoubleSide : THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    mesh.userData.partId = b.id;
    if (mode === 'choose' && !off) mesh.material.emissive = new THREE.Color(0x0b2a55);
    group.add(mesh);
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(b.edges, 3));
    if (showEdges) { const ln = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: off ? 0x777777 : 0x0d0d0d, transparent: true, opacity: off ? 0.25 : 0.6 })); ln.userData.partId = b.id; group.add(ln); }
  });
  drawGhost();
}
function drawGhost() {
  if (!hasGL) return;
  clear(ghost);
  if (printMode) return;
  for (const id of selIds()) {
    const f = model.features.find(x => x.id === id); if (!f) continue;
    const ps = Core.featurePolys(f), col = f.op === 'cut' ? 0xd23a2a : 0x2457d6;
    ghost.add(new THREE.Mesh(geoFromPolys(ps), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.18, depthWrite: false })));
    ghost.add(new THREE.LineSegments(edgesFromPolys(ps, 20), new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.9 })));
  }
}
function fit(dir, boxIn) {
  if (!hasGL) return;
  const box = boxIn || new THREE.Box3().setFromObject(group); if (box.isEmpty()) box.set(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 30));
  const c = box.getCenter(new THREE.Vector3()), r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 10);
  const dist = r / Math.sin(camera.fov * Math.PI / 360) * 1.1;
  const d = (dir || camera.position.clone().sub(controls.target)).clone().normalize();
  controls.target.copy(c); camera.position.copy(c).addScaledVector(d, dist); camera.near = dist / 100; camera.far = dist * 20; camera.updateProjectionMatrix();
}
$('vFit').onclick = () => fit();
$('vIso').onclick = () => fit(new THREE.Vector3(1, -1.2, 0.9));
$('vTop').onclick = () => fit(new THREE.Vector3(0.0001, -0.0001, 1));
$('vFront').onclick = () => fit(new THREE.Vector3(0, -1, 0.0001));
$('vPrint').onclick = () => { printMode = !printMode; $('vPrint').classList.toggle('on', printMode); $('vPrint').setAttribute('aria-pressed', printMode); schedule(); };

// click to select a feature (pick shapes cached per feature state)
const pickCache = new Map(), pickMat = hasGL ? new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }) : null;
let down = null;
cv.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; if (mode === 'box' && e.button === 0) startBox(e); });


/* ---------- Sketch: draw 2-D profiles on a plane, then extrude them into features ---------- */
const SK_PLANES = { XY: { u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], view: 'top' }, XZ: { u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0], view: 'front' }, YZ: { u: [0, 1, 0], v: [0, 0, 1], n: [1, 0, 0], view: 'right' } };
const FACE_UV = { 'z': [[1, 0, 0], [0, 1, 0]], '-z': [[1, 0, 0], [0, -1, 0]], 'y': [[-1, 0, 0], [0, 0, 1]], '-y': [[1, 0, 0], [0, 0, 1]], 'x': [[0, 1, 0], [0, 0, 1]], '-x': [[0, -1, 0], [0, 0, 1]] };
let sketch = null; // { plane:{o,u,v,n,name}, tool, shapes:[{kind,pts|c,r|a,b}], cur:[], hover, step:'draw'|'extrude'|'pick' }
const dot3 = (a_, b_) => a_[0] * b_[0] + a_[1] * b_[1] + a_[2] * b_[2];
function eulerOf(u, v, n) {
  const R = [[u[0], v[0], n[0]], [u[1], v[1], n[1]], [u[2], v[2], n[2]]], cl = x => Math.max(-1, Math.min(1, x));
  const y = Math.asin(cl(R[0][2])); let x, z;
  if (Math.abs(R[0][2]) < 0.9999999) { x = Math.atan2(-R[1][2], R[2][2]); z = Math.atan2(-R[0][1], R[0][0]); } else { x = Math.atan2(R[2][1], R[1][1]); z = 0; }
  return [x, y, z].map(t => Math.round(t * 180 / Math.PI * 1000) / 1000 || 0);
}
const toWorld = (pl, p) => [0, 1, 2].map(i => pl.o[i] + pl.u[i] * p[0] + pl.v[i] * p[1]);
function setSketchPlane(name, off) {
  const P = SK_PLANES[name]; off = +off || 0;
  sketch.plane = { name, u: P.u, v: P.v, n: P.n, o: P.n.map(x => x * off) };
  drawSketch(); sketchUI(); try { lookAt(P.view); } catch (e) {}
}
function startSketch() {
  if (sketch) return;
  if (mode) setMode(mode);
  sketch = { tool: 'line', shapes: [], cur: [], hover: null, step: 'draw', snap: 1 };
  setSketchPlane('XY', 0);
  toast('Sketch on the XY plane. Click to place points; drag to rotate the view.');
}
function endSketch() { sketch = null; if (sketchObj) { scene.remove(sketchObj); sketchObj = null; } markLayer.querySelectorAll('.skl').forEach(e => e.remove()); $('optSketch').hidden = true; $('optExtrude').hidden = true; $('optbar').classList.remove('active'); $('modeHint').hidden = true; syncToolbar(); }
function planeHit(e) {
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const pl = sketch.plane, n = new THREE.Vector3(...pl.n), p = new THREE.Vector3();
  if (!ray.ray.intersectPlane(new THREE.Plane(n, -dot3(pl.n, pl.o)), p)) return null;
  const d = [p.x - pl.o[0], p.y - pl.o[1], p.z - pl.o[2]], s = sketch.snap;
  let uv = [dot3(d, pl.u), dot3(d, pl.v)];
  if (s > 0) uv = uv.map(x => Math.round(x / s) * s);
  // snap to the first point of the open polyline so it can be closed
  if (sketch.tool === 'line' && sketch.cur.length > 2 && Math.hypot(uv[0] - sketch.cur[0][0], uv[1] - sketch.cur[0][1]) < Math.max(s, 1.5)) uv = sketch.cur[0].slice();
  return uv.map(x => Math.round(x * 1000) / 1000);
}
function pickFacePlane(e) {
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const h_ = surfaceHit(ray); if (!h_) return toast('Click a flat face of the model');
  const nm = h_.nrm, ax = [0, 1, 2].reduce((b_, i) => Math.abs(nm[i]) > Math.abs(nm[b_]) ? i : b_, 0), sgn = nm[ax] >= 0 ? '' : '-', key = sgn + 'xyz'[ax];
  const n = [0, 0, 0]; n[ax] = sgn ? -1 : 1; const [u, v] = FACE_UV[key], off = h_.pt[ax];
  const o = [0, 0, 0]; o[ax] = off;
  sketch.plane = { name: 'Face', u, v, n, o }; sketch.step = 'draw';
  drawSketch(); sketchUI();
  try { const cd = n.slice(); if (ax !== 2) cd[2] += 0.0001; fit(new THREE.Vector3(...cd)); } catch (e) {} toast(`Sketching on a face at ${'XYZ'[ax]} = ${mm(off)} mm`);
}
function shapeOutline(s) { // in plane coords
  if (s.kind === 'poly') return s.pts;
  if (s.kind === 'rect') return [[s.a[0], s.a[1]], [s.b[0], s.a[1]], [s.b[0], s.b[1]], [s.a[0], s.b[1]]];
  if (s.kind === 'circle') return Array.from({ length: 48 }, (_, i) => [s.c[0] + s.r * Math.cos(i / 48 * 2 * Math.PI), s.c[1] + s.r * Math.sin(i / 48 * 2 * Math.PI)]);
  return [];
}
let sketchObj = null;
function drawSketch(previewFeats) {
  if (!hasGL || !sketch) return;
  if (sketchObj) { scene.remove(sketchObj); sketchObj.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); }
  sketchObj = new THREE.Group(); scene.add(sketchObj);
  markLayer.querySelectorAll('.skl').forEach(e => e.remove());
  const pl = sketch.plane, line = (pts2, col, closed, dash) => { const ps = pts2.map(p => new THREE.Vector3(...toWorld(pl, p))); if (closed && ps.length) ps.push(ps[0].clone()); const g = new THREE.BufferGeometry().setFromPoints(ps); const m = dash ? new THREE.LineDashedMaterial({ color: col, dashSize: 1.5, gapSize: 1, depthTest: false }) : new THREE.LineBasicMaterial({ color: col, depthTest: false }); const L_ = new THREE.Line(g, m); if (dash && L_.computeLineDistances) L_.computeLineDistances(); L_.renderOrder = 10; sketchObj.add(L_); };
  const label = (p2, text) => { const el = document.createElement('div'); el.className = 'mk rl skl'; el.textContent = text; markLayer.appendChild(el); markEls.push({ el, v: new THREE.Vector3(...toWorld(pl, p2)) }); };
  // a local sketch grid patch around the plane origin
  const G = 60, gp = []; for (let i = -G; i <= G; i += 10) { gp.push([i, -G], [i, G], [-G, i], [G, i]); }
  const gg = new THREE.BufferGeometry().setFromPoints(gp.map(p => new THREE.Vector3(...toWorld(pl, p))));
  const grid_ = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x3f6fa8, transparent: true, opacity: 0.35, depthTest: false })); sketchObj.add(grid_);
  for (const s of sketch.shapes) { line(shapeOutline(s), 0x8fc1ff, true); }
  const cur = sketch.cur, hv = sketch.hover;
  if (sketch.tool === 'line' && cur.length) { line(hv ? [...cur, hv] : cur, 0xffc233, false); const last = cur[cur.length - 1]; if (hv) label([(last[0] + hv[0]) / 2, (last[1] + hv[1]) / 2], mm(Math.hypot(hv[0] - last[0], hv[1] - last[1])) + ' mm'); }
  if (sketch.tool === 'rect' && cur.length && hv) { line(shapeOutline({ kind: 'rect', a: cur[0], b: hv }), 0xffc233, true); label(hv, `${mm(Math.abs(hv[0] - cur[0][0]))} × ${mm(Math.abs(hv[1] - cur[0][1]))} mm`); }
  if (sketch.tool === 'circle' && cur.length && hv) { const r_ = Math.hypot(hv[0] - cur[0][0], hv[1] - cur[0][1]); line(shapeOutline({ kind: 'circle', c: cur[0], r: r_ }), 0xffc233, true); label(hv, '⌀ ' + mm(2 * r_) + ' mm'); }
  if (hv && sketch.step === 'draw') { const ps = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...toWorld(pl, hv))]); const pt = new THREE.Points(ps, new THREE.PointsMaterial({ color: 0xffc233, size: 7, sizeAttenuation: false, depthTest: false })); pt.renderOrder = 11; sketchObj.add(pt); }
  for (const f of previewFeats || []) { const ps = Core.featurePolys(f), col = f.op === 'cut' ? 0xe5534b : 0x2f86e8; sketchObj.add(new THREE.Mesh(geoFromPolys(ps), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, depthWrite: false }))); sketchObj.add(new THREE.LineSegments(edgesFromPolys(ps, 20), new THREE.LineBasicMaterial({ color: col, depthTest: false }))); }
}
function sketchUI() {
  if (!sketch) return;
  $('optbar').classList.add('active'); $('optSketch').hidden = sketch.step === 'extrude'; $('optExtrude').hidden = sketch.step !== 'extrude';
  document.querySelectorAll('[data-skt]').forEach(b => b.classList.toggle('on', b.dataset.skt === sketch.tool));
  $('skPlane').value = sketch.plane.name === 'Face' ? 'Face' : sketch.plane.name;
  $('modeHint').hidden = false;
  $('modeHint').textContent = sketch.step === 'pick' ? 'Click a flat face of the model to sketch on it' : sketch.step === 'extrude' ? `${sketch.shapes.length} profile${sketch.shapes.length > 1 ? 's' : ''} ready to extrude`
    : sketch.tool === 'line' ? (sketch.cur.length ? 'Click the next point · click the first point or press Enter to close · Backspace removes a point' : 'Click to start a shape')
    : sketch.tool === 'rect' ? (sketch.cur.length ? 'Click the opposite corner' : 'Click the first corner') : (sketch.cur.length ? 'Click to set the radius' : 'Click the centre');
  $('skFinish').disabled = !sketch.shapes.length && !(sketch.tool === 'line' && sketch.cur.length > 2);
  $('optTool').textContent = 'Sketch';
}
function closePoly() { if (sketch.cur.length > 2) { sketch.shapes.push({ kind: 'poly', pts: sketch.cur.slice() }); sketch.cur = []; } }
function sketchClick(e) {
  if (sketch.step === 'pick') return pickFacePlane(e);
  if (sketch.step !== 'draw') return;
  const p = planeHit(e); if (!p) return;
  const cur = sketch.cur;
  if (sketch.tool === 'line') {
    if (cur.length > 2 && p[0] === cur[0][0] && p[1] === cur[0][1]) closePoly();
    else if (!cur.length || p[0] !== cur[cur.length - 1][0] || p[1] !== cur[cur.length - 1][1]) cur.push(p);
  } else if (!cur.length) cur.push(p);
  else if (sketch.tool === 'rect') { if (p[0] !== cur[0][0] && p[1] !== cur[0][1]) sketch.shapes.push({ kind: 'rect', a: cur[0], b: p }); sketch.cur = []; }
  else { const r_ = Math.hypot(p[0] - cur[0][0], p[1] - cur[0][1]); if (r_ > 0.05) sketch.shapes.push({ kind: 'circle', c: cur[0], r: Math.round(r_ * 1000) / 1000 }); sketch.cur = []; }
  drawSketch(); sketchUI();
}
cv.addEventListener('pointermove', e => { if (!sketch || sketch.step !== 'draw') return; sketch.hover = planeHit(e); drawSketch(); });
function extrudeFeatures() {
  const pl = sketch.plane, dist = parseFloat($('exDist').value) || 10, sym = $('exDir').value === 'sym', op = $('exOp').value;
  const h = Math.abs(dist), sgn = dist < 0 ? -1 : 1, rot = eulerOf(pl.u, pl.v, pl.n), shift = sym ? 0 : sgn * h / 2;
  const ids = new Set(model.features.map(f => f.id)); let k = model.features.length + 1; const nid = () => { while (ids.has('f' + k)) k++; ids.add('f' + k); return 'f' + k; };
  const base = $('exName').value.trim() || 'Sketch extrude';
  return sketch.shapes.map((s, i) => {
    const nm = sketch.shapes.length > 1 ? `${base} ${i + 1}` : base, opi = op === 'new' && i > 0 ? 'add' : op;
    const at = (c2) => toWorld(pl, c2).map((x, j) => Math.round((x + pl.n[j] * shift) * 1000) / 1000);
    if (s.kind === 'circle') return { id: nid(), name: nm, type: 'cylinder', op: opi, p: { d: 2 * s.r, h }, pos: at(s.c), rot };
    if (s.kind === 'rect') { const c = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]; return { id: nid(), name: nm, type: 'box', op: opi, p: { w: Math.abs(s.b[0] - s.a[0]), d: Math.abs(s.b[1] - s.a[1]), h }, pos: at(c), rot }; }
    return { id: nid(), name: nm, type: 'prism', op: opi, p: { pts: s.pts.map(q => q.slice()), h }, pos: at([0, 0]), rot };
  });
}
function extrudePreview() { if (sketch && sketch.step === 'extrude') drawSketch(Core.sanitizeModel({ features: extrudeFeatures() }).features); }
$('skLine').onclick = () => { sketch.tool = 'line'; sketch.cur = []; sketchUI(); };
$('skRect').onclick = () => { if (sketch.tool === 'line') closePoly(); sketch.tool = 'rect'; sketch.cur = []; sketchUI(); };
$('skCircle').onclick = () => { if (sketch.tool === 'line') closePoly(); sketch.tool = 'circle'; sketch.cur = []; sketchUI(); };
$('skPlane').onchange = e => { if (e.target.value === 'Face') { sketch.step = 'pick'; sketchUI(); } else { sketch.step = 'draw'; setSketchPlane(e.target.value, $('skOff').value); } };
$('skOff').onchange = e => { if (sketch.plane.name !== 'Face') setSketchPlane(sketch.plane.name, e.target.value); };
$('skSnap').onchange = e => { sketch.snap = +e.target.value; };
$('skUndo').onclick = () => { if (sketch.cur.length) sketch.cur.pop(); else sketch.shapes.pop(); drawSketch(); sketchUI(); };
$('skFinish').onclick = () => { if (sketch.tool === 'line') closePoly(); if (!sketch.shapes.length) return toast('Draw a closed shape first'); sketch.step = 'extrude'; sketch.hover = null; sketchUI(); extrudePreview(); $('exDist').focus(); };
$('skCancel').onclick = () => endSketch();
['exDist', 'exDir', 'exOp'].forEach(id => $(id).addEventListener('input', extrudePreview));
$('exBack').onclick = () => { sketch.step = 'draw'; drawSketch(); sketchUI(); };
$('exOk').onclick = () => {
  const feats = extrudeFeatures(); if (!feats.length) return;
  commit(() => model.features.push(...feats)); endSketch(); selectMany(feats.map(f => f.id));
  toast(`Extruded ${feats.length} profile${feats.length > 1 ? 's' : ''}`);
};
addEventListener('keydown', e => {
  if (!sketch || (e.target.matches('input,textarea,select') || e.target.closest('.uisel-pop,.ctxm,.radial'))) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (sketch.cur.length) { sketch.cur = []; drawSketch(); sketchUI(); } else endSketch(); }
  else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (sketch.step === 'extrude') $('exOk').click(); else if (sketch.tool === 'line' && sketch.cur.length > 2) { closePoly(); drawSketch(); sketchUI(); } else $('skFinish').click(); }
  else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); e.stopImmediatePropagation(); $('skUndo').click(); }
  else if (['l', 'r', 'c'].includes(e.key.toLowerCase()) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopImmediatePropagation(); $({ l: 'skLine', r: 'skRect', c: 'skCircle' }[e.key.toLowerCase()]).click(); }
}, true);


/* ---------- Drawing workspace UI ---------- */
let drawingOn = false, lastDrawing = null;
function openDrawing() {
  drawingOn = true; $('drawing').hidden = false; if (isPhone()) dockState('min');
  $('dwPart').innerHTML = '<option value="">Whole model</option>' + bodies.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  renderDrawing();
}
function closeDrawing() { drawingOn = false; $('drawing').hidden = true; }
function renderDrawing() {
  if (!drawingOn) return;
  const pid = $('dwPart').value, bs = pid ? bodies.filter(b => b.id === pid) : bodies;
  if (!bs.length) { $('dwSheet').innerHTML = '<p class="note" style="padding:20px">Nothing to draw yet. Add some geometry first.</p>'; return; }
  const views = [...document.querySelectorAll('[data-dwv]:checked')].map(c => c.dataset.dwv);
  const bb = Core.statsTris(bs), matSel = $('optMat');
  const t0 = performance.now();
  const r = DRW.build({ bodies: bs, features: model.features, rotMat: Core.rotMat, bbox: pid ? bb : null, title: model.name, partName: pid ? bs[0].name : 'All parts', material: matSel.options[matSel.selectedIndex].text,
    sheet: $('dwSize').value, views, hidden: $('dwHidden').checked, dimSet: { overall: $('dwDimO').checked, callouts: $('dwDimC').checked, positions: $('dwDimP').checked, heights: $('dwDimH').checked }, scale: $('dwScale').value, standard: $('dwStd').value });
  if (!r) return;
  lastDrawing = r; $('dwSheet').innerHTML = r.svg; dwNav.attach();
  $('dwInfo').textContent = `Scale ${r.scale >= 1 ? r.scale + ':1' : '1:' + Math.round(1 / r.scale * 100) / 100} · ${Math.round(performance.now() - t0)} ms`;
}
['dwPart', 'dwSize', 'dwHidden', 'dwDimO', 'dwDimC', 'dwDimP', 'dwDimH', 'dwScale', 'dwStd'].forEach(id => $(id).addEventListener('change', renderDrawing));
document.querySelectorAll('[data-dwv]').forEach(c => c.addEventListener('change', renderDrawing));
$('dwClose').onclick = closeDrawing;
// normal sheet navigation: wheel zooms at the cursor, drag pans, pinch on touch, double-click fits
const dwNav = (() => {
  let svg = null, base = null, vb = null; const ptrs = new Map(); let pinch = null, drag = null;
  const setVB = () => { svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`); $('dwZoom').textContent = Math.round(base.w / vb.w * 100) + '%'; };
  const toSheet = (cx, cy) => { const r = svg.getBoundingClientRect(), s = Math.min(r.width / vb.w, r.height / vb.h), ox = r.left + (r.width - vb.w * s) / 2, oy = r.top + (r.height - vb.h * s) / 2; return [vb.x + (cx - ox) / s, vb.y + (cy - oy) / s, s]; };
  function zoomAt(cx, cy, f) { const [sx, sy] = toSheet(cx, cy), nw = Math.max(base.w / 20, Math.min(base.w * 1.5, vb.w / f)), k = nw / vb.w; vb = { x: sx - (sx - vb.x) * k, y: sy - (sy - vb.y) * k, w: nw, h: vb.h * k }; setVB(); }
  function fitAll() { if (!svg) return; vb = { ...base }; setVB(); }
  function attach() {
    const keep = svg && vb && base ? { vb, base } : null;
    svg = $('dwSheet').querySelector('svg'); if (!svg) return;
    const v = svg.getAttribute('viewBox').split(/\s+/).map(Number); base = { x: v[0], y: v[1], w: v[2], h: v[3] };
    vb = keep && keep.base.w === base.w && keep.base.h === base.h ? keep.vb : { ...base }; setVB();
  }
  const el = $('dwSheet');
  el.addEventListener('wheel', e => { if (!svg) return; e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
  el.addEventListener('pointerdown', e => { if (!svg) return; el.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (ptrs.size === 2) { const [a_, b_] = [...ptrs.values()]; pinch = { d: Math.hypot(a_[0] - b_[0], a_[1] - b_[1]) }; drag = null; } else drag = { x: e.clientX, y: e.clientY }; el.classList.add('grabbing'); });
  el.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && ptrs.size === 2) { const [a_, b_] = [...ptrs.values()], d = Math.hypot(a_[0] - b_[0], a_[1] - b_[1]); zoomAt((a_[0] + b_[0]) / 2, (a_[1] + b_[1]) / 2, d / pinch.d); pinch.d = d; return; }
    if (drag) { const [, , s] = toSheet(e.clientX, e.clientY); vb.x -= (e.clientX - drag.x) / s; vb.y -= (e.clientY - drag.y) / s; drag = { x: e.clientX, y: e.clientY }; setVB(); }
  });
  const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) { drag = null; el.classList.remove('grabbing'); } };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('dblclick', fitAll);
  $('dwFit').onclick = fitAll; $('dwIn').onclick = () => { const r = el.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1.4); }; $('dwOut').onclick = () => { const r = el.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.4); };
  return { attach, fitAll };
})();
$('dwSvg').onclick = () => { if (lastDrawing) save(`${fileBase()}_drawing.svg`, lastDrawing.svg); };
$('dwPng').onclick = async () => {
  if (!lastDrawing) return;
  const ppm = 6, c = document.createElement('canvas'); c.width = Math.round(lastDrawing.W * ppm); c.height = Math.round(lastDrawing.H * ppm);
  const img = new Image(); const url = URL.createObjectURL(new Blob([lastDrawing.svg], { type: 'image/svg+xml' }));
  img.onload = () => { const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); c.toBlob(b => b && save(`${fileBase()}_drawing.png`, b), 'image/png'); };
  img.src = url;
};


/* ---------- custom dropdowns: every <select> gets an app-drawn button + menu; the native one stays hidden for state ---------- */
const UISelect = (() => {
  const map = new WeakMap(); let openFor = null;
  const pop = document.createElement('div'); pop.className = 'menu uisel-pop'; pop.setAttribute('role', 'listbox'); pop.hidden = true; document.body.appendChild(pop);
  const label = s => { const o = s.options[s.selectedIndex]; return o ? o.text : ''; };
  function sync(s) { const b = map.get(s); if (!b) return; const t = label(s); if (b.firstChild.textContent !== t) b.firstChild.textContent = t; b.disabled = s.disabled; }
  function enhance(s) {
    if (map.has(s) || s.multiple || s.closest('.uisel-skip')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'uisel'; b.setAttribute('aria-haspopup', 'listbox');
    if (s.getAttribute('aria-label')) b.setAttribute('aria-label', s.getAttribute('aria-label'));
    b.innerHTML = `<span></span>${LI('chev-down', 10)}`;
    s.classList.add('uisel-native'); s.tabIndex = -1; s.after(b); map.set(s, b); sync(s);
    b.addEventListener('click', e => { e.stopPropagation(); openFor === s ? close() : open(s); });
    b.addEventListener('keydown', e => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(s); } });
    s.addEventListener('change', () => sync(s));
  }
  function open(s) {
    const b = map.get(s); if (!b || s.disabled) return; openFor = s;
    pop.innerHTML = [...s.options].map((o, i) => `<button role="option" data-i="${i}" aria-selected="${i === s.selectedIndex}"${o.disabled ? ' disabled' : ''}><span>${esc(o.text)}</span>${i === s.selectedIndex ? LI('check', 13) : ''}</button>`).join('');
    pop.hidden = false; const r = b.getBoundingClientRect(); pop.style.minWidth = Math.max(r.width, 140) + 'px';
    const h_ = pop.offsetHeight, below = innerHeight - r.bottom - 8;
    pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 6) + 'px'; pop.style.top = (below >= Math.min(h_, 240) ? r.bottom + 2 : Math.max(6, r.top - h_ - 2)) + 'px';
    const cur_ = pop.querySelector('[aria-selected=true]') || pop.querySelector('button:not([disabled])'); cur_ && cur_.focus({ preventScroll: true }); cur_ && cur_.scrollIntoView({ block: 'nearest' });
    b.classList.add('open');
  }
  function close(refocus) { if (!openFor) return; const b = map.get(openFor); b && b.classList.remove('open'); if (refocus && b) b.focus(); openFor = null; pop.hidden = true; }
  function choose(i) { const s = openFor; if (!s) return; close(true); if (s.selectedIndex !== i) { s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); } sync(s); }
  pop.addEventListener('click', e => { const o = e.target.closest('[data-i]'); if (o && !o.disabled) choose(+o.dataset.i); });
  pop.addEventListener('keydown', e => {
    const bs = [...pop.querySelectorAll('button:not([disabled])')], i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); (bs[i + 1] || bs[0]).focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); (bs[i - 1] || bs[bs.length - 1]).focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(true); } e.stopPropagation();
  });
  addEventListener('pointerdown', e => { if (openFor && !pop.contains(e.target) && !e.target.closest('.uisel')) close(); }, true);
  addEventListener('resize', () => close()); document.addEventListener('scroll', () => close(), true);
  const scan = root => (root.querySelectorAll ? root.querySelectorAll('select') : []).forEach(enhance);
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.tagName === 'SELECT') enhance(n); else scan(n); } }).observe(document.body, { childList: true, subtree: true });
  scan(document);
  setInterval(() => document.querySelectorAll('select.uisel-native').forEach(sync), 400); // picks up values set from code
  return { sync, close };
})();


/* ---------- Move / rotate whole parts with an on-model gizmo (arrows + rings) ---------- */
let xf = null; // { pid, c:[x,y,z], gizmo, drag }
const XF_AX = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], XF_COL = [0xe5534b, 0x34c759, 0x2f86e8];
function xfPick(ray) {
  const h_ = ray.intersectObjects(group.children.filter(o => o.isMesh))[0];
  if (!h_) { xfSet(null); return; }
  xfSet(h_.object.userData.partId);
}
// a part made by a split is defined by where it was cut: moving its features would move the cut instead of the part
function splitBound(pid) { return model.features.some(f => f.type === 'split' && !f.hidden && (f.id === pid || f.p.target === pid)); }
const SPLIT_MSG = 'This part comes from a split, so it stays where it was cut (moving it would re-cut it in a different place). Print layout arranges split parts for printing; to reposition it for good, open it as its own project first.';
function xfSet(pid) {
  if (pid && splitBound(pid)) { toast(SPLIT_MSG); pid = null; }
  if (xf && xf.gizmo) { scene.remove(xf.gizmo); xf.gizmo.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); }
  xf = pid ? { pid } : null;
  xfUI();
  if (xf) { selectMany(groupIds(pid)); try { buildGizmo(); } catch (e) { console.warn('gizmo', e); } }
}
function xfCentre() { const b = bodies.find(x => x.id === xf.pid); if (!b) return null; return [0, 1, 2].map(i => (b.stats.min[i] + b.stats.max[i]) / 2); }
function buildGizmo() {
  if (!hasGL || !xf) return;
  if (xf.gizmo) { scene.remove(xf.gizmo); xf.gizmo.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); }
  const c = xfCentre(); if (!c) return; xf.c = c;
  const G = new THREE.Group(); G.position.set(...c); G.renderOrder = 20; xf.gizmo = G; xf.handles = [];
  const mat = col => new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.95 });
  const pickMat = new THREE.MeshBasicMaterial({ visible: false });
  XF_AX.forEach((ax, i) => {
    // arrow: shaft + cone, built along +Y then turned onto the axis
    const arrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 8), mat(XF_COL[i])); shaft.position.y = 0.45;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 16), mat(XF_COL[i])); head.position.y = 0.95;
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.15, 8), pickMat); pick.position.y = 0.6;
    arrow.add(shaft, head, pick);
    if (i === 0) arrow.rotation.z = -Math.PI / 2; if (i === 2) arrow.rotation.x = Math.PI / 2;
    pick.userData.h = { kind: 'move', axis: i }; [shaft, head].forEach(m => { m.renderOrder = 21; m.userData.h = pick.userData.h; });
    G.add(arrow); xf.handles.push(pick, shaft, head);
    // ring for rotation around the same axis
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.018, 8, 64), mat(XF_COL[i])); ring.material.opacity = 0.75;
    const rpick = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.08, 6, 48), pickMat);
    if (i === 0) { ring.rotation.y = Math.PI / 2; rpick.rotation.y = Math.PI / 2; } if (i === 1) { ring.rotation.x = Math.PI / 2; rpick.rotation.x = Math.PI / 2; }
    ring.userData.h = rpick.userData.h = { kind: 'rot', axis: i }; ring.renderOrder = 21;
    G.add(ring, rpick); xf.handles.push(rpick, ring);
  });
  scene.add(G); xfScale();
}
function xfScale() { if (!xf || !xf.gizmo) return; const d = camera.position.distanceTo(xf.gizmo.position); xf.gizmo.scale.setScalar(d * 0.16); }
function screenOf(p) { const r = cv.getBoundingClientRect(), v = new THREE.Vector3(...p).project(camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }
function partObjs() { return group.children.filter(o => o.userData.partId === xf.pid); }
cv.addEventListener('pointerdown', e => {
  if (mode !== 'xform' || !xf || !xf.gizmo || e.button !== 0) return;
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const hit = ray.intersectObjects(xf.handles, false).find(x => x.object.userData.h); if (!hit) return;
  e.stopImmediatePropagation(); e.preventDefault(); controls.enabled = false; cv.setPointerCapture(e.pointerId);
  const hd = hit.object.userData.h, c = xf.c, sc0 = screenOf(c), sc1 = screenOf(c.map((v, i) => v + XF_AX[hd.axis][i] * 10));
  xf.drag = { ...hd, x0: e.clientX, y0: e.clientY, sc0, axPx: [(sc1[0] - sc0[0]) / 10, (sc1[1] - sc0[1]) / 10], a0: Math.atan2(e.clientY - sc0[1], e.clientX - sc0[0]), val: 0 };
  const toCam = camera.position.clone().sub(new THREE.Vector3(...c)), ax = new THREE.Vector3(...XF_AX[hd.axis]); xf.drag.flip = toCam.dot ? (toCam.dot(ax) < 0 ? -1 : 1) : 1;
  xf.handles.forEach(m => { if (m.material && m.material.visible !== false) m.material.opacity = m.userData.h === hd || (m.userData.h && m.userData.h.kind === hd.kind && m.userData.h.axis === hd.axis) ? 1 : 0.25; });
}, true);
cv.addEventListener('pointermove', e => {
  if (!xf || !xf.drag) return;
  const d = xf.drag, objs = partObjs();
  if (d.kind === 'move') {
    const L2 = d.axPx[0] ** 2 + d.axPx[1] ** 2 || 1, raw = ((e.clientX - d.x0) * d.axPx[0] + (e.clientY - d.y0) * d.axPx[1]) / L2, st = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    d.val = Math.round(raw / st) * st;
    const off = XF_AX[d.axis].map(v => v * d.val);
    objs.forEach(o => { o.matrixAutoUpdate = true; o.position.set(...off); o.rotation.set(0, 0, 0); });
    xf.gizmo.position.set(...xf.c.map((v, i) => v + off[i]));
    $('modeHint').textContent = `Move ${'XYZ'[d.axis]} ${d.val > 0 ? '+' : ''}${mm(d.val)} mm · Shift 10 mm steps · Alt 0.1 mm`;
  } else {
    let ang = Math.atan2(e.clientY - d.sc0[1], e.clientX - d.sc0[0]) - d.a0; ang = Math.atan2(Math.sin(ang), Math.cos(ang));
    const st = e.shiftKey ? 1 : 15; d.val = Math.round((-ang * 180 / Math.PI * d.flip) / st) * st;
    const R = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(...XF_AX[d.axis]), d.val * Math.PI / 180), C = new THREE.Matrix4().makeTranslation(...xf.c), Ci = new THREE.Matrix4().makeTranslation(...xf.c.map(v => -v));
    const M = C.multiply(R).multiply(Ci);
    objs.forEach(o => { o.matrixAutoUpdate = false; o.matrix.copy(M); o.matrixWorldNeedsUpdate = true; });
    $('modeHint').textContent = `Rotate about ${'XYZ'[d.axis]} ${d.val}° · Shift for 1° steps`;
  }
});
cv.addEventListener('pointerup', e => {
  if (!xf || !xf.drag) return;
  const d = xf.drag; xf.drag = null; controls.enabled = true;
  if (d.val) applyXform(d.kind, d.axis, d.val);
  else { partObjs().forEach(o => { o.matrixAutoUpdate = true; o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.updateMatrix(); }); buildGizmo(); }
  $('modeHint').textContent = xfHint();
}, true);
// apply a move (mm) or rotation (degrees) about the part centre to every feature of the part
function applyXform(kind, axis, val) {
  if (!xf) return; const ids = new Set(groupIds(xf.pid)), c = xf.c;
  commit(() => model.features.forEach(f => {
    if (!ids.has(f.id)) return;
    if (kind === 'move') { f.pos[axis] = Math.round((f.pos[axis] + val) * 1000) / 1000; return; }
    const t = val * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
    const Rax = axis === 0 ? [[1, 0, 0], [0, cs, -sn], [0, sn, cs]] : axis === 1 ? [[cs, 0, sn], [0, 1, 0], [-sn, 0, cs]] : [[cs, -sn, 0], [sn, cs, 0], [0, 0, 1]];
    const mul = (A, B) => A.map((r, i) => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
    const Rn = mul(Rax, Core.rotMat(f.rot)), p = f.pos.map((v, i) => v - c[i]);
    f.pos = [0, 1, 2].map(i => Math.round((c[i] + Rax[i][0] * p[0] + Rax[i][1] * p[1] + Rax[i][2] * p[2]) * 1000) / 1000);
    f.rot = eulerOf([Rn[0][0], Rn[1][0], Rn[2][0]], [Rn[0][1], Rn[1][1], Rn[2][1]], [Rn[0][2], Rn[1][2], Rn[2][2]]);
  }));
  toast(kind === 'move' ? `Moved ${'XYZ'[axis]} ${val > 0 ? '+' : ''}${mm(val)} mm` : `Rotated ${val}° about ${'XYZ'[axis]}`);
}
const xfHint = () => xf ? 'Drag an arrow to move, a ring to rotate · or type exact values' : 'Click a part to move or rotate it';
function xfUI() {
  const on = mode === 'xform';
  $('optXf').hidden = !on; ['xfDX','xfDY','xfDZ','xfRX','xfRY','xfRZ','xfApply','xfDrop'].forEach(id => $(id).disabled = !xf); if (on) { $('modeHint').hidden = false; $('modeHint').textContent = xfHint(); }
  if (xf) { const b = bodies.find(x => x.id === xf.pid); $('xfName').textContent = b ? b.name : ''; } else $('xfName').textContent = 'No part picked';
}
$('xfApply').onclick = () => {
  if (!xf) return;
  const mv = ['xfDX', 'xfDY', 'xfDZ'].map(id => parseFloat($(id).value) || 0), rt = ['xfRX', 'xfRY', 'xfRZ'].map(id => parseFloat($(id).value) || 0);
  mv.forEach((v, i) => { if (v) applyXform('move', i, v); }); rt.forEach((v, i) => { if (v) applyXform('rot', i, v); });
  ['xfDX', 'xfDY', 'xfDZ', 'xfRX', 'xfRY', 'xfRZ'].forEach(id => $(id).value = '');
};
$('xfDrop').onclick = () => { if (!xf) return; const b = bodies.find(x => x.id === xf.pid); if (b && Math.abs(b.stats.min[2]) > 1e-6) applyXform('move', 2, -b.stats.min[2]); };
$('xfDone').onclick = () => setMode('xform');

/* ---------- box (window / crossing) selection ---------- */
let boxSel = null;
const bboxCache = new Map();
function featBox3(f) {
  const key = JSON.stringify([f.type, f.p, f.pos, f.rot]); let b = bboxCache.get(key);
  if (!b) { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const p of Core.featurePolys(f)) for (const v of p.v) for (let i = 0; i < 3; i++) { if (v.p[i] < mn[i]) mn[i] = v.p[i]; if (v.p[i] > mx[i]) mx[i] = v.p[i]; } b = { mn, mx }; if (bboxCache.size > 800) bboxCache.clear(); bboxCache.set(key, b); }
  return b;
}
function screenRect(mn, mx) {
  const r = cv.getBoundingClientRect(), v = new THREE.Vector3(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, behind = false;
  for (let i = 0; i < 8; i++) { v.set(i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]).project(camera); if (v.z > 1) behind = true;
    const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height; x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); }
  return behind ? null : { x0, y0, x1, y1 };
}
function startBox(e) {
  const el = document.createElement('div'); el.className = 'boxsel'; document.body.appendChild(el);
  boxSel = { x0: e.clientX, y0: e.clientY, el, add: e.shiftKey, sub: e.ctrlKey || e.metaKey || e.altKey };
  cv.setPointerCapture(e.pointerId);
}
cv.addEventListener('pointermove', e => {
  if (!boxSel) return;
  const x = Math.min(boxSel.x0, e.clientX), y = Math.min(boxSel.y0, e.clientY), cross = e.clientX < boxSel.x0;
  Object.assign(boxSel.el.style, { left: x + 'px', top: y + 'px', width: Math.abs(e.clientX - boxSel.x0) + 'px', height: Math.abs(e.clientY - boxSel.y0) + 'px' });
  boxSel.el.classList.toggle('cross', cross);
});
cv.addEventListener('pointerup', e => {
  if (!boxSel) return; const b = boxSel; boxSel = null; b.el.remove();
  if (Math.hypot(e.clientX - b.x0, e.clientY - b.y0) < 5) return; // a click, not a drag
  const R = { x0: Math.min(b.x0, e.clientX), y0: Math.min(b.y0, e.clientY), x1: Math.max(b.x0, e.clientX), y1: Math.max(b.y0, e.clientY) }, cross = e.clientX < b.x0;
  const hit = s => s && (cross ? !(s.x1 < R.x0 || s.x0 > R.x1 || s.y1 < R.y0 || s.y0 > R.y1) : s.x0 >= R.x0 && s.x1 <= R.x1 && s.y0 >= R.y0 && s.y1 <= R.y1);
  let ids = [];
  if ($('boxFilter').value === 'parts') { for (const p of bodies) if (hit(screenRect(p.stats.min, p.stats.max))) ids.push(...groupIds(p.id)); }
  else for (const f of model.features) { if (f.hidden || (model.rollback !== undefined && model.features.indexOf(f) >= model.rollback)) continue; const bb = featBox3(f); if (isFinite(bb.mn[0]) && hit(screenRect(bb.mn, bb.mx))) ids.push(f.id); }
  const curSel = new Set(selIds());
  if (b.add) ids = [...new Set([...curSel, ...ids])]; else if (b.sub) ids = [...curSel].filter(i => !ids.includes(i));
  selectMany(ids);
  if (!ids.length) toast('Nothing in the box');
});
function invertSel() { const s = new Set(selIds()); selectMany(model.features.filter(f => !s.has(f.id)).map(f => f.id)); }
cv.addEventListener('pointerup', e => {
  if (!down || !hasGL || printMode || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  if (sketch) return sketchClick(e);
  if (mode === 'xform') return xfPick(ray);
  if (mode === 'box') return;
  if (mode === 'xray' || ((e.ctrlKey || e.metaKey) && !mode)) return xrayPart(ray);
  if (mode === 'choose') return choosePart(ray);
  if (mode) return markupClick(ray);
  const best = pickFeature(ray);
  select(best ? best.id : (e.shiftKey ? sel : null), true, e.shiftKey && !!best);
});
function pickFeature(ray, nearD) {
  let best = null;
  for (const f of model.features) {
    if (f.hidden) continue;
    const key = JSON.stringify([f.type, f.p, f.pos, f.rot]) + (f.type === 'mesh' ? (Core.meshes.get(f.p.ref) || []).length : '');
    let m = pickCache.get(key);
    if (!m) { m = new THREE.Mesh(geoFromPolys(Core.featurePolys(f)), pickMat); m.geometry.computeBoundingSphere(); if (pickCache.size > 400) { for (const x of pickCache.values()) x.geometry.dispose(); pickCache.clear(); } pickCache.set(key, m); }
    const hit = ray.intersectObject(m)[0];
    if (!hit) continue;
    const score = nearD === undefined ? hit.distance : Math.abs(hit.distance - nearD);
    if (!best || score < best.s - 1e-3) best = { s: score, d: hit.distance, id: f.id };
  }
  return best;
}

/* ---------- markup: pins + rulers (saved in the model, sent to the assistant) ---------- */
const markLayer = $('marks');
function setMode(m) {
  mode = mode === m ? null : m; rulerA = null;
  $('vPin').classList.toggle('on', mode === 'pin'); $('vRuler').classList.toggle('on', mode === 'ruler');
  $('vPin').setAttribute('aria-pressed', mode === 'pin'); $('vRuler').setAttribute('aria-pressed', mode === 'ruler');
  $('vChoose').classList.toggle('on', mode === 'choose'); $('vChoose').setAttribute('aria-pressed', mode === 'choose');
  $('vSelect').classList.toggle('on', !mode);
  $('optTool').textContent = { pin: 'Pin', ruler: 'Measure', choose: 'Choose parts', xray: 'See-through', box: 'Box select', xform: 'Move / rotate part' }[mode] || 'Select';
  $('vXf').classList.toggle('on', mode === 'xform'); if (mode !== 'xform' && typeof xfSet === 'function' && xf) xfSet(null); if (mode === 'xform' && typeof xfUI === 'function') { const ids = selIds(); const pid = ids.length ? partOfFeature(ids[0]) : (bodies.length === 1 ? bodies[0].id : null); if (pid) xfSet(pid); else xfUI(); }
  $('vBox').classList.toggle('on', mode === 'box'); $('vBox').setAttribute('aria-pressed', mode === 'box'); $('optBox').hidden = mode !== 'box'; if (hasGL) controls.enabled = mode !== 'box';
  $('vXray').classList.toggle('on', mode === 'xray'); $('vXray').setAttribute('aria-pressed', mode === 'xray');
  $('optView').hidden = !!mode; $('optChoose').hidden = mode !== 'choose';
  $('optbar').classList.toggle('active', !!mode);
  $('modeHint').textContent = mode === 'pin' ? 'Tap the model to drop a pin' : mode === 'ruler' ? 'Tap the first point to measure from' : mode === 'choose' ? chooseHint() : mode === 'xray' ? xrayHint() : mode === 'xform' ? (typeof xfHint === 'function' ? xfHint() : '') : mode === 'box' ? 'Drag a box · → selects inside · ← selects touching · Shift adds · Ctrl removes' : '';
  $('modeHint').hidden = !mode; drawMarks(); draw(); syncToolbar(); $('mkPin').classList.toggle('on', mode === 'pin'); $('mkRuler').classList.toggle('on', mode === 'ruler');
}
/* ---------- choose which parts to print by tapping them ---------- */
const selCount = () => printSel ? bodies.filter(b => printSel.has(b.id)).length : bodies.length;
const chooseHint = () => `Tap parts to include or leave out · ${selCount()} of ${bodies.length} will print`;
function setPrintSel(s) {
  printSel = s && s.size >= bodies.length && bodies.every(b => s.has(b.id)) ? null : s;
  cur.printSel = printSel ? [...printSel] : null;
  if (mode === 'choose') $('modeHint').textContent = chooseHint();
  draw(); stat(); schedule();
}
function togglePart(id) {
  const s = new Set(printSel || bodies.map(b => b.id));
  if (s.has(id)) s.delete(id); else s.add(id);
  setPrintSel(s);
}
function xrayPart(ray) {
  const h = ray.intersectObjects(group.children.filter(o => o.isMesh))[0]; if (!h) return;
  toggleXray(h.object.userData.partId);
}
function toggleXray(id) { if (xray.has(id)) xray.delete(id); else xray.add(id); draw(); $('xrayClear').hidden = !xray.size; $('optbar').classList.toggle('active', !!mode || xray.size > 0); if (mode === 'xray') $('modeHint').textContent = xrayHint(); }
const xrayHint = () => `Tap parts to make them see-through · ${xray.size} hidden · just for viewing, not saved`;
function choosePart(ray) {
  const meshes = group.children.filter(o => o.isMesh), h = ray.intersectObjects(meshes)[0];
  if (!h) return;
  const id = h.object.userData.partId, b = bodies.find(x => x.id === id);
  togglePart(id); toast(`${b ? b.name : 'Part'} ${printSel && !printSel.has(id) ? 'left out of' : 'included in'} printing`);
}
function surfaceHit(ray) {
  const meshes = group.children.filter(o => o.isMesh), h = ray.intersectObjects(meshes)[0];
  if (!h) return null;
  const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 0, 1);
  return { pt: h.point.toArray().map(v => Math.round(v * 100) / 100), nrm: n.toArray().map(v => Math.round(v * 1000) / 1000), d: h.distance };
}
const nextN = list => list.reduce((m, x) => Math.max(m, x.n), 0) + 1;
function markupClick(ray) {
  const h = surfaceHit(ray);
  if (!h) return toast('Tap on the model surface');
  if (mode === 'pin') {
    const f = pickFeature(ray, h.d), n = nextN(model.pins);
    commit(() => model.pins.push({ n, pt: h.pt, nrm: h.nrm, note: '', feat: f ? f.id : '' }));
    showTab('markPane'); setTimeout(() => { const i = document.querySelector(`[data-pin="${n}"]`); if (i) { i.scrollIntoView({ block: 'nearest' }); i.focus(); } }, 50);
  } else if (mode === 'ruler') {
    if (!rulerA) { rulerA = h.pt; $('modeHint').textContent = 'Now tap the second point'; drawMarks(); return; }
    const n = nextN(model.rulers), a2 = rulerA; rulerA = null; $('modeHint').textContent = 'Tap the first point to measure from';
    commit(() => model.rulers.push({ n, a: a2, b: h.pt, note: '' }));
    const r = model.rulers[model.rulers.length - 1]; toast(`R${n}: ${mm(rDist(r))} mm`);
  }
}
const rDist = r => Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1], r.b[2] - r.a[2]);
const fmtPt = p => `(${p.map(v => mm(v)).join(', ')})`;
const featName = id => { const f = model.features.find(x => x.id === id); return f ? f.name : ''; };
function drawMarks() {
  if (!hasGL) return;
  if (markObjs) { scene.remove(markObjs); markObjs.traverse(o => { o.geometry && o.geometry.dispose(); }); }
  markObjs = new THREE.Group(); scene.add(markObjs); markLayer.innerHTML = ''; markEls = [];
  if (printMode || markHidden) { if (rulerA) { /* keep the pending point visible while measuring */ } else return; }
  const mat = new THREE.LineBasicMaterial({ color: 0xffc233, depthTest: false, transparent: true, opacity: 0.9 });
  const label = (pt, text, cls, key, title) => { const el = document.createElement(key ? 'button' : 'div'); el.className = 'mk ' + cls; el.textContent = text; if (key) { el.dataset.mk = key; el.setAttribute('aria-label', title || text); } if (title) el.title = title; markLayer.appendChild(el); markEls.push({ el, v: new THREE.Vector3(...pt) }); };
  if (!markHidden) {
    for (const p of model.pins) {
      const tip = new THREE.Vector3(...p.pt), out = tip.clone().addScaledVector(new THREE.Vector3(...p.nrm), 5);
      markObjs.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([tip, out]), mat));
      label(p.pt, '', 'dot', null); label(out.toArray(), String(p.n), 'pin', 'p' + p.n, p.note ? `#${p.n}: ${p.note}` : `Pin #${p.n}`);
    }
    for (const r of model.rulers) {
      markObjs.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...r.a), new THREE.Vector3(...r.b)]), mat));
      label(r.a, '', 'dot'); label(r.b, '', 'dot');
      label(r.a.map((v, i) => (v + r.b[i]) / 2), `${mm(rDist(r))} mm`, 'rl', 'r' + r.n, `R${r.n}${r.note ? ': ' + r.note : ''}`);
    }
  }
  if (rulerA) label(rulerA, '', 'dot pend');
  setMarkFocus(null, true);
}
markLayer.addEventListener('click', e => {
  const b = e.target.closest('[data-mk]'); if (!b) return;
  showTab('markPane'); setMarkFocus(b.dataset.mk);
  setTimeout(() => { const i = document.querySelector(`[data-mk="${b.dataset.mk}"] input`); if (i) { i.focus(); i.closest('.mrow').scrollIntoView({ block: 'nearest' }); } }, 60);
});
function placeMarks() {
  if (!markEls.length) return;
  const w = cv.clientWidth, h = cv.clientHeight, v = new THREE.Vector3();
  for (const m of markEls) { v.copy(m.v).project(camera); const vis = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2; m.el.style.display = vis ? '' : 'none'; if (vis) m.el.style.transform = `translate(${(v.x + 1) / 2 * w}px,${(1 - v.y) / 2 * h}px) translate(-50%,-50%)`; }
}
let markHidden = false, markFocus = null;
function renderMarkup() {
  const pins = model.pins, rs = model.rulers, any = pins.length || rs.length;
  $('mkShow').innerHTML = LI(markHidden ? 'eye-off' : 'eye'); $('mkClear').innerHTML = LI('trash'); $('mkClear').disabled = !any;
  $('mkPin').classList.toggle('on', mode === 'pin'); $('mkRuler').classList.toggle('on', mode === 'ruler');
  if (!any) { $('markup').innerHTML = '<div class="mkempty"><b>No markup yet</b><span>Drop a pin on the model to leave a note, or measure between two points. The assistant reads both, so you can say “make #1 bigger”.</span></div>'; return; }
  const sec = (title, n) => `<div class="mksec">${title}<small>${n}</small></div>`;
  const row = (kind, n, badge, main, meta, note, ph) => `<div class="mrow${markFocus === kind + n ? ' focus' : ''}" data-mk="${kind}${n}">
    <span class="mtag ${kind === 'p' ? 'pin' : 'rl'}">${badge}</span>
    <div class="mbody">${main ? `<div class="mmain">${main}</div>` : ''}<input data-${kind === 'p' ? 'pin' : 'rl'}="${n}" placeholder="${ph}" value="${esc(note)}"><small>${meta}</small></div>
    <div class="macts"><button class="ib" data-ask="${badge}" title="Ask the assistant about ${badge}" aria-label="Ask about ${badge}">${LI('chat')}</button><button class="ib" data-${kind === 'p' ? 'delpin' : 'delrl'}="${n}" title="Delete" aria-label="Delete ${badge}">${LI('trash')}</button></div></div>`;
  $('markup').innerHTML =
    (pins.length ? sec('Pins', pins.length) + pins.map(p => row('p', p.n, '#' + p.n, '', `${esc(featName(p.feat) || 'Surface')} · ${p.pt.map(v => mm(v)).join(', ')}`, p.note, 'Add a note')).join('') : '') +
    (rs.length ? sec('Measurements', rs.length) + rs.map(r => { const d = [0, 1, 2].map(i => Math.abs(r.b[i] - r.a[i])); return row('r', r.n, 'R' + r.n, `${mm(rDist(r))} mm`, ['X', 'Y', 'Z'].map((ax, i) => d[i] > 0.005 ? `Δ${ax} ${mm(d[i])}` : '').filter(Boolean).join(' · ') || 'same point', r.note, 'Add a note, e.g. should be 40'); }).join('') : '');
}
$('mkPin').onclick = () => setMode('pin'); $('mkRuler').onclick = () => setMode('ruler');
$('mkShow').onclick = () => { markHidden = !markHidden; renderMarkup(); drawMarks(); };
$('mkClear').onclick = () => { if (!$('mkClear').dataset.armed) { $('mkClear').dataset.armed = 1; toast('Press again to clear all markup'); setTimeout(() => delete $('mkClear').dataset.armed, 2500); return; } delete $('mkClear').dataset.armed; commit(() => { model.pins = []; model.rulers = []; }); };
// hovering a row highlights its label in the view; focusing it remembers which one is active
$('markup').addEventListener('pointerover', e => { const r = e.target.closest('[data-mk]'); setMarkFocus(r ? r.dataset.mk : null, true); });
$('markup').addEventListener('pointerleave', () => setMarkFocus(null, true));
$('markup').addEventListener('focusin', e => { const r = e.target.closest('[data-mk]'); if (r) setMarkFocus(r.dataset.mk); });
function setMarkFocus(k, hoverOnly) { if (!hoverOnly) markFocus = k; markLayer.querySelectorAll('.mk[data-mk]').forEach(el => el.classList.toggle('hl', el.dataset.mk === k || el.dataset.mk === markFocus)); }
$('markup').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.pin) commit(() => { const p = model.pins.find(x => x.n == t.dataset.pin); if (p) p.note = t.value; });
  if (t.dataset.rl) commit(() => { const r = model.rulers.find(x => x.n == t.dataset.rl); if (r) r.note = t.value; });
});
$('markup').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
$('markup').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.delpin) commit(() => { model.pins = model.pins.filter(x => x.n != t.dataset.delpin); });
  if (t.dataset.delrl) commit(() => { model.rulers = model.rulers.filter(x => x.n != t.dataset.delrl); });
  if (t.id === 'clearMarks') commit(() => { model.pins = []; model.rulers = []; });
  if (t.dataset.ask) { showTab('chatPane'); $('prompt').value = t.dataset.ask + ' '; $('prompt').focus(); }
});
$('vSelect').onclick = () => { if (mode) setMode(mode); };
$('vXray').onclick = () => setMode('xray');
$('vBox').onclick = () => setMode('box');
$('vXf').onclick = () => setMode('xform');
$('boxAll').onclick = () => selectMany(model.features.map(f => f.id)); $('boxNone').onclick = () => select(null); $('boxInv').onclick = () => invertSel();
$('xrayClear').onclick = () => { xray.clear(); draw(); $('xrayClear').hidden = true; if (mode === 'xray') $('modeHint').textContent = xrayHint(); };
$('vAdd').onclick = () => { showTab('browserPane'); $('addbar').scrollIntoView({ block: 'nearest' }); };
$('vImport').onclick = () => $('meshIn').click();
$('vFit2').onclick = () => fit();
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => $({ iso: 'vIso', top: 'vTop', front: 'vFront' }[b.dataset.view]).click());
$('chAll').onclick = () => setPrintSel(null); $('chNone').onclick = () => setPrintSel(new Set());
addEventListener('keydown', e => {
  if ((e.target.matches('input,textarea,select') || e.target.closest('.uisel-pop,.ctxm,.radial')) || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase(), m = { t: 'vXf', b: 'vBox', x: 'vXray', v: 'vSelect', c: 'vChoose', n: 'vPin', m: 'vRuler', p: 'vPrint', f: 'vFit2' }[k];
  if (m) { e.preventDefault(); $(m).click(); }
});
$('vChoose').onclick = () => { if (printMode) $('vPrint').click(); setMode('choose'); }; $('vPin').onclick = () => setMode('pin'); $('vRuler').onclick = () => setMode('ruler');
function markupText() {
  const L = [];
  for (const p of model.pins) L.push(`#${p.n}: pin at ${fmtPt(p.pt)} mm on ${p.feat ? `feature ${p.feat} "${featName(p.feat)}"` : 'the surface'}, surface facing (${p.nrm.join(', ')})${p.note ? `, note: "${p.note}"` : ''}`);
  for (const r of model.rulers) L.push(`R${r.n}: ruler from ${fmtPt(r.a)} to ${fmtPt(r.b)} mm = ${mm(rDist(r))} mm (dx ${mm(r.b[0] - r.a[0])}, dy ${mm(r.b[1] - r.a[1])}, dz ${mm(r.b[2] - r.a[2])})${r.note ? `, note: "${r.note}"` : ''}`);
  return L.length ? L.join('\n') : '(none)';
}
const selIds = () => multi.size ? [...multi] : sel ? [sel] : [];
function select(id, fromView, additive) {
  setTimeout(() => { renderTimeline(); renderTaskbar(); }, 0);
  if (additive && id) {
    if (sel && !multi.size) multi.add(sel);
    if (multi.has(id)) { multi.delete(id); sel = multi.size ? [...multi][multi.size - 1] : null; } else { multi.add(id); sel = id; }
    if (multi.size === 1) multi.clear();
  } else { multi.clear(); sel = id; }
  renderFeats(); drawGhost(); stat();
  if (id && fromView) { showTab(isPhone() ? 'propsPane' : 'propsPane'); const el = document.querySelector(`[data-id="${CSS.escape(id)}"]`); el && el.scrollIntoView({ block: 'nearest' }); }
}

/* ---------- rebuild ---------- */
let pending = 0;
function schedule() { $('busy').style.display = 'block'; clearTimeout(pending); pending = setTimeout(rebuild, 40); }
// Geometry runs in a Web Worker so the page never freezes. Requests coalesce: while one runs, only the newest edit is queued.
let worker = null, reqId = 0, inflight = false, queued = false, sentMeshes = new Set(), slowT = 0;
function startWorker() {
  try {
    const src = document.getElementById('coreSrc').textContent + '\nCore.workerMain();';
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = e => { if (e.data && e.data.progress) return onProgress(e.data); onResult(e.data); };
    worker.onerror = e => { e.preventDefault && e.preventDefault(); worker = null; sentMeshes.clear(); inflight = false; rebuild(); };
  } catch (e) { worker = null; }
}
startWorker();
const wantLayout = () => printMode || $('expPane').classList.contains('on');
function rebuild() {
  if (inflight) { queued = true; return; }
  inflight = true; queued = false;
  const id = ++reqId, lay = wantLayout() ? { gap: +$('optGap').value || 0, bed: +$('optBed').value || 220, orient: $('optOrient').checked, sel: printSel ? [...printSel] : null } : null;
  buildStart = Date.now(); lastProg = null; clearTimeout(slowT); slowT = setTimeout(() => { if (!lastProg) $('busy').textContent = 'Rebuilding… you can keep working'; }, 2500);
  if (worker) {
    const ms = {};
    for (const f of model.features) if (f.type === 'mesh' && !sentMeshes.has(f.p.ref) && Core.meshes.has(f.p.ref)) { ms[f.p.ref] = Core.meshes.get(f.p.ref).slice(); sentMeshes.add(f.p.ref); }
    worker.postMessage({ id, model, meshes: ms, layout: lay });
  } else setTimeout(() => { // fallback: same work on the page thread
    try { const bs = Core.evaluate(model), pk = l => l.filter(b => b.polys.length).map(b => Object.assign(Core.meshData(b.polys, b.name), { id: b.id })); onResult({ id, bodies: pk(bs), layout: lay ? pk(Core.printLayout(lay.sel ? bs.filter(b => lay.sel.includes(b.id)) : bs, lay.gap, lay.bed, lay.orient)) : null }); }
    catch (e) { onResult({ id, error: e.message }); }
  }, 0);
}
// live rebuild progress: which feature is being built, and a way out if one takes too long
let buildStart = 0, lastProg = null;
function onProgress(d) {
  if (d.id !== reqId) return; lastProg = d.progress; const p = d.progress, s = Math.round((Date.now() - buildStart) / 1000);
  $('busy').innerHTML = `Rebuilding ${p.i + 1}/${p.n} · ${esc(p.name)}${s >= 3 ? ` · ${s} s` : ''}${s >= 12 ? ' <button id="busyStop">Stop</button>' : ''}`;
}
function stopRebuild() {
  if (!worker) return; worker.terminate(); worker = null; sentMeshes.clear(); inflight = false; queued = false; clearTimeout(slowT);
  $('busy').style.display = 'none'; $('busy').textContent = 'Rebuilding…';
  const p = lastProg; toast(p ? `Stopped while building “${p.name}” (feature ${p.i + 1} of ${p.n}). Hide it or simplify it, then edit anything to rebuild.` : 'Rebuild stopped');
  startWorker(); if (rebuild.waiters) { const w = rebuild.waiters; rebuild.waiters = null; w.forEach(f => f()); }
}
document.addEventListener('click', e => { if (e.target && e.target.id === 'busyStop') { e.stopPropagation(); stopRebuild(); } }, true);
let lastFloat = '';
function onResult(r) {
  inflight = false; clearTimeout(slowT);
  if (queued) { rebuild(); }
  if (r.error) toast('Could not rebuild: ' + r.error);
  else { { const fl = r.bodies.filter(b => b.pieces > 1).map(b => `${b.name} is in ${b.pieces} separate pieces`).join(' · '); if (fl && fl !== lastFloat) toast('Check: ' + fl + '. Floating bits will print as loose blobs.'); lastFloat = fl; }
    bodies = r.bodies; if (r.layout) layout = r.layout; { const live = new Set(bodies.map(b => b.id)); for (const k of [...xray]) if (!live.has(k)) xray.delete(k); } if (printSel) { const live = new Set(bodies.map(b => b.id)); for (const k of [...printSel]) if (!live.has(k)) printSel.delete(k); } if (mode === 'choose') $('modeHint').textContent = chooseHint(); }
  if (!inflight) { $('busy').style.display = 'none'; $('busy').textContent = 'Rebuilding…'; }
  draw(); stat(); drawMarks(); renderBrowser(); if (drawingOn) renderDrawing(); if (xf && mode === 'xform') { if (bodies.some(b => b.id === xf.pid)) buildGizmo(); else xfSet(null); }
  if (!rebuild.once && hasGL && bodies.length) { rebuild.once = 1; fit(new THREE.Vector3(1, -1.2, 0.9)); }
  if ($('expPane').classList.contains('on')) renderExport(true);
  if (rebuild.waiters) { const w = rebuild.waiters; rebuild.waiters = null; if (!queued && !inflight) w.forEach(f => f()); else rebuild.waiters = w; }
}
const settled = () => new Promise(res => { if (!inflight && !queued && $('busy').style.display === 'none') res(); else (rebuild.waiters = rebuild.waiters || []).push(res); });
const mm = v => (Math.round(v * 10) / 10).toLocaleString();
function stat() {
  const s = Core.statsTris(printMode ? layout : bodies), parts = bodies.length;
  $('vstat').innerHTML = `<span>Size <b>${s.size.map(mm).join(' × ')} mm</b></span><span>Volume <b>${mm(s.volume / 1000)} cm³</b></span><span><b>${parts}</b> part${parts === 1 ? '' : 's'}</span>${printMode ? '<span><b>Print layout</b></span>' : ''}${printSel ? `<span><b>${selCount()}</b> of ${parts} to print</span>` : ''}${selIds().length ? `<span><b>${selIds().length}</b> selected</span>` : ''}`;
}

/* ---------- feature list ---------- */
$('addbar').innerHTML = Object.entries(T).filter(([k]) => k !== 'mesh').map(([k, t]) => `<button data-add="${k}"><svg width="16" height="16" viewBox="0 0 24 24"><use href="#i-${k}"/></svg>${t.label}</button>`).join('') + '<button data-add="hole"><svg width="16" height="16" viewBox="0 0 24 24"><use href="#i-hole"/></svg>Hole</button><button data-add="part"><svg width="16" height="16" viewBox="0 0 24 24"><use href="#i-part"/></svg>New part</button><button data-add="import"><svg width="16" height="16" viewBox="0 0 24 24"><use href="#i-import"/></svg>Import</button>';
$('addbar').onclick = e => {
  const k = e.target.dataset.add; if (!k) return;
  if (k === 'import') return $('meshIn').click();
  const id = newId();
  const f = k === 'hole' ? { id, name: 'Hole', type: 'cylinder', op: 'cut', p: { d: 3.4, h: 30 } } : k === 'part' ? { id, name: 'New part', type: 'box', op: 'new', p: { w: 30, d: 20, h: 10 }, pos: [0, 0, 5] } : { id, name: T[k].label, type: k, op: 'add', p: JSON.parse(JSON.stringify(T[k].p)) };
  // with a part selected, put the new shape on that part (and join / cut only that part); otherwise on top of everything
  const pid = selIds()[0] ? partOfFeature(selIds()[0]) : null, pb = pid && bodies.find(b => b.id === pid);
  if (!f.pos) {
    const s = pb ? pb.stats : Core.statsTris(bodies), cx = pb ? (s.min[0] + s.max[0]) / 2 : 0, cy = pb ? (s.min[1] + s.max[1]) / 2 : 0;
    if (k === 'hole') { f.pos = [cx, cy, pb ? (s.min[2] + s.max[2]) / 2 : 0]; if (pb) f.p.h = Math.round((s.max[2] - s.min[2] + 2) * 100) / 100; }
    else f.pos = [cx, cy, Math.max(0, s.max[2]) + (k === 'sphere' ? f.p.d / 2 : (f.p.h || f.p.d || 10) / 2) - (pb && k !== 'part' ? 0.01 : 0)];
  }
  if (pb && k !== 'part' && bodies.length > 1) f.into = pid;
  commit(() => model.features.push(f)); select(id);
};
const numIn = (fid, path, v, label) => `<label class="fld">${label}<input type="number" step="any" inputmode="decimal" data-f="${fid}" data-k="${path}" value="${v}"></label>`;
function renderFeats() {
  $('featNote').textContent = model.features.length ? 'Features build in order, top to bottom. Tap one to edit it; it is outlined in the view.' : 'No features yet. Add a shape above or ask the assistant.';
  if (!sel) multi.clear();
  setTimeout(renderTaskbar, 0);
  for (const id of [...multi]) if (!model.features.some(f => f.id === id)) multi.delete(id);
  const row = (f, i, forProps) => {
    const open = !!forProps, fid = esc(f.id), picked = f.id === sel || multi.has(f.id);
    let body = '';
    if (open) {
      const dims = T[f.type].keys.map(([k, l]) => numIn(fid, 'p.' + k, f.p[k], l)).join('');
      body = `<div class="fb">
       <div class="row" style="grid-template-columns:2fr 1fr"><label class="fld">Name<input data-f="${fid}" data-k="name" value="${esc(f.name)}"></label>
       <label class="fld">Operation<select data-f="${fid}" data-k="op">${[['add', 'Add (join)'], ['cut', 'Cut'], ['new', 'New body / part']].map(([v, l]) => `<option value="${v}"${f.op === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
       ${(f.op === 'add' || f.op === 'cut') && f.type !== 'split' && bodies.length > 1 ? `<label class="fld">${f.op === 'cut' ? 'Cuts' : 'Joins'}<select data-f="${fid}" data-k="into"><option value=""${f.into ? '' : ' selected'}>${f.op === 'cut' ? 'Every part it reaches' : 'The part it touches'}</option>${bodies.map(b => `<option value="${esc(b.id)}"${f.into === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>` : ''}
       <div class="lbl">Size (mm)</div><div class="row">${dims}</div>
       ${f.type === 'prism' ? `<label class="fld">Outline points x,y (mm), one per line<textarea data-f="${fid}" data-k="pts">${esc(f.p.pts.map(q => q.join(', ')).join('\n'))}</textarea></label>` : ''}
       ${f.type === 'split' ? `<p class="note">Splits part “${esc((bodies.find(b => b.id === f.p.target) || {}).name || f.p.target || 'last part')}” in two. Delete this feature to join it again.</p>` : `<div class="lbl">Centre position (mm)</div><div class="row">${['X', 'Y', 'Z'].map((a, j) => numIn(fid, 'pos.' + j, f.pos[j], a)).join('')}</div>
       <div class="lbl">Rotation (°)</div><div class="row">${['X', 'Y', 'Z'].map((a, j) => numIn(fid, 'rot.' + j, f.rot[j], a)).join('')}</div>`}
       <div class="row"><button data-act="dup" data-f="${fid}">Duplicate</button><button data-act="mirror" data-f="${fid}">Mirror X</button><button data-act="del" data-f="${fid}" style="color:var(--red)">Delete</button></div>
      </div>`;
    }
    if (forProps) return body;
    return `<div class="feat${picked ? ' sel' : ''}${model.rollback !== undefined && i >= model.rollback ? ' sup' : ''}${f.hidden ? ' hid' : ''}" data-id="${fid}">
      <div class="fh" data-act="sel" data-f="${fid}"><svg class="fic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${f.type}"/></svg>${f.type === 'split' ? '<span class="tag split">split</span>' : f.op === 'cut' ? '<span class="tag cut">cut</span>' : f.op === 'new' ? '<span class="tag new">new part</span>' : ''}<span class="nm">${esc(f.name)}</span><span class="ty">${T[f.type].label}</span>
      <button class="ib" data-act="vis" data-f="${fid}" title="${f.hidden ? 'Show' : 'Hide'}" aria-label="${f.hidden ? 'Show' : 'Hide'}">${LI(f.hidden ? 'eye-off' : 'eye')}</button>
      <button class="ib" data-act="up" data-f="${fid}" title="Move up" aria-label="Move up"${i ? '' : ' disabled'}>${LI('up')}</button>
      <button class="ib" data-act="dn" data-f="${fid}" title="Move down" aria-label="Move down"${i < model.features.length - 1 ? '' : ' disabled'}>${LI('down')}</button></div>${body}</div>`;
  };
  // group the list by part: a group starts at each feature that starts a part (first solid, "new", or a split)
  const groups = []; let g = null, parts = 0;
  model.features.forEach((f, i) => {
    const starts = f.type === 'split' || (f.op !== 'cut' && (f.op === 'new' || !parts));
    if (starts) { parts++; g = { start: f, items: [] }; groups.push(g); }
    else if (!g) { g = { start: null, items: [] }; groups.push(g); }
    g.items.push([f, i]);
  });
  rowFn = row; setTimeout(renderProps, 0);
  $('feats').innerHTML = groups.map(gr => {
    const key = gr.start ? gr.start.id : '_pre', col = collapsedGroups.has(key), bi = gr.start ? bodies.findIndex(b => b.id === gr.start.id) : -1;
    const name = gr.start ? (bi >= 0 ? bodies[bi].name : gr.start.name) : 'Before any part';
    const allHidden = gr.items.every(([f]) => f.hidden), inPrint = gr.start && (!printSel || printSel.has(gr.start.id));
    const sw = bi >= 0 ? `<i class="sw" style="background:#${PALETTE[bi % PALETTE.length].toString(16).padStart(6, '0')}"></i>` : '<i class="sw" style="background:#555"></i>';
    return `<div class="fgrp${col ? ' col' : ''}" data-g="${esc(key)}"><div class="fgh"><button class="ib" data-gcol="${esc(key)}" aria-label="${col ? 'Expand' : 'Collapse'}">${LI(col ? 'chev-right' : 'chev-down', 12)}</button>${sw}<span class="gname">${esc(name)}</span><small>${gr.items.length}${gr.start && bi < 0 ? ' · empty' : ''}${gr.start && !inPrint ? ' · not printing' : ''}</small>
      <button class="ib" data-gsel="${esc(key)}" title="Select all features in this part" aria-label="Select part features">${LI('selall')}</button><button class="ib" data-gvis="${esc(key)}" title="${allHidden ? 'Show' : 'Hide'} this part" aria-label="${allHidden ? 'Show' : 'Hide'} part">${LI(allHidden ? 'eye-off' : 'eye')}</button></div>
      <div class="fgbody">${gr.items.map(([f, i]) => row(f, i)).join('')}</div></div>`;
  }).join('');
}
let rowFn = null;
function renderProps() {
  const el = $('propsBody'); if (!el) return;
  const ids = selIds();
  if (!ids.length) { el.innerHTML = `<div class="pempty"><svg width="40" height="40" viewBox="0 0 24 24"><use href="#i-select"/></svg><p>Select a feature in the view or the Features list to see its properties.</p><p class="note">Tip: Shift+click selects several · right-click for actions.</p></div>`; return; }
  if (ids.length > 1) { el.innerHTML = `<div class="phead"><b>${ids.length} features selected</b></div><p class="note">Use the task bar over the view, the right-click menu, or arrow keys to move them together.</p><div class="row" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-top:8px">${['X', 'Y', 'Z'].map((a_, k) => `<button data-nudge="${k}">Move ${a_} +1</button>`).join('')}</div>`; return; }
  const i = model.features.findIndex(f => f.id === ids[0]), f = model.features[i]; if (!f) return;
  const part = bodies.find(b => b.id === partOfFeature(f.id));
  el.innerHTML = `<div class="phead"><svg width="26" height="26" viewBox="0 0 24 24"><use href="#i-${f.type}"/></svg><div><b>${esc(f.name)}</b><small>${esc(T[f.type].label)} · ${f.op === 'cut' ? 'cut' : f.op === 'new' ? 'starts a new part' : f.op === 'split' ? 'split' : 'adds material'}${part ? ' · part “' + esc(part.name) + '”' : ''}</small></div></div>` + rowFn(f, i, true);
}
$('propsBody').addEventListener('click', e => { const b = e.target.closest('[data-nudge]'); if (b) { const d = [0, 0, 0]; d[+b.dataset.nudge] = 1; nudgeSel(d); } });
// which part each feature ended up in, as worked out by the geometry engine (adds join the part they touch)
function ownersMap() { const m = {}; for (const b of bodies || []) for (const id of b.feats || []) m[id] = b.id; return m; }
function groupIds(key) {
  const own = ownersMap();
  if (Object.keys(own).length && model.features.every(f => f.hidden || f.id in own || f.op === 'cut')) {
    const ids = model.features.filter(f => own[f.id] === key).map(f => f.id); if (ids.length) return ids;
  }
  const ids = []; let on = key === '_pre', parts = 0;
  for (const f of model.features) {
    const starts = f.type === 'split' || (f.op !== 'cut' && (f.op === 'new' || !parts));
    if (starts) { parts++; on = f.id === key; }
    if (on) ids.push(f.id);
  }
  return ids;
}
$('feats').addEventListener('click', e => {
  const c = e.target.closest('[data-gcol]'), s = e.target.closest('[data-gsel]'), v = e.target.closest('[data-gvis]');
  if (c) { const k = c.dataset.gcol; collapsedGroups.has(k) ? collapsedGroups.delete(k) : collapsedGroups.add(k); renderFeats(); }
  if (s) selectMany(groupIds(s.dataset.gsel));
  if (v) { const ids = new Set(groupIds(v.dataset.gvis)), hide = !model.features.filter(f => ids.has(f.id)).every(f => f.hidden); commit(() => model.features.forEach(f => { if (ids.has(f.id)) f.hidden = hide; })); }
}, true);

['feats', 'propsBody'].forEach(id_ => $(id_).addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const id = t.dataset.f, i = model.features.findIndex(f => f.id === id); if (i < 0) return;
  const act = t.dataset.act;
  if (act === 'sel') { if (e.target.closest('.ib')) return; if (e.shiftKey || e.ctrlKey || e.metaKey) return select(id, false, true); return select(sel === id && !multi.size ? null : id); }
  e.stopPropagation();
  if (act === 'vis') commit(() => { model.features[i].hidden = !model.features[i].hidden; });
  if (act === 'up' && i > 0) commit(() => { const a = model.features; [a[i - 1], a[i]] = [a[i], a[i - 1]]; });
  if (act === 'dn' && i < model.features.length - 1) commit(() => { const a = model.features; [a[i + 1], a[i]] = [a[i], a[i + 1]]; });
  if (act === 'del') { commit(() => model.features.splice(i, 1)); sel = null; renderFeats(); drawGhost(); }
  if (act === 'dup' || act === 'mirror') {
    const c = JSON.parse(JSON.stringify(model.features[i])); c.id = newId(); c.name += act === 'dup' ? ' copy' : ' mirrored';
    if (act === 'dup') c.pos[0] += 10; else { c.pos[0] = -c.pos[0]; c.rot[1] = -c.rot[1]; c.rot[2] = -c.rot[2]; if (c.type === 'prism') c.p.pts = c.p.pts.map(q => [-q[0], q[1]]); if (c.type === 'mesh') { const d = Core.meshes.get(c.p.ref); if (d) { const m2 = new Float32Array(d); for (let k = 0; k < m2.length; k += 3) m2[k] = -m2[k]; const ref = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); Core.meshes.set(ref, m2); c.p.ref = ref; } } }
    commit(() => model.features.splice(i + 1, 0, c)); select(c.id);
  }
}));
['feats', 'propsBody'].forEach(id_ => $(id_).addEventListener('change', e => {
  const t = e.target, id = t.dataset.f, k = t.dataset.k; if (!id || !k) return;
  commit(() => {
    const f = model.features.find(x => x.id === id); if (!f) return;
    if (k === 'name') f.name = t.value; else if (k === 'op') f.op = t.value; else if (k === 'into') { if (t.value) f.into = t.value; else delete f.into; }
    else if (k === 'pts') f.p.pts = t.value.split(/\n|;/).map(l => l.split(/[ ,]+/).filter(Boolean).map(Number)).filter(q => q.length >= 2 && q.every(isFinite));
    else { const [a, b] = k.split('.'); const v = parseFloat(t.value); if (isFinite(v)) f[a][b] = v; }
  });
}));

/* ---------- import ---------- */
async function importFiles(list) {
  const done = [];
  for (const file of list) {
    if (/\.(step|stp|f3d|f3z|iges|igs|sldprt|dwg|dxf)$/i.test(file.name)) { toast(file.name + ': export it from your CAD app as STL or OBJ first'); continue; }
    if (/\.json$/i.test(file.name)) { await openProject(file); continue; }
    if (!/\.(stl|obj)$/i.test(file.name)) { toast(file.name + ': use STL, OBJ or a Partsmith .json'); continue; }
    try {
      const r = Core.parseMesh(await file.arrayBuffer(), file.name), id = newId(), ref = 'm' + Date.now().toString(36);
      Core.meshes.set(ref, r.data);
      const nm = file.name.replace(/\.[^.]+$/, '').slice(0, 50);
      commit(() => model.features.push({ id, name: nm, type: 'mesh', op: bodies.length ? 'new' : 'add', p: { ref, s: 1 }, pos: [0, 0, r.size[2] / 2], rot: [0, 0, 0] }));
      select(id); setTimeout(() => fit(), 150);
      toast(`Imported ${nm}: ${r.tris.toLocaleString()} triangles, ${r.size.map(mm).join(' × ')} mm`);
      done.push({ id, name: nm, size: r.size, tris: r.tris });
      if (r.tris > 20000) addMsg('a', `${nm} is a heavy mesh (${r.tris.toLocaleString()} triangles). Cutting into it may take a few seconds per change.`);
    } catch (err) { toast(file.name + ': ' + err.message); }
  }
  return done;
}
$('meshIn').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
view.addEventListener('dragover', e => { e.preventDefault(); view.classList.add('drop'); });
view.addEventListener('dragleave', () => view.classList.remove('drop'));
view.addEventListener('drop', e => { e.preventDefault(); view.classList.remove('drop'); importFiles([...e.dataTransfer.files]); });

/* ---------- export ---------- */
let dl = null;
function renderExport(fromResult) {
  if (!fromResult && !printMode) { schedule(); }
  $('dlPrint').textContent = `Download print kit · ${selCount()} part${selCount() === 1 ? '' : 's'} (.zip)`;
  const dens = +$('optMat').value, parts = bodies.map(b => ({ ...b, stats: (layout.find(l => l.id === b.id) || b).stats }));
  $('partsList').innerHTML = parts.length ? parts.map((b, i) => { const s = b.stats, id = esc(b.id || ''); return `<div class="pcard"><div class="part"><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill="#${PALETTE[i % PALETTE.length].toString(16)}"/></svg><span class="nm">${esc(b.name)}</span><small>${s.size.map(mm).join('×')} mm · ${mm(s.volume / 1000 * dens)} g</small></div>
    <div class="pacts"><label class="chk pchk"><input type="checkbox" data-psel="${id}"${!printSel || printSel.has(b.id) ? ' checked' : ''}> Print</label><button data-psplit="${id}">Split…</button><button data-pproj="${id}">Own project</button><button data-pfiles="${id}">Files (.zip)</button></div>
    <div class="psplit" data-form="${id}" hidden><label class="fld">Cut across<select data-ax><option value="0">X (left / right)</option><option value="1">Y (front / back)</option><option value="2" selected>Z (bottom / top)</option></select></label><label class="fld">At (mm)<input type="number" step="any" data-at></label><button class="pri" data-dosplit="${id}">Split into 2 parts</button></div></div>`; }).join('') +
    (parts.length > 1 ? `<p class="note" style="margin:8px 0 0">Printing <b>${selCount()} of ${bodies.length}</b> parts. <button class="linkb" id="selAll">All</button> · <button class="linkb" id="selNone">None</button> · or tap <b>Choose parts</b> above the view.</p>` : '') + (parts.length > 1 ? '<div class="row" style="grid-template-columns:1fr 1fr;margin-top:8px"><button id="allProj">Every part → own project</button><button id="allFiles">Every part → separate zips</button></div>' : '') : '<p class="note">No solid parts yet.</p>';
  const s = Core.statsTris(bodies);
  $('kv').innerHTML = `<span>Features</span><span>${model.features.length}</span><span>Parts</span><span>${parts.length}</span><span>Overall size</span><span>${s.size.map(mm).join(' × ')} mm</span><span>Volume</span><span>${mm(s.volume / 1000)} cm³</span><span>Solid mass</span><span>${mm(s.volume / 1000 * dens)} g</span><span>Triangles</span><span>${s.triangles.toLocaleString()}</span>`;
}
['optOrient', 'optBed', 'optGap', 'optMat'].forEach(id => $(id).addEventListener('change', () => schedule()));
const fileBase = () => Core.slug(model.name).replace(/^p_/, '') || 'part';
function printFiles() {
  const base = fileBase(), used = new Set(), files = [];
  layout.forEach((b, i) => { let n = Core.slug(b.name).replace(/^p_/, '') || 'part'; if (used.has(n)) n += '_' + (i + 1); used.add(n); files.push({ name: `${base}_print/parts/${String(i + 1).padStart(2, '0')}_${n}.stl`, data: Core.stlTris([b], b.name) }); });
  files.push({ name: `${base}_print/${base}_plate.stl`, data: Core.stlTris(layout, model.name + ' plate') });
  return files;
}
function readme() {
  return `${model.name}, exported from Partsmith\nUnits: millimetres. Z is up.\n\nPrint: slice the files in parts/ one at a time (each is already flat on the bed and oriented),\nor load ${fileBase()}_plate.stl to print every part in one go.\n\nFusion 360: Utilities > Add-Ins > Scripts and Add-Ins > + > Script or add-in from device,\npick the fusion_script folder, then Run. Sizes appear in Modify > Change Parameters.\nMeshes: Insert > Insert Mesh with ${fileBase()}.stl or .obj (assembled position).\n`;
}
async function ensureLayout() { if (!layout.length || $('busy').style.display !== 'none') { $('dlNote').textContent = 'Preparing parts…'; schedule(); await settled(); $('dlNote').textContent = ''; } }
async function save(name, data) {
  if (!dl) { // desktop app or a plain browser: normal file download
    try { const blob = new Blob([data], { type: /\.zip$/i.test(name) ? 'application/zip' : 'application/octet-stream' }), u = URL.createObjectURL(blob), x = document.createElement('a'); x.href = u; x.download = name; document.body.appendChild(x); x.click(); x.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); toast('Saved ' + name); return true; }
    catch (e) { $('dlNote').textContent = 'Could not save: ' + ((e && e.message) || e); return; } }
  try { await dl.save({ filename: name, data }); toast('Saved ' + name); return true; }
  catch (e) { if (e && e.code === 'declined') return; $('dlNote').textContent = e && e.code === 'host_unavailable' ? 'This app cannot save files. Open the artifact in a browser or on a computer.' : 'Could not save: ' + ((e && e.message) || e); }
}
$('dlPrint').onclick = async () => { if (printSel && !printSel.size) return toast('No parts chosen to print, tick at least one'); await ensureLayout(); if (!bodies.length) return toast('Nothing to print yet'); const f = printFiles(); f.push({ name: `${fileBase()}_print/README.txt`, data: readme() }); save(fileBase() + '_print.zip', Core.zip(f)); };
$('dlFusion').onclick = async () => {
  await ensureLayout();
  const b = fileBase(), files = [
    { name: `${b}/fusion_script/fusion_script.py`, data: Core.fusionScript(model, ownersMap()) },
    { name: `${b}/fusion_script/fusion_script.manifest`, data: Core.manifest(model.name) },
    { name: `${b}/${b}.stl`, data: Core.stlTris(bodies, model.name) },
    { name: `${b}/${b}.obj`, data: Core.objTris(bodies, model.name) },
    { name: `${b}/${b}.partsmith.json`, data: projectJSON() },
    { name: `${b}/README.txt`, data: readme() },
  ];
  for (const f of model.features) if (f.type === 'mesh' && !f.hidden) files.push({ name: `${b}/fusion_script/meshes/${f.id}.stl`, data: Core.stlTris([Core.meshData(Core.featurePolys(f), f.name)], f.name) });
  for (const f of printFiles()) files.push({ ...f, name: `${b}/${f.name}` });
  save(b + '_fusion360.zip', Core.zip(files));
};
$('cpScript').onclick = async () => { try { await navigator.clipboard.writeText(Core.fusionScript(model, ownersMap())); toast('Fusion script copied'); } catch (e) { toast('Copy was blocked here'); } };
const projectJSON = () => JSON.stringify({ ...model, meshes: Core.exportMeshes(model) });
async function saveProject() { const ok = await save(fileBase() + '.partsmith.json', projectJSON()); if (ok) { cur.saved = true; cur.dirty = false; persist(); renderTabs(); } }
$('saveJson').onclick = saveProject;
$('cloudSaveBtn').onclick = () => cloudSave(); $('cloudOpenBtn').onclick = () => cloudOpen();
$('openJson').onclick = () => $('jsonIn').click();
async function openProject(f) {
  try { const raw = JSON.parse(await f.text()); Core.importMeshes(raw.meshes); const m = Core.sanitizeModel(raw); newProject(m); cur.saved = true; cur.dirty = false; renderTabs(); toast('Opened ' + m.name + ' in a new tab'); }
  catch (err) { toast('That file is not a Partsmith project'); }
}
$('jsonIn').onchange = e => { const f = e.target.files[0]; if (f) openProject(f); e.target.value = ''; };


/* ---------- account storage outside Claude: a sync folder (desktop app, or Chrome/Edge folder access) ---------- */
// Same small API as Claude's db (collection().doc().get/set/delete, where().get()), stored as one JSON file per document.
// Point the folder at OneDrive, Google Drive, Dropbox or iCloud Drive and projects follow you to every computer.
let acctKind = 'claude'; // 'claude' | 'folder'
const ACCT = () => acctKind === 'folder' ? 'sync folder' : 'account';
function folderDb(io) {
  const fname = id => String(id).replace(/[^\w.-]/g, '_') + '.json';
  const docRef = id => ({
    async get() { const t = await io.read(fname(id)); let v = null; try { v = t ? JSON.parse(t) : null; } catch (e) {} return { exists: !!v, id, data: () => v }; },
    async set(v) { await io.write(fname(id), JSON.stringify(v)); },
    async delete() { await io.remove(fname(id)); },
  });
  return { collection: () => ({
    doc: docRef,
    where: (k, op, val) => ({ async get() {
      const names = (await io.list()).filter(n => n.endsWith('.json') && !n.startsWith('mesh-'));
      const docs = [];
      for (const n of names) { const d = await docRef(n.slice(0, -5)).get(); if (d.exists && d.data()[k] === val) docs.push(d); }
      return { docs };
    } }),
  }) };
}
// Chrome / Edge: File System Access API, folder handle remembered in IndexedDB
const fsHandleStore = { async get() { try { return (await idb.all())['__syncDir'] || null; } catch (e) { return null; } }, async set(h) { try { await idb.put('__syncDir', h); } catch (e) {} } };
async function browserFolderIO(pick) {
  if (!window.showDirectoryPicker) return null;
  let h = await fsHandleStore.get();
  if (!h && pick) { h = await window.showDirectoryPicker({ id: 'partsmith', mode: 'readwrite' }); await fsHandleStore.set(h); }
  if (!h) return null;
  let perm = await h.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && pick) perm = await h.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') return null;
  return { name: h.name,
    async read(n) { try { return await (await (await h.getFileHandle(n)).getFile()).text(); } catch (e) { return null; } },
    async write(n, t) { const w = await (await h.getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close(); },
    async remove(n) { try { await h.removeEntry(n); } catch (e) {} },
    async list() { const out = []; for await (const [n, e] of h.entries()) if (e.kind === 'file') out.push(n); return out; } };
}
async function folderAccount(pick) {
  const desk = window.partsmithDesktop && window.partsmithDesktop.store;
  if (desk) { const dir = pick ? await desk.chooseDir() : await desk.dir(); if (!dir) return null; return { io: desk, where: dir }; }
  try { const io = await browserFolderIO(pick); return io ? { io, where: io.name } : null; } catch (e) { return null; }
}
async function chooseSyncFolder() {
  const r = await folderAccount(true); if (!r) { if (!window.partsmithDesktop && !window.showDirectoryPicker) toast('This browser cannot save to a folder. Use Chrome or Edge, or the Partsmith desktop app.'); return false; }
  db = folderDb(r.io); uid = 'local'; acctKind = 'folder'; acctWhere = r.where; toast('Projects now save to ' + r.where); uploadedMeshes.clear(); return true;
}
let acctWhere = '';
/* ---------- Claude account storage (private per user) ---------- */
let db = null, uid = null;
const uploadedMeshes = new Set();
const cloudCol = () => db.collection('data/users/' + uid);
function cloudStatus(t) { $('cloud').textContent = t; $('cloud').hidden = !t; }
$('cloud').onclick = () => { if (/retry|Unsaved/.test($('cloud').textContent)) cloudSave(); };
let cloudWhy = 'Connecting to your Claude account…', cloudTry = null;
async function cloudInit() {
  if (db) return true;
  if (cloudTry) return cloudTry;
  cloudTry = (async () => {
    try {
      const d = await window.claude?.use?.('db'), u = await window.claude?.use?.('user'), id = u && await u.id();
      if (!window.claude || !d) {
        const r = await folderAccount(false);
        if (r) { db = folderDb(r.io); uid = 'local'; acctKind = 'folder'; acctWhere = r.where; cloudStatus(cur.cloudId ? 'Saved to sync folder' : ''); return true; }
        if (window.partsmithDesktop || window.showDirectoryPicker) { cloudWhy = 'Pick a sync folder first (File › Choose sync folder…). Choose a OneDrive, Google Drive or Dropbox folder to get your projects on every computer.'; if (!window.claude) return false; }
      }
      if (!window.claude) cloudWhy = 'Account saving works when Partsmith is opened in Claude, in the desktop app, or in Chrome/Edge with a sync folder.';
      else if (!d) cloudWhy = 'Account storage is not available in this view. Open Partsmith from claude.ai while signed in.';
      else if (!id) cloudWhy = 'Sign in to Claude to save projects to your account.';
      else { db = d; uid = id; cloudStatus(cur.cloudId ? 'Saved to ' + ACCT() : ''); return true; }
    } catch (e) { cloudWhy = 'Could not reach your Claude account: ' + ((e && e.message) || e); }
    return false;
  })();
  const ok = await cloudTry; cloudTry = null; return ok;
}
async function needCloud() { if (db || await cloudInit()) return true; if (!window.claude && (window.partsmithDesktop || window.showDirectoryPicker)) return chooseSyncFolder(); toast(cloudWhy); return false; }
const CH = 180000;
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej({ code: 'timeout', message: what + ' timed out' }), ms))]);
async function dbCall(fn, what) { // 20 s limit, one retry on a transient failure
  try { return await withTimeout(fn(), 20000, what); }
  catch (e) { if (e && (e.code === 'unavailable' || e.code === 'timeout' || e.code === 'resource_exhausted')) { await new Promise(r => setTimeout(r, 800 + Math.random() * 1200)); return await withTimeout(fn(), 20000, what); } throw e; }
}
async function uploadMesh(ref) {
  if (uploadedMeshes.has(ref) || !Core.meshes.has(ref)) return;
  const s = Core.exportMeshes({ features: [{ type: 'mesh', p: { ref } }] })[ref], n = Math.ceil(s.length / CH);
  for (let i = 0; i < n; i++) { cloudStatus(`Uploading mesh ${i + 1}/${n}…`); await dbCall(() => cloudCol().doc(`mesh-${ref}-${i}`).set({ ref, i, n, d: s.slice(i * CH, (i + 1) * CH) }), 'Mesh upload'); }
  uploadedMeshes.add(ref);
}
async function downloadMesh(ref) {
  if (Core.meshes.has(ref)) return;
  const first = await dbCall(() => cloudCol().doc(`mesh-${ref}-0`).get(), 'Mesh download'); if (!first.exists) return;
  const n = first.data().n; let s = first.data().d;
  for (let i = 1; i < n; i++) { const d = await dbCall(() => cloudCol().doc(`mesh-${ref}-${i}`).get(), 'Mesh download'); if (d.exists) s += d.data().d; }
  Core.importMeshes({ [ref]: s }); uploadedMeshes.add(ref);
}
let saving = null;
async function cloudSave(tab = cur, quiet) {
  if (!db) { if (quiet || !(await needCloud())) return false; }
  if (saving) { tab.again = true; return saving; }
  saving = (async () => {
    try {
      if (tab === cur) tab.model = model;
      if (!tab.cloudId) tab.cloudId = 'proj-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      cloudStatus('Saving…');
      const refs = tab.model.features.filter(f => f.type === 'mesh').map(f => f.p.ref);
      for (const r of refs) await uploadMesh(r);
      const body = JSON.stringify(tab.model);
      if (acctKind !== 'folder' && body.length > 240000) throw { message: 'Project is too large for one account save; use Save project file' };
      await dbCall(() => cloudCol().doc(tab.cloudId).set({ kind: 'project', name: tab.model.name, model: body, meshes: refs, features: tab.model.features.length, updatedAt: Date.now() }), 'Save');
      tab.saved = true; tab.dirty = false; persist(); renderTabs();
      cloudStatus('Saved to ' + ACCT()); if (!quiet) toast('Saved “' + tab.model.name + '” to ' + (acctKind === 'folder' ? acctWhere : 'your Claude account'));
      return true;
    } catch (e) {
      cloudStatus('Not saved, tap to retry'); tab.dirty = true; renderTabs(); toast(e && e.code === 'quota_exceeded' ? 'Account storage is full, delete old projects' : 'Could not save: ' + ((e && e.message) || e)); return false;
    } finally { saving = null; if (tab.again) { tab.again = false; cloudSave(tab, true); } }
  })();
  return saving;
}
let autoT = 0;
function autoSave() { if (!db || !cur.cloudId) return; cloudStatus('Unsaved changes'); clearTimeout(autoT); autoT = setTimeout(() => cloudSave(cur, true), 2500); }
async function cloudOpen() {
  const dlg = $('dlg'), list = $('dlgList'); dlg.hidden = false; $('mergeOpts').hidden = true;
  $('dlgT').textContent = 'Your projects'; $('dlgNote').textContent = ''; list.innerHTML = '<p class="note">Connecting to your Claude account…</p>';
  if (!db && !(await cloudInit()) && !(!window.claude && (window.partsmithDesktop || window.showDirectoryPicker) && await chooseSyncFolder())) { list.innerHTML = ''; const p = document.createElement('p'); p.className = 'note'; p.textContent = cloudWhy; list.appendChild(p); list.insertAdjacentHTML('beforeend', '<button id="dlgRetry">Try again</button> <button id="dlgFile">Open a project file instead</button>'); return; } $('dlgT').textContent = 'Your projects in Claude'; $('dlgNote').textContent = 'Private to you, available on any device where you open Partsmith.'; $('mergeOpts').hidden = true; list.innerHTML = '<p class="note">Loading your projects…</p>';
  const timer = setTimeout(() => { list.innerHTML = '<p class="note">Still loading your projects… slow connection. This keeps trying for up to 40 seconds.</p>'; }, 10000);
  try {
    const snap = await dbCall(() => cloudCol().where('kind', '==', 'project').get(), 'Loading projects'); clearTimeout(timer); $('dlgT').textContent = acctKind === 'folder' ? 'Projects in ' + acctWhere : 'Your projects in Claude';
    const docs = snap.docs.slice().sort((x, y) => (y.data().updatedAt || 0) - (x.data().updatedAt || 0));
    if (!docs.length) { list.innerHTML = '<p class="note">No projects saved to your account yet. Use File › Save to Claude account.</p>'; return; }
    list.innerHTML = docs.map(d => { const v = d.data(); return `<div class="part"><span class="nm">${esc(v.name || 'Untitled')}</span><small>${esc(v.features || 0)} features · ${esc(new Date(v.updatedAt || 0).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</small><button data-open="${esc(d.id)}">Open</button><button class="ib" data-delp="${esc(d.id)}" aria-label="Delete" title="Delete">${LI('trash')}</button></div>`; }).join('');
  } catch (e) { clearTimeout(timer); list.innerHTML = '<p class="note">Could not load projects right now.</p><button id="dlgRetry">Try again</button>'; }
}
$('dlg').addEventListener('click', async e => {
  if (e.target === $('dlg') || e.target.id === 'dlgClose') { $('dlg').hidden = true; return; }
  if (e.target.id === 'dlgRetry') return cloudOpen();
  if (e.target.id === 'dlgFile') { $('dlg').hidden = true; return $('jsonIn').click(); }
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-delp]');
  if (o) {
    const id = o.dataset.open, open = tabs_.find(t => t.cloudId === id);
    if (open) { $('dlg').hidden = true; return switchTo(open.id); }
    o.textContent = 'Opening…';
    try {
      const s = await dbCall(() => cloudCol().doc(id).get(), 'Opening'); if (!s.exists) throw 0;
      const v = s.data(); for (const r of v.meshes || []) await downloadMesh(r);
      const t = newProject(JSON.parse(v.model)); t.cloudId = id; t.saved = true; t.dirty = false; persist(); renderTabs(); cloudStatus('Saved to ' + ACCT());
      $('dlg').hidden = true; toast('Opened ' + v.name);
    } catch (err) { o.textContent = 'Retry'; toast((err && err.message) || 'Could not open, check your connection'); }
  }
  if (d) {
    if (d.dataset.armed !== '1') { d.dataset.armed = '1'; d.textContent = 'Delete?'; return; }
    try {
      const s = await cloudCol().doc(d.dataset.delp).get(); const refs = s.exists ? s.data().meshes || [] : [];
      await cloudCol().doc(d.dataset.delp).delete();
      const others = (await cloudCol().where('kind', '==', 'project').get()).docs.flatMap(x => x.data().meshes || []);
      for (const r of refs) if (!others.includes(r)) { const f = await cloudCol().doc(`mesh-${r}-0`).get(); const n = f.exists ? f.data().n : 0; for (let i = 0; i < n; i++) await cloudCol().doc(`mesh-${r}-${i}`).delete(); uploadedMeshes.delete(r); }
      tabs_.forEach(t => { if (t.cloudId === d.dataset.delp) t.cloudId = null; }); persist();
      cloudOpen();
    } catch (err) { toast('Could not delete'); }
  }
});


/* ---------- split parts: plane split, own project, per-part files ---------- */
const bodyById = id => bodies.find(b => b.id === id);
function partProject(id, m = model, bs = bodies) {
  const b = bs.find(x => x.id === id); if (!b) return null;
  const feats = m.features, s = feats.findIndex(f => f.id === id);
  let keep;
  if (s < 0 || feats.some(f => f.type === 'split' && !f.hidden)) keep = feats.slice(); // splits involved: keep the full history, show only this part
  else {
    const own = {}; for (const x of bs) for (const fid of x.feats || []) own[fid] = x.id;
    let e = s + 1; while (e < feats.length && !(feats[e].op === 'new' || feats[e].type === 'split')) e++;
    const mn = b.stats.min.map(v => v - 0.5), mx = b.stats.max.map(v => v + 0.5);
    const touches = f => { for (const p of Core.featurePolys(f)) for (const v of p.v) if (v.p.every((x, q) => x >= mn[q] && x <= mx[q])) return true; return false; };
    const mine = (f, k) => f.op !== 'cut' && (Object.keys(own).length ? own[f.id] === id : k >= s && k < e);
    keep = feats.filter((f, k) => mine(f, k) || (k > s && f.op === 'cut' && (f.into ? f.into === id : touches(f))));
    if (keep[0]) keep[0] = { ...keep[0], op: 'add' };
  }
  const ids = new Set(keep.map(f => f.id));
  const sub = { name: (m.name + ' – ' + b.name).slice(0, 60), features: JSON.parse(JSON.stringify(keep)), pins: (m.pins || []).filter(p => !p.feat || ids.has(p.feat)), rulers: [] };
  if (keep.length === feats.length && bs.length > 1) sub.only = id;
  return Core.sanitizeModel(sub);
}
async function partFiles(id) {
  await ensureLayout();
  const b = bodyById(id), L = layout.find(x => x.id === id), sub = partProject(id); if (!b || !sub) return null;
  const base = Core.slug(b.name).replace(/^p_/, '') || 'part';
  return { base, files: [
    { name: `${base}/${base}_print.stl`, data: Core.stlTris([L || b], b.name) },
    { name: `${base}/${base}_assembled.stl`, data: Core.stlTris([b], b.name) },
    { name: `${base}/${base}.obj`, data: Core.objTris([b], b.name) },
    { name: `${base}/${base}.partsmith.json`, data: JSON.stringify({ ...sub, meshes: Core.exportMeshes(sub) }) },
    { name: `${base}/fusion_script/fusion_script.py`, data: Core.fusionScript(sub) },
    { name: `${base}/fusion_script/fusion_script.manifest`, data: Core.manifest(sub.name) },
    { name: `${base}/README.txt`, data: `${b.name}, one part of ${model.name}\n${base}_print.stl is laid flat for printing; ${base}_assembled.stl keeps its position in the assembly.\nFusion: run the fusion_script folder from Utilities > Add-Ins > Scripts and Add-Ins.\n` },
  ] };
}
$('partsList').addEventListener('change', e => { const id = e.target.dataset.psel; if (id !== undefined) togglePart(id); });
$('partsList').addEventListener('click', async e => {
  if (e.target.id === 'selAll') return setPrintSel(null);
  if (e.target.id === 'selNone') return setPrintSel(new Set());
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.psplit !== undefined) {
    const f = document.querySelector(`[data-form="${CSS.escape(t.dataset.psplit)}"]`); f.hidden = !f.hidden;
    const b = bodyById(t.dataset.psplit), ax = +f.querySelector('[data-ax]').value; if (b) f.querySelector('[data-at]').value = mm((b.stats.min[ax] + b.stats.max[ax]) / 2).replace(/,/g, '');
    f.querySelector('[data-ax]').onchange = ev => { const q = +ev.target.value; f.querySelector('[data-at]').value = b ? String(Math.round((b.stats.min[q] + b.stats.max[q]) / 2 * 10) / 10) : 0; };
  }
  if (t.dataset.dosplit !== undefined) {
    const id = t.dataset.dosplit, f = t.closest('.psplit'), b = bodyById(id), ax = +f.querySelector('[data-ax]').value, at = parseFloat(f.querySelector('[data-at]').value);
    if (!b || !isFinite(at)) return toast('Enter where to cut');
    if (at <= b.stats.min[ax] || at >= b.stats.max[ax]) return toast(`Pick a position between ${mm(b.stats.min[ax])} and ${mm(b.stats.max[ax])} mm`);
    const nid = newId();
    commit(() => model.features.push({ id: nid, name: b.name + ' (' + ['right', 'back', 'top'][ax] + ')', type: 'split', op: 'split', p: { a: ax, at, target: id } }));
    toast(`Split ${b.name} at ${['X', 'Y', 'Z'][ax]} = ${mm(at)} mm, now two parts`);
  }
  if (t.dataset.pproj !== undefined) { const sub = partProject(t.dataset.pproj); if (sub) { const keepTab = cur; newProject(sub); toast(`Opened “${sub.name}” in a new tab`); } }
  if (t.dataset.pfiles !== undefined) { const r = await partFiles(t.dataset.pfiles); if (r) save(r.base + '.zip', Core.zip(r.files)); }
  if (t.id === 'allProj') { const ids = bodies.map(b => b.id), src = cur; for (const id of ids) { switchTo(src.id); await settled(); const sub = partProject(id); if (sub) newProject(sub); } toast(`${ids.length} parts opened as separate projects`); }
  if (t.id === 'allFiles') { await ensureLayout(); const all = []; for (const b of bodies.filter(b => !printSel || printSel.has(b.id))) { const r = await partFiles(b.id); if (r) all.push(...r.files); } save(fileBase() + '_parts.zip', Core.zip(all)); }
});




/* ---------- Blender / Fusion style workspace tools ---------- */
let shading = 'solid', showEdges = true;
function setShading(s) { shading = s; document.querySelectorAll('[data-shade]').forEach(b => b.classList.toggle('on', b.dataset.shade === s)); draw(); }
document.querySelectorAll('[data-shade]').forEach(b => b.onclick = () => setShading(b.dataset.shade));
function frameSelected() {
  const ids = selIds(); if (!ids.length || !hasGL) return fit();
  const box = new THREE.Box3();
  for (const id of ids) { const f = model.features.find(x => x.id === id); if (f) for (const p of Core.featurePolys(f)) for (const v of p.v) box.expandByPoint(new THREE.Vector3(...v.p)); }
  fit(null, box.isEmpty() ? null : box);
}
const VIEWS = { front: [0, -1, 0.0001], back: [0, 1, 0.0001], right: [1, 0, 0.0001], left: [-1, 0, 0.0001], top: [0.0001, -0.0001, 1], bottom: [0.0001, 0.0001, -1], iso: [1, -1.2, 0.9] };
const lookAt = n => hasGL && fit(new THREE.Vector3(...VIEWS[n]));

// view cube (top-right of the viewport): faces follow the camera; click a face to look at it
const CUBE = [['TOP', [0, 0, 1], [1, 0, 0], 'top'], ['BOTTOM', [0, 0, -1], [1, 0, 0], 'bottom'], ['FRONT', [0, -1, 0], [1, 0, 0], 'front'], ['BACK', [0, 1, 0], [-1, 0, 0], 'back'], ['RIGHT', [1, 0, 0], [0, 1, 0], 'right'], ['LEFT', [-1, 0, 0], [0, -1, 0], 'left']];
const cubeEl = $('vcube'), cubeFaces = CUBE.map(([t, n, u, v]) => { const d = document.createElement('button'); d.className = 'cf'; d.textContent = t; d.onclick = () => lookAt(v); d.setAttribute('aria-label', t.toLowerCase() + ' view'); cubeEl.appendChild(d); return { n, u }; });
let cubeKey = '';
function updateCube() {
  if (!hasGL || !camera.matrixWorldInverse) return;
  const e = camera.matrixWorldInverse.elements, key = e.slice(0, 11).map(x => x.toFixed(3)).join();
  if (key === cubeKey) return; cubeKey = key;
  const R = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]], h = 26, W = 38; // world -> view rotation
  const toCss = w => [R[0][0] * w[0] + R[0][1] * w[1] + R[0][2] * w[2], -(R[1][0] * w[0] + R[1][1] * w[1] + R[1][2] * w[2]), R[2][0] * w[0] + R[2][1] * w[1] + R[2][2] * w[2]];
  cubeFaces.forEach((f, i) => {
    const n = f.n, u = f.u, v = [u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]];
    const U = toCss(u), V = toCss(v), N = toCss(n), C = toCss(n.map(x => x * h)).map((x, k) => x - h * U[k] - h * V[k]);
    cubeEl.children[i].style.transform = `matrix3d(${U[0]},${U[1]},${U[2]},0,${V[0]},${V[1]},${V[2]},0,${N[0]},${N[1]},${N[2]},0,${C[0] + W},${C[1] + W},${C[2]},1)`;
  });
}
$('vhome').onclick = () => lookAt('iso');

// section analysis: a clipping plane on one axis, driven by a slider
let section = null;
function setSection(on) {
  if (!hasGL) return;
  section = on ? (section || { axis: 2, at: 0, flip: false }) : null;
  $('optSection').hidden = !section; $('vSection').classList.toggle('on', !!section); $('optbar').classList.toggle('sec', !!section);
  if (section) { const s = Core.statsTris(bodies); $('secAt').min = Math.floor(s.min[section.axis] - 1); $('secAt').max = Math.ceil(s.max[section.axis] + 1); if (!on.keep) $('secAt').value = section.at = Math.round((s.min[section.axis] + s.max[section.axis]) / 2); rangeFill($('secAt')); }
  applySection(); syncToolbar();
}
function applySection() {
  if (!hasGL) return;
  if (!section) { renderer.clippingPlanes = []; return; }
  const n = [0, 0, 0]; n[section.axis] = section.flip ? 1 : -1;
  renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(...n), section.flip ? -section.at : section.at)];
  $('secVal').textContent = mm(section.at) + ' mm';
}
$('vSection').onclick = () => setSection(!section);
$('secAxis').onchange = e => { section.axis = +e.target.value; setSection({ keep: false }); };
const rangeFill = el => el.style.setProperty('--fill', ((el.value - el.min) / ((el.max - el.min) || 1) * 100) + '%');
const zoomSpeed = () => +($('zoomSpd') && $('zoomSpd').value) || 4;
try { const z = localStorage.getItem('partsmith.zoomSpeed'); if (z) $('zoomSpd').value = z; } catch (e) {}
$('zoomSpdV').textContent = $('zoomSpd').value; rangeFill($('zoomSpd'));
$('zoomSpd').oninput = e => { $('zoomSpdV').textContent = e.target.value; rangeFill(e.target); try { localStorage.setItem('partsmith.zoomSpeed', e.target.value); } catch (er) {} };
$('secAt').oninput = e => { section.at = +e.target.value; rangeFill(e.target); applySection(); };
$('secFlip').onclick = () => { section.flip = !section.flip; applySection(); };
$('secOff').onclick = () => setSection(false);

// timeline (bottom): every feature in build order; drag the marker to roll back history
function renderTimeline() {
  const rb = model.rollback !== undefined ? model.rollback : model.features.length;
  $('tl').innerHTML = model.features.map((f, i) => `<button class="tlf ${f.type === 'split' ? 'split' : f.op}${i >= rb ? ' sup' : ''}${selIds().includes(f.id) ? ' sel' : ''}${f.hidden ? ' hid' : ''}" data-tl="${esc(f.id)}" title="${esc(f.name)} · ${esc(T[f.type].label)}${f.op === 'cut' ? ' (cut)' : ''}"><svg width="18" height="18" viewBox="0 0 24 24"><use href="#i-${f.type}"/></svg></button>${i === rb - 1 ? '<span class="tlm" id="tlm" title="Drag to roll back"></span>' : ''}`).join('') + (rb === 0 ? '' : '');
  if (rb === 0) $('tl').insertAdjacentHTML('afterbegin', '<span class="tlm" id="tlm" title="Drag to roll back"></span>');
  $('tlState').textContent = model.rollback !== undefined ? `Rolled back: ${model.features.length - rb} later feature${model.features.length - rb === 1 ? '' : 's'} suppressed` : '';
  $('tlEnd').hidden = model.rollback === undefined;
}
$('tl').addEventListener('click', e => { const b = e.target.closest('[data-tl]'); if (b) select(b.dataset.tl, false, e.shiftKey); });
$('tl').addEventListener('dblclick', e => { const b = e.target.closest('[data-tl]'); if (b) { select(b.dataset.tl); showTab('browserPane'); } });
$('tlEnd').onclick = () => setRollback(undefined);
const rbNow = () => model.rollback !== undefined ? model.rollback : model.features.length;
$('tlFirst').onclick = () => setRollback(0); $('tlPrev').onclick = () => setRollback(Math.max(0, rbNow() - 1)); $('tlNext').onclick = () => setRollback(rbNow() + 1); $('tlLast').onclick = () => setRollback(undefined);
function setRollback(n) { if (n !== undefined && n >= model.features.length) n = undefined; if (n === model.rollback) return; commit(() => { if (n === undefined) delete model.rollback; else model.rollback = n; }); }
{ // drag the marker
  let dragging = false;
  $('tl').addEventListener('pointerdown', e => { if (e.target.id === 'tlm') { dragging = true; e.target.setPointerCapture(e.pointerId); e.preventDefault(); } });
  $('tl').addEventListener('pointerup', e => {
    if (!dragging) return; dragging = false;
    const chips = [...$('tl').querySelectorAll('.tlf')]; let n = 0;
    chips.forEach((c, i) => { const r = c.getBoundingClientRect(); if (e.clientX > r.left + r.width / 2) n = i + 1; });
    setRollback(n);
  });
}

// Blender-style grab: G moves the selection with the mouse, X/Y/Z lock an axis, click or Enter confirms, Esc or right-click cancels
let grab = null, lastMouse = [0, 0];
cv.addEventListener('pointermove', e => { lastMouse = [e.clientX, e.clientY]; if (grab) grabMove(e.clientX, e.clientY); });
function groundHit(x, y, z) {
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1), camera);
  const p = new THREE.Vector3(); return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p) ? p : null;
}
function startGrab() {
  setTimeout(renderTaskbar, 0);
  const ids = selIds(); if (!ids.length || !hasGL) return toast('Select features to move');
  const feats = model.features.filter(f => ids.includes(f.id)), z = feats[0].pos[2];
  grab = { before: snap(), ids, start: feats.map(f => f.pos.slice()), z, from: groundHit(lastMouse[0], lastMouse[1], z), y0: lastMouse[1], axis: null, dist: camera.position.distanceTo(controls.target) };
  controls.enabled = false; $('modeHint').hidden = false; $('optbar').classList.add('active'); grabHint();
}
function grabHint() { $('modeHint').textContent = `Moving ${grab.ids.length} · ${grab.axis ? grab.axis.toUpperCase() + ' only' : 'free'} · X/Y/Z lock axis · click or Enter to place · Esc cancels`; }
function grabMove(x, y) {
  let d = [0, 0, 0];
  if (grab.axis === 'z') d = [0, 0, (grab.y0 - y) * grab.dist / cv.clientHeight];
  else { const p = groundHit(x, y, grab.z); if (!p || !grab.from) return; d = [p.x - grab.from.x, p.y - grab.from.y, 0]; if (grab.axis === 'x') d[1] = 0; if (grab.axis === 'y') d[0] = 0; }
  const fs = model.features.filter(f => grab.ids.includes(f.id));
  fs.forEach((f, i) => { for (let k = 0; k < 3; k++) f.pos[k] = Math.round((grab.start[i][k] + d[k]) * 100) / 100; });
  drawGhost(); schedule();
  $('modeHint').textContent = `Moving ${grab.ids.length} · Δ ${d.map(v => mm(v)).join(', ')} mm · X/Y/Z lock axis · click/Enter place · Esc cancel`;
}
function endGrab(ok) {
  if (!grab) return; const g = grab; grab = null; controls.enabled = true; setTimeout(renderTaskbar, 0);
  if (ok) { hist.push(g.before); fut = []; model = Core.sanitizeModel(model); changed(); }
  else { model = JSON.parse(g.before); changed(); cur.dirty = true; }
  if (!mode) { $('modeHint').hidden = true; $('optbar').classList.toggle('active', xray.size > 0); }
}
cv.addEventListener('pointerdown', e => { if (grab) { e.stopImmediatePropagation(); endGrab(e.button === 0); } }, true);
cv.addEventListener('contextmenu', e => { if (grab) { e.preventDefault(); e.stopImmediatePropagation(); endGrab(false); } }, true);

// Shift+A add menu at the cursor
function addMenu(x, y) {
  openCtx(x, y, [{ head: 'Add' }, ...Object.keys(T).filter(k => !['mesh', 'split'].includes(k)).map(k => ({ l: T[k].label, fn: () => document.querySelector(`[data-add="${k}"]`).click() })),
    { l: 'Hole', fn: () => document.querySelector('[data-add="hole"]').click() }, { l: 'New part', fn: () => document.querySelector('[data-add="part"]').click() }, '-', { l: 'Import STL / OBJ…', fn: () => $('meshIn').click() }]);
}
addEventListener('keydown', e => {
  if ((e.target.matches('input,textarea,select') || e.target.closest('.uisel-pop,.ctxm,.radial'))) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (grab) {
    if (['x', 'y', 'z'].includes(k)) { grab.axis = grab.axis === k ? null : k; grabHint(); grabMove(...lastMouse); }
    else if (e.key === 'Enter') endGrab(true); else if (e.key === 'Escape') endGrab(false);
    e.preventDefault(); e.stopImmediatePropagation(); return;
  }
  const go = fn => { e.preventDefault(); e.stopImmediatePropagation(); fn(); };
  if (e.shiftKey && k === 's' && !mod) return go(startSketch);
  if (e.shiftKey && k === 'a' && !mod) return go(() => addMenu(lastMouse[0] || innerWidth / 2, lastMouse[1] || innerHeight / 2));
  if (k === 'g' && !mod) return go(startGrab);
  if (k === 'z' && !mod) return go(() => setShading({ solid: 'wire', wire: 'xray', xray: 'solid' }[shading]));
  if (e.key === 'Home') return go(() => fit());
  if (e.key === '.' && !mod) return go(frameSelected);
  if (k === 's' && e.altKey) return go(() => setSection(!section));
  const views = { '1': mod ? 'back' : 'front', '3': mod ? 'left' : 'right', '7': mod ? 'bottom' : 'top', '0': 'iso', '5': 'iso' };
  if (views[e.key] && (!e.shiftKey)) return go(() => lookAt(views[e.key]));
}, true);

// Fusion-style ribbon menus
const RIBBON = {
  Create: () => [...Object.keys(T).filter(k => !['mesh', 'split'].includes(k)).map(k => ({ l: T[k].label, fn: () => document.querySelector(`[data-add="${k}"]`).click() })), { l: 'Hole', fn: () => document.querySelector('[data-add="hole"]').click() }, { l: 'New part', fn: () => document.querySelector('[data-add="part"]').click() }, '-', { l: 'Import STL / OBJ…', fn: () => $('meshIn').click() }],
  Modify: () => [{ l: 'Move (grab)', k: 'G', fn: startGrab }, { l: 'Duplicate', k: 'Ctrl+D', fn: dupSel }, { l: 'Mirror across X', fn: () => featAct('mirror') }, { l: 'Hide / show', k: 'H', fn: hideSel }, '-', { l: 'Make Add (join)', fn: () => opSel('add') }, { l: 'Make Cut', fn: () => opSel('cut') }, { l: 'Make separate part', fn: () => opSel('new') }, '-', { l: 'Split a part…', fn: () => showTab('expPane') }, { l: 'Delete', k: 'Del', fn: deleteSel }],
  Inspect: () => [{ l: 'Measure', k: 'M', fn: () => setMode('ruler') }, { l: 'Pin a note', k: 'N', fn: () => setMode('pin') }, { l: section ? 'Section analysis: off' : 'Section analysis', k: 'Alt+S', fn: () => setSection(!section) }, { l: 'See-through', k: 'X', fn: () => setMode('xray') }, '-', { l: 'Solid', fn: () => setShading('solid') }, { l: 'Wireframe', fn: () => setShading('wire') }, { l: 'X-ray', fn: () => setShading('xray') }],
  Print: () => [{ l: 'Choose parts', k: 'C', fn: () => setMode('choose') }, { l: printMode ? 'Back to model' : 'Print layout', k: 'P', fn: () => $('vPrint').click() }, '-', { l: 'Download print kit', fn: () => run('print') }, { l: 'Download Fusion 360 package', fn: () => run('fusion') }],
};
// (old ribbon dropdowns replaced by the Fusion-style toolbar)


/* ---------- Fusion-style toolbar, browser, navigation bar, marking menu ---------- */
const addShape = k => { const b = document.querySelector(`[data-add="${k}"]`); b && b.click(); };
const CMDS = {
  part: ['New part', 'i-part', () => addShape('part')], box: ['Box', 'i-box', () => addShape('box')], cylinder: ['Cylinder', 'i-cylinder', () => addShape('cylinder')], sphere: ['Sphere', 'i-sphere', () => addShape('sphere')],
  cone: ['Cone', 'i-cone', () => addShape('cone')], torus: ['Torus', 'i-torus', () => addShape('torus')], prism: ['Prism (custom outline)', 'i-prism', () => addShape('prism')], hole: ['Hole', 'i-hole', () => addShape('hole')],
  import: ['Import STL / OBJ', 'i-import', () => $('meshIn').click(), ''], merge: ['Import parts from a project…', 'i-proj', () => mergeOpen()],
  move: ['Move / rotate part', 'i-move', () => setMode('xform'), 'T', 'xform'], grab: ['Grab selection', 'i-move', () => startGrab(), 'G'], split: ['Split a part', 'i-split', () => splitSelected()], mirror: ['Mirror across X', 'i-mirror', () => featAct('mirror')], delete: ['Delete', 'i-delete', () => deleteSel(), 'Del'],
  dup: ['Duplicate', 'i-dup', () => dupSel(), 'Ctrl+D'], hide: ['Hide / show', 'i-xray', () => hideSel(), 'H'],
  measure: ['Measure', 'i-measure', () => setMode('ruler'), 'M', 'ruler'], pin: ['Pin a note', 'i-pin', () => setMode('pin'), 'N', 'pin'], section: ['Section analysis', 'i-section', () => setSection(!section), 'Alt+S', 'section'], xray: ['See-through', 'i-xray', () => setMode('xray'), 'X', 'xray'],
  sketch: ['Create sketch', 'i-sketch', () => startSketch(), 'Shift+S', 'sketch'], boxsel: ['Box select', 'i-boxsel', () => setMode('box'), 'B', 'box'], invert: ['Invert selection', 'i-select', () => invertSel()], select: ['Select', 'i-select', () => { if (mode) setMode(mode); }, 'V', 'select'], choose: ['Choose parts to print', 'i-choose', () => setMode('choose'), 'C', 'choose'], selAll: ['Select all', 'i-select', () => selectMany(model.features.map(f => f.id)), 'Ctrl+A'],
  shade: ['Shaded', 'i-box', () => setShading('solid')], wire: ['Wireframe', 'i-mesh', () => setShading('wire')], xr: ['X-ray', 'i-xray', () => setShading('xray')],
  home: ['Home view', 'i-look', () => lookAt('iso'), '0'], top: ['Top view', 'i-camera', () => lookAt('top'), '7'], front: ['Front view', 'i-camera', () => lookAt('front'), '1'], right: ['Right view', 'i-camera', () => lookAt('right'), '3'], fit: ['Fit', 'i-fit', () => fit(), 'Home'],
  layout: ['Print layout', 'i-print', () => $('vPrint').click(), 'P', 'layout'], drawing: ['Create drawing', 'i-drawing', () => openDrawing(), ''], kit: ['Download print kit', 'i-export', () => run('print')], fusion: ['Download Fusion 360 package', 'i-export', () => run('fusion')], copyPy: ['Copy Fusion script', 'i-copyscript', () => run('copyPy')],
  repair: ['Repair mesh', 'i-mesh', () => repairSelected()], own: ['Part as its own project', 'i-proj', () => ownSelected()], ask: ['Ask the assistant', 'i-assist', () => showTab('chatPane')], attach: ['Attach a CAD file', 'i-attach', () => $('imgIn').click()],
  save: ['Save to account', 'i-save', () => cloudSave(), 'Ctrl+S'], open: ['Open from account', 'i-grid9', () => cloudOpen()],
};
const TABS = {
  SOLID: [['CREATE', ['sketch', 'part', 'box', 'cylinder', 'sphere', 'hole'], ['cone', 'torus', 'prism', 'import', 'merge']], ['MODIFY', ['move', 'split', 'mirror', 'delete'], ['grab', 'dup', 'hide', 'repair']], ['INSPECT', ['measure', 'section'], ['pin', 'xray']], ['INSERT', ['import', 'merge']], ['SELECT', ['select', 'boxsel', 'choose'], ['selAll', 'invert', 'xray']]],
  INSPECT: [['INSPECT', ['measure', 'pin', 'section', 'xray']], ['DISPLAY', ['shade', 'wire', 'xr']], ['VIEWS', ['home', 'top', 'front', 'right', 'fit']]],
  PRINT: [['PREPARE', ['choose', 'layout']], ['DRAWING', ['drawing']], ['SPLIT', ['split', 'own']], ['EXPORT', ['kit', 'fusion', 'copyPy']]],
  ASSIST: [['ASSISTANT', ['ask', 'attach']], ['MARKUP', ['pin', 'measure']], ['PROJECT', ['save', 'open', 'merge']]],
};
let curTab = 'SOLID';
const tbtn = c => { const [l, i, , k, m] = CMDS[c]; return `<button class="tbtn" data-cmd2="${c}"${m ? ` data-m="${m}"` : ''} title="${esc(l)}${k ? ' (' + k + ')' : ''}" aria-label="${esc(l)}"><svg viewBox="0 0 24 24"><use href="#${i}"/></svg></button>`; };
function renderToolbar() {
  $('ttabs').innerHTML = Object.keys(TABS).map(t => `<button role="tab" aria-selected="${t === curTab}" data-ttab="${t}">${t[0] + t.slice(1).toLowerCase()}</button>`).join('');
  $('tgroups').innerHTML = TABS[curTab].map(([g, main, more]) => `<div class="tgrp"><div class="tgi">${main.map(tbtn).join('')}</div><button class="tgl" data-tg="${g}">${g[0] + g.slice(1).toLowerCase()}${LI('chev-down', 10)}</button></div>`).join('');
  syncToolbar();
}
function syncToolbar() {
  document.querySelectorAll('.tbtn[data-m]').forEach(b => { const m = b.dataset.m; b.classList.toggle('on', m === 'sketch' ? !!sketch : m === 'select' ? !mode && !sketch : m === 'section' ? !!section : m === 'layout' ? printMode : mode === m); });
}
$('ttabs').onclick = e => { const b = e.target.closest('[data-ttab]'); if (b) { curTab = b.dataset.ttab; renderToolbar(); } };
$('tgroups').onclick = e => {
  const c = e.target.closest('[data-cmd2]'); if (c) { CMDS[c.dataset.cmd2][2](); setTimeout(syncToolbar, 0); return; }
  const g = e.target.closest('[data-tg]'); if (g) { const [, main, more] = TABS[curTab].find(x => x[0] === g.dataset.tg); const r = g.getBoundingClientRect();
    openCtx(r.left, r.bottom + 2, [{ head: g.dataset.tg }, ...[...main, ...(more || [])].map(k => ({ l: CMDS[k][0], k: CMDS[k][3], fn: () => { CMDS[k][2](); setTimeout(syncToolbar, 0); } }))]); }
};
const WS = { DESIGN: () => { curTab = 'SOLID'; closeDrawing(); if (printMode) $('vPrint').click(); }, DRAWING: () => { curTab = 'PRINT'; openDrawing(); }, 'PRINT PREP': () => { curTab = 'PRINT'; showTab('expPane'); }, REVIEW: () => { curTab = 'INSPECT'; showTab('markPane'); } };
$('wsBtn').onclick = () => { const r = $('wsBtn').getBoundingClientRect(); openCtx(r.left, r.bottom + 2, [{ head: 'Workspace' }, ...Object.keys(WS).map(w => ({ l: w, fn: () => { WS[w](); $('wsBtn').firstChild.textContent = w[0] + w.slice(1).toLowerCase() + ' '; renderToolbar(); } }))]); };
function splitSelected() { const g = selIds()[0] ? partOfFeature(selIds()[0]) : null; showTab('expPane'); if (g) setTimeout(() => { const b = document.querySelector(`[data-psplit="${CSS.escape(g)}"]`); b && b.click(); }, 450); }
function ownSelected() { const g = selIds()[0] ? partOfFeature(selIds()[0]) : (bodies[0] && bodies[0].id); if (!g) return toast('No part to open'); const sub = partProject(g); if (sub) newProject(sub); }
function partOfFeature(id) { const own = ownersMap(); if (own[id]) return own[id]; let cur_ = null, parts = 0; for (const f of model.features) { const starts = f.type === 'split' || (f.op !== 'cut' && (f.op === 'new' || !parts)); if (starts) { parts++; cur_ = f.id; } if (f.id === id) return cur_; } return null; }
$('saveBtn').onclick = () => cloudSave(); $('dataBtn').onclick = () => cloudOpen();

// browser tree (top-left of the viewport)
const brOpen = new Set(['root', 'bodies']);
const node = (key, depth, icon, label, extra, kids) => `<div class="bn" data-bn="${esc(key)}" style="padding-left:${depth * 14 + 2}px"><button class="tw${kids === undefined ? ' x' : ''}" data-tw="${esc(key)}">${LI(brOpen.has(key) ? 'chev-down' : 'chev-right', 11)}</button><svg width="16" height="16" viewBox="0 0 24 24"><use href="#${icon}"/></svg><span class="bl">${label}</span>${extra || ''}</div>${kids !== undefined ? `<div class="bkids${brOpen.has(key) ? '' : ' col'}">${kids}</div>` : ''}`;
function renderBrowser() {
  if (!$('brt')) return;
  $('featCount').textContent = model.features.length;
  const partsHtml = bodies.map(b => { const ids = groupIds(b.id), hidden = ids.length && model.features.filter(f => ids.includes(f.id)).every(f => f.hidden), inP = !printSel || printSel.has(b.id);
    return node('p:' + b.id, 2, 'i-box', esc(b.name), `<button class="be${xray.has(b.id) ? ' off' : ''}" data-bx="${esc(b.id)}" title="See-through">${LI(xray.has(b.id) ? 'half' : 'eye', 13)}</button><button class="be${inP ? '' : ' off'}" data-bp="${esc(b.id)}" title="Print this part">${LI(inP ? 'print' : 'print-off', 13)}</button>`); }).join('');
  $('brt').innerHTML = node('root', 0, 'i-doc', esc(model.name), '', [
    node('settings', 1, 'i-gear', 'Document Settings', '', node('units', 2, 'i-gear', 'Units: mm', '')),
    node('views', 1, 'i-folder', 'Named Views', '', ['home', 'top', 'front', 'right'].map(v => node('v:' + v, 2, 'i-camera', v[0].toUpperCase() + v.slice(1))).join('')),
    node('origin', 1, 'i-origin', 'Origin', `<button class="be${window._axes && window._axes.visible === false ? ' off' : ''}" data-bo="1" title="Show origin">${LI(window._axes && window._axes.visible === false ? 'eye-off' : 'eye', 13)}</button>`),
    node('bodies', 1, 'i-folder', `Bodies <small>${bodies.length}</small>`, '', partsHtml || '<div class="bn" style="padding-left:44px"><small>No parts</small></div>'),
    node('markup', 1, 'i-folder', `Markup <small>${model.pins.length + model.rulers.length}</small>`, '', [...model.pins.map(p => node('pin:' + p.n, 2, 'i-pin', '#' + p.n + (p.note ? ' ' + esc(p.note) : ''))), ...model.rulers.map(r => node('rl:' + r.n, 2, 'i-measure', `R${r.n} · ${mm(rDist(r))} mm`))].join('')),
  ].join(''));
}
$('brt').addEventListener('click', e => {
  const tw = e.target.closest('[data-tw]'); if (tw && !tw.classList.contains('x')) { const k = tw.dataset.tw; brOpen.has(k) ? brOpen.delete(k) : brOpen.add(k); return renderBrowser(); }
  const bx = e.target.closest('[data-bx]'); if (bx) return toggleXray(bx.dataset.bx), renderBrowser();
  const bp = e.target.closest('[data-bp]'); if (bp) return togglePart(bp.dataset.bp), renderBrowser();
  if (e.target.closest('[data-bo]')) { if (window._axes) { window._axes.visible = !window._axes.visible; $('optAxes').checked = window._axes.visible; } return renderBrowser(); }
  const n = e.target.closest('[data-bn]'); if (!n) return; const k = n.dataset.bn;
  if (k.startsWith('v:')) lookAt(k.slice(2) === 'home' ? 'iso' : k.slice(2));
  else if (k.startsWith('p:')) selectMany(groupIds(k.slice(2)));
  else if (k.startsWith('pin:') || k.startsWith('rl:') || k === 'markup') showTab('markPane');
  else if (k === 'timeline') $('featTw').click();
});
$('featTw').onclick = e => { e.stopPropagation(); const c = $('featBody').classList.toggle('col'); $('featTw').innerHTML = LI(c ? 'chev-right' : 'chev-down', 11); };
$('featTw').innerHTML = LI('chev-down', 11);
if (false) $('brCol').onclick = () => { $('browser').classList.toggle('col'); $('brCol').innerHTML = LI($('browser').classList.contains('col') ? 'chev-right' : 'chev-down', 12); };

// navigation bar
document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('on', x === b));
  if (hasGL && controls.mouseButtons) controls.mouseButtons.LEFT = { orbit: THREE.MOUSE.ROTATE, pan: THREE.MOUSE.PAN, zoom: THREE.MOUSE.DOLLY }[b.dataset.nav];
});
$('navFit').onclick = () => fit(); $('navLook').onclick = () => selIds().length ? frameSelected() : lookAt('front');
$('navDisp').onclick = e => { e.stopPropagation(); $('dpop').hidden = !$('dpop').hidden; };
$('navGrid').onclick = () => { if (window._grid) { window._grid.visible = !window._grid.visible; $('navGrid').classList.toggle('on', window._grid.visible); } };
$('optEdges').onchange = e => { showEdges = e.target.checked; draw(); };
$('optAxes').onchange = e => { if (window._axes) window._axes.visible = e.target.checked; renderBrowser(); };

// marking menu: a ring of common commands around the cursor plus the full list
function openRadial(x, y, listItems) {
  closeCtx();
  const ring = [['Undo', 'i-undo', undo], ['Redo', 'i-redo', redo], ['Fit', 'i-fit', () => fit()], ['Delete', 'i-delete', deleteSel], ['Move', 'i-move', startGrab], ['Measure', 'i-measure', () => setMode('ruler')], ['Pin', 'i-pin', () => setMode('pin')], ['Section', 'i-section', () => setSection(!section)]];
  const R = 78, el = document.createElement('div'); el.className = 'radial'; el.style.left = x + 'px'; el.style.top = y + 'px';
  el.innerHTML = '<i class="rc"></i>' + ring.map(([l, ic], i) => { const a = -Math.PI / 2 + i * Math.PI / 4; return `<button style="left:${Math.cos(a) * R}px;top:${Math.sin(a) * R}px" data-ri="${i}"><svg width="18" height="18" viewBox="0 0 24 24"><use href="#${ic}"/></svg><span>${l}</span></button>`; }).join('');
  el.addEventListener('click', e => { const b = e.target.closest('[data-ri]'); if (!b) return; closeCtx(); ring[+b.dataset.ri][2](); });
  document.body.appendChild(el);
  openCtx(Math.min(x + R + 46, innerWidth - 240), y + 10, listItems);
  document.body.appendChild(el);
}


/* ---------- Adobe-style contextual task bar, rich tooltips, getting-started card ---------- */
function renderTaskbar() {
  const ids = selIds(), tb = $('taskbar');
  if (!tb) return;
  if (grab || printMode || !ids.length) { tb.hidden = true; return; }
  const f = model.features.find(x => x.id === ids[0]), one = ids.length === 1;
  tb.hidden = false;
  tb.innerHTML = `<span class="tbl">${one ? `<svg width="16" height="16" viewBox="0 0 24 24"><use href="#i-${f.type}"/></svg>${esc(f.name)}` : ids.length + ' selected'}</span>` +
    [['move', 'i-move', 'Move', 'G'], ['dup', 'i-dup', 'Duplicate', 'Ctrl+D'], ['mirror', 'i-mirror', 'Mirror', ''], ['hide', 'i-xray', 'Hide', 'H'], ['op', f && f.op === 'cut' ? 'i-box' : 'i-hole', one && f.op === 'cut' ? 'Make add' : 'Make cut', ''], ['ask', 'i-assist', 'Ask AI', ''], ['del', 'i-delete', 'Delete', 'Del']]
      .map(([c, i, l, k]) => `<button data-tb="${c}" data-tip="${l}${k ? ' · ' + k : ''}"><svg width="18" height="18" viewBox="0 0 24 24"><use href="#${i}"/></svg><span>${l}</span></button>`).join('') +
    `<button class="tbx" data-tb="none" data-tip="Select none · Esc" aria-label="Select none">${LI('close')}</button>`;
}
$('taskbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tb]'); if (!b) return;
  const ids = selIds(), f = model.features.find(x => x.id === ids[0]);
  ({ move: startGrab, dup: dupSel, mirror: () => featAct('mirror'), hide: hideSel, op: () => opSel(ids.length === 1 && f.op === 'cut' ? 'add' : 'cut'), ask: () => askAbout(`About ${ids.length > 1 ? 'features ' + ids.join(', ') : 'feature ' + f.id + ' "' + f.name + '"'}: `), del: deleteSel, none: () => select(null) })[b.dataset.tb]();
});
function renderEmpty() {
  const el = $('empty'); if (!el) return;
  el.hidden = model.features.length > 0;
}
$('empty').addEventListener('click', e => {
  const b = e.target.closest('[data-start]'); if (!b) return;
  const k = b.dataset.start;
  if (k === 'ask') { showTab('chatPane'); $('prompt').focus(); }
  else if (k === 'import') $('meshIn').click();
  else if (k === 'sample') { commit(() => { model.features = Core.sanitizeModel(SAMPLE).features; }); rebuild.once = 0; }
  else addShape(k);
});
// rich tooltips for icon buttons (name + shortcut), shown after a short hover
{
  const tip = document.createElement('div'); tip.className = 'tip'; document.body.appendChild(tip); let tt = 0;
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const b = e.target.closest('[data-tip],.tbtn[title],.tool[title],.nb[title],.hb[title]'); clearTimeout(tt); tip.classList.remove('on');
    if (!b) return;
    if (b.title) { b.dataset.tip = b.title; b.removeAttribute('title'); }
    tt = setTimeout(() => {
      const [name, key] = b.dataset.tip.split(/ \(| · /); tip.innerHTML = `<b>${esc(name.replace(/\)$/, ''))}</b>${key ? `<kbd>${esc(key.replace(/\)$/, ''))}</kbd>` : ''}`;
      const r = b.getBoundingClientRect(); tip.classList.add('on');
      const w = tip.offsetWidth; let x = r.left + r.width / 2 - w / 2, y = r.bottom + 6; if (y + 30 > innerHeight) y = r.top - 32;
      tip.style.left = Math.max(4, Math.min(innerWidth - w - 4, x)) + 'px'; tip.style.top = y + 'px';
    }, 450);
  });
  document.addEventListener('pointerdown', () => { clearTimeout(tt); tip.classList.remove('on'); }, true);
}

/* ---------- multi-select, clipboard and keyboard shortcuts ---------- */
function selectMany(ids) { multi = new Set(ids); sel = ids[ids.length - 1] || null; if (multi.size <= 1) multi.clear(); renderFeats(); drawGhost(); stat(); if (ids.length) toast(`${ids.length} feature${ids.length > 1 ? 's' : ''} selected`); }
function deleteSel() { const ids = new Set(selIds()); if (!ids.size) return; commit(() => { model.features = model.features.filter(f => !ids.has(f.id)); }); sel = null; multi.clear(); renderFeats(); drawGhost(); toast(`Deleted ${ids.size} feature${ids.size > 1 ? 's' : ''}. Undo brings ${ids.size > 1 ? 'them' : 'it'} back`); }
function hideSel() { const ids = new Set(selIds()); if (!ids.size) return; const hide = !model.features.filter(f => ids.has(f.id)).every(f => f.hidden); commit(() => model.features.forEach(f => { if (ids.has(f.id)) f.hidden = hide; })); }
function opSel(op) { const ids = new Set(selIds()); commit(() => model.features.forEach(f => { if (ids.has(f.id) && f.type !== 'split') f.op = op; })); }
function nudgeSel(d) { const ids = new Set(selIds()); if (!ids.size) return false; commit(() => model.features.forEach(f => { if (ids.has(f.id)) for (let k = 0; k < 3; k++) f.pos[k] = Math.round((f.pos[k] + d[k]) * 1000) / 1000; })); return true; }
function copySel(cut) {
  const ids = new Set(selIds()); if (!ids.size) return toast('Select features first');
  clip = JSON.parse(JSON.stringify(model.features.filter(f => ids.has(f.id))));
  try { localStorage.setItem('partsmith.clip', JSON.stringify(clip)); } catch (e) {}
  if (cut) { commit(() => { model.features = model.features.filter(f => !ids.has(f.id)); }); sel = null; multi.clear(); renderFeats(); drawGhost(); }
  toast(`${cut ? 'Cut' : 'Copied'} ${clip.length} feature${clip.length > 1 ? 's' : ''}`);
}
function pasteClip(dupOffset) {
  let src = clip; if (!src) try { src = JSON.parse(localStorage.getItem('partsmith.clip') || 'null'); } catch (e) {}
  if (!src || !src.length) return toast('Nothing to paste');
  const ids = new Set(model.features.map(f => f.id)); let n = model.features.length + 1; const added = [];
  const ren = {};
  for (const f of src) { const c = JSON.parse(JSON.stringify(f)); while (ids.has('f' + n)) n++; ren[c.id] = 'f' + n; c.id = 'f' + n; ids.add(c.id); if (dupOffset) c.pos[0] += dupOffset; added.push(c); }
  // links between copied features follow the copies (a duplicated part's pins join the duplicate, not the original)
  for (const c of added) { if (c.into && ren[c.into]) c.into = ren[c.into]; if (c.p && c.p.target && ren[c.p.target]) c.p.target = ren[c.p.target]; }
  commit(() => model.features.push(...added)); selectMany(added.map(f => f.id));
}
function dupSel() { const ids = new Set(selIds()); if (!ids.size) return toast('Select features first'); const keep = clip; clip = model.features.filter(f => ids.has(f.id)); pasteClip(10); clip = keep; }
function showShortcuts() {
  const S = [['Ctrl+A', 'Select all features'], ['Shift+click', 'Add to / remove from selection'], ['Esc', 'Select none / leave tool'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste features (works across projects)'], ['Ctrl+D', 'Duplicate selection'], ['Delete', 'Delete selection'], ['H', 'Hide / show selection'], ['Arrow keys', 'Move selection 1 mm in X/Y (Shift = 10 mm)'], ['Page Up / Down', 'Move selection up / down in Z'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+S', 'Save to account'], ['Ctrl+O', 'Open project file'], ['Ctrl+E', 'Print & export panel'], ['Ctrl+/', 'Focus the assistant'], ['V T B C N M X P F', 'Select · move/rotate part · box select · choose parts · pin · measure · see-through · print layout · fit'], ['Box select drag', '→ inside only · ← touching · Shift adds · Ctrl removes'], ['Ctrl+click a part', 'Make it see-through / solid (temporary)'], ['1 / 3 / 7  (Ctrl = opposite)', 'Front / right / top view · 0 iso'], ['Home  ·  .', 'Frame everything · frame selection'], ['G  then X/Y/Z', 'Grab-move the selection (click to place, Esc cancels)'], ['Shift+A', 'Add menu at the cursor'], ['Shift+S', 'Create sketch (L line · R rectangle · C circle · Enter finish)'], ['Z', 'Cycle shading: solid · wireframe · x-ray'], ['Alt+S', 'Section analysis'], ['?', 'This list'], ['Right-click / long-press', 'Context menu on anything']];
  const dlg = $('dlg'); dlg.hidden = false; $('dlgT').textContent = 'Keyboard shortcuts'; $('dlgNote').textContent = 'On a Mac use ⌘ instead of Ctrl.'; $('mergeOpts').hidden = true;
  $('dlgList').innerHTML = '<div class="kv">' + S.map(([k, d]) => `<span><kbd class="kb">${esc(k)}</kbd></span><span style="text-align:left">${esc(d)}</span>`).join('') + '</div>';
}
addEventListener('keydown', e => {
  if ((e.target.matches('input,textarea,select') || e.target.closest('.uisel-pop,.ctxm,.radial')) || !$('dlg').hidden && e.key !== 'Escape') return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  const go = fn => { e.preventDefault(); e.stopImmediatePropagation(); fn(); };
  if (mod && k === 'a') return go(() => selectMany(model.features.map(f => f.id)));
  if (mod && k === 'c') return go(() => copySel(false));
  if (mod && k === 'x') return go(() => copySel(true));
  if (mod && k === 'v') return go(() => pasteClip(0));
  if (mod && k === 'd') return go(dupSel);
  if (mod && k === 'y') return go(redo);
  if (mod && k === 'e') return go(() => showTab('expPane'));
  if (mod && k === '/') return go(() => showTab('chatPane'));
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') return selIds().length && go(deleteSel);
  if (k === 'h') return selIds().length && go(hideSel);
  if (e.key === '?') return go(showShortcuts);
  const st = e.shiftKey ? 10 : 1, mv = { arrowleft: [-st, 0, 0], arrowright: [st, 0, 0], arrowup: [0, st, 0], arrowdown: [0, -st, 0], pageup: [0, 0, st], pagedown: [0, 0, -st] }[k];
  if (mv && selIds().length) return go(() => nudgeSel(mv));
}, true);

/* ---------- context menus: right-click, or long-press on touch ---------- */
const cm = document.createElement('div'); cm.className = 'menu ctxm'; cm.setAttribute('role', 'menu'); document.body.appendChild(cm);
function closeCtx() { cm.style.display = 'none'; const r = document.querySelector('.radial'); if (r) r.remove(); }
function openCtx(x, y, items) {
  items = items.filter(Boolean);
  if (!items.length) return;
  cm.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : it.head ? `<div class="ctxh">${esc(it.head)}</div>` : `<button role="menuitem" data-i="${i}"${it.off ? ' disabled' : ''}><span>${esc(it.l)}</span>${it.k ? `<kbd>${esc(it.k)}</kbd>` : ''}</button>`).join('');
  cm._items = items; cm.style.display = 'block';
  const w = cm.offsetWidth, h = cm.offsetHeight;
  cm.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px'; cm.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px';
  const f = cm.querySelector('button:not([disabled])'); f && f.focus({ preventScroll: true });
}
cm.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; const it = cm._items[+b.dataset.i]; closeCtx(); it.fn && it.fn(); });
cm.addEventListener('keydown', e => {
  const bs = [...cm.querySelectorAll('button:not([disabled])')], i = bs.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); (bs[i + 1] || bs[0]).focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); (bs[i - 1] || bs[bs.length - 1]).focus(); } if (e.key === 'Escape') closeCtx();
});
addEventListener('pointerdown', e => { if (!cm.contains(e.target) && !e.target.closest('.radial')) closeCtx(); if (!e.target.closest('#dpop,#navDisp')) $('dpop').hidden = true; }, true);
addEventListener('blur', closeCtx); addEventListener('resize', closeCtx);
const copy = async (t, what) => { try { await navigator.clipboard.writeText(t); toast((what || 'Text') + ' copied'); } catch (e) { toast('Copy was blocked here'); } };
const featIdx = id => model.features.findIndex(f => f.id === id);
function moveFeat(id, to) { const i = featIdx(id); if (i < 0) return; commit(() => { const [f] = model.features.splice(i, 1); model.features.splice(to === 'top' ? 0 : to === 'bottom' ? model.features.length : Math.max(0, Math.min(model.features.length, i + to)), 0, f); }); }
function setFeat(id, fn) { commit(() => { const f = model.features.find(x => x.id === id); if (f) fn(f); }); }
function featCard(id, act) { select(id); showTab('browserPane'); setTimeout(() => { const b = document.querySelector(`[data-act="${act}"][data-f="${CSS.escape(id)}"]`); b && b.click(); }, 0); }
function askAbout(text) { showTab('chatPane'); $('prompt').value = text; $('prompt').focus(); }
function featureItems(id) {
  if (multi.size > 1 && multi.has(id)) { const n = multi.size; return [{ head: n + ' features selected' },
    { l: 'Duplicate', k: 'Ctrl+D', fn: dupSel }, { l: 'Copy', k: 'Ctrl+C', fn: () => copySel(false) }, { l: 'Cut', k: 'Ctrl+X', fn: () => copySel(true) }, { l: 'Hide / show', k: 'H', fn: hideSel }, '-',
    { l: 'Make all Add (join)', fn: () => opSel('add') }, { l: 'Make all Cuts', fn: () => opSel('cut') }, '-',
    { l: 'Ask the assistant about these', fn: () => askAbout(`About features ${[...multi].join(', ')}: `) }, { l: 'Select none', k: 'Esc', fn: () => select(null) }, '-', { l: `Delete ${n} features`, k: 'Del', fn: deleteSel }]; }
  const f = model.features.find(x => x.id === id); if (!f) return [];
  const i = featIdx(id), last = model.features.length - 1;
  return [{ head: f.name + ' · ' + Core.TYPES[f.type].label },
    { l: 'Properties', fn: () => { select(id); showTab('propsPane'); } },
    { l: 'Rename…', fn: () => { select(id); showTab('browserPane'); setTimeout(() => { const n = document.querySelector(`[data-f="${CSS.escape(id)}"][data-k="name"]`); n && (n.focus(), n.select()); }, 30); } },
    { l: 'Duplicate', fn: () => featCard(id, 'dup') }, f.type !== 'split' && { l: 'Mirror across X', fn: () => featCard(id, 'mirror') },
    { l: f.hidden ? 'Show' : 'Hide', fn: () => setFeat(id, x => { x.hidden = !x.hidden; }) },
    '-',
    f.type !== 'split' && f.op !== 'add' && { l: 'Make it Add (join)', fn: () => setFeat(id, x => { x.op = 'add'; }) },
    f.type !== 'split' && f.op !== 'cut' && { l: 'Make it a Cut', fn: () => setFeat(id, x => { x.op = 'cut'; }) },
    f.type !== 'split' && f.op !== 'new' && { l: 'Make it a separate part', fn: () => setFeat(id, x => { x.op = 'new'; }) },
    '-',
    { l: 'Move up', off: i <= 0, fn: () => moveFeat(id, -1) }, { l: 'Move down', off: i >= last, fn: () => moveFeat(id, 1) },
    { l: 'Move to top', off: i <= 0, fn: () => moveFeat(id, 'top') }, { l: 'Move to bottom', off: i >= last, fn: () => moveFeat(id, 'bottom') },
    '-',
    { l: 'Ask the assistant about this', fn: () => askAbout(`About feature ${f.id} "${f.name}": `) },
    { l: 'Copy as JSON', fn: () => copy(JSON.stringify(f), 'Feature') },
    '-',
    { l: 'Add to selection', k: 'Shift+click', fn: () => select(id, false, true) }, { l: 'Copy', k: 'Ctrl+C', fn: () => { select(id); copySel(false); } }, { l: 'Paste', k: 'Ctrl+V', off: !clip, fn: () => pasteClip(0) },
    '-',
    { l: 'Delete', k: 'Del', fn: () => { commit(() => { model.features = model.features.filter(x => x.id !== id); }); if (sel === id) sel = null; renderFeats(); drawGhost(); } }];
}
function partItems(pid) {
  const b = bodies.find(x => x.id === pid); if (!b) return [];
  const inPrint = !printSel || printSel.has(pid), go = attr => { showTab('expPane'); setTimeout(() => { const x = document.querySelector(`[${attr}="${CSS.escape(pid)}"]`); x && x.click(); }, 400); };
  return [{ head: 'Part · ' + b.name },
    { l: xray.has(pid) ? 'Make solid again' : 'Make see-through (temporary)', k: 'Ctrl+click', fn: () => toggleXray(pid) },
    { l: inPrint ? 'Leave out of printing' : 'Include in printing', fn: () => togglePart(pid) },
    { l: 'Print only this part', fn: () => setPrintSel(new Set([pid])) },
    { l: 'Split this part…', fn: () => go('data-psplit') }, { l: 'Open as its own project', fn: () => go('data-pproj') }, { l: 'Download its files (.zip)', fn: () => go('data-pfiles') }];
}
function viewItems(e) {
  const r = cv.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  const h = printMode ? null : surfaceHit(ray), meshHit = ray.intersectObjects(group.children.filter(o => o.isMesh))[0];
  const f = h ? pickFeature(ray, h.d) : null, pid = meshHit && meshHit.object.userData.partId;
  if (!h && !pid) return []; // empty space in the view: no menu
  const items = [];
  if (h) items.push({ head: `Point ${fmtPt(h.pt)} mm` },
    { l: 'Drop a pin here', fn: () => { const n = nextN(model.pins); commit(() => model.pins.push({ n, pt: h.pt, nrm: h.nrm, note: '', feat: f ? f.id : '' })); showTab('markPane'); } },
    { l: rulerA ? 'Measure to here' : 'Measure from here', fn: () => { if (mode !== 'ruler') setMode('ruler'); markupClick(ray); } },
    { l: 'Copy coordinates', fn: () => copy(h.pt.join(', '), 'Coordinates') }, '-');
  if (f) items.push(...featureItems(f.id), '-');
  if (pid) items.push(...partItems(pid), '-');
  items.push({ head: 'View' }, { l: 'Fit to view', k: 'F', fn: () => fit() }, { l: 'Iso', fn: () => $('vIso').click() }, { l: 'Top', fn: () => $('vTop').click() }, { l: 'Front', fn: () => $('vFront').click() },
    { l: printMode ? 'Back to model' : 'Print layout', k: 'P', fn: () => $('vPrint').click() }, '-',
    { head: 'Add shape' }, ...Object.keys(Core.TYPES).filter(k => !['mesh', 'split'].includes(k)).map(k => ({ l: Core.TYPES[k].label, fn: () => document.querySelector(`[data-add="${k}"]`).click() })),
    { l: 'Hole', fn: () => document.querySelector('[data-add="hole"]').click() }, { l: 'Import STL / OBJ…', fn: () => $('meshIn').click() });
  return items;
}
function tabItems(id) {
  const t = tabs_.find(x => x.id === id); if (!t) return [];
  return [{ head: t === cur ? model.name : t.model.name },
    t !== cur && { l: 'Switch to', fn: () => switchTo(id) },
    { l: 'Rename', fn: () => { if (t !== cur) switchTo(id); $('mname').focus(); $('mname').select(); } },
    { l: 'Duplicate', fn: () => { if (t !== cur) switchTo(id); run('dupProj'); } },
    { l: 'Save to account', fn: () => cloudSave(t) },
    { l: 'Save project file', fn: () => { if (t !== cur) switchTo(id); saveProject(); } },
    t !== cur && { l: 'Merge into current project', fn: () => mergeModel(t.model, true) },
    '-', { l: 'Close', fn: () => closeProject(id) }, tabs_.length > 1 && { l: 'Close other projects', fn: () => tabs_.filter(x => x.id !== id).forEach(x => closeProject(x.id)) }];
}
function msgItems(el) {
  const text = (el.firstChild && el.firstChild.textContent) || el.textContent, isUser = el.classList.contains('u');
  return [{ head: isUser ? 'Your message' : 'Assistant message' }, { l: 'Copy text', fn: () => copy(text) },
    isUser && { l: 'Edit and resend', fn: () => askAbout((el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild.textContent : '').trim()) },
    !isUser && { l: 'Reply to this', fn: () => askAbout('') }, '-', { l: 'Remove from chat', fn: () => el.remove() }];
}
function markItems(row) {
  const pin = row.querySelector('[data-delpin]'), rl = row.querySelector('[data-delrl]');
  if (pin) { const n = pin.dataset.delpin, p = model.pins.find(x => x.n == n); return [{ head: 'Pin #' + n }, { l: 'Ask the assistant about #' + n, fn: () => askAbout('#' + n + ' ') }, { l: 'Edit note', fn: () => { const i = row.querySelector('input'); i && i.focus(); } }, p && { l: 'Copy coordinates', fn: () => copy(p.pt.join(', '), 'Coordinates') }, '-', { l: 'Delete pin', fn: () => pin.click() }]; }
  if (rl) { const n = rl.dataset.delrl, r = model.rulers.find(x => x.n == n); return [{ head: 'Ruler R' + n }, { l: 'Ask the assistant about R' + n, fn: () => askAbout('R' + n + ' ') }, r && { l: 'Copy length', fn: () => copy(String(Math.round(rDist(r) * 100) / 100), 'Length') }, '-', { l: 'Delete ruler', fn: () => rl.click() }]; }
  return [];
}
function generalItems() {
  return [{ l: 'Select all features', k: 'Ctrl+A', fn: () => selectMany(model.features.map(f => f.id)) }, { l: 'Paste', k: 'Ctrl+V', fn: () => pasteClip(0) }, { l: 'Keyboard shortcuts', k: '?', fn: showShortcuts }, '-', { l: 'Undo', k: 'Ctrl+Z', off: !hist.length, fn: undo }, { l: 'Redo', k: 'Ctrl+Shift+Z', off: !fut.length, fn: redo }, '-',
    { l: 'New project', fn: () => run('new') }, { l: 'Open from account…', fn: () => run('cloudOpen') }, { l: 'Save to account', k: 'Ctrl+S', fn: () => run('cloudSave') }, { l: 'Import STL / OBJ…', fn: () => run('import') }, '-',
    { l: 'Fit to view', fn: () => fit() }, { l: 'Print & export', fn: () => showTab('expPane') }];
}
function contextFor(e) {
  const t = e.target;
  if (t.closest('input,textarea,select,.ctxm')) return null; // keep the native menu for text fields
  const ft = t.closest('.feat'); if (ft) return featureItems(ft.dataset.id);
  const gh = t.closest('.fgh'); if (gh) { const key = gh.parentNode.dataset.g, ids = groupIds(key); return [{ head: 'Part group' }, { l: 'Select all its features', fn: () => selectMany(ids) }, { l: 'Hide / show part', fn: () => gh.querySelector('[data-gvis]').click() }, { l: collapsedGroups.has(key) ? 'Expand' : 'Collapse', fn: () => gh.querySelector('[data-gcol]').click() }, '-', ...(key !== '_pre' ? partItems(key).slice(1) : []), '-', { l: `Delete part (${ids.length} features)`, fn: () => { const s = new Set(ids); commit(() => { model.features = model.features.filter(f => !s.has(f.id)); }); } }]; }
  const pt = t.closest('.pcard'); if (pt) { const b = pt.querySelector('[data-pfiles]'); return b ? partItems(b.dataset.pfiles) : null; }
  const tb = t.closest('.ptab'); if (tb) return tabItems(tb.dataset.tab);
  const mg = t.closest('.msg'); if (mg) return msgItems(mg);
  const mr = t.closest('.mrow'); if (mr) return markItems(mr);
  if (t.closest('.addbar button[data-add]')) { const k = t.closest('[data-add]').dataset.add; return [{ l: 'Add ' + (Core.TYPES[k] ? Core.TYPES[k].label.toLowerCase() : k), fn: () => t.closest('[data-add]').click() }]; }
  if (t === cv && hasGL) return viewItems(e);
  return []; // blank space: no menu
}
function showContext(e, x, y) { const items = contextFor(e); if (!items || !items.length) return false; if (e.target === cv && hasGL) openRadial(x, y, items); else openCtx(x, y, items); return true; }
document.addEventListener('contextmenu', e => { if (contextFor(e) === null) return; e.preventDefault(); showContext(e, e.clientX, e.clientY); });
{ // long-press on touch opens the same menu
  let lp = null, sx = 0, sy = 0, fired = false;
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || e.target.closest('input,textarea,select,.ctxm')) return;
    sx = e.clientX; sy = e.clientY; fired = false; clearTimeout(lp);
    lp = setTimeout(() => { if (showContext(e, sx, sy)) { fired = true; if (navigator.vibrate) try { navigator.vibrate(10); } catch (x) {} } }, 550);
  }, true);
  document.addEventListener('pointermove', e => { if (lp && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { clearTimeout(lp); lp = null; } }, true);
  document.addEventListener('pointerup', e => { clearTimeout(lp); lp = null; if (fired) { fired = false; e.stopPropagation(); setTimeout(() => {}, 0); swallowClick = true; } }, true);
  document.addEventListener('pointercancel', () => { clearTimeout(lp); lp = null; }, true);
  var swallowClick = false;
  document.addEventListener('click', e => { if (swallowClick && !cm.contains(e.target)) { swallowClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
}


/* ---------- import parts from a project: pick which parts, with 3-D previews ---------- */
function thumb(polys, color, W = 150, H = 112) {
  const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2; c.style.width = W + 'px'; c.style.height = H + 'px';
  const g = c.getContext('2d'); if (!g || !polys.length) return c;
  const d = [0.55, -0.66, 0.5], L = Math.hypot(...d), z = d.map(v => v / L), x = [-z[1], z[0], 0].map(v => v / Math.hypot(z[0], z[1])), y = [x[1] * z[2] - x[2] * z[1], x[2] * z[0] - x[0] * z[2], x[0] * z[1] - x[1] * z[0]];
  const tris = []; let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  Core.tris(polys, (a, b, cc, p) => { const P = [a, b, cc].map(v => [v.p[0] * x[0] + v.p[1] * x[1] + v.p[2] * x[2], v.p[0] * y[0] + v.p[1] * y[1] + v.p[2] * y[2], v.p[0] * z[0] + v.p[1] * z[1] + v.p[2] * z[2]]);
    for (const q of P) { mnx = Math.min(mnx, q[0]); mxx = Math.max(mxx, q[0]); mny = Math.min(mny, q[1]); mxy = Math.max(mxy, q[1]); }
    const n = p.plane.n, facing = n[0] * z[0] + n[1] * z[1] + n[2] * z[2]; if (facing > 0) tris.push({ P, dep: (P[0][2] + P[1][2] + P[2][2]) / 3, lit: 0.45 + 0.55 * Math.max(0, n[0] * 0.3 - n[1] * 0.4 + n[2] * 0.85) }); });
  tris.sort((a, b) => a.dep - b.dep);
  const s = Math.min((c.width - 24) / (mxx - mnx || 1), (c.height - 24) / (mxy - mny || 1)), ox = c.width / 2 - (mnx + mxx) / 2 * s, oy = c.height / 2 + (mny + mxy) / 2 * s;
  const cr = (color >> 16) & 255, cgc = (color >> 8) & 255, cb = color & 255;
  for (const t of tris) { g.beginPath(); t.P.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](ox + q[0] * s, oy - q[1] * s)); g.closePath(); g.fillStyle = `rgb(${cr * t.lit | 0},${cgc * t.lit | 0},${cb * t.lit | 0})`; g.fill(); g.strokeStyle = g.fillStyle; g.lineWidth = 0.6; g.stroke(); }
  return c;
}
function pickParts(src) {
  src = Core.sanitizeModel(src);
  if (!src.features.length) return toast('That project has no features');
  const dlg = $('dlg'), list = $('dlgList'); dlg.hidden = false; $('mergeOpts').hidden = false;
  $('dlgT').textContent = `Import parts from “${src.name}”`; $('dlgNote').textContent = 'Tick the parts to bring into this project. Each comes in as its own part.';
  list.innerHTML = '<p class="note">Building previews…</p>';
  setTimeout(() => {
    let bs; try { bs = Core.evaluate(src).filter(b => b.polys.length).map(b => ({ ...b, stats: Core.stats([b]) })); } catch (e) { list.innerHTML = '<p class="note">Could not read that project.</p>'; return; }
    if (!bs.length) { list.innerHTML = '<p class="note">That project has no solid parts.</p>'; return; }
    list.innerHTML = `<div class="pickbar"><button id="pkAll">All</button><button id="pkNone">None</button><span class="note" id="pkCount"></span></div><div class="pickgrid" id="pkGrid"></div><button class="pri" id="pkGo" style="width:100%;margin-top:10px">Import</button>`;
    bs.forEach((b, i) => {
      const card = document.createElement('label'); card.className = 'pkcard on';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.pk = b.id;
      const nm = document.createElement('b'); nm.textContent = b.name;
      const sz = document.createElement('small'); sz.textContent = b.stats.size.map(mm).join(' × ') + ' mm';
      card.append(thumb(b.polys, PALETTE[i % PALETTE.length]), cb, nm, sz);
      cb.onchange = () => { card.classList.toggle('on', cb.checked); count(); };
      $('pkGrid').appendChild(card);
    });
    const count = () => { const n = list.querySelectorAll('[data-pk]:checked').length; $('pkCount').textContent = `${n} of ${bs.length} selected`; $('pkGo').disabled = !n; $('pkGo').textContent = n ? `Import ${n} part${n > 1 ? 's' : ''}` : 'Pick a part'; };
    $('pkAll').onclick = () => { list.querySelectorAll('[data-pk]').forEach(c => { c.checked = true; c.onchange(); }); };
    $('pkNone').onclick = () => { list.querySelectorAll('[data-pk]').forEach(c => { c.checked = false; c.onchange(); }); };
    count();
    $('pkGo').onclick = () => {
      const ids = [...list.querySelectorAll('[data-pk]:checked')].map(c => c.dataset.pk);
      if (ids.length === bs.length) return mergeModel(src, beside());
      const feats = []; let baked = 0;
      for (const id of ids) {
        const b = bs.find(x => x.id === id); if (!b) continue;
        // prefer the part's own editable history, but only if it rebuilds to exactly this one part
        let sub = null; try { sub = partProject(id, src, bs); } catch (err) {}
        let ok = false;
        if (sub && !sub.only && sub.features.length) {
          try { const r = Core.evaluate(sub).filter(x => x.polys.length); if (r.length === 1) { const st = Core.stats(r); ok = st.size.every((v, k) => Math.abs(v - b.stats.size[k]) < 0.5) && st.min.every((v, k) => Math.abs(v - b.stats.min[k]) < 0.5); } } catch (err) {}
        }
        if (ok) { sub.features.forEach((f, k) => { if (k === 0) f.op = 'new'; }); feats.push(...sub.features); continue; }
        // otherwise bring in the finished shape of just this part as a solid body
        const c = b.stats.min.map((v, k) => (v + b.stats.max[k]) / 2), arr = [];
        Core.tris(b.polys, (p, q, r) => { for (const v of [p, q, r]) arr.push(v.p[0] - c[0], v.p[1] - c[1], v.p[2] - c[2]); });
        const ref = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); Core.meshes.set(ref, new Float32Array(arr));
        feats.push({ id: 'imp_' + ref, name: b.name, type: 'mesh', op: 'new', p: { ref, s: 1 }, pos: c, rot: [0, 0, 0] }); baked++;
      }
      const seen = new Set(); mergeModel({ name: src.name, features: feats.filter(f => !seen.has(f.id) && seen.add(f.id)) }, beside());
      if (baked) toast(`${baked} part${baked > 1 ? 's' : ''} came in as solid shapes, since ${baked > 1 ? 'their' : 'its'} history is shared with other parts`);
    };
  }, 30);
}

/* ---------- merge projects ---------- */
function featBox(feats) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const f of feats) { if (f.hidden || f.op === 'cut') continue; for (const p of Core.featurePolys(f)) for (const v of p.v) for (let i = 0; i < 3; i++) { if (v.p[i] < mn[i]) mn[i] = v.p[i]; if (v.p[i] > mx[i]) mx[i] = v.p[i]; } }
  return isFinite(mn[0]) ? { mn, mx } : null;
}
function mergeModel(src, beside) {
  src = Core.sanitizeModel(src);
  if (!src.features.length) return toast('That project has no features');
  const ids = new Set(model.features.map(f => f.id)); let n = model.features.length + 1;
  const incoming = src.features.map(f => { const c = JSON.parse(JSON.stringify(f)); while (ids.has('f' + n)) n++; c.id = 'f' + n; ids.add(c.id); return c; });
  // its first solid starts a separate part, so it never fuses into the current model
  const first = incoming.find(f => f.op !== 'cut'); if (first && model.features.length) first.op = 'new';
  let dx = 0, dy = 0;
  if (beside && model.features.length) {
    const a = featBox(model.features), b = featBox(incoming);
    if (a && b) { dx = a.mx[0] + 10 - b.mn[0]; dy = (a.mn[1] + a.mx[1]) / 2 - (b.mn[1] + b.mx[1]) / 2; }
  }
  for (const f of incoming) { f.pos[0] = Math.round((f.pos[0] + dx) * 1000) / 1000; f.pos[1] = Math.round((f.pos[1] + dy) * 1000) / 1000; }
  const leadingCuts = incoming.findIndex(f => f.op !== 'cut');
  commit(() => { model.features.push(...incoming); });
  $('dlg').hidden = true; sel = null; renderFeats(); setTimeout(() => fit(), 300);
  toast(`Merged “${src.name}”: ${incoming.length} features added${beside ? ', placed beside' : ''}`);
  if (!beside && incoming.some(f => f.op === 'cut')) addMsg('a', `Merged “${src.name}” in its original position. Its cuts also cut any part of the current model they overlap, use Undo and merge “beside” if that’s not what you want.`);
  if (leadingCuts > 0) addMsg('a', `Note: “${src.name}” started with cut features; they now apply to the current model where they overlap.`);
}
async function mergeOpen() {
  const dlg = $('dlg'), list = $('dlgList'); dlg.hidden = false;
  $('dlgT').textContent = 'Merge a project into “' + model.name + '”'; $('dlgNote').textContent = 'Its parts are added as separate parts. Undo reverses the merge.'; $('mergeOpts').hidden = false;
  const others = tabs_.filter(t => t !== cur);
  let html = '<div class="lbl">Open tabs</div>' + (others.length ? others.map(t => `<div class="part"><span class="nm">${esc(t.model.name)}</span><small>${t.model.features.length} features</small><button data-mtab="${esc(t.id)}">Merge</button></div>`).join('') : '<p class="note">No other open tabs.</p>');
  html += '<div class="lbl">From a file</div><div class="part"><span class="nm">Partsmith project (.json) or STL / OBJ</span><button data-mfile="1">Choose…</button></div>';
  list.innerHTML = html + (db ? '<div class="lbl">Saved to your account</div><p class="note" id="mcloud">Loading…</p>' : '');
  if (db) {
    try {
      const snap = await dbCall(() => cloudCol().where('kind', '==', 'project').get(), 'Loading projects');
      const docs = snap.docs.filter(d => d.id !== cur.cloudId).sort((x, y) => (y.data().updatedAt || 0) - (x.data().updatedAt || 0));
      const el = $('mcloud'); if (!el) return;
      el.outerHTML = docs.length ? docs.map(d => `<div class="part"><span class="nm">${esc(d.data().name || 'Untitled')}</span><small>${esc(d.data().features || 0)} features</small><button data-mcloud="${esc(d.id)}">Merge</button></div>`).join('') : '<p class="note">No other saved projects.</p>';
    } catch (e) { const el = $('mcloud'); if (el) el.textContent = 'Could not load saved projects right now.'; }
  }
}
const beside = () => $('mBeside').checked;
$('dlg').addEventListener('click', async e => {
  const t = e.target.closest('[data-mtab]'), c = e.target.closest('[data-mcloud]'), f = e.target.closest('[data-mfile]');
  if (t) { const tab = tabs_.find(x => x.id === t.dataset.mtab); if (tab) pickParts(tab.model); }
  if (f) $('mergeIn').click();
  if (c) {
    c.textContent = 'Merging…';
    try { const s = await dbCall(() => cloudCol().doc(c.dataset.mcloud).get(), 'Loading'); const v = s.data(); for (const r of v.meshes || []) await downloadMesh(r); pickParts(JSON.parse(v.model)); }
    catch (err) { c.textContent = 'Retry'; toast('Could not load that project'); }
  }
});
$('mergeIn').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try {
    if (/\.json$/i.test(file.name)) { const raw = JSON.parse(await file.text()); Core.importMeshes(raw.meshes); pickParts(raw); }
    else { const r = Core.parseMesh(await file.arrayBuffer(), file.name), ref = 'm' + Date.now().toString(36); Core.meshes.set(ref, r.data);
      mergeModel({ name: file.name, features: [{ id: 'f1', name: file.name.replace(/\.[^.]+$/, ''), type: 'mesh', op: 'new', p: { ref, s: 1 }, pos: [0, 0, r.size[2] / 2] }] }, beside()); }
  } catch (err) { toast(file.name + ': ' + (err.message || 'could not read')); }
};


/* ---------- mesh repair (in Partsmith, plus an optional repair step that runs in Fusion 360) ---------- */
const FIXES = { stitch: 'Stitch and remove', holes: 'Close holes', wrap: 'Wrap', rebuild: 'Rebuild' };
const meshHealth = new Map(); // ref -> report
function meshReport(f) { const d = Core.meshes.get(f.p.ref); if (!d) return null; if (!meshHealth.has(f.p.ref)) meshHealth.set(f.p.ref, Core.meshCheck(d)); return meshHealth.get(f.p.ref); }
function healthLine(r) { if (!r) return 'mesh data missing'; if (r.watertight) return `watertight, ${r.triangles} triangles`; return [r.openEdges && `${r.openEdges} open edges`, r.nonManifoldEdges && `${r.nonManifoldEdges} non-manifold edges`, r.inconsistentEdges && `${r.inconsistentEdges} flipped edges`, r.degenerate && `${r.degenerate} degenerate triangles`, r.duplicate && `${r.duplicate} duplicate triangles`].filter(Boolean).join(', ') + `, ${r.triangles} triangles`; }
function repairMesh(id, fusion) {
  const f = model.features.find(x => x.id === id && x.type === 'mesh'); if (!f) return 'not an imported mesh';
  const d = Core.meshes.get(f.p.ref); if (!d) return 'mesh data missing, re-import the file';
  const r = Core.meshRepair(d), ref = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  Core.meshes.set(ref, r.data); meshHealth.set(ref, r.after); try { idb && idb.put && idb.put(ref, r.data); } catch (e) {}
  commit(() => { const g = model.features.find(x => x.id === id); g.p.ref = ref; if (fusion && FIXES[fusion]) g.p.fix = fusion; else if (fusion === 'none') delete g.p.fix; });
  const x = r.fixed, bits = [x.removed && `removed ${x.removed} bad triangles`, x.flipped && `flipped ${x.flipped}`, x.holes && `closed ${x.holes} hole${x.holes > 1 ? 's' : ''}`, x.invertedShells && `turned ${x.invertedShells} inside-out shell${x.invertedShells > 1 ? 's' : ''}`].filter(Boolean);
  return `${f.name}: ${bits.length ? bits.join(', ') : 'nothing to fix'}; now ${healthLine(r.after)}${fusion && FIXES[fusion] ? `; Fusion will also run ${FIXES[fusion]}` : ''}`;
}
function repairSelected() {
  const ids = new Set(selIds()); let ms = model.features.filter(f => f.type === 'mesh' && (!ids.size || ids.has(f.id)));
  if (!ms.length) ms = model.features.filter(f => f.type === 'mesh');
  if (!ms.length) return toast('No imported meshes to repair');
  const out = ms.map(f => repairMesh(f.id, f.p.fix || 'stitch')); toast(out.join(' · ')); addMsg('a', 'Mesh repair\n' + out.join('\n'));
}

/* ---------- app actions the assistant can run ---------- */
function partIdOf(ref) { if (!ref) return selIds()[0] ? partOfFeature(selIds()[0]) : (bodies[0] && bodies[0].id); if (bodies.some(b => b.id === ref)) return ref; return partOfFeature(ref) || null; }
function xformPart(pid, kind, axis, val) { if (splitBound(pid)) { toast(SPLIT_MSG); return false; } const keep = xf; xf = { pid }; const c = xfCentre(); if (!c) { xf = keep; return false; } xf.c = c; applyXform(kind, axis, val); xf = keep; return true; }
const AX = v => typeof v === 'number' ? Math.max(0, Math.min(2, v | 0)) : ({ x: 0, y: 1, z: 2 })[String(v || 'z').toLowerCase()] ?? 2;
const v3n = v => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(n => isFinite(+n)) ? v.slice(0, 3).map(Number) : null;
async function runActions(list) {
  const log = [];
  for (const act of (Array.isArray(list) ? list : []).slice(0, 40)) {
    if (!act || typeof act !== 'object') continue;
    const d = String(act.do || act.action || '').toLowerCase();
    try {
      switch (d) {
        case 'repair': case 'repair_mesh': {
          const ids = act.id ? [act.id] : model.features.filter(f => f.type === 'mesh').map(f => f.id);
          if (!ids.length) { log.push('No imported meshes to repair'); break; }
          ids.forEach(id => log.push(repairMesh(id, act.fusion || 'stitch'))); break; }
        case 'view': { const v = String(act.v || act.view || 'iso'); if (v === 'fit') fit(); else lookAt(v === 'home' ? 'iso' : v); break; }
        case 'shading': setShading({ solid: 'solid', shaded: 'solid', wire: 'wire', wireframe: 'wire', xray: 'xray' }[act.v] || 'solid'); break;
        case 'select': selectMany((act.ids || []).filter(id => model.features.some(f => f.id === id))); break;
        case 'hide': case 'show': { const ids = new Set(act.ids || []), h = d === 'hide' ? act.hidden !== false : false; commit(() => model.features.forEach(f => { if (ids.has(f.id)) f.hidden = h; })); break; }
        case 'section': setSection(act.on !== false); break;
        case 'xray': { const pid = partIdOf(act.part); if (pid) toggleXray(pid); break; }
        case 'move_part': { const pid = partIdOf(act.part), by = v3n(act.by); if (!pid || !by) { log.push('Move skipped: unknown part'); break; } await settled(); by.forEach((v, i) => { if (v) xformPart(pid, 'move', i, v); }); break; }
        case 'rotate_part': { const pid = partIdOf(act.part); if (!pid) { log.push('Rotate skipped: unknown part'); break; } await settled(); xformPart(pid, 'rot', AX(act.axis), +act.deg || 0); break; }
        case 'drop_to_floor': { await settled(); const ids = act.part ? [partIdOf(act.part)] : bodies.map(b => b.id); for (const pid of ids) { await settled(); const b = bodies.find(x => x.id === pid); if (b && Math.abs(b.stats.min[2]) > 1e-6) xformPart(pid, 'move', 2, -b.stats.min[2]); } break; }
        case 'print_layout': if (!!act.on !== printMode) $('vPrint').click(); break;
        case 'choose_print': setPrintSel(Array.isArray(act.parts) && act.parts.length ? new Set(act.parts.map(partIdOf).filter(Boolean)) : null); break;
        case 'pin': { const pt = v3n(act.at); if (!pt) break; const n = nextN(model.pins); commit(() => model.pins.push({ n, pt, nrm: [0, 0, 1], note: String(act.note || '').slice(0, 200), feat: '' })); log.push(`Pin #${n} placed`); break; }
        case 'ruler': case 'measure': { const p1 = v3n(act.a), p2 = v3n(act.b); if (!p1 || !p2) break; const n = nextN(model.rulers); commit(() => model.rulers.push({ n, a: p1, b: p2, note: String(act.note || '').slice(0, 200) })); log.push(`R${n}: ${mm(Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]))} mm`); break; }
        case 'clear_markup': commit(() => { model.pins = []; model.rulers = []; }); break;
        case 'drawing': { openDrawing(); const pid = act.part ? partIdOf(act.part) : ''; if (pid) { $('dwPart').value = pid; renderDrawing(); } break; }
        case 'close_drawing': if (drawingOn) $('dwClose').click(); break;
        case 'export': { const w = String(act.what || 'fusion'); if (w === 'fusion') run('fusion'); else if (w === 'print_kit' || w === 'stl') run('print'); else if (w === 'script') run('copyPy'); else if (w === 'project') run('save'); log.push('Export: ' + w); break; }
        case 'own_project': case 'part_to_project': { const pid = partIdOf(act.part); if (pid) { const sub = partProject(pid); if (sub) newProject(sub); } break; }
        case 'save': cloudSave(); break;
        case 'undo': undo(); break; case 'redo': redo(); break;
        case 'tab': showTab({ assistant: 'chatPane', browser: 'browserPane', properties: 'propsPane', markup: 'markPane', export: 'expPane' }[act.v] || 'chatPane'); break;
        case 'tool': { const m = { select: null, move: 'xform', measure: 'ruler', pin: 'pin', box_select: 'box', choose: 'choose', xray: 'xray' }[act.v]; if (m === undefined) break; if (m === null) { if (mode) setMode(mode); } else if (mode !== m) setMode(m); break; }
        default: log.push('Unknown action: ' + d);
      }
    } catch (e) { log.push(`${d} failed: ${e.message || e}`); }
    await new Promise(r => setTimeout(r, 0));
  }
  return log;
}

/* ---------- assistant ---------- */
let sample = null, canImg = false, busy = false, ctrl = null, img = null;
const chatOf = t => t.chat || (t.chat = []);
const GREET = `Describe a part or a change for “{name}”, for example “a wall hook for a 20 mm rail”. Attach an STL or OBJ to work from an existing file. This chat belongs to this project only.`;
// each project keeps its own chat: live bubbles are moved in and out of the panel, saved text is replayed after a reload
function swapChat(from, to) {
  const box = $('msgs'); if (from) from.chatNodes = [...box.childNodes]; box.replaceChildren();
  if (to.chatNodes && to.chatNodes.length) box.append(...to.chatNodes);
  else { addMsg('a', GREET.replace('{name}', to.model.name)); for (const m of chatOf(to)) addMsg(m.role === 'u' ? 'u' : 'a', m.text); }
  box.scrollTop = 1e9;
}
const SYS = `You are the design assistant inside Partsmith, a browser CAD tool whose models export to Autodesk Fusion 360 (as a parametric Python script) and to STL for 3D printing.
The model is an ordered list of solid features. Units: millimetres. Z is up; the print bed / ground is the XY plane at z = 0.

Feature schema:
{"id":"f3","name":"Short name","type":"box|cylinder|sphere|cone|torus|prism","op":"add|cut|new","p":{...},"pos":[x,y,z],"rot":[rx,ry,rz],"into":"<part id, optional>"}
Only these types exist. Build anything else from them: a hole is a cylinder with op "cut"; a tube is a cylinder plus a smaller cylinder cut with the same "into"; a slot is a box cut; a hex is a 6-point prism; a chamfer/countersink is a cone cut.
- box p: {"w": X size, "d": Y size, "h": Z size}
- cylinder p: {"d": diameter, "h": length along local Z}
- sphere p: {"d": diameter}
- cone p: {"d1": diameter at local -Z, "d2": diameter at local +Z (0 = point), "h": height}
- torus p: {"D": ring centreline diameter, "d": tube diameter}, ring lies in the local XY plane
- mesh p: {"ref": "...", "s": scale}: an IMPORTED STL/OBJ. You cannot see its shape, only its size from pos and the overall model size. Keep its ref unchanged; you may move, rotate, scale, cut into it or add to it.
- split (op must be "split") p: {"a": axis 0=X 1=Y 2=Z, "at": plane position in mm, "target": id of the feature that started the part to split}: cuts that part in two along the plane, e.g. to print a large part in halves. The low side keeps the part; the high side becomes a new part whose id is the split feature's id. Later features see both parts. pos/rot are ignored. Parts made by a split stay exactly where they were cut and cannot be moved with move_part.
- prism p: {"pts": [[x,y],...] outline in local XY, "h": thickness along local Z}. Use for L-brackets, gussets, wedges, hexagons, custom profiles. Simple (non self-intersecting) outlines only.
- pos is the CENTRE of the shape (centre of its bounding box before rotation). A 3 mm plate on the bed has pos z = 1.5.
- rot is in degrees, Euler XYZ. Cylinder along X: rot [0,90,0]. Along Y: rot [90,0,0].
- optional "hidden": true.

Ops, evaluated top to bottom:
- "new" starts a separate part (a separate body = separate printable STL and separate Fusion body). Use it for lids, covers, pins, clips, multi-piece assemblies. Its id is the part id.
- "add" unions the shape into a part: the part named by "into", otherwise the part whose bounds it touches, otherwise the most recent part. The first feature always starts part 1.
- "cut" subtracts from the part named by "into", or, without "into", from EVERY part that exists at that point and that it reaches. Make cut tools overshoot the faces they pass through by at least 0.5 mm.
- With more than one part, always give add and cut features an "into".
- Every added shape must overlap its part by at least 0.5 mm (sitting exactly on a face is not enough to be safe); a shape that touches nothing becomes a floating piece that prints as a loose blob.
To split a part into printable pieces, use a split feature (preferred), then add alignment pins / snap fits to each half with "into". Do not try to copy and trim a part by hand.
Snap fits and pins: pin diameter at least 4 mm; for a slotted snap pin, each prong at least 1.2 mm thick and the slot at most 1/3 of the diameter; the barb must overlap the prongs; the mating hole is 0.2–0.3 mm bigger and its cut has "into" the other part. Print pins upright when possible.

Markup: the user can place numbered pins (#1, #2…) on the model surface with notes, and rulers (R1, R2…) measuring between two points. They are listed with world coordinates below the model. When the user mentions #n or Rn, or a pin has a note, use those positions to find the features involved (compare with feature pos and sizes) and act on them. Mention pins by number in your reply. Pins and rulers are not features: do not add them to features or changes.
Order matters: a cut without "into" removes material from EVERY part that exists before it in the list, including separate "new" parts. Give cuts an "into", add new separate parts (lid, cover, clip) at the END of the list, and never place one inside a volume that a later cut removes. Before replying, check the "Parts ACTUALLY BUILT" list; if a part you added earlier is missing there, say so plainly and fix the cause (move it to the end or change the cut) instead of re-adding it.
The user can also draw sketches that become box, cylinder or prism features (named "Sketch extrude…"); treat them like any other feature.
Design rules: realistic sizes; walls at least 1.6 mm for FDM printing; avoid unsupported overhangs past 45° where easy; clearance holes M2 2.4, M2.5 2.9, M3 3.4, M4 4.5, M5 5.5; M3 heat-set inserts 4.0 mm hole; press-fit clearance 0.2 mm, sliding fit 0.3–0.4 mm. Keep existing feature ids for features you keep; give new features new unique ids. Use clear names (they become Fusion parameter names). Keep models under about 1500 features.

Imported meshes: each mesh feature's health is listed below the model (open edges, flipped or degenerate triangles). Bad meshes make booleans and Fusion conversion fail, so repair them before cutting into them when the user asks, or when they ask to combine/cut/convert a broken mesh. Repair is an action (below); its "fusion" option also adds Fusion 360's own Mesh > Repair step to the exported script: "stitch" (stitch and remove, default), "holes" (close holes), "wrap" (shrink-wrap, for very broken scans), "rebuild" (remesh), or "none".

PART OWNERSHIP: an "add" feature joins the part whose bounds it touches (after a split there are several parts). When there is more than one part, ALWAYS set "into":"<part id>" on add AND cut features. A cut without "into" cuts every part it reaches: a socket/hole for one part must have "into" or it will also eat the mating pin of the other part. Set "into" on the add feature (part id = id of the feature that starts the part, or of the split feature for the split-off half). Every added piece must overlap the part it belongs to by at least 0.5 mm, or it prints as a loose floating piece. For snap-fit pins/hooks: neck at least 1.2 mm thick per prong (3 nozzle widths), slot no wider than 1/3 of the pin diameter, barb overlapping the neck, and leave 0.2-0.3 mm clearance in the mating hole.

APP CONTROL: you can operate the app with an optional "actions" array, run in order AFTER any model changes. Use them whenever the user asks you to do something in the app (view, select, repair, move, export, draw, measure…). Part ids are the id of the feature that starts the part.
- {"do":"repair","id":"f3","fusion":"stitch|holes|wrap|rebuild|none"} (omit id = every mesh)
- {"do":"view","v":"iso|top|front|right|fit"} · {"do":"shading","v":"solid|wire|xray"} · {"do":"section","on":true}
- {"do":"select","ids":["f3"]} · {"do":"hide","ids":["f3"]} · {"do":"show","ids":["f3"]} · {"do":"xray","part":"f3"}
- {"do":"move_part","part":"f3","by":[dx,dy,dz]} · {"do":"rotate_part","part":"f3","axis":"x|y|z","deg":90} (about the part centre) · {"do":"drop_to_floor","part":"f3"} (omit part = all)
- {"do":"print_layout","on":true} · {"do":"choose_print","parts":["f1","f9"]} ([] = all)
- {"do":"pin","at":[x,y,z],"note":"..."} · {"do":"ruler","a":[x,y,z],"b":[x,y,z]} · {"do":"clear_markup"}
- {"do":"drawing","part":"f3"} · {"do":"close_drawing"} · {"do":"export","what":"fusion|print_kit|script|project"} · {"do":"own_project","part":"f3"} · {"do":"save"}
- {"do":"tool","v":"select|move|measure|pin|box_select|choose|xray"} · {"do":"tab","v":"assistant|browser|properties|markup|export"} · {"do":"undo"}
Prefer move_part/rotate_part over editing every feature's pos when the user wants a whole part moved or turned. Actions can be sent alone: {"reply":"...","actions":[...]}.

Respond with ONLY one JSON object, no markdown fences, written as plain JSON (never escape the quotes of keys, never put JSON inside a string). Start with "plan": 2-5 short progress notes for the user, each under 9 words, listing the steps of the edit in order (e.g. "Pins f12-f17 are cylinders on Arm", "Swap to hex prisms, keep positions", "Sockets get 0.25 mm clearance"). They are shown as a status line while you write. Then "reply".
For edits to an existing model, send only the changes (preferred, much shorter):
{"plan":["short note","short note"],"reply":"one short sentence","checks":["optional, max 2 items, each under 8 words"],"changes":{"add":[ ...new features... ],"update":[{"id":"f3","p":{"d":6},"pos":[0,0,5]}],"delete":["f7"],"after":"f12"},"name":"optional new model name"}
- "update" entries give the id plus only the fields that change (p merges key by key).
- "add" features are appended at the end, or right after the feature id in "after" if given.
- To reshape existing features (e.g. cylinder pins to hexagonal ones), "update" them in place (change type and p, keep id, pos, into) instead of deleting and re-adding. Never resend features that do not change. Write "update"/"delete" before "add". Keep output compact: no spaces or line breaks inside the JSON.
- A hexagonal pin is a prism with 6 points on a circle of radius r: [[r,0],[r/2,r*0.866],[-r/2,r*0.866],[-r,0],[-r/2,-r*0.866],[r/2,-r*0.866]] (r = across-corners/2; across-flats = r*1.732).
For a brand-new design or a full rebuild, send {"reply":"...","features":[ ...the complete feature list... ]} instead.
If the user only asks a question, send only {"reply":"..."} (answer in at most 3 short sentences).
REPLY STYLE: "reply" is ONE plain sentence, at most 20 words, saying what you did (e.g. "Added a 2 mm snap-on cover with a 20 mm stick hole as a separate part."). No apologies, no greetings, no lists of every dimension; the app shows each added, changed and removed feature to the user with highlights, so do not repeat them. Put anything the user must verify in "checks" (0-2 items, each under 8 words, e.g. "Stick hole lines up with module"). Only ask a question if you truly cannot proceed.`;
const chipsList = ['Design a phone stand', 'Add 4 M3 holes in the corners', 'Split it into printable halves', 'Add a mounting base under the imported part', 'Make a snap-on lid', 'Make the walls 2 mm thicker', 'Add a cable hole in the side'];
$('chips').innerHTML = chipsList.map(c => `<button>${esc(c)}</button>`).join('');
$('chips').onclick = e => { if (e.target.tagName === 'BUTTON') { $('prompt').value = e.target.textContent; send(); } };
function addMsg(role, text, extra) {
  const d = document.createElement('div'); d.className = 'msg ' + role; d.textContent = text;
  if (extra && extra.files && extra.files.length) { const fl = document.createElement('div'); fl.className = 'mfiles'; for (const n of extra.files) { const c = document.createElement('span'); c.className = 'mfile'; c.innerHTML = LI('clip', 12); c.appendChild(document.createTextNode(n)); fl.appendChild(c); } d.appendChild(fl); }
  if (extra && extra.img) { const im = document.createElement('img'); im.src = extra.img; im.alt = 'Attached image'; d.appendChild(im); }
  if (extra && extra.meta) { const m = document.createElement('span'); m.className = 'meta'; m.textContent = extra.meta; d.appendChild(m); }
  $('msgs').appendChild(d); $('msgs').scrollTop = 1e9; return d;
}
swapChat(null, cur);
let assistantSource = '';
// Assistant through the user's own Claude Code: the desktop app's bridge, or the local bridge script for a browser
async function claudeCodeSample() {
  const desk = window.partsmithDesktop;
  if (desk && desk.claudeCode) {
    const info = await desk.claudeCode.check().catch(() => null);
    if (info && info.ok) {
      const f = async (input, o = {}) => {
        let imgPath = null; if (o.images && o.images[0]) { const im = o.images[0]; imgPath = await desk.claudeCode.saveImage(im.name || 'image.png', new Uint8Array(await im.arrayBuffer())); }
        const id = Math.random().toString(36).slice(2); if (o.signal) o.signal.addEventListener('abort', () => desk.claudeCode.cancel(id));
        const off = desk.claudeCode.onText(id, t => o.onText && o.onText({ text: t }));
        try { const r = await desk.claudeCode.ask({ id, prompt: input, image: imgPath, complex: o.modelTier === 'complex' }); if (r.error) { const e = new Error(r.error); if (r.aborted) e.name = 'AbortError'; throw e; } return { text: r.text }; } finally { off && off(); }
      };
      f.viaClaudeCode = info.version || 'desktop'; f.limits = async () => ({ images: true }); canImg = true; return f;
    }
  }
  if (location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    try {
      const h = await fetch('http://127.0.0.1:4417/health', { signal: AbortSignal.timeout(1500) }).then(r => r.json());
      if (h && h.ok) {
        const f = async (input, o = {}) => { const r = await fetch('http://127.0.0.1:4417/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: input, complex: o.modelTier === 'complex' }), signal: o.signal }).then(r => r.json()); if (r.error) throw new Error(r.error); o.onText && o.onText({ text: r.text }); return { text: r.text }; };
        f.viaClaudeCode = 'bridge ' + (h.version || ''); return f;
      }
    } catch (e) {}
  }
  return null;
}
(async () => {
  try {
    sample = await window.claude?.use?.('sample');
    if (sample && sample.limits) { try { canImg = !!(await sample.limits()).images; } catch (e) {} }
    try { dl = await window.claude?.use?.('downloads'); } catch (e) {}
  } catch (e) {}
  
  if (!sample) sample = await claudeCodeSample();
  assistantSource = sample ? (sample.viaClaudeCode ? 'Claude Code' : 'Claude') : '';
  if (sample && sample.viaClaudeCode) addMsg('a', `Assistant connected to your Claude Code (${sample.viaClaudeCode}).`);
  if (!sample) addMsg('a', 'The assistant needs this page to be open in Claude, the Partsmith desktop app with Claude Code installed, or the Claude Code bridge running (see the README). You can still build with the Features tab, or type simple commands here like “box 40 30 5”, “cylinder 10 20”, “hole 3.4 at 10 5”.');
})();
$('attach').onclick = () => $('imgIn').click();
let cadFiles = [];
function attachLabel() { const n = cadFiles.length + (img ? 1 : 0); $('attach').innerHTML = LI('clip', 16) + (n ? `<b class="abadge">${n}</b>` : ''); $('attachList').textContent = [img && img.name, ...cadFiles.map(f => f.name)].filter(Boolean).join(', '); $('attachList').hidden = !n; }
$('imgIn').onchange = e => {
  for (const f of e.target.files) {
    if (/^image\//.test(f.type)) { if (canImg) img = f; else toast('Images are not available here'); }
    else if (/\.(stl|obj|json)$/i.test(f.name)) cadFiles.push(f);
    else toast(f.name + ': attach STL, OBJ, a Partsmith .json or an image (STEP/F3D: export as STL first)');
  }
  e.target.value = ''; attachLabel();
};
const ta = $('prompt');
ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; });
ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
$('send').onclick = () => busy ? ctrl && ctrl.abort() : send();

function offline(text) { // tiny command parser for use without Claude
  const n = (text.match(/-?\d+(\.\d+)?/g) || []).map(Number), id = newId(), t = text.toLowerCase();
  const at = t.includes(' at ') ? (t.split(' at ')[1].match(/-?\d+(\.\d+)?/g) || []).map(Number) : [];
  let f = null;
  if (t.startsWith('box')) f = { type: 'box', p: { w: n[0] || 20, d: n[1] || n[0] || 20, h: n[2] || 10 } };
  else if (t.startsWith('cyl')) f = { type: 'cylinder', p: { d: n[0] || 10, h: n[1] || 10 } };
  else if (t.startsWith('sphere')) f = { type: 'sphere', p: { d: n[0] || 20 } };
  else if (t.startsWith('hole')) f = { type: 'cylinder', op: 'cut', p: { d: n[0] || 3.4, h: 200 }, pos: [at[0] || 0, at[1] || 0, 0] };
  if (!f) return 'Try “box 40 30 5”, “cylinder 10 20”, “sphere 25” or “hole 3.4 at 10 5”.';
  f.id = id; f.name = f.op === 'cut' ? 'Hole' : T[f.type].label; f.op = f.op || 'add';
  if (!f.pos) { const s = Core.statsTris(bodies); f.pos = [at[0] || 0, at[1] || 0, Math.max(0, s.max[2]) + (f.p.h || f.p.d) / 2]; }
  commit(() => model.features.push(f)); select(id);
  return `Added ${f.name.toLowerCase()} ${id}.`;
}
function parseJSON(text) {
  const tries = [];
  const a0 = text.indexOf('{'), b0 = text.lastIndexOf('}');
  if (a0 >= 0 && b0 > a0) {
    const body = text.slice(a0, b0 + 1); tries.push(body);
    // repair: keys/values written with escaped quotes (\"id\") after the reply
    const k = body.search(/"(features|changes)"\s*:/);
    if (k > 0) tries.push(body.slice(0, k) + body.slice(k).replace(/\\"/g, '"'));
  }
  for (const t of tries) { try { const o = JSON.parse(t); if (o && typeof o === 'object') { for (const key of ['features', 'changes']) if (typeof o[key] === 'string') { try { o[key] = JSON.parse(o[key]); } catch (e) { delete o[key]; } } return o; } } catch (e) {} }
  return null;
}
function replyOnly(text) { // salvage the reply sentence even when the rest is broken or cut off
  const m = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text || '');
  if (!m) return null; try { return JSON.parse('"' + m[1] + '"'); } catch (e) { return m[1]; }
}

/* ---------- what the assistant changed: chips in the message + 3-D highlights ---------- */
let diffGroup = null, diffT = 0;
function diffModels(beforeFeats, afterFeats) {
  const B = new Map(beforeFeats.map(f => [f.id, f])), A = new Map(afterFeats.map(f => [f.id, f])), out = [];
  for (const f of afterFeats) {
    const o = B.get(f.id);
    if (!o) { out.push({ kind: 'add', f }); continue; }
    const d = [];
    if (o.name !== f.name) d.push(`renamed from “${o.name}”`);
    if (o.op !== f.op) d.push(`${o.op} → ${f.op}`);
    if (o.type !== f.type) d.push(`${o.type} → ${f.type}`);
    for (const k of Object.keys(f.p)) if (k !== 'pts' && k !== 'ref' && k !== 'target' && o.p[k] !== f.p[k] && o.p[k] !== undefined) d.push(`${k} ${mm(o.p[k])}→${mm(f.p[k])}`);
    if (JSON.stringify(o.p.pts) !== JSON.stringify(f.p.pts) && f.p.pts) d.push('outline changed');
    const dp = f.pos.map((v, i) => v - o.pos[i]); if (dp.some(v => Math.abs(v) > 1e-6)) d.push('moved ' + dp.map((v, i) => Math.abs(v) > 1e-6 ? `${'XYZ'[i]}${v > 0 ? '+' : ''}${mm(v)}` : '').filter(Boolean).join(' '));
    if (o.rot.some((v, i) => v !== f.rot[i])) d.push('rotated');
    if (!!o.hidden !== !!f.hidden) d.push(f.hidden ? 'hidden' : 'shown');
    if (d.length) out.push({ kind: 'chg', f, o, d });
  }
  for (const o of beforeFeats) if (!A.has(o.id)) out.push({ kind: 'del', f: o });
  return out;
}
function showDiff(changes, only) {
  if (!hasGL) return;
  if (diffGroup) { scene.remove(diffGroup); diffGroup.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); diffGroup = null; }
  clearTimeout(diffT);
  if (!changes || !changes.length) return;
  diffGroup = new THREE.Group(); scene.add(diffGroup);
  const COL = { add: 0x34c759, chg: 0xffb020, del: 0xff453a };
  for (const c of changes) {
    if (only && c !== only) continue;
    const ps = Core.featurePolys(c.f); if (!ps.length) continue;
    const col = COL[c.kind];
    if (c.kind !== 'del') diffGroup.add(new THREE.Mesh(geoFromPolys(ps), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false })));
    diffGroup.add(new THREE.LineSegments(edgesFromPolys(ps, 20), new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: c.kind === 'del' ? 0.75 : 0.95 })));
  }
  diffT = setTimeout(() => showDiff(null), only ? 3500 : 9000);
}
function renderChanges(bubble, changes, checks) {
  if (!changes.length && !(checks && checks.length)) return;
  const box = document.createElement('div'); box.className = 'chg';
  const label = { add: '', chg: '', del: '' };
  const shown = changes.slice(0, 12);
  for (const c of shown) {
    const b = document.createElement('button'); b.className = 'cchip ' + c.kind;
    const t = document.createElement('b'); t.textContent = c.f.name; b.appendChild(t);
    const s = document.createElement('small'); s.textContent = c.kind === 'add' ? (c.f.op === 'cut' ? 'cut · ' : c.f.op === 'new' ? 'new part · ' : '') + Core.TYPES[c.f.type].label.toLowerCase() : c.kind === 'del' ? 'removed' : c.d.join(', '); b.appendChild(s);
    b.title = c.kind === 'del' ? 'Removed. Undo brings it back' : 'Show and select';
    b.onmouseenter = () => showDiff(changes, c);
    b.onclick = () => { showDiff(changes, c); if (c.kind !== 'del') { select(c.f.id); if (!isPhone()) showTab('propsPane'); } };
    box.appendChild(b);
  }
  if (changes.length > shown.length) { const m = document.createElement('small'); m.className = 'note'; m.textContent = `+${changes.length - shown.length} more`; box.appendChild(m); }
  if (changes.length) {
    const all = document.createElement('div'); all.className = 'chgacts';
    const hl = document.createElement('button'); hl.textContent = 'Highlight changes'; hl.onclick = () => showDiff(changes);
    const sl = document.createElement('button'); sl.textContent = 'Select them'; sl.onclick = () => selectMany(changes.filter(c => c.kind !== 'del').map(c => c.f.id));
    all.append(hl, sl); box.appendChild(all);
  }
  for (const ck of (checks || []).slice(0, 2)) { const c = document.createElement('div'); c.className = 'check'; c.textContent = 'Check: ' + String(ck).slice(0, 80); box.appendChild(c); }
  bubble.appendChild(box);
}

// After an AI edit, check the new geometry really exists; explain and offer a fix if it was cut away.
async function verifyAdded(bubble, beforeIds) {
  const added = model.features.filter(f => !beforeIds.has(f.id));
  if (!added.length) return;
  select(added[0].id);
  await settled();
  const partIds = new Set(bodies.map(b => b.id));
  const lost = added.filter(f => f.op === 'new' && !f.hidden && !partIds.has(f.id));
  if (!lost.length) return;
  const note = document.createElement('div'); note.className = 'warn';
  note.innerHTML = LI('warn', 13); note.appendChild(document.createTextNode(` ${lost.map(f => '“' + f.name + '”').join(', ')} ${lost.length > 1 ? 'were' : 'was'} added but ended up empty: a cut later in the feature list removes ${lost.length > 1 ? 'them' : 'it'} completely, so nothing shows.`));
  const fix = document.createElement('button'); fix.textContent = 'Move the new part to the end of the list';
  fix.onclick = () => {
    // move the new part's own solid features after everything else; cuts stay where they are
    const ids = new Set(added.filter(f => f.op !== 'cut').map(f => f.id));
    commit(() => { model.features = [...model.features.filter(f => !ids.has(f.id)), ...model.features.filter(f => ids.has(f.id))]; });
    fix.disabled = true; fix.textContent = 'Moved, check the view'; setTimeout(() => fit(), 300);
  };
  note.appendChild(fix); bubble.appendChild(note); $('msgs').scrollTop = 1e9;
}
function partsText() {
  if (!bodies.length) return '(no solid parts, everything is empty)';
  return bodies.map((b, i) => `${i + 1}. "${b.name}" (starts at feature ${b.id || '?'}): ${b.stats.size.map(mm).join(' x ')} mm, ${mm(b.stats.volume / 1000)} cm³, spans x ${mm(b.stats.min[0])}..${mm(b.stats.max[0])}, y ${mm(b.stats.min[1])}..${mm(b.stats.max[1])}, z ${mm(b.stats.min[2])}..${mm(b.stats.max[2])}`).join('\n');
}
// The assistant sometimes uses CAD words the engine doesn't know ("hole", "tube", radius, {x,y,z}...).
// Map them onto supported features instead of silently turning them into a default 20 mm box.
const TYPE_ALIAS = { cube: 'box', cuboid: 'box', block: 'box', rect: 'box', rectangle: 'box', plate: 'box', slab: 'box', wedge: 'prism', polygon: 'prism', extrude: 'prism', extrusion: 'prism', cyl: 'cylinder', rod: 'cylinder', pin: 'cylinder', peg: 'cylinder', post: 'cylinder', disc: 'cylinder', disk: 'cylinder', hole: 'cylinder', boss: 'cylinder', standoff: 'cylinder', ball: 'sphere', dome: 'sphere', ring: 'torus', donut: 'torus', frustum: 'cone', countersink: 'cone', chamfer_cone: 'cone' };
const OP_ALIAS = { subtract: 'cut', difference: 'cut', remove: 'cut', hole: 'cut', minus: 'cut', union: 'add', join: 'add', merge: 'add', plus: 'add', body: 'new', part: 'new', separate: 'new' };
const AXIS_ROT = { x: [0, 90, 0], y: [90, 0, 0], z: [0, 0, 0] };
const vec3 = v => v && typeof v === 'object' && !Array.isArray(v) && ('x' in v || 'y' in v || 'z' in v) ? [+v.x || 0, +v.y || 0, +v.z || 0] : v;
function normalizeFeature(f, warn) {
  if (!f || typeof f !== 'object') return f;
  f = { ...f }; const p = { ...(f.p || f.params || f.parameters || {}) };
  let t = String(f.type || '').toLowerCase().replace(/[\s-]/g, '_');
  if (t === 'hole' && !f.op) f.op = 'cut';
  if (t === 'tube' || t === 'pipe' || t === 'hollow_cylinder') { // a tube is a cylinder minus a cylinder: expand into two features
    const od = +(p.od || p.d || (p.r ? p.r * 2 : 0) || 20), id_ = +(p.id || p.d_in || p.inner || (p.ri ? p.ri * 2 : 0) || od * 0.6), h = +(p.h || p.height || p.length || 20);
    const base = { ...f, type: 'cylinder', p: { d: od, h } }; delete base.params; delete base.parameters;
    return [normalizeFeature(base, warn), normalizeFeature({ id: (f.id || 'tube') + '_bore', name: (f.name || 'Tube') + ' bore', type: 'cylinder', op: 'cut', into: f.op === 'new' ? f.id : f.into, p: { d: Math.min(id_, od - 0.4), h: h + 0.2 }, pos: f.pos, rot: f.rot, axis: f.axis }, warn)];
  }
  if (TYPE_ALIAS[t]) t = TYPE_ALIAS[t];
  if (t && !Core.TYPES[t]) { warn && warn.push(`“${f.name || f.id || 'A feature'}” used an unknown shape "${f.type}"; it was built as a box`); }
  if (t) f.type = t;
  const op = String(f.op || f.operation || '').toLowerCase(); if (op) f.op = OP_ALIAS[op] || op; delete f.operation;
  // parameter names
  const pick = (...ks) => { for (const k of ks) if (p[k] !== undefined && p[k] !== null && p[k] !== '') return +p[k]; };
  if (f.type === 'box') { if (Array.isArray(p.size)) [p.w, p.d, p.h] = p.size; const w = pick('w', 'width', 'x', 'length', 'l'), d = pick('d', 'depth', 'y'), h = pick('h', 'height', 'z', 'thickness', 't'); Object.assign(p, w !== undefined && { w }, d !== undefined && { d }, h !== undefined && { h }); }
  if (f.type === 'cylinder' || f.type === 'sphere') { const r = pick('r', 'radius'); const d = pick('d', 'dia', 'diameter') ?? (r !== undefined ? r * 2 : undefined); if (d !== undefined) p.d = d; const h = pick('h', 'height', 'length', 'depth', 'thickness'); if (h !== undefined) p.h = h; }
  if (f.type === 'cone') { const r1 = pick('r1'), r2 = pick('r2'); if (p.d1 === undefined && r1 !== undefined) p.d1 = r1 * 2; if (p.d2 === undefined && r2 !== undefined) p.d2 = r2 * 2; const h = pick('h', 'height', 'length'); if (h !== undefined) p.h = h; }
  if (f.type === 'torus') { const R = pick('R'), r = pick('r'); if (p.D === undefined && R !== undefined) p.D = R * 2; if (p.d === undefined && r !== undefined && R !== undefined) p.d = r * 2; }
  if (f.type === 'prism') { if (!p.pts && Array.isArray(p.points)) p.pts = p.points; if (!p.pts && Array.isArray(p.profile)) p.pts = p.profile; const h = pick('h', 'height', 'depth', 'thickness'); if (h !== undefined) p.h = h; if (Array.isArray(p.pts)) p.pts = p.pts.map(vec3).map(q => Array.isArray(q) ? q : [q.x, q.y]); }
  f.p = p; delete f.params; delete f.parameters;
  if (f.pos === undefined) f.pos = f.position ?? f.center ?? f.at; f.pos = vec3(f.pos); delete f.position; delete f.center;
  if (f.rot === undefined) f.rot = f.rotation; f.rot = vec3(f.rot); delete f.rotation;
  if (f.axis && !f.rot && AXIS_ROT[String(f.axis).toLowerCase()]) f.rot = AXIS_ROT[String(f.axis).toLowerCase()]; delete f.axis;
  if (f.target && !f.into && f.type !== 'split') f.into = f.target;
  return f;
}
const normalizeList = (list, warn) => (Array.isArray(list) ? list : list && typeof list === 'object' ? [list] : []).flatMap(f => { const r = normalizeFeature(f, warn); return Array.isArray(r) ? r : r ? [r] : []; });
function applyChanges(ch) {
  ch = { ...ch }; const warn = [];
  ch.add = normalizeList(ch.add, warn);
  ch.update = (Array.isArray(ch.update) ? ch.update : ch.update && typeof ch.update === 'object' ? [ch.update] : []).map(u => { const n = normalizeFeature({ ...u, type: u.type || (model.features.find(f => f.id === String(u.id)) || {}).type }, warn); return Array.isArray(n) ? n[0] : n; });
  if (ch.delete !== undefined && !Array.isArray(ch.delete)) ch.delete = [ch.delete];
  // ids the assistant reuses for new features would be renamed by the engine and break "into"/"target"/"after" links: rename them here and fix the links
  // (a link to an id that already exists in the model keeps pointing at the existing feature)
  const existing = new Set(model.features.map(f => f.id)), used = new Set(existing), ren = {};
  for (const f of ch.add) { const id0 = String(f.id || ''); let id = id0.replace(/[^\w-]/g, '').slice(0, 24); if (!id || used.has(id)) { let k = model.features.length + 1; do id = 'f' + k++; while (used.has(id)); if (id0 && !existing.has(id0)) ren[id0] = id; } f.id = id; used.add(id); }
  const fix = v => v && ren[v] ? ren[v] : v;
  for (const f of ch.add) { if (f.into) f.into = fix(f.into); if (f.p && f.p.target) f.p.target = fix(f.p.target); }
  ch._warn = warn;

  const add = Array.isArray(ch.add) ? ch.add : [], upd = Array.isArray(ch.update) ? ch.update : [], del = new Set(Array.isArray(ch.delete) ? ch.delete.map(String) : []);
  let feats = model.features.filter(f => !del.has(f.id)).map(f => JSON.parse(JSON.stringify(f)));
  for (const u of upd) { const f = feats.find(x => x.id === String(u && u.id)); if (!f) continue;
    for (const k of ['name', 'type', 'op', 'pos', 'rot', 'hidden', 'into']) if (u[k] !== undefined) f[k] = u[k];
    if (u.p && typeof u.p === 'object') f.p = { ...f.p, ...u.p }; }
  const startsPart = add.length && add[0] && add[0].op === 'new'; // a new part placed mid-list would be cut by the older parts' cuts
  const at = ch.after && !startsPart ? feats.findIndex(f => f.id === String(ch.after)) : -1;
  if (at >= 0) feats.splice(at + 1, 0, ...add); else feats.push(...add);
  return { feats, warn: ch._warn, n: { add: add.length, upd: upd.length, del: del.size } };
}
function _unusedParse(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}'); if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { return null; }
}
// Pull the complete feature objects out of a reply that was cut off part-way (timeout / stop)
function salvageChanges(t) {
  const arr = key => {
    const m = new RegExp('"' + key + '"\\s*:\\s*\\[').exec(t); if (!m) return [];
    const out = []; let i = m.index + m[0].length;
    while (i < t.length) {
      while (i < t.length && /[\s,]/.test(t[i])) i++;
      if (t[i] === ']' || i >= t.length) break;
      if (t[i] === '"') { const s = /^"((?:[^"\\]|\\.)*)"/.exec(t.slice(i)); if (!s) break; out.push(JSON.parse(s[0])); i += s[0].length; continue; }
      if (t[i] !== '{') break;
      let d = 0, j = i, str = false;
      for (; j < t.length; j++) { const c = t[j]; if (str) { if (c === '\\') j++; else if (c === '"') str = false; continue; } if (c === '"') str = true; else if (c === '{') d++; else if (c === '}' && --d === 0) break; }
      if (d !== 0 || j >= t.length) break;
      try { out.push(JSON.parse(t.slice(i, j + 1))); } catch (e) { break; }
      i = j + 1;
    }
    return out;
  };
  const ch = { add: arr('add'), update: arr('update'), delete: arr('delete') }, full = arr('features');
  return { ch, full, n: ch.add.length + ch.update.length + ch.delete.length };
}
function addSalvage(bubble, text, args) {
  const s = salvageChanges(text || ''); if (!s.n) return false;
  const b = document.createElement('button'); b.textContent = `Apply the ${s.n} finished change${s.n > 1 ? 's' : ''}`; b.style.marginTop = '6px'; b.style.display = 'block';
  b.onclick = () => {
    const before = JSON.parse(JSON.stringify(model.features)), r = applyChanges(s.ch);
    commit(() => { model.features = r.feats; }); renderChanges(bubble, diffModels(before, model.features), []); b.remove();
    const c = document.createElement('button'); c.textContent = 'Continue the rest'; c.style.marginTop = '6px'; c.style.display = 'block';
    c.onclick = () => { if (busy) return; ta.value = `Continue my last request ("${args.text}"). These changes are already applied; do only what is left, in a short reply.`; send(); };
    bubble.appendChild(c);
  };
  bubble.appendChild(b); return true;
}
function addRetry(bubble, args) {
  const b = document.createElement('button'); b.textContent = 'Retry with a faster model'; b.style.marginTop = '6px'; b.style.display = 'block';
  b.onclick = () => { if (busy) return; ta.value = args.text; img = args.img || null; send.quick = true; send(); };
  bubble.appendChild(b);
}
async function send() {
  let text = ta.value.trim(); if (!text && !img && !cadFiles.length) return;
  ta.value = ''; ta.style.height = 'auto';
  const imgUrl = img ? URL.createObjectURL(img) : null, useImg = img, cads = cadFiles; img = null; cadFiles = []; attachLabel();
  if (!send.plain) addMsg('u', text || (cads.length ? '' : '(image)'), { img: imgUrl, files: cads.map(f => f.name) });
  if (cads.length) {
    const got = await importFiles(cads);
    if (got.length) {
      const desc = got.map(g => `"${g.name}" (feature ${g.id}, ${g.size.map(mm).join(' x ')} mm, ${g.tris} triangles)`).join('; ');
      if (!text) { addMsg('a', `Imported ${got.map(g => g.name).join(', ')} into the model. Tell me what to do with ${got.length > 1 ? 'them' : 'it'}, e.g. “add a base under it”, “cut a 6 mm hole through the middle”, “scale it to 100 mm tall”.`); return; }
      text = `[The user attached CAD file(s), now imported into the model as mesh features: ${desc}.]\n${text}`;
    } else if (!text) return;
  }
  if (!sample) { const r = offline(text); addMsg('a', r); chatOf(cur).push({ role: 'u', text }, { role: 'a', text: String(r || '') }); persist(); return; }
  busy = true; $('send').textContent = 'Stop'; ctrl = new AbortController();
  const myCtrl = ctrl, retryArgs = { text: ta._last = text, img: useImg }; let timedOut = false;
  // stop only when the assistant goes quiet: 2.5 min to start writing, then 75 s without new text; 8 min at most
  let lastAct = Date.now(), gotText = false; const tStart = Date.now();
  const tmo = setInterval(() => { const now = Date.now(); if (now - tStart > 480000 || now - lastAct > (gotText ? 75000 : 150000)) { timedOut = true; myCtrl.abort(); } }, 2000);
  const bubble = addMsg('a', 'Designing…');
  const replyEl = document.createElement('span'); replyEl.textContent = 'Designing…'; bubble.textContent = ''; bubble.appendChild(replyEl);
  const think = document.createElement('div'); think.className = 'think'; bubble.insertBefore(think, replyEl); let thinkN = 0;
  const prog = document.createElement('div'); prog.className = 'prog'; prog.innerHTML = '<div class="pbar"><i></i></div><span class="meta"></span>'; bubble.appendChild(prog);
  const t0 = Date.now(), est = Math.max(6, model.features.length);
  let lastLen = 0;
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); prog.querySelector('.meta').dataset.t = s + ' s'; paint(); }, 1000);
  function paint(t) {
    if (t !== undefined) lastLen = t;
    const txt = prog._txt || '', bar = prog.querySelector('i'), meta = prog.querySelector('.meta');
    const replyDone = /"reply"\s*:\s*"(?:[^"\\]|\\.)*"/.test(txt);
    const ids = (txt.match(/\\?"id\\?"\s*:/g) || []).length;
    let label, pct = null;
    if (!txt) label = 'Thinking';
    else if (!replyDone) label = 'Writing reply';
    else if (/"features"\s*:/.test(txt)) { pct = Math.min(95, 5 + ids / Math.max(est, ids * 1.25 + 2) * 90); label = `Building the model · ${ids} feature${ids === 1 ? '' : 's'} written`; }
    else if (/"changes"\s*:/.test(txt)) label = `Writing changes · ${ids} feature${ids === 1 ? '' : 's'} so far`;
    else label = 'Finishing';
    bar.style.width = pct === null ? '' : pct + '%'; prog.classList.toggle('ind', pct === null);
    meta.textContent = label + ' · ' + (meta.dataset.t || '0 s');
    $('msgs').scrollTop = 1e9;
  }
  paint();
  const history = chatOf(cur).slice(-8).map(m => `${m.role === 'u' ? 'User' : 'Assistant'}: ${m.text}`).join('\n');
  const sysText = send.plain ? SYS.replace(/APP CONTROL:[\s\S]*?(?=\n\nRespond with ONLY)/, '').replace(/ Start with "plan":[^\n]*?Then "reply"\./, ' Put "reply" first.') : SYS;
  const input = `${sysText}\n\nConversation so far:\n${history || '(none)'}\n\nCurrent model (JSON):\n${JSON.stringify({ name: model.name, features: model.features })}\n\nUser markup (pins #n and rulers Rn placed on the model; coordinates are world mm):\n${markupText()}\n\nParts ACTUALLY BUILT right now (ground truth after all booleans; a part you added that is missing here was cut away or is empty):\n${partsText()}\nOverall size: ${Core.statsTris(bodies).size.map(mm).join(' x ')} mm, ${model.features.length} features.\n${bodies.filter(b => b.pieces > 1).map(b => `WARNING part "${b.name}" (${b.id}) is ${b.pieces} separate pieces: something is floating or not joined. Fix it (move the piece so it overlaps, or set "into" on the add feature) before calling it done.\n`).join('')}${model.features.filter(f => f.type === 'mesh').map(f => `Mesh ${f.id} "${f.name}": ${healthLine(meshReport(f))}${f.p.fix ? `; Fusion repair: ${f.p.fix}` : ''}`).join('\n') || 'No imported meshes.'}\n\nUser request${useImg ? ' (an image is attached: treat it as a sketch, photo or reference for the part)' : ''}: ${text || 'Model the part shown in the image.'}`;
  try {
    const res = await sample(input, {
      modelTier: send.quick ? 'default' : 'complex', signal: ctrl.signal, cache: false, images: useImg ? [useImg] : undefined,
      onText: ({ text: t }) => { { // live "think" notes
          const m = /"(?:plan|think)"\s*:\s*\[([\s\S]*?)(\]|$)/.exec(t || ''); if (m) { const items = []; const re = /"((?:[^"\\]|\\.)*)("?)/g; let q; while ((q = re.exec(m[1]))) { let s = q[1]; try { s = JSON.parse('"' + s.replace(/\\+$/, '') + '"'); } catch (e) {} if (s.trim()) items.push(s); }
            if (items.length) { think.innerHTML = items.slice(-6).map((s, k, arr) => `<div class="${k === arr.length - 1 && !m[2] ? 'live' : ''}">${esc(s)}</div>`).join(''); thinkN = items.length; if (replyEl.textContent === 'Designing…') replyEl.textContent = ''; } } }
        if ((t || '').length !== (prog._txt || '').length) { lastAct = Date.now(); gotText = true; } prog._txt = t || ''; const m = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(t || ''); if (m) { try { replyEl.textContent = JSON.parse('"' + m[1].replace(/\\+$/, '') + '"'); } catch (e) {} } paint(); },
    });
    clearInterval(tick); prog.remove();
    if (thinkN) { const secs = Math.round((Date.now() - t0) / 1000); think.classList.add('done'); const tg = document.createElement('div'); tg.className = 'thinkt'; tg.textContent = `Worked for ${secs} s · show steps`; tg.onclick = () => { const o = think.classList.toggle('done'); tg.textContent = `Worked for ${secs} s · ${o ? 'show' : 'hide'} steps`; }; bubble.insertBefore(tg, think); } else think.remove();
    const raw = res.text || '', out = parseJSON(raw), meta = txt => { const m = document.createElement('span'); m.className = 'meta'; m.textContent = txt; bubble.appendChild(m); };
    if (!out) {
      replyEl.textContent = replyOnly(raw) || (raw.trim().startsWith('{') ? 'I could not finish that change.' : raw.slice(0, 1200) || 'No answer came back.');
      if (raw.trim().startsWith('{') || res.truncated) { meta(res.truncated ? 'The response was cut off before the model was complete, so nothing changed. Try a smaller step.' : 'The model data came back unreadable, so nothing changed.'); addRetry(bubble, retryArgs); }
    } else {
      replyEl.textContent = String(out.reply || 'Done.');
      const before = model.features.length, beforeIds = new Set(model.features.map(f => f.id)), beforeFeats = JSON.parse(JSON.stringify(model.features));
      if (Array.isArray(out.features) && out.features.length) {
        const warn = [], nf = normalizeList(out.features, warn); if (warn.length) meta(warn.join('\n'));
        commit(() => { model.features = nf; if (out.name) model.name = String(out.name); });
        sel = null; setTimeout(() => fit(), 200);
      } else if (out.changes && typeof out.changes === 'object') {
        const r = applyChanges(out.changes); if (r.warn && r.warn.length) meta(r.warn.join('\n'));
        commit(() => { model.features = r.feats; if (out.name) model.name = String(out.name); });
        sel = null;
        if (model.features.length < r.feats.length) meta(`${r.feats.length - model.features.length} features were over the 2000-feature limit and were not added.`);
      }
      const changes = diffModels(beforeFeats, model.features), checks = Array.isArray(out.checks) ? out.checks : [];
      renderChanges(bubble, changes, checks);
      if (changes.length) { meta(`${changes.filter(c => c.kind === 'add').length} added · ${changes.filter(c => c.kind === 'chg').length} changed · ${changes.filter(c => c.kind === 'del').length} removed · Undo reverts`); setTimeout(() => showDiff(changes), 350); }
      verifyAdded(bubble, beforeIds);
      if (Array.isArray(out.actions) && out.actions.length) { const lg = await runActions(out.actions); const done = out.actions.map(x => String((x && (x.do || x.action)) || '').replace(/_/g, ' ')).filter(Boolean); meta('Did: ' + [...new Set(done)].join(', ') + (lg.length ? '\n' + lg.join('\n') : '')); }
      chatOf(cur).push({ role: 'u', text: text || '(image)' }, { role: 'a', text: String(out.reply || '') }); if (chatOf(cur).length > 60) cur.chat = cur.chat.slice(-60); persist();
    }
  } catch (e) {
    if (timedOut) { const part = prog._txt || ''; bubble.textContent = gotText ? 'The assistant stopped sending for over a minute, so I stopped it. ' : 'The assistant did not start answering within 2.5 minutes, so I stopped it. '; if (!addSalvage(bubble, part, retryArgs)) { const h = document.createElement('div'); h.className = 'note'; h.textContent = 'Tip: big edits go faster in steps, e.g. “replace the first two snap joints”.'; bubble.appendChild(h); } addRetry(bubble, retryArgs); }
    else if (e && e.name === 'AbortError' || myCtrl.signal.aborted) { bubble.textContent = 'Stopped. '; addSalvage(bubble, prog._txt || '', retryArgs); }
    else if (e && e.code === 'not_granted') { bubble.textContent = 'The assistant was not allowed to run. You can still build with the Features tab.'; }
    else if (e && e.code === 'rate_limited') bubble.textContent = 'Too many requests just now, wait a moment and try again.';
    else if (/declin|refus/i.test(((e && (e.code || '')) + ' ' + ((e && e.message) || '')))) {
      if (!send.plain) { bubble.remove(); send.plain = true; send.retrying = true; ta.value = retryArgs.text; img = retryArgs.img || null; busy = false; setTimeout(send, 0); return; }
      bubble.textContent = 'Claude declined this request twice. Rephrase it as a concrete part edit (e.g. “make pins f12–f17 hexagonal, 5 mm across flats”) and send again.';
    }
    else { bubble.textContent = 'Something went wrong: ' + ((e && e.message) || e) + ' '; addRetry(bubble, retryArgs); }
  } finally { clearInterval(tmo); clearInterval(tick); if (prog.isConnected) prog.remove(); if (send.retrying) send.retrying = false; else send.plain = false; send.quick = false; busy = false; ctrl = null; $('send').textContent = 'Send'; $('msgs').scrollTop = 1e9; }
}

renderToolbar();
changed(); cur.dirty = false; renderTabs(); clearTimeout(autoT); cloudInit();
if (window.indexedDB) idb.all().then(all => { let added = false; for (const k in all) { if (k === '__syncDir') continue; idbSaved.add(k); if (!Core.meshes.has(k)) { Core.meshes.set(k, all[k]); added = true; } } if (added) { pickCache.clear(); schedule(); } }).catch(() => {});
}
