// Disegna una scheda a partire da un modello e dai valori di un personaggio.
// Usato dalla vista "scheda" e dalla stampa.
import { h, icon, toast, pickFile, modal, isFocused, confirmDialog, holdRepeat, menuButton } from './ui.js';
import { Engine, allFields, defaultValue, weightEnabled, normalizeFeature, normalizeCounter, counterMax, RECHARGE, MAX_USES, ACTION_TYPES } from './engine.js';
import { toNum, formatValue, interpolate } from './formula.js';
import { richText, plainText, replaceTable } from './richtext.js';
import { richEditor } from './rich-editor.js';
import { loadSpells, searchSpells } from './spells.js';
import { setImageSize, compressImage, putImage, getImage, newImageId, imageUrl } from './images.js';
import { cropImage } from './cropper.js';
import { trimAudio, trimRange, fmtTime } from './audio-trim.js';
import { needsConcentration } from './status.js';
import { openSpellList } from './views/spell-list.js';
import { reveal, findTarget } from './search.js';
import { t as tr, tValues, toStored, locale } from './i18n.js';
import { renderCounters, renderCompanions } from './extras.js';

// options.weight: mostra campi e colonne marcati "weight" (peso/ingombro).
// options.print: versione da stampare (tutte le tab in fila, tutto aperto, niente vuoti).
// onEffect(ids): tocco sull'etichetta di una statistica cambiata da effetti (si apre l'effetto)
export function renderSheet({ system, values, onChange, options = { weight: true }, initialTab, onTab, batch, onEffect = null }) {
  let engine = null;
  const getEngine = () => (engine ||= new Engine(system, values));
  const updaters = [];
  const set = (key, v) => {
    if (v === undefined) delete values[key]; else values[key] = v;
    engine = null;
    onChange?.(key, v);
    refresh();
  };
  const refresh = () => {
    engine = null;
    for (const u of updaters) u();
    markEffects();
  };
  // statistiche cambiate da un effetto (es. +2 alla CA): valore colorato e un'etichetta che dice
  // di quanto e da cosa (i numeri scritti a mano restano quelli, accanto si vede il totale)
  let marked = null; // la scheda, quando è costruita
  const markEffects = () => {
    if (!marked) return;
    const e = getEngine();
    for (const w of marked.querySelectorAll('.f[data-key]')) {
      const f = e.fields.get(w.dataset.key);
      // contatori col massimo in un altro campo (es. PF → pf_max): conta quel campo
      const maxKey = f?.type === 'resource' && f.editableMax ? /^@(\w+)$/.exec(String(f.max || '').trim())?.[1] : null;
      const info = f ? e.bonusInfo(maxKey || f.key) : [];
      // numeri scritti a mano (CA, punteggi): la casella mostra il totale, toccandola torna il valore base
      const inp = f && (f.type === 'number' || f.type === 'stat') ? w.querySelector('input.num, input.stat-score') : null;
      const maxInp = maxKey ? w.querySelector('.res-max-input') : null; // il massimo lo mostra già col totale
      maxInp?.classList.toggle('eff-val', !!info.length);
      if (!info.length) {
        if (w._effTag) { w._effTag.remove(); w._effTag = null; w.classList.remove('has-eff'); }
        if (inp?.dataset.eff) { delete inp.dataset.eff; inp.classList.remove('eff-val'); if (!isFocused(inp)) inp.value = String(e.raw(f) ?? ''); }
        continue;
      }
      if (inp) {
        if (!inp._effHook) {
          inp._effHook = true;
          inp.addEventListener('focus', () => { if (inp.dataset.eff) inp.value = inp.dataset.base; });
          inp.addEventListener('blur', () => markEffects());
        }
        inp.dataset.base = String(e.raw(f) ?? '');
        inp.dataset.eff = '1';
        inp.classList.add('eff-val');
        if (!isFocused(inp)) inp.value = String(e.safe(() => e.value(f)).value ?? '');
      }
      const sum = info.reduce((n, x) => n + x.val, 0);
      const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '±0');
      if (!w._effTag || !w._effTag.isConnected) {
        w._effTag?.remove();
        // un tocco apre l'effetto (o la scelta, se sono più d'uno); non apre la modifica del campo
        const tag = h('span', { class: 'eff-tag', role: 'button', tabindex: '0' });
        const open = (ev) => { ev.preventDefault(); ev.stopPropagation(); onEffect?.([...new Set(getEngine().bonusInfo(tag.dataset.key).map((x) => x.id))]); };
        tag.addEventListener('click', open);
        tag.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') open(ev); });
        w._effTag = tag;
        (w.querySelector('.skill-name, .lbl') || w).append(tag);
      }
      w._effTag.dataset.key = maxKey || f.key;
      w._effTag.textContent = sign(sum);
      const base = inp ? inp.dataset.base : maxKey ? String(e.raw(e.fields.get(maxKey)) ?? '') : '';
      w._effTag.title = [...info.map((x) => `${x.name} ${sign(x.val)}`), base !== '' ? tr('Senza effetti: {n}', { n: base || '0' }) : '', onEffect ? tr('Tocca per aprire l\'effetto') : ''].filter(Boolean).join('\n');
      w._effTag.setAttribute('aria-label', tr('Cambiato da: {nomi}', { nomi: info.map((x) => `${x.name} ${sign(x.val)}`).join(', ') }));
      w.classList.add('has-eff');
    }
  };

  // ---- costruzione dei campi --------------------------------------------
  const showWeight = weightEnabled(options);
  // batch(etichetta, fn): più modifiche che si annullano insieme (es. slot + concentrazione)
  const ctx = { system, getEngine, set, values, updaters, showWeight, options, print: !!options.print, batch: batch || ((_, fn) => fn()) };

  const tabs = [];
  for (const s of system.sections || []) {
    if (s.hide) continue; // sezione tenuta solo per le formule (es. vista compatta)
    if (s.option && !options[s.option]) continue; // sezione facoltativa spenta dalle impostazioni (la tab sparisce se resta vuota)
    // nome interno (resta in italiano; si traduce quando si mostra). "tabWith": con un'altra opzione
    // accesa la sezione va in una tab condivisa (es. compagni e forme selvatiche insieme)
    const name = (s.tabWith && options[s.tabWith.option] ? s.tabWith.tab : s.tab) || 'Scheda';
    let tab = tabs.find((t) => t.name === name);
    if (!tab) tabs.push((tab = { name, sections: [] }));
    tab.sections.push(s);
  }

  const root = h('div', { class: `sheet${system.theme ? ` ${system.theme}` : ''}` });
  marked = root;
  const pages = tabs.map((t) => h('div', { class: 'sheet-page', dataset: { tab: t.name } },
    ctx.print && tabs.length > 1 ? h('h2', { class: 'print-tab' }, tr(t.name)) : null,
    t.sections.map((s) => renderSection(s, ctx))));

  if (tabs.length > 1 && !ctx.print) {
    const bar = h('nav', { class: 'tabs', role: 'tablist' });
    let current = 0;
    const select = (i) => {
      current = i;
      pages.forEach((p, j) => p.hidden = i !== j);
      [...bar.children].forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
      // la tab scelta resta sempre visibile nella barra (su telefono la barra scorre di lato)
      const btn = bar.children[i];
      if (btn) bar.scrollTo({ left: btn.offsetLeft - (bar.clientWidth - btn.offsetWidth) / 2, behavior: 'smooth' });
      onTab?.(tabs[i].name);
    };
    tabs.forEach((t, i) => bar.append(h('button', { type: 'button', role: 'tab', class: 'tab', onclick: () => select(i) }, tr(t.name))));
    root.append(bar);
    // sfumatura sui bordi quando le tab scorrono di lato: dice che ce ne sono altre da quella parte
    const fade = () => {
      const max = bar.scrollWidth - bar.clientWidth;
      bar.classList.toggle('fade-l', bar.scrollLeft > 2);
      bar.classList.toggle('fade-r', bar.scrollLeft < max - 2);
    };
    bar.addEventListener('scroll', fade, { passive: true });
    if (typeof ResizeObserver === 'function') new ResizeObserver(fade).observe(bar);
    select(Math.max(0, tabs.findIndex((t) => t.name === initialTab)));
    swipeTabs(root, bar, pages, () => current, select);
  }
  root.append(...pages);
  // collegamenti nei testi ([[Nome]]): un tocco porta a quella parte della scheda, come la ricerca
  root.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.rt-link');
    if (!a || !root.contains(a) || a.closest('.rte-area')) return; // mentre si scrive lo gestisce l'editor
    e.preventDefault();
    e.stopPropagation(); // non apre la modifica del testo
    const hit = findTarget(root, a.dataset.target, a);
    if (hit) reveal(root, hit);
    else toast(tr('«{nome}» non è nella scheda', { nome: a.dataset.target }), 'error');
  }, true);
  refresh();
  return { el: root, refresh };
}

// ---- tabelle che scorrono di lato ---------------------------------------------------
// Il nome resta fermo a sinistra: le altre colonne, mentre gli passano sotto, vengono tagliate
// via. Il fondo della colonna da solo non basta: alcuni browser (soprattutto su telefono)
// disegnano il campo con il cursore sopra di lei, e con uno sfondo tematico il nome è trasparente.
function clipUnderName(wrap) {
  const cells = wrap.querySelectorAll('tr > :not(:first-child)');
  const on = wrap.scrollLeft > 0;
  if (!on) { if (wrap.dataset.clipped) { cells.forEach((c) => { c.style.clipPath = ''; }); delete wrap.dataset.clipped; } return; }
  wrap.dataset.clipped = '1';
  for (const tr of wrap.querySelectorAll('tr')) {
    const first = tr.firstElementChild;
    if (!first) continue;
    // dove finisce la colonna del nome, compreso lo spazio prima della colonna dopo
    const edge = first.getBoundingClientRect().right + (parseFloat(getComputedStyle(tr).columnGap) || 0);
    for (const c of tr.children) {
      if (c === first) continue;
      const r = c.getBoundingClientRect();
      const hide = edge - r.left;
      c.style.clipPath = hide <= 0 ? '' : hide >= r.width ? 'inset(0 0 0 100%)' : `inset(-4px -4px -4px ${hide}px)`;
    }
  }
}

// ---- vista compatta (finestra mobile) ---------------------------------------------
// La scheda con solo le sezioni utili durante la partita, divise in poche tab
// (system.compact = [[tab, [id delle sezioni]], …]). Le altre sezioni restano nascoste
// ma ci sono, perché le formule le usano.
export function compactSystem(sys) {
  const used = new Set();
  const sections = [];
  for (const [tab, ids] of sys.compact || []) {
    for (const id of ids) {
      const s = sys.sections.find((x) => x.id === id);
      if (s && !used.has(id)) { sections.push({ ...s, tab }); used.add(id); }
    }
  }
  for (const s of sys.sections) if (!used.has(s.id)) sections.push({ ...s, hide: true });
  return { ...sys, sections };
}

// ---- swipe tra le tab (solo telefono) -------------------------------------------
// Scorrendo il dito a destra o a sinistra sulla scheda si passa alla tab vicina.
// Non scatta su ciò che si trascina o scorre di lato (tabelle, barra dei PF, cursori, testi).
const PHONE = '(max-width: 760px) and (pointer: coarse)';
const NO_SWIPE = '.tabs, input[type=range], .bar-drag, textarea, [contenteditable], .rt-editor, .menu-list';
function scrollsSideways(el, stop) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    const ox = getComputedStyle(n).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true;
  }
  return false;
}
function swipeTabs(root, bar, pages, current, select) {
  let start = null;
  root.addEventListener('touchstart', (e) => {
    start = null;
    if (e.touches.length !== 1 || !matchMedia(PHONE).matches) return;
    const el = e.target;
    if (el.closest?.(NO_SWIPE) || scrollsSideways(el, root)) return;
    const p = e.touches[0];
    start = { x: p.clientX, y: p.clientY, at: Date.now() };
  }, { passive: true });
  root.addEventListener('touchend', (e) => {
    if (!start) return;
    const p = e.changedTouches[0];
    const dx = p.clientX - start.x;
    const dy = p.clientY - start.y;
    const quick = Date.now() - start.at < 700;
    start = null;
    // movimento deciso e soprattutto orizzontale (non uno scorrimento in verticale)
    if (!quick || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (window.getSelection?.()?.toString()) return; // stava selezionando del testo
    const next = current() + (dx < 0 ? 1 : -1);
    if (next < 0 || next >= pages.length) return;
    select(next);
    const page = pages[next];
    page.classList.remove('swipe-from-left', 'swipe-from-right');
    void page.offsetWidth; // fa ripartire l'animazione
    page.classList.add(dx < 0 ? 'swipe-from-right' : 'swipe-from-left');
    // se si era scesi molto, si torna all'inizio della tab
    // (la barra delle tab resta fissa in alto: la pagina deve iniziare subito sotto)
    const top = page.getBoundingClientRect().top + window.scrollY - bar.getBoundingClientRect().bottom - 8;
    if (window.scrollY > top + 1) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, { passive: true });
  root.addEventListener('touchcancel', () => { start = null; }, { passive: true });
}

function renderSection(s, ctx) {
  const cols = Math.min(9, Math.max(1, Number(s.columns) || 3));
  const grid = h('div', { class: `grid${s.tiles ? ' tiles' : ''}`, dataset: { cols } });
  for (const f of s.fields || []) {
    if (f.weight && !ctx.showWeight) continue;
    if (f.menu && f.type === 'checkbox') continue; // si attiva dal menu della scheda
    if (f.hidden) continue; // campo di appoggio per le formule, non si mostra
    try {
      grid.append(renderField(f, ctx, cols, s.tiles, s.customizable ? s.id : null));
    } catch (e) {
      grid.append(h('div', { class: 'f f-error' }, `${tr(f.label) || f.key}: ${e.message}`));
    }
  }
  const sec = h('section', { class: 'sec', dataset: { sec: s.id } });
  const header = h('button', { type: 'button', class: 'sec-head', 'aria-expanded': 'true', onclick: () => {
    const collapsed = sec.classList.toggle('collapsed');
    header.setAttribute('aria-expanded', String(!collapsed));
  } }, h('h2', {}, tr(s.title) || ''), icon('down'));
  // editMax: un pulsante cambia a mano il massimo dei campi a pallini della sezione (es. gli slot)
  const maxBtn = s.editMax && !ctx.print ? h('button', { type: 'button', class: 'btn ghost small sec-gear sec-max', title: tr(s.editMax), onclick: () => editDotsMax(s, ctx) }, icon('edit'), h('span', {}, tr(s.editMax))) : null;
  if (maxBtn && !s.customizable) sec.append(h('div', { class: 'sec-bar' }, header, maxBtn), grid);
  else if (s.customizable) {
    // sezione personalizzabile dal giocatore (es. nomi e tagli delle monete)
    sec.append(h('div', { class: 'sec-bar' }, header, maxBtn,
      h('button', { type: 'button', class: 'btn ghost sq small sec-gear', title: tr('Personalizza'), 'aria-label': tr('Personalizza {nome}', { nome: tr(s.title) || tr('sezione') }), onclick: () => customizeSection(s, ctx) }, icon('gear'))), grid);
    ctx.updaters.push(() => {
      const cfg = ctx.values._sezioni?.[s.id] || {};
      const shown = (s.fields || []).filter((f) => !f.hidden && !cfg[f.key]?.hidden).length;
      grid.dataset.cols = String(Math.max(1, Math.min(cols, shown)));
    });
  } else sec.append(header, grid);
  // Titoli con {formule} (es. il nome della classe) e sezioni condizionali.
  if (/\{[^{}]+\}/.test(s.title || '')) {
    const h2 = header.firstChild;
    ctx.updaters.push(() => { h2.textContent = tValues(interpolate(tr(s.title), ctx.getEngine().resolver()).trim()); });
  }
  if (s.showIf) ctx.updaters.push(() => { sec.hidden = !ctx.getEngine().visible(s.showIf); });
  // pallini omogenei: tutti i campi a pallini della sezione usano la grandezza del più lungo
  if ((s.fields || []).some((f) => f.type === 'dots')) {
    ctx.updaters.push(() => {
      const ns = [...grid.querySelectorAll('.f-dots:not([hidden]) .dots')].map((b) => Number(b.style.getPropertyValue('--n')) || 0);
      grid.style.setProperty('--dots-n', String(Math.max(1, ...ns)));
    });
  }
  return sec;
}

// Barra di una risorsa trascinabile (es. i PF): toccando o trascinando, il valore segue il dito
// (da 0 al massimo). Con i temporanei la barra è lunga massimo + temporanei, come quando si vede:
// trascinando a sinistra si tolgono prima i temporanei, poi i punti normali.
// Da tastiera: frecce ±1, Home = 0, Fine = massimo.
function dragBar(bar, f, ctx, tempVal, tempKey) {
  const zone = h('div', { class: 'bar-drag', role: 'slider', tabindex: '0', 'aria-label': tr(f.label) || f.key });
  zone.append(bar);
  const nums = () => {
    const eng = ctx.getEngine();
    const mx = eng.safe(() => toNum(eng.max(f)));
    const cur = eng.safe(() => toNum(eng.value(f)));
    return { max: mx.ok ? Math.max(0, mx.value) : 0, cur: cur.ok ? cur.value : 0 };
  };
  const setVal = (v) => {
    const { max, cur } = nums();
    const n = Math.max(0, Math.min(max, Math.round(v)));
    if (n === cur) return;
    ctx.set(f.key, n >= max ? undefined : n); // al massimo: "pieno"
  };
  const setTemp = (n) => {
    const v = Math.max(0, Math.round(n));
    if (v !== tempVal()) ctx.set(tempKey, v > 0 ? v : undefined);
  };
  // stato all'inizio del trascinamento: la barra resta della stessa lunghezza finché non lasci
  let start = null;
  const begin = () => {
    const { max, cur } = nums();
    const t = tempVal ? tempVal() : 0;
    start = { cur, t, total: tempVal ? Math.max(max, cur) + t : max };
    bar._lock = start.total;
  };
  const fromX = (x) => {
    const r = bar.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (x - r.left) / (r.width || 1))) * start.total;
    if (!tempVal) return setVal(p);
    // la barra è: punti normali | temporanei | vuoto
    if (p <= start.cur) { setTemp(0); setVal(p); } // sotto i punti normali: temporanei finiti
    else if (p <= start.cur + start.t) { setVal(start.cur); setTemp(p - start.cur); } // dentro i temporanei
    else { setTemp(start.t); setVal(p - start.t); } // oltre: si curano i punti normali
  };
  let dragging = false;
  zone.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = true;
    begin();
    zone.classList.add('dragging');
    try { zone.setPointerCapture(e.pointerId); } catch { /* va bene anche senza */ }
    fromX(e.clientX);
  });
  zone.addEventListener('pointermove', (e) => { if (dragging) fromX(e.clientX); });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    zone.classList.remove('dragging');
    delete bar._lock;
    bar._redraw?.(); // la barra torna alla lunghezza giusta (massimo + temporanei rimasti)
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  zone.addEventListener('keydown', (e) => {
    const { max, cur } = nums();
    const map = { ArrowLeft: cur - 1, ArrowDown: cur - 1, ArrowRight: cur + 1, ArrowUp: cur + 1, Home: 0, End: max };
    if (!(e.key in map)) return;
    e.preventDefault();
    const t = tempVal ? tempVal() : 0;
    if (t > 0 && (e.key === 'ArrowLeft' || e.key === 'ArrowDown')) return setTemp(t - 1); // prima i temporanei
    if (t > 0 && e.key === 'Home') setTemp(0);
    setVal(map[e.key]);
  });
  ctx.updaters.push(() => {
    const { max, cur } = nums();
    zone.setAttribute('aria-valuemin', '0');
    zone.setAttribute('aria-valuemax', String(max));
    zone.setAttribute('aria-valuenow', String(cur));
  });
  return zone;
}

// valuta una formula qualsiasi (es. il nome di una classe) con i valori della scheda
const evalName = (eng, src) => interpolate(`{${src}}`, eng.resolver()).trim();

const WIDE = new Set(['textarea', 'richtext', 'list', 'features', 'audio', 'resources', 'counters', 'companions']);

function renderField(f, ctx, cols, tiles = false, sid = null) {
  const span = Math.min(cols, Math.max(1, Number(f.span) || (WIDE.has(f.type) ? cols : 1)));
  const wrap = h('div', {
    class: `f f-${f.type}${span >= 2 || WIDE.has(f.type) ? ' wide' : ''}${(f.tile || tiles) && !WIDE.has(f.type) ? ' tile' : ''}`,
    style: { gridColumn: `span ${span}`, gridRow: Number(f.rowSpan) > 1 ? `span ${Math.min(6, Number(f.rowSpan))}` : null },
    dataset: { key: f.key },
  });
  const render = FIELD_RENDERERS[f.type] || FIELD_RENDERERS.text;
  render(f, ctx, wrap);
  // visibilità: condizione del modello e, nelle sezioni personalizzabili, scelta del giocatore
  const custom = () => (sid ? ctx.values._sezioni?.[sid]?.[f.key] : undefined);
  if (f.showIf || sid) ctx.updaters.push(() => { wrap.hidden = !!((f.showIf && !ctx.getEngine().visible(f.showIf)) || custom()?.hidden); });
  // etichette con {formule}, es. "Dadi vita · {@classe}", o rinominate dal giocatore
  const lbl = wrap.querySelector('.lbl');
  if (lbl && /\{[^{}]+\}/.test(f.label || '')) {
    ctx.updaters.push(() => { lbl.textContent = tValues(interpolate(tr(f.label), ctx.getEngine().resolver()).trim()); });
  } else if (lbl && sid) {
    ctx.updaters.push(() => { lbl.textContent = custom()?.label || tr(f.label) || f.key; });
  }
  return wrap;
}

function shieldIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 100 107');
  svg.setAttribute('class', 'shield-ico');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M50 5 C65 13 80 15 95 15 V50 C95 77 76 94 50 102 C24 94 5 77 5 50 V15 C20 15 35 13 50 5 Z');
  svg.append(p);
  return svg;
}

const raw = (f, ctx) => (ctx.values[f.key] === undefined ? defaultValue(f) : ctx.values[f.key]);
const label = (f, extra) => h('span', { class: 'lbl' }, tr(f.label) || f.key, extra);
const parseNum = (s) => (s === '' || s == null ? '' : Number(String(s).replace(',', '.')));

function subLine(f, ctx) {
  if (!f.sub) return null;
  const el = h('span', { class: 'sub' });
  const own = !['computed', 'skill'].includes(f.type);
  ctx.updaters.push(() => { el.textContent = tValues(interpolate(tr(f.sub), ctx.getEngine().resolver({ self: f, own }))); });
  return el;
}

function valueDisplay(getter, signed, cls = 'val', manualKey) {
  const el = h('output', { class: cls });
  return {
    el,
    update(engine) {
      const r = engine.safe(getter);
      const manual = manualKey && engine.manual(manualKey) !== undefined;
      el.classList.toggle('err', !r.ok);
      el.classList.toggle('manual', !!manual);
      el.textContent = r.ok ? (typeof r.value === 'string' ? tValues(tr(r.value)) : formatValue(r.value, signed)) : '⚠';
      el.title = !r.ok ? r.error : manual ? tr('Inserito a mano: tocca per cambiarlo o tornare al calcolo') : manualKey ? tr('Calcolato: tocca per inserirlo a mano') : '';
    },
  };
}

// Un valore calcolato diventa modificabile: un tocco apre una finestra dove
// scriverlo a mano (o tornare al calcolo automatico).
function makeEditable(el, ctx, { key, label: text, signed, auto }) {
  el.classList.add('editable');
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  const open = async () => {
    const autoEngine = new Engine(ctx.system, { ...ctx.values, _manuale: {} });
    const a = autoEngine.safe(() => auto(autoEngine));
    const current = ctx.getEngine().manual(key);
    const input = h('input', { class: 'input num', type: 'text', inputmode: 'decimal', value: current ?? '', placeholder: a.ok ? formatValue(a.value, signed) : '' });
    const r = await modal({
      title: text,
      body: h('div', { class: 'stack gap' },
        h('p', { class: 'muted small' }, a.ok ? tr('Calcolato automaticamente: {v}', { v: formatValue(a.value, signed) }) : tr('Il calcolo automatico non è disponibile.')),
        h('label', { class: 'stack' }, h('span', { class: 'lbl' }, tr('Valore a mano')), input)),
      actions: [
        current !== undefined ? { label: tr('Automatico'), value: 'auto' } : null,
        { label: tr('Annulla'), value: null },
        { label: tr('Salva'), value: 'save', cls: 'primary' },
      ].filter(Boolean),
    });
    if (!r) return;
    const typed = input.value.trim().replace('−', '-');
    let v;
    if (r === 'save' && typed !== '') v = /^[+-]?\d+([.,]\d+)?$/.test(typed) ? Number(typed.replace(',', '.')) : typed;
    const m = { ...(ctx.values._manuale || {}) };
    if (v === undefined) delete m[key]; else m[key] = v;
    ctx.set('_manuale', Object.keys(m).length ? m : undefined);
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return el;
}

// Casella che dalle impostazioni diventa un contatore (es. ispirazione): − numero + e un massimo
// facoltativo, salvato in "<chiave>_max". Prima era vero/falso: "vero" vale 1.
function checkCounter(f, ctx, wrap) {
  const maxKey = `${f.key}_max`;
  const maxOf = () => { const m = Math.floor(Number(ctx.values[maxKey])); return Number.isFinite(m) && m > 0 ? Math.min(99, m) : null; };
  const valOf = () => { const v = ctx.values[f.key]; const n = v === true ? 1 : Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
  const clamp = (n) => Math.max(0, Math.min(maxOf() ?? 99, Math.floor(Number(n)) || 0));
  const store = (n) => ctx.set(f.key, n > 0 ? n : undefined);
  const name = tr(f.label) || f.key;
  const step = (d) => { const n = clamp(valOf() + d); if (n === valOf()) return false; store(n); draw(); return true; };
  const minus = holdRepeat(h('button', { type: 'button', class: 'btn sq hold chk-ctr-btn', 'aria-label': tr('Diminuisci {nome}', { nome: name }) }, '−'), () => step(-1));
  const plus = holdRepeat(h('button', { type: 'button', class: 'btn sq hold chk-ctr-btn', 'aria-label': tr('Aumenta {nome}', { nome: name }) }, '+'), () => step(1));
  const input = h('input', { type: 'number', inputmode: 'numeric', min: 0, class: 'input chk-ctr-val', 'aria-label': name,
    onchange: (e) => { store(clamp(e.target.value)); draw(); } });
  const maxEl = h('span', { class: 'chk-ctr-max' });
  const box = h('div', { class: 'chk-ctr' });
  // un tocco sul nome: il massimo (vuoto = senza massimo)
  const editMax = async () => {
    const inp = h('input', { class: 'input num', type: 'number', inputmode: 'numeric', min: 1, max: 99, value: maxOf() ?? '', placeholder: '—' });
    const r = await modal({
      title: name,
      body: h('label', { class: 'stack' }, h('span', { class: 'lbl' }, tr('Massimo (facoltativo)')), inp, h('small', { class: 'hint' }, tr('Vuoto: senza massimo.'))),
      actions: [{ label: tr('Annulla'), value: null }, { label: tr('Salva'), value: 'save', cls: 'primary' }],
    });
    if (r !== 'save') return;
    const m = Math.floor(Number(inp.value));
    ctx.batch(tr('Massimo'), () => {
      ctx.set(maxKey, Number.isFinite(m) && m > 0 ? Math.min(99, m) : undefined);
      if (valOf() > (maxOf() ?? 99)) store(maxOf());
    });
    draw();
  };
  const draw = () => {
    const v = valOf();
    const m = maxOf();
    if (!isFocused(input)) input.value = v;
    input.style.setProperty('--d', String(Math.max(1, String(v).length)));
    maxEl.textContent = m != null ? `/ ${m}` : '';
  };
  // semplice: il nome (un tocco cambia il massimo) e, accanto, − numero +
  box.append(
    h('button', { type: 'button', class: 'chk-ctr-name', title: tr('Tocca per cambiare il massimo'), onclick: editMax }, name),
    h('span', { class: 'chk-ctr-row' }, minus, input, maxEl, plus));
  ctx.updaters.push(draw);
  wrap.append(box);
}

const FIELD_RENDERERS = {
  counters: renderCounters, // contatori liberi (extras.js)
  companions: renderCompanions, // compagni ed evocazioni (extras.js)
  text(f, ctx, wrap) {
    // con le proposte (es. classi) si mostra il nome tradotto ma si salva quello italiano
    const sugg = Array.isArray(f.suggestions) && f.suggestions.length;
    const shown = (v) => (sugg && f.suggestions.includes(v) ? tr(v) : v);
    const input = h('input', { type: 'text', class: 'input', value: shown(raw(f, ctx) ?? ''), placeholder: tr(f.placeholder) || '', oninput: (e) => ctx.set(f.key, sugg ? toStored(e.target.value) : e.target.value) });
    if (sugg) {
      wrap.append(h('div', { class: 'stack' }, label(f), combo(f, ctx, input)));
      return;
    }
    wrap.append(h('label', { class: 'stack' }, label(f), h('div', { class: 'row' }, input)));
  },

  textarea(f, ctx, wrap) {
    const ta = h('textarea', { class: 'input', rows: f.rows || 4, placeholder: tr(f.placeholder) || '', value: raw(f, ctx) ?? '', oninput: (e) => ctx.set(f.key, e.target.value) });
    wrap.append(h('label', { class: 'stack' }, label(f), ta));
  },

  // Testo formattato: si legge già impaginato, un clic lo apre in modifica.
  // La formattazione si scrive a mano: **grassetto**, *corsivo*, righe "- ".
  richtext(f, ctx, wrap) {
    const rt = inlineRichText({ get: () => String(raw(f, ctx) ?? ''), set: (v) => ctx.set(f.key, v), placeholder: tr(f.placeholder), rows: f.rows, label: tr(f.label) || f.key });
    wrap.append(h('div', { class: 'stack' }, f.label ? label(f) : null, ...rt));
  },

  number(f, ctx, wrap) {
    const input = h('input', { type: 'number', inputmode: 'decimal', step: 'any', class: 'input num', value: raw(f, ctx) ?? '', oninput: (e) => ctx.set(f.key, parseNum(e.target.value)) });
    // shield: il valore dentro uno scudo (es. la classe armatura)
    const row = h('div', { class: f.shield ? 'row shield-row' : 'row' }, f.shield ? shieldIcon() : null, input);
    wrap.append(h('label', { class: 'stack' }, label(f), row, subLine(f, ctx)));
  },

  stat(f, ctx, wrap) {
    const input = h('input', { type: 'number', inputmode: 'numeric', class: 'input stat-score', value: raw(f, ctx) ?? '', 'aria-label': tr(f.label), oninput: (e) => ctx.set(f.key, parseNum(e.target.value)) });
    const mod = valueDisplay(() => ctx.getEngine().mod(f), true, 'stat-mod', `${f.key}_mod`);
    makeEditable(mod.el, ctx, { key: `${f.key}_mod`, label: tr('Modificatore di {nome}', { nome: tr(f.label) }), signed: true, auto: (e) => e.mod(f) });
    ctx.updaters.push(() => mod.update(ctx.getEngine()));
    wrap.append(h('div', { class: 'stat-box' }, h('span', { class: 'lbl' }, tr(f.label)), mod.el, input, subLine(f, ctx)));
  },

  computed(f, ctx, wrap) {
    const d = valueDisplay(() => ctx.getEngine().value(f), f.signed, 'val', f.key);
    makeEditable(d.el, ctx, { key: f.key, label: String(tr(f.label) || f.key).replace(/\{[^{}]*\}/g, '').trim(), signed: f.signed, auto: (e) => e.value(f) });
    ctx.updaters.push(() => d.update(ctx.getEngine()));
    wrap.append(h('div', { class: 'stack' }, label(f), h('div', { class: 'row computed-row' }, d.el), subLine(f, ctx)));
  },

  skill(f, ctx, wrap) {
    const levels = Math.max(1, Number(f.levels) || 1);
    // input "number": il livello si scrive (es. Cyberpunk RED, 0–10) invece dei pallini
    const numeric = f.input === 'number';
    const top = Number(f.max) || 10;
    const pips = numeric
      ? h('input', { type: 'number', class: 'input skill-lvl', min: 0, max: top, inputmode: 'numeric', placeholder: '0', 'aria-label': tr('Livello'),
        oninput: (e) => { const n = parseNum(e.target.value); ctx.set(f.key, n === '' ? undefined : Math.max(0, Math.min(top, Math.floor(n)))); } })
      : h('button', { type: 'button', class: 'pips', title: tr('Competenza'), onclick: () => {
        const cur = toNum(raw(f, ctx));
        ctx.set(f.key, cur >= levels ? 0 : cur + 1);
      } });
    const d = valueDisplay(() => ctx.getEngine().value(f), f.signed !== false, 'skill-val', f.key);
    makeEditable(d.el, ctx, { key: f.key, label: String(f.label || f.key).replace(/\s*\([^()]*\)$/, ''), signed: f.signed !== false, auto: (e) => e.value(f) });
    const row = h('div', { class: 'skill-row' });
    ctx.updaters.push(() => {
      const cur = toNum(raw(f, ctx));
      if (numeric) { if (!isFocused(pips)) pips.value = cur || ''; } else {
        pips.replaceChildren(...Array.from({ length: levels }, (_, i) => h('span', { class: `pip${i < cur ? ' on' : ''}` })));
        pips.setAttribute('aria-label', tr('Livello competenza {n} di {tot}', { n: cur, tot: levels }));
      }
      d.update(ctx.getEngine());
      row.dataset.level = numeric ? String(cur > 0 ? 1 : 0) : String(Math.min(cur, 2));
      const n = parseFloat(String(d.el.textContent).replace('−', '-').replace(',', '.'));
      d.el.dataset.sign = n > 0 ? 'pos' : n < 0 ? 'neg' : 'zero';
    });
    // "Acrobazia (Des)" → nome + caratteristica in piccolo
    const m = /^(.*?)\s*\(([^()]+)\)$/.exec(tr(f.label) || '');
    const name = h('span', { class: 'skill-name' }, m ? m[1] : tr(f.label), m ? h('small', { class: 'skill-stat' }, m[2]) : null);
    // passive: valore passivo da mostrare sotto il nome (es. Percezione → percezione passiva)
    if (f.passive) {
      const pas = h('small', { class: 'skill-passive', title: tr('Valore passivo') });
      ctx.updaters.push(() => { const e = ctx.getEngine(); const r = e.safe(() => e.resolve(f.passive)); pas.textContent = r.ok ? tr('passiva {n}', { n: r.value }) : ''; });
      name.append(pas);
    }
    row.append(d.el, name, pips);
    wrap.append(row);
  },

  resource(f, ctx, wrap) {
    // emphasis: "primary" (es. punti ferita, in evidenza) o "compact" (es. dadi vita, più piccolo)
    if (f.emphasis) wrap.classList.add(`res-${f.emphasis}`);
    const input = h('input', { type: 'number', inputmode: 'numeric', class: 'input res-cur', 'aria-label': tr('{nome} attuali', { nome: tr(f.label) }), oninput: (e) => ctx.set(f.key, parseNum(e.target.value)) });
    // editableMax: se il massimo è un altro campo numerico (es. "@pf_max"), si modifica direttamente qui
    const maxRef = /^@([a-zA-Z_]\w*)$/.exec(String(f.max ?? '').trim())?.[1];
    const maxField = f.editableMax && maxRef ? allFields(ctx.system).find((x) => x.key === maxRef && x.type === 'number') : null;
    const maxInput = maxField ? h('input', {
      type: 'number', inputmode: 'numeric', class: 'input res-max-input', 'aria-label': tr('{nome}: massimo', { nome: tr(f.label) }), title: tr('Massimo: tocca per cambiarlo'),
      oninput: (e) => ctx.set(maxField.key, parseNum(e.target.value)),
      // con un effetto sul massimo (es. PF massimi +5) si vede il totale; toccandolo torna il valore base
      onfocus: (e) => { if (ctx.getEngine().bonus(maxField.key)) e.target.value = raw(maxField, ctx) ?? ''; },
      onblur: () => ctx.updaters.forEach((u) => u()),
    }) : null;
    const max = h('span', { class: `res-max${maxInput ? ' res-max-edit' : ''}` });
    const maxText = maxInput ? null : max;
    if (maxInput) max.append('/', maxInput);
    // temp: campo numerico dei punti temporanei (es. "pf_temp"): si mostrano nel contatore,
    // separati, e il − li consuma prima dei punti normali
    const tempKey = f.temp && allFields(ctx.system).some((x) => x.key === f.temp) ? f.temp : null;
    const tempVal = () => Math.max(0, toNum(ctx.values[tempKey] ?? 0));
    const tempInput = tempKey ? h('input', {
      type: 'number', inputmode: 'numeric', min: 0, class: 'input res-temp-input', 'aria-label': tr('Punti temporanei'), placeholder: '0',
      oninput: (e) => { const n = parseNum(e.target.value); ctx.set(tempKey, n > 0 ? n : undefined); },
    }) : null;
    const temp = tempKey ? h('label', { class: 'res-temp', title: tr('Punti temporanei: si perdono per primi') }, h('span', {}, '+'), tempInput, h('small', {}, tr('temporanei'))) : null;
    const bar = h('div', { class: 'bar' }, h('div', { class: 'bar-fill' }), tempKey ? h('div', { class: 'bar-temp' }) : null);
    // un passo di +1/−1; si ferma a 0 e al massimo (restituisce false)
    const step = (d) => {
      if (d < 0 && tempKey && tempVal() > 0) { // il danno toglie prima i temporanei
        const t = tempVal() - 1;
        ctx.set(tempKey, t > 0 ? t : undefined);
        return true;
      }
      const eng = ctx.getEngine();
      const cur = toNum(eng.value(f));
      const mx = eng.safe(() => toNum(eng.max(f)));
      const next = Math.max(0, mx.ok ? Math.min(mx.value, cur + d) : cur + d);
      if (next === cur) return false;
      ctx.set(f.key, next);
      return true;
    };
    const draw = () => {
      const eng = ctx.getEngine();
      const cur = eng.safe(() => eng.value(f));
      const mx = eng.safe(() => eng.max(f));
      if (!isFocused(input)) input.value = cur.ok ? cur.value : '';
      // i campi sono larghi quanto le cifre (anche con PF a 3–4 cifre su schermi stretti)
      const digits = Math.max(2, String(cur.ok ? cur.value : '').length, String(mx.ok ? formatValue(mx.value) : '').length);
      input.parentElement?.style.setProperty('--digits', String(digits));
      if (maxText) {
        maxText.textContent = mx.ok ? `/ ${formatValue(mx.value)}` : '/ ⚠';
        maxText.title = mx.ok ? '' : mx.error;
      } else if (!isFocused(maxInput)) maxInput.value = mx.ok ? mx.value : '';
      const pct = mx.ok && mx.value > 0 && cur.ok ? Math.max(0, Math.min(100, (cur.value / mx.value) * 100)) : 0;
      bar.dataset.level = pct <= 25 ? 'low' : pct <= 50 ? 'mid' : 'ok';
      if (tempKey) {
        // con i temporanei la barra si allunga: massimo + temporanei, e il pezzo in più ha un altro colore
        const t = tempVal();
        const total = bar._lock ?? (mx.ok ? Math.max(mx.value, cur.ok ? cur.value : 0) + t : 0);
        bar.firstChild.style.width = total > 0 && cur.ok ? `${Math.max(0, Math.min(100, (cur.value / total) * 100))}%` : `${pct}%`;
        bar.lastChild.style.width = total > 0 ? `${(t / total) * 100}%` : '0%';
        if (!isFocused(tempInput)) tempInput.value = t || '';
        temp.classList.toggle('on', t > 0);
      } else bar.firstChild.style.width = `${pct}%`;
    };
    bar._redraw = draw;
    ctx.updaters.push(draw);
    wrap.append(h('div', { class: 'stack' }, temp ? h('div', { class: 'res-head' }, label(f), temp) : label(f),
      h('div', { class: 'res' }, ...(() => {
        const minus = holdRepeat(h('button', { type: 'button', class: 'btn sq hold', 'aria-label': tr('Diminuisci') }, '−'), () => step(-1));
        const plus = holdRepeat(h('button', { type: 'button', class: 'btn sq hold', 'aria-label': tr('Aumenta') }, '+'), () => step(1));
        // in evidenza (i PF): − numero / massimo + in un'unica pillola
        const core = f.emphasis === 'primary' ? [h('div', { class: 'res-pill' }, minus, input, max, plus)] : [minus, input, max, plus];
        return [...core, h('button', { type: 'button', class: 'btn ghost sq small', title: tr('Riporta al massimo'), onclick: () => ctx.set(f.key, undefined) }, '↺')];
      })()),
      ctx.print ? bar : dragBar(bar, f, ctx, tempKey ? tempVal : null, tempKey)));
  },

  // File audio (es. musiche o effetti nelle note): salvati nel browser come le immagini, con un
  // piccolo lettore per ognuno (play/pausa, avanzamento, durata), rinomina ed elimina.
  audio(f, ctx, wrap) {
    const MAX_MB = 10;
    const box = h('div', { class: 'audio-list' });
    const items = () => (Array.isArray(raw(f, ctx)) ? raw(f, ctx) : []);
    const save = (next) => { ctx.set(f.key, next.length ? next : undefined); draw(); };
    let players = []; // lettori attuali: si chiudono quando la lista si ridisegna
    const fmt = (s) => fmtTime(s);
    const add = async () => {
      const file = await pickFile('audio/*');
      if (!file) return;
      if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)$/i.test(file.name)) { toast(tr('Il file non è un audio'), 'error'); return; }
      if (file.size > MAX_MB * 1024 * 1024) { toast(tr('File troppo pesante: massimo {n} MB', { n: MAX_MB }), 'error', 4500); return; }
      const id = `a${newImageId().slice(1)}`;
      try { await putImage(id, file); } catch (e) { toast(tr('Audio non salvato: {err}', { err: e.message }), 'error', 5000); return; }
      save([...items(), { audioId: id, nome: file.name.replace(/\.[^.]+$/, ''), size: file.size }]);
      toast(tr('Audio aggiunto'), 'ok');
    };
    const row = (it, i) => {
      const audio = new Audio();
      audio.preload = 'metadata';
      const playBtn = h('button', { type: 'button', class: 'audio-play', 'aria-label': tr('Riproduci') }, icon('play'));
      const seek = h('input', { type: 'range', class: 'audio-seek', min: 0, max: 1000, value: 0, step: 1, 'aria-label': tr('Posizione') });
      const time = h('span', { class: 'audio-time' }, '0:00');
      const name = h('span', { class: 'audio-name' }, it.nome || tr('Senza nome'));
      let ready = false;
      const load = async () => {
        if (ready) return true;
        try { audio.src = await imageUrl(it.audioId); ready = true; return true; } catch { el.classList.add('audio-missing'); toast(tr('Audio non disponibile su questo dispositivo'), 'error'); return false; }
      };
      // solo la parte scelta col taglio (da → a); tempi mostrati relativi all'inizio
      const part = () => trimRange(it, audio.duration);
      const sync = () => {
        const { start, end, len, cut } = part();
        const known = Number.isFinite(audio.duration) && audio.duration > 0;
        const cur = Math.max(0, Math.min(len, audio.currentTime - start));
        time.textContent = `${fmt(known ? cur : NaN)} / ${fmt(known ? len : NaN)}`;
        el.classList.toggle('audio-cut', known && cut);
        if (known && !isFocused(seek)) seek.value = String(Math.round((cur / len) * 1000));
        if (known && !audio.paused && audio.currentTime >= end) { audio.pause(); audio.currentTime = start; }
        el.classList.toggle('playing', !audio.paused);
        playBtn.replaceChildren(icon(audio.paused ? 'play' : 'pause'));
        playBtn.setAttribute('aria-label', audio.paused ? tr('Riproduci') : tr('Pausa'));
      };
      playBtn.addEventListener('click', async () => {
        if (!(await load())) return;
        if (audio.paused) {
          const { start, end } = part();
          if (audio.currentTime < start || audio.currentTime >= end - 0.05) audio.currentTime = start;
          document.dispatchEvent(new CustomEvent('gdr-audio-play', { detail: audio })); // gli altri audio si fermano
          audio.play().catch(() => toast(tr('Questo audio non si può riprodurre'), 'error'));
        } else audio.pause();
      });
      // un solo audio alla volta
      const stopOthers = (e) => { if (e.detail !== audio && !audio.paused) audio.pause(); };
      document.addEventListener('gdr-audio-play', stopOthers);
      players.push(() => { audio.pause(); audio.removeAttribute('src'); document.removeEventListener('gdr-audio-play', stopOthers); });
      seek.addEventListener('input', async () => { if (!(await load())) return; if (Number.isFinite(audio.duration)) { const { start, len } = part(); audio.currentTime = start + (Number(seek.value) / 1000) * len; } });
      ['timeupdate', 'loadedmetadata', 'play', 'pause', 'ended'].forEach((ev) => audio.addEventListener(ev, sync));
      audio.addEventListener('ended', () => { audio.currentTime = part().start; sync(); });
      // con l'audio tagliato timeupdate è troppo lento: si controlla la fine a ogni fotogramma
      let raf = 0;
      const watch = () => { sync(); if (!audio.paused) raf = requestAnimationFrame(watch); };
      audio.addEventListener('play', () => { if (part().cut) raf = requestAnimationFrame(watch); });
      audio.addEventListener('pause', () => cancelAnimationFrame(raf));
      const trim = async () => {
        audio.pause();
        let blob;
        try { blob = await getImage(it.audioId); } catch { blob = null; }
        if (!blob) { toast(tr('Audio non disponibile su questo dispositivo'), 'error'); return; }
        let r;
        try { r = await trimAudio(blob, it); } catch (e) { toast(e.message, 'error'); return; }
        if (!r) return;
        const next = [...items()];
        const { da, a, ...rest } = next[i]; // eslint-disable-line no-unused-vars
        next[i] = { ...rest, ...(r.da !== undefined ? { da: r.da } : {}), ...(r.a !== undefined ? { a: r.a } : {}) };
        save(next);
        toast(r.da !== undefined || r.a !== undefined ? tr('Audio tagliato') : tr('Audio intero ripristinato'), 'ok');
      };
      const rename = async () => {
        const input = h('input', { class: 'input', type: 'text', value: it.nome || '' });
        const r = await modal({ title: tr('Rinomina audio'), body: h('label', { class: 'stack' }, h('span', { class: 'lbl' }, tr('Nome')), input),
          actions: [{ label: tr('Annulla'), value: null }, { label: tr('Salva'), value: 'ok', cls: 'primary' }] });
        if (r !== 'ok') return;
        const next = [...items()]; next[i] = { ...next[i], nome: input.value.trim() || it.nome }; save(next);
      };
      const remove = async () => {
        if (!(await confirmDialog(tr('Eliminare l\'audio?'), tr('"{nome}" verrà tolto dalle note.', { nome: it.nome || tr('Senza nome') }), tr('Elimina'), true))) return;
        audio.pause();
        document.removeEventListener('gdr-audio-play', stopOthers);
        save(items().filter((_, j) => j !== i));
      };
      const el = h('div', { class: 'audio-row' },
        playBtn,
        h('div', { class: 'audio-main' }, h('div', { class: 'audio-head' }, name, time), seek),
        // pulsanti in fila; sugli schermi stretti diventano un menu ⋯
        ctx.print ? null : h('div', { class: 'audio-acts' },
          h('button', { type: 'button', class: 'btn ghost sq small', title: tr('Taglia'), 'aria-label': tr('Taglia'), onclick: trim }, icon('cut')),
          h('button', { type: 'button', class: 'btn ghost sq small', title: tr('Rinomina'), 'aria-label': tr('Rinomina'), onclick: rename }, icon('edit')),
          h('button', { type: 'button', class: 'btn ghost sq small danger', title: tr('Elimina'), 'aria-label': tr('Elimina'), onclick: remove }, icon('trash'))),
        ctx.print ? null : h('div', { class: 'audio-more' }, menuButton([
          { label: tr('Taglia'), icon: 'cut', onClick: trim },
          { label: tr('Rinomina'), icon: 'edit', onClick: rename },
          { label: tr('Elimina'), icon: 'trash', danger: true, onClick: remove },
        ], { title: tr('Azioni per {nome}', { nome: it.nome || tr('Senza nome') }) })));
      // durata appena possibile, senza far partire l'audio
      load().then((ok) => ok && sync());
      return el;
    };
    const draw = () => {
      players.forEach((stop) => stop());
      players = [];
      const list = items();
      box.replaceChildren(...[
        ...list.map(row),
        list.length ? null : h('p', { class: 'muted small feats-empty' }, tr(f.placeholder) || tr('Nessun audio.')),
        ctx.print ? null : h('button', { type: 'button', class: 'btn small add-row', onclick: add }, icon('music'), h('span', {}, tr('Carica audio'))),
      ].filter(Boolean));
    };
    draw();
    wrap.append(h('div', { class: 'stack' }, f.label ? label(f) : null, box));
  },

  // Tiri contro morte: successi (verdi) e fallimenti (rossi). Con 3 successi il
  // personaggio è stabile e i tiri si azzerano; con 3 fallimenti compare il teschio.
  // Dadi vita: un solo riquadro con una riga per classe (dado in evidenza, nome, rimasti/totale).
  // Se la classe non è tra quelle note, il dado si sceglie toccandolo.
  hitdice(f, ctx, wrap) {
    const fieldOf = (k) => allFields(ctx.system).find((x) => x.key === k);
    const rows = (f.rows || []).map((r) => {
      const dice = fieldOf(r.count);
      const choice = r.choice ? fieldOf(r.choice) : null;
      const maxField = r.maxKey ? fieldOf(r.maxKey) : null;
      if (!dice) return null;
      // il dado: da solo è quello della classe; toccandolo se ne sceglie un altro
      const die = h('span', { class: 'hd-die' });
      const pick = choice ? h('select', { class: 'hd-die hd-pick', 'aria-label': tr('Dado vita'), title: tr('Dado vita: tocca per cambiarlo'),
        onchange: (e) => {
          const eng = ctx.getEngine();
          const auto = r.choiceAuto ? eng.safe(() => evalName(eng, r.choiceAuto)) : null;
          if (auto?.ok && auto.value && auto.value === e.target.value) { // di nuovo il dado della classe
            ctx.set(choice.key, undefined);
            if (r.choiceTag) ctx.set(r.choiceTag, undefined);
            return;
          }
          ctx.set(choice.key, e.target.value);
          if (r.choiceTag) ctx.set(r.choiceTag, evalName(eng, r.tag || '""'));
        } }, (choice.options || []).map((o) => h('option', { value: o }, o))) : null;
      const name = h('span', { class: 'hd-name' });
      const cur = h('input', { type: 'number', inputmode: 'numeric', class: 'input hd-cur', 'aria-label': tr('Dadi vita rimasti'), oninput: (e) => ctx.set(dice.key, parseNum(e.target.value)) });
      // il massimo: di solito il livello della classe; si può scrivere a mano (vuoto = di nuovo il livello)
      const maxInput = maxField ? h('input', { type: 'number', inputmode: 'numeric', min: 0, class: 'input hd-max-input', 'aria-label': tr('Dadi vita massimi'), title: tr('Massimo: tocca per cambiarlo (vuoto = livello della classe)'),
        oninput: (e) => { const n = parseNum(e.target.value); ctx.set(maxField.key, n > 0 ? n : undefined); },
        onchange: (e) => { // finito di scrivere: se è uguale al livello torna automatico
          const eng = ctx.getEngine();
          const auto = r.auto ? eng.safe(() => toNum(evalName(eng, r.auto))) : null;
          if (auto?.ok && parseNum(e.target.value) === auto.value) ctx.set(maxField.key, undefined);
        } }) : null;
      const max = h('span', { class: 'hd-max' }, maxInput ? ['/', maxInput] : null);
      const step = (d) => {
        const eng = ctx.getEngine();
        const c = toNum(eng.value(dice));
        const mx = eng.safe(() => toNum(eng.max(dice)));
        const next = Math.max(0, mx.ok ? Math.min(mx.value, c + d) : c + d);
        if (next === c) return false;
        ctx.set(dice.key, next);
        return true;
      };
      const el = h('div', { class: 'hd-row' },
        die, pick,
        h('div', { class: 'hd-main' }, name, h('div', { class: 'hd-count' },
          holdRepeat(h('button', { type: 'button', class: 'btn sq hold', 'aria-label': tr('Usa un dado vita') }, '−'), () => step(-1)),
          cur, max,
          holdRepeat(h('button', { type: 'button', class: 'btn sq hold', 'aria-label': tr('Recupera un dado vita') }, '+'), () => step(1)))));
      ctx.updaters.push(() => {
        const eng = ctx.getEngine();
        el.hidden = !!(r.showIf && !eng.visible(r.showIf));
        const d = eng.safe(() => String(eng.value(fieldOf(r.die)) || ''));
        const canPick = !!(pick && (!r.choiceIf || eng.visible(r.choiceIf)));
        die.textContent = d.ok ? d.value : '?';
        die.hidden = canPick;
        if (pick) {
          pick.hidden = !canPick;
          if (!isFocused(pick)) pick.value = d.ok ? d.value : '';
          pick.classList.toggle('manual', !!(r.changed && eng.visible(r.changed)));
        }
        const n = r.name ? eng.safe(() => String(evalName(eng, r.name))) : { ok: true, value: '' };
        name.textContent = n.ok ? tValues(n.value) : '';
        name.hidden = !name.textContent;
        name.title = name.textContent;
        const c = eng.safe(() => eng.value(dice));
        const mx = eng.safe(() => eng.max(dice));
        if (!isFocused(cur)) cur.value = c.ok ? c.value : '';
        if (maxInput) {
          if (!isFocused(maxInput)) maxInput.value = mx.ok ? mx.value : '';
          const auto = r.auto ? eng.safe(() => evalName(eng, r.auto)) : null;
          const own = toNum(ctx.values[maxField.key] ?? 0);
          maxInput.classList.toggle('manual', own > 0 && !(auto?.ok && toNum(auto.value) === own));
          maxInput.placeholder = auto?.ok ? auto.value : '';
        } else max.textContent = mx.ok ? `/ ${formatValue(mx.value)}` : '/ ⚠';
      });
      return el;
    }).filter(Boolean);
    const all = () => (f.rows || []).map((r) => r.count).filter((k) => fieldOf(k));
    wrap.append(h('div', { class: 'stack hd' },
      h('div', { class: 'hd-head' }, label(f),
        h('button', { type: 'button', class: 'btn ghost sq small', title: tr('Recupera tutti i dadi vita'), 'aria-label': tr('Recupera tutti i dadi vita'),
          onclick: () => all().forEach((k) => ctx.set(k, undefined)) }, '↺')),
      ...rows));
  },

  deathsaves(f, ctx, wrap) {
    const okKey = f.success || 'morte_ok';
    const koKey = f.fail || 'morte_ko';
    const cur = (k) => Math.max(0, Math.min(3, toNum(ctx.values[k] ?? 0)));
    const reset = () => { ctx.set(okKey, undefined); ctx.set(koKey, undefined); };
    const tap = (key, i) => {
      if (box.classList.contains('ds-dead') || box.classList.contains('ds-stable')) return; // durante l'animazione
      const next = cur(key) === i + 1 ? i : i + 1;
      ctx.set(key, next || undefined);
      if (next < 3 || ctx.print) return;
      if (key === okKey) {
        box.classList.add('ds-stable');
        toast(tr('Stabilizzato: i tiri contro morte si azzerano'), 'ok', 3000);
        setTimeout(() => { box.classList.remove('ds-stable'); reset(); }, 900);
      } else {
        // tre fallimenti: al posto dei pallini spuntano tre teschietti, poi tutto si azzera
        box.classList.add('ds-dead');
        ko.dots.forEach((d, i) => setTimeout(() => d.replaceChildren(skullIcon()), i * 160));
        toast(tr('Tre fallimenti: il personaggio è morto. I tiri contro morte si azzerano.'), 'error', 3500);
        setTimeout(() => { box.classList.remove('ds-dead'); ko.dots.forEach((d) => d.replaceChildren()); reset(); }, 2000);
      }
    };
    const line = (key, cls, text) => {
      const dots = [0, 1, 2].map((i) => h('button', { type: 'button', class: `dot ds-${cls}`, 'aria-label': `${text}: ${i + 1}`, onclick: () => tap(key, i) }));
      return { key, dots, el: h('div', { class: 'ds-row' }, h('span', { class: 'ds-lbl' }, text), h('div', { class: 'dots' }, dots)) };
    };
    const ok = line(okKey, 'ok', tr('Successi'));
    const ko = line(koKey, 'ko', tr('Fallimenti'));
    const box = h('div', { class: 'ds' }, ok.el, ko.el);
    ctx.updaters.push(() => { for (const r of [ok, ko]) { const c = cur(r.key); r.dots.forEach((d, i) => d.classList.toggle('on', i < c)); } });
    wrap.append(h('div', { class: 'stack ds-box' }, label(f), box));
  },

  dots(f, ctx, wrap) {
    // il numero di pallini può dipendere da altri campi (es. slot in base a classe e livello)
    const box = h('div', { class: 'dots', role: 'group', 'aria-label': tr(f.label) });
    let buttons = [];
    let shown = -1;
    ctx.updaters.push(() => {
      const eng = ctx.getEngine();
      const r = eng.safe(() => eng.max(f));
      const max = Math.max(0, Math.min(30, r.ok ? r.value : 5));
      if (max !== shown) {
        shown = max;
        box.style.setProperty('--n', String(Math.max(1, max))); // per rimpicciolire i pallini se non c'è spazio
        buttons = Array.from({ length: max }, (_, i) => h('button', {
          type: 'button', class: 'dot', 'aria-label': `${i + 1}`,
          onclick: () => { const cur = Math.min(toNum(raw(f, ctx)), shown); ctx.set(f.key, cur === i + 1 ? i : i + 1); },
        }));
        box.replaceChildren(...buttons);
      }
      const cur = toNum(raw(f, ctx));
      buttons.forEach((b, i) => b.classList.toggle('on', i < cur));
      lbl.classList.toggle('manual', eng.manual(`${f.key}_max`) !== undefined); // massimo cambiato a mano
    });
    const lbl = label(f);
    wrap.append(h('div', { class: 'stack' }, lbl, box));
  },

  checkbox(f, ctx, wrap) {
    if (f.counterOption && ctx.options?.[f.counterOption]) { checkCounter(f, ctx, wrap); return; }
    // Interruttore a "carta": tutta l'area è cliccabile e lo stato si vede a colpo d'occhio.
    const input = h('input', { type: 'checkbox', class: 'toggle-input', checked: !!raw(f, ctx), onchange: (e) => ctx.set(f.key, e.target.checked) });
    wrap.append(h('label', { class: 'toggle' }, input,
      h('span', { class: 'toggle-box', 'aria-hidden': 'true' }, icon('check')),
      h('span', { class: 'toggle-text' }, tr(f.label) || f.key)));
  },

  select(f, ctx, wrap) {
    const sel = h('select', { class: 'input', onchange: (e) => ctx.set(f.key, e.target.value) },
      (f.options || []).map((o) => h('option', { value: o }, tr(o) || '—')));
    sel.value = raw(f, ctx) ?? '';
    wrap.append(h('label', { class: 'stack' }, label(f), sel, subLine(f, ctx)));
  },

  image(f, ctx, wrap) {
    const box = h('div', { class: 'img-box' });
    const draw = () => {
      const src = raw(f, ctx);
      box.replaceChildren(
        src ? h('img', { src, alt: tr(f.label) || tr('Immagine') }) : h('span', { class: 'img-ph' }, icon('upload'), tr('Carica immagine')),
        // con l'immagine: tre pulsanti tondi a icona (cambia, ritaglia, rimuovi); senza: "Scegli"
        h('div', { class: `img-actions${src ? ' img-actions-icons' : ''}` }, src ? [
          h('button', { type: 'button', class: 'img-btn', title: tr('Cambia'), 'aria-label': tr('Cambia'), onclick: choose }, icon('image')),
          h('button', { type: 'button', class: 'img-btn', title: tr('Ritaglia'), 'aria-label': tr('Ritaglia'), onclick: recrop }, icon('crop')),
          h('button', { type: 'button', class: 'img-btn danger', title: tr('Rimuovi'), 'aria-label': tr('Rimuovi'), onclick: remove }, icon('trash')),
        ] : h('button', { type: 'button', class: 'btn small', onclick: choose }, tr('Scegli'))));
    };
    // l'originale (ridotto) resta nell'archivio immagini, così si può ritagliare di nuovo
    const origKey = `${f.key}__orig`;
    // (l'originale non si cancella dall'archivio: un personaggio duplicato potrebbe usarlo ancora)
    const dropOrig = () => ctx.set(origKey, undefined);
    const remove = () => { dropOrig(); ctx.set(f.key, undefined); draw(); };
    const choose = async () => {
      const file = await pickFile('image/*');
      if (!file) return;
      let url = '';
      try {
        const blob = await compressImage(file, 1600, 0.9);
        url = URL.createObjectURL(blob);
        const cut = await cropImage(url);
        if (!cut) return;
        dropOrig();
        const id = newImageId();
        try { await putImage(id, blob); ctx.set(origKey, id); } catch { /* senza archivio: si potrà ritagliare solo l'immagine salvata */ }
        ctx.set(f.key, cut);
        draw();
      } catch (e) { toast(e.message, 'error'); } finally { if (url) URL.revokeObjectURL(url); }
    };
    const recrop = async () => {
      let url = '';
      try {
        const id = ctx.values[origKey];
        const blob = id ? await getImage(id).catch(() => null) : null;
        url = blob ? URL.createObjectURL(blob) : '';
        const cut = await cropImage(url || raw(f, ctx));
        if (cut) { ctx.set(f.key, cut); draw(); }
      } catch (e) { toast(e.message, 'error'); } finally { if (url) URL.revokeObjectURL(url); }
    };
    draw();
    wrap.append(h('div', { class: 'stack' }, label(f), box));
  },

  // Privilegi: voci che si aprono e chiudono, con descrizione formattata,
  // contatore degli usi, tabella di contatori e un livello di sotto-privilegi.
  // Riepilogo di ciò che si consuma: slot incantesimo e usi/contatori dei privilegi, tutto in un
  // riquadro (le modifiche valgono anche nelle loro tab). Non calcola niente: mostra e permette di segnare.
  resources(f, ctx, wrap) {
    const box = h('div', { class: 'rsc' });
    const sys = ctx.system;
    const sectionOf = (fld) => sys.sections.find((s) => (s.fields || []).includes(fld));
    // slot: i campi a pallini "slot_1"… e "slot2_1"… (seconda classe), con lo stesso disegno della tab Incantesimi
    const slotFields = allFields(sys).filter((x) => x.type === 'dots' && /^slot2?_\d$/.test(x.key));
    const slotRows = slotFields.map((sf) => {
      const row = h('div', { class: 'rsc-slot' });
      FIELD_RENDERERS.dots(sf, ctx, row);
      return { sf, row, sec: sectionOf(sf) };
    });
    const featFields = allFields(sys).filter((x) => x.type === 'features' && !x.variant);
    const featBox = h('div', { class: 'rsc-feats' });
    const slotBox = h('div', { class: 'rsc-slots' }, slotRows.map((r) => r.row));
    const head = (text) => h('h4', { class: 'rsc-h' }, text);
    const slotHead = head(tr('Slot incantesimo'));
    const featHead = head(tr('Usi dei privilegi'));
    const actHead = head(tr('Azioni disponibili'));
    const actBox = h('div', { class: 'act' });
    // contatori liberi del giocatore (frecce, cariche…), sotto gli usi dei privilegi
    const ctrField = f.counters ? allFields(sys).find((x) => x.key === f.counters && x.type === 'counters') : null;
    const ctrHead = ctrField ? head(tr('Contatori')) : null;
    const ctrBox = ctrField ? h('div', { class: 'f f-counters rsc-ctrs' }) : null;
    if (ctrField) renderCounters(ctrField, ctx, ctrBox);
    const hasCounters = () => Array.isArray(ctx.values[f.counters]) && ctx.values[f.counters].length > 0;
    box.append(slotHead, slotBox, featHead, featBox, ctrHead || '', ctrBox || '', actHead, actBox);
    wrap.append(box);
    // su carta è già nelle altre sezioni; e si può togliere dalle impostazioni della scheda.
    // Restano solo i contatori, se ce ne sono (non sono altrove nella scheda)
    if (ctx.print || ctx.options?.noResources) {
      box.replaceChildren(...(ctrField ? [ctrHead, ctrBox] : []));
      ctx.updaters.push(() => { if (!hasCounters()) wrap.closest('.sec')?.remove(); });
      return;
    }

    let sig = '';
    let goTo = () => {};
    ctx.updaters.push(() => {
      const eng = ctx.getEngine();
      // slot visibili: quelli sbloccati (e della seconda classe solo col multiclasse)
      let anySlot = false;
      const multi = !!ctx.values.multiclasse;
      for (const { sf, row, sec } of slotRows) {
        const vis = (!sf.showIf || eng.visible(sf.showIf)) && (!sec?.showIf || eng.visible(sec.showIf));
        row.hidden = !vis;
        anySlot ||= vis;
        const lbl = row.querySelector('.lbl');
        if (lbl && multi) {
          const cls = tValues(String((sf.key.startsWith('slot2') ? ctx.values.classe_2 : ctx.values.classe) || ''));
          lbl.textContent = `${tr(sf.label)}${cls ? ` · ${cls}` : ''}`;
        }
      }
      slotHead.hidden = slotBox.hidden = !anySlot;
      // usi e contatori: si ridisegna solo se cambiano
      const entries = [];
      for (const ff of featFields) {
        if (ff.showIf && !eng.visible(ff.showIf)) continue;
        const sec = sectionOf(ff);
        if (sec?.showIf && !eng.visible(sec.showIf)) continue;
        const items = (Array.isArray(ctx.values[ff.key]) ? ctx.values[ff.key] : []).map((x) => normalizeFeature(x));
        items.forEach((it, i) => {
          const walk = (x, path) => {
            if (x.usi) entries.push({ ff, path, name: x.nome || tr('Senza nome'), max: x.usi, used: x.usati, recharge: x.ricarica });
            x.contatori.forEach((c, k) => {
              const mx = counterMax(eng, c);
              if (mx.ok && mx.value > 0) entries.push({ ff, path, k, name: `${x.nome || tr('Senza nome')} · ${c.nome || tr('Contatore')}`, max: mx.value, used: Math.min(c.usati, mx.value), recharge: c.ricarica });
            });
          };
          walk(it, [i]);
          it.figli.forEach((ch, j) => walk(ch, [i, j]));
        });
      }
      const next = JSON.stringify(entries.map((e) => [e.ff.key, e.path, e.k, e.name, e.max, e.used, e.recharge]));
      if (next !== sig) {
        sig = next;
        const save = (e, used) => {
          const list = (Array.isArray(ctx.values[e.ff.key]) ? ctx.values[e.ff.key] : []).map((x) => normalizeFeature(x));
          const it = e.path.length === 2 ? list[e.path[0]]?.figli[e.path[1]] : list[e.path[0]];
          if (!it) return;
          if (e.k === undefined) it.usati = used; else it.contatori[e.k].usati = used;
          ctx.set(e.ff.key, list);
        };
        const current = (e) => {
          const list = Array.isArray(ctx.values[e.ff.key]) ? ctx.values[e.ff.key] : [];
          const raw = e.path.length === 2 ? list[e.path[0]]?.figli?.[e.path[1]] : list[e.path[0]];
          const it = raw ? normalizeFeature(raw, e.path.length - 1) : null;
          return it ? Math.min(e.max, e.k === undefined ? it.usati : (it.contatori[e.k]?.usati ?? 0)) : 0;
        };
        // toccando il nome si va al privilegio nella sua tab (come con la ricerca)
        goTo = (e) => {
          const root = wrap.closest('.sheet');
          const find = () => {
            const sec = root?.querySelector(`.sec[data-sec="${sectionOf(e.ff)?.id}"]`);
            const parent = sec ? [...sec.querySelectorAll('.feats > .feat')][e.path[0]] : null;
            return { parent, child: e.path.length === 2 ? parent?.querySelectorAll('.feat-child')[e.path[1]] : null };
          };
          let { parent, child } = find();
          // sotto-privilegio dentro un privilegio chiuso: prima si apre il privilegio
          if (e.path.length === 2 && !child && parent) {
            parent.querySelector('.feat-toggle')?.click();
            ({ parent, child } = find());
          }
          const el = child || parent;
          if (el) reveal(root, { el, name: '', where: '', tab: '' });
        };
        featBox.replaceChildren(...entries.map((e) => h('div', { class: 'rsc-row' },
          h('button', { type: 'button', class: 'rsc-name', title: tr('Vai al privilegio'), onclick: () => goTo(e) }, e.name),
          usesControl({ max: e.max, used: e.used, recharge: e.recharge, label: e.name, getUsed: () => current(e), onChange: (u) => save(e, u) }))));
      }
      featHead.hidden = featBox.hidden = !entries.length;
      const anyAction = drawActions(eng);
      // niente da mostrare: la sezione sparisce
      const sec = wrap.closest('.sec');
      if (sec) sec.hidden = !anySlot && !entries.length && !anyAction && !ctrField;
    });

    // ---- azioni disponibili: attacchi, incantesimi preparati e trucchetti, privilegi con "Si usa con".
    // Solo un promemoria di cosa si può fare: niente tiri né calcoli. Ogni voce si può nascondere.
    const ACTION_FILTERS = ['Azione', 'Azione bonus', 'Reazione', 'Altro'];
    const ACTION_SHORT = { 'Azione bonus': 'Bonus' };
    let filter = '', expanded = false, actSig = '';
    const SHOWN = 6; // oltre queste, "Mostra tutte"
    const kindOfTime = (txt) => {
      const x = String(txt || '').toLowerCase();
      if (/reazion|reaction/.test(x)) return 'Reazione';
      if (/bonus/.test(x)) return 'Azione bonus';
      if (/azion|action/.test(x)) return 'Azione';
      return 'Altro';
    };
    const hiddenList = () => (Array.isArray(ctx.values._azioni_nascoste) ? ctx.values._azioni_nascoste : []);
    const collectActions = (eng) => {
      const out = [];
      const visibleSec = (fld) => { const sec = sectionOf(fld); return (!fld.showIf || eng.visible(fld.showIf)) && (!sec?.showIf || eng.visible(sec.showIf)); };
      // attacchi
      const atkField = allFields(sys).find((x) => x.key === 'attacchi');
      if (atkField && visibleSec(atkField)) {
        (Array.isArray(ctx.values.attacchi) ? ctx.values.attacchi : []).forEach((r, i) => {
          const name = String(r?.nome || '').trim();
          if (!name) return;
          const sub = [r.colpire, r.danni].map((v) => String(v || '').trim()).filter(Boolean).join(' · ');
          out.push({ id: `atk:${name.toLowerCase()}`, kind: 'atk', type: 'Azione', name, sub, go: { fld: atkField, i } });
        });
      }
      // incantesimi: solo trucchetti, preparati e "sempre preparati"
      for (const sf of allFields(sys).filter((x) => x.type === 'list' && /^incantesimi(_\d)?$/.test(x.key))) {
        if (!visibleSec(sf)) continue;
        (Array.isArray(ctx.values[sf.key]) ? ctx.values[sf.key] : []).forEach((r) => {
          const name = String(r?.nome || '').trim();
          const liv = Number(r?.liv) || 0;
          if (!name || !(liv === 0 || r.prep || r.sempre)) return;
          const type = kindOfTime(r.tempo);
          const lvl = liv === 0 ? tr('Trucchetto') : tr('{n}° livello', { n: liv });
          const sub = [lvl, type === 'Altro' ? String(r.tempo || '').trim() : '', String(r.gittata || '').trim()].filter(Boolean).join(' · ');
          out.push({ id: `inc:${name.toLowerCase()}`, kind: 'inc', type, name, sub, go: { fld: sf, liv, name } });
        });
      }
      // privilegi a cui è stato dato un tipo di azione
      for (const ff of featFields) {
        if (!visibleSec(ff)) continue;
        (Array.isArray(ctx.values[ff.key]) ? ctx.values[ff.key] : []).map((x) => normalizeFeature(x)).forEach((it, i) => {
          const walk = (x, path) => {
            if (!x.azione) return;
            const name = x.nome || tr('Senza nome');
            const sub = x.usi ? [`${Math.max(0, x.usi - x.usati)}/${x.usi}`, x.ricarica ? tr(x.ricarica).toLowerCase() : ''].filter(Boolean).join(' · ') : '';
            out.push({ id: `feat:${name.toLowerCase()}`, kind: 'feat', type: x.azione, name, sub, go: { feat: { ff, path } } });
          };
          walk(it, [i]);
          it.figli.forEach((ch, j) => walk(ch, [i, j]));
        });
      }
      return out;
    };
    // toccando una voce si va nella sua tab (come con la ricerca)
    const goAction = (e) => {
      const root = wrap.closest('.sheet');
      if (!root) return;
      if (e.go.feat) { goTo(e.go.feat); return; }
      const sec = root.querySelector(`.sec[data-sec="${sectionOf(e.go.fld)?.id}"]`);
      if (!sec) return;
      let el = null;
      if (e.kind === 'atk') el = sec.querySelectorAll('table.list tbody tr')[e.go.i];
      else {
        const groupEl = () => sec.querySelector(`.lgroup[data-group="${e.go.liv}"]`);
        if (groupEl() && !groupEl().classList.contains('open')) groupEl().querySelector('.lgroup-head')?.click(); // apre il livello
        el = [...(groupEl() || sec).querySelectorAll('table.list tbody tr')].find((trEl) => (trEl.firstElementChild?.querySelector('input:not([type=checkbox])')?.value || '').trim() === e.go.name);
      }
      if (el) reveal(root, { el, name: '', where: '', tab: '' });
    };
    const setHidden = (list) => ctx.set('_azioni_nascoste', list.length ? list : undefined);
    const drawActions = (eng) => {
      if (ctx.options?.noActions) { actHead.hidden = actBox.hidden = true; return false; }
      const all = collectActions(eng);
      const hidden = new Set(hiddenList());
      const visible = all.filter((e) => !hidden.has(e.id));
      const hiddenHere = all.filter((e) => hidden.has(e.id));
      const any = all.length > 0;
      actHead.hidden = actBox.hidden = !any;
      if (!any) { actSig = ''; return false; }
      if (filter && !visible.some((e) => e.type === filter)) filter = '';
      const next = JSON.stringify([visible.map((e) => [e.id, e.type, e.name, e.sub]), hiddenHere.map((e) => e.id), filter, expanded]);
      if (next === actSig) return true;
      actSig = next;
      const counts = Object.fromEntries(ACTION_FILTERS.map((k) => [k, visible.filter((e) => e.type === k).length]));
      const chip = (value, label, n) => h('button', { type: 'button', class: 'lib-chip act-chip', 'aria-pressed': String(filter === value), onclick: () => { filter = value; expanded = false; actSig = ''; drawActions(ctx.getEngine()); } },
        label, h('small', {}, String(n)));
      const chips = h('div', { class: 'act-chips', role: 'group', 'aria-label': tr('Filtra le azioni') },
        chip('', tr('Tutte'), visible.length),
        ...ACTION_FILTERS.filter((k) => counts[k]).map((k) => chip(k, tr(ACTION_SHORT[k] || k), counts[k])));
      const ICONS = { atk: 'target', inc: 'wand', feat: 'book' };
      const list = visible.filter((e) => !filter || e.type === filter);
      const shown = expanded ? list : list.slice(0, SHOWN);
      const rows = shown.map((e) => h('div', { class: 'act-row' },
        h('button', { type: 'button', class: 'act-main', title: tr('Vai alla voce'), onclick: () => goAction(e) },
          h('span', { class: `act-ico ${e.kind}` }, icon(ICONS[e.kind])),
          h('span', { class: 'act-txt' }, h('strong', {}, e.name),
            h('small', {}, [filter ? '' : tr(e.type), e.sub].filter(Boolean).join(' · ')))),
        h('button', { type: 'button', class: 'act-hide', title: tr('Togli da questa sezione'), 'aria-label': tr('Togli {nome} da questa sezione', { nome: e.name }),
          onclick: () => { setHidden([...hiddenList(), e.id]); toast(tr('{nome} tolto dalle azioni disponibili', { nome: e.name })); } }, icon('x'))));
      const more = list.length > SHOWN ? h('button', { type: 'button', class: 'act-more', onclick: () => { expanded = !expanded; actSig = ''; drawActions(ctx.getEngine()); } },
        expanded ? tr('Mostra meno') : tr('Mostra tutte ({n})', { n: list.length })) : null;
      // le voci tolte si possono rimettere
      const restore = hiddenHere.length ? h('button', { type: 'button', class: 'act-more', onclick: async () => {
        const back = await pickHiddenActions(hiddenHere);
        if (back?.length) setHidden(hiddenList().filter((id) => !back.includes(id)));
      } }, tr(hiddenHere.length === 1 ? '1 voce tolta: rimetti' : '{n} voci tolte: rimetti', { n: hiddenHere.length })) : null;
      actBox.replaceChildren(...[
        visible.length ? chips : null,
        visible.length ? h('div', { class: 'act-list' }, rows) : h('p', { class: 'muted small act-empty' }, tr('Hai tolto tutte le azioni da questa sezione.')),
        more || restore ? h('div', { class: 'act-foot' }, more, restore) : null,
      ].filter(Boolean));
      return true;
    };
  },

  features(f, ctx, wrap) {
    // variant "journal": voci semplici (titolo + testo), le nuove in cima con la data
    // variant "notebook": schede di appunti col testo modificabile sul posto
    const journal = f.variant === 'journal';
    const notebook = f.variant === 'notebook';
    const simple = journal || notebook;
    const box = h('div', { class: `feats${journal ? ' journal' : ''}${notebook ? ' journal notebook' : ''}` });
    const stored = () => {
      const v = ctx.values[f.key];
      if (Array.isArray(v)) return v;
      // vecchie schede: il testo unico degli appunti diventa la prima scheda
      const old = f.legacyKey ? ctx.values[f.legacyKey] : '';
      return typeof old === 'string' && old.trim() ? [{ nome: tr('Appunti'), testo: old, aperto: true }] : [];
    };
    const items = () => stored().map((r) => {
      const n = normalizeFeature(r);
      if (ctx.print) { n.aperto = true; n.figli.forEach((c) => { c.aperto = true; }); } // in stampa si legge tutto
      return n;
    });
    const commit = (next) => { ctx.set(f.key, next); draw(); };
    // path = [i] per un privilegio, [i, j] per un sotto-privilegio
    const change = (path, fn) => {
      const next = items();
      const list = path.length === 2 ? next[path[0]].figli : next;
      fn(list[path[path.length - 1]], list, path[path.length - 1]);
      commit(next);
    };

    // valore aggiornato (la lista viene ridisegnata mentre tieni premuto + o −)
    const itemAt = (path) => (path.length === 2 ? items()[path[0]]?.figli[path[1]] : items()[path[0]]);
    const itemUses = (it, path) => (it.usi ? usesControl({
      max: it.usi, used: it.usati, recharge: it.ricarica, label: it.nome,
      getUsed: () => itemAt(path)?.usati ?? 0,
      onChange: (used) => change(path, (x) => { x.usati = used; }),
    }) : null);

    const counters = (it, path) => {
      if (!it.contatori.length) return null;
      const eng = ctx.getEngine();
      return h('div', { class: 'counters' }, it.contatori.map((c, k) => {
        const mx = counterMax(eng, c);
        return h('div', { class: 'counter-row' },
          h('div', { class: 'counter-name' }, h('strong', {}, c.nome || tr('Contatore')),
            c.ricarica ? h('small', {}, tr(c.ricarica).toLowerCase()) : null),
          mx.ok
            ? usesControl({ max: mx.value, used: Math.min(c.usati, mx.value), label: c.nome,
              getUsed: () => Math.min(itemAt(path)?.contatori[k]?.usati ?? 0, mx.value),
              onChange: (used) => change(path, (x) => { x.contatori[k].usati = used; }) })
            : h('span', { class: 'val err', title: mx.error }, '⚠'),
          h('div', { class: 'counter-note' }, c.nota ? richText(c.nota) : null));
      }));
    };

    const editBtn = (it, path) => h('button', {
      type: 'button', class: 'btn ghost sq small feat-edit', title: tr('Modifica'), 'aria-label': tr('Modifica {nome}', { nome: it.nome }),
      onclick: async () => {
        const r = notebook ? await editNotebookTab(it) : await editFeature(it, { child: path.length === 2, simple: journal });
        if (r === 'delete') change(path, (x, l, j) => l.splice(j, 1));
        else if (r) change(path, (x) => Object.assign(x, r));
      },
    }, icon('edit'));

    const toggleBtn = (it, path, cls) => h('button', {
      type: 'button', class: cls, 'aria-expanded': String(it.aperto),
      onclick: () => change(path, (x) => { x.aperto = !x.aperto; }),
    }, icon('down'), h('span', {}, it.nome || tr('Senza nome')),
    !it.aperto && it.figli.length ? h('small', { class: 'feat-count' }, `${it.figli.length}`) : null);

    // nelle schede di appunti il testo si scrive direttamente, senza ridisegnare la lista
    const notebookText = (it, i) => inlineRichText({
      get: () => items()[i]?.testo ?? '',
      set: (v) => { const next = items(); if (next[i]) { next[i].testo = v; ctx.set(f.key, next); } },
      placeholder: tr(f.textPlaceholder) || tr('Tocca per scrivere…'), rows: 4, label: it.nome,
    });
    const body = (it, path) => notebook && !ctx.print ? notebookText(it, path[0]) : [
      counters(it, path),
      it.testo.trim() ? h('div', { class: 'feat-text' }, richText(it.testo, ctx.print ? {} : {
        onImageSize: (id, pct) => change(path, (x) => { x.testo = setImageSize(x.testo, id, pct); }),
        onTableEdit: (n, table) => change(path, (x) => { x.testo = replaceTable(x.testo, n, table); }),
      })) : null,
    ];

    const child = (it, path) => h('div', { class: `feat-child${it.aperto ? ' open' : ''}` },
      h('div', { class: 'feat-child-head' }, toggleBtn(it, path, 'feat-toggle feat-toggle-child'), itemUses(it, path), editBtn(it, path)),
      it.aperto ? h('div', { class: 'feat-child-body' }, body(it, path)) : null);

    const item = (it, i) => {
      const path = [i];
      // nel diario, una voce chiusa mostra le prime righe come anteprima
      const preview = simple && !it.aperto && it.testo.trim() ? h('p', { class: 'feat-preview' }, plainText(it.testo)) : null;
      return h('div', { class: `feat${it.aperto ? ' open' : ''}` },
        h('div', { class: 'feat-head' }, toggleBtn(it, path, 'feat-toggle'), itemUses(it, path), editBtn(it, path)),
        preview,
        it.aperto ? h('div', { class: 'feat-body' },
          body(it, path),
          it.figli.map((c, j) => child(c, [i, j])),
          simple ? null : h('button', { type: 'button', class: 'btn ghost small feat-add-child', onclick: async () => {
            const r = await editFeature(normalizeFeature({}, 1), { child: true, isNew: true });
            if (r && r !== 'delete') change(path, (x) => { x.figli.push({ ...r, aperto: true }); });
          } }, icon('plus'), h('span', {}, tr('Sotto-privilegio')))) : null);
    };

    const draw = () => {
      const list = items();
      const add = h('button', { type: 'button', class: `btn small add-row${journal ? ' add-top' : ''}`, onclick: async () => {
        const blank = normalizeFeature(journal ? { nome: new Date().toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) } : {});
        const r = notebook ? await editNotebookTab(blank, true) : await editFeature(blank, { isNew: true, simple: journal });
        if (!r || r === 'delete') return;
        const entry = { ...r, aperto: true };
        commit(journal ? [entry, ...items()] : [...items(), entry]);
      } }, icon('plus'), h('span', {}, tr(f.addLabel) || (journal ? tr('Nuova voce') : notebook ? tr('Nuova scheda') : tr('Aggiungi privilegio'))));
      box.replaceChildren(...[
        journal ? add : null, // nel diario le voci nuove vanno in cima: anche il pulsante
        ...list.map(item),
        list.length ? null : h('p', { class: 'muted small feats-empty' }, tr(f.placeholder) || (journal ? tr('Nessuna voce.') : notebook ? tr('Nessuna scheda.') : tr('Nessun privilegio.'))),
        journal ? null : add,
      ].filter(Boolean));
    };
    // le formule dei massimi (es. @livello) cambiano con il resto della scheda
    ctx.updaters.push(() => { if (items().some((it) => it.contatori.length || it.figli.some((c) => c.contatori.length))) draw(); });
    draw();
    wrap.append(h('div', { class: 'stack' }, f.label ? label(f) : null, box));
  },

  // Lista/tabella. Opzioni:
  //   groupBy + groups: righe divise in gruppi richiudibili secondo una colonna
  //     (es. incantesimi per livello); la colonna di raggruppamento non si mostra.
  //   scroll: ogni riga resta su una sola linea e la tabella scorre di lato
  //     (anche su telefono), con la prima colonna sempre visibile.
  list(f, ctx, wrap) {
    const groupCol = f.groupBy ? (f.columns || []).find((c) => c.key === f.groupBy) : null;
    // in stampa le colonne "note" (finestre a comparsa) non servono
    const cols = (f.columns || []).filter((c) => (!c.weight || ctx.showWeight) && c !== groupCol && !(ctx.print && c.type === 'notes'));
    const scroll = !!f.scroll;
    const rows = () => {
      const v = raw(f, ctx);
      return Array.isArray(v) ? v : [];
    };
    const rowUpdaters = [];
    // Larghezze minime delle colonne (rem): una serie per desktop e una più
    // stretta per telefono, così il nome non si mangia tutta la riga.
    const narrow = (c) => c.type === 'checkbox' || c.type === 'notes';
    // colonne strette: le caselle sono larghe almeno quanto il loro titolo (es. "Sempre")
    const narrowRem = (c) => (c.type === 'checkbox' ? Math.max(2.4, 0.45 * String(tr(c.label) || '').length + 0.9) : 2.4);
    // size: larghezza fissa in rem (es. una quantità), così non si allarga con lo spazio libero
    const sizeRem = (c, m) => (Number(c.size) > 0 ? (m ? Number(c.size) * 0.85 : Number(c.size)) : 0);
    const minRem = (c, m) => sizeRem(c, m) || (c.type === 'number' || c.type === 'computed' ? (m ? 3.2 : 4) : m ? 3 + 1.5 * (c.width || 1) : 4 + 2.4 * (c.width || 1));
    const track = (c, m) => {
      if (narrow(c)) return `${narrowRem(c)}rem`; // fissa: intestazione e celle restano allineate
      if (sizeRem(c, m)) return `${sizeRem(c, m)}rem`;
      return scroll ? `minmax(${minRem(c, m)}rem, ${c.width || 1}fr)` : `minmax(${c.type === 'number' || c.type === 'computed' ? '3.5rem' : '5rem'}, ${c.width || 1}fr)`;
    };
    const total = (m) => `${cols.reduce((t, c) => t + (narrow(c) ? narrowRem(c) : minRem(c, m)), 2.4) + (m ? 0.25 : 0.4) * cols.length}rem`;
    const vars = {
      '--cols': `${cols.map((c) => track(c, false)).join(' ')} 2.4rem`,
      '--cols-m': `${cols.map((c) => track(c, true)).join(' ')} 2.4rem`,
      '--minw': scroll ? total(false) : '0',
      '--minw-m': scroll ? total(true) : '0',
    };
    const rowName = (row) => String(row?.[cols.find((c) => c.type === 'text')?.key] || '').trim();
    const styleRow = (row) => {
      for (const [k, v] of Object.entries(vars)) row.style.setProperty(k, v);
      return row;
    };

    const commit = (next) => ctx.set(f.key, next);
    const updateCell = (ri, key, v) => {
      const next = structuredClone(rows());
      next[ri] = { ...next[ri], [key]: v };
      commit(next);
    };
    const emptyRow = (extra = {}) => ({
      ...Object.fromEntries((f.columns || []).filter((c) => c.type !== 'computed').map((c) => [c.key, c.type === 'checkbox' ? false : c.type === 'select' ? (c.options?.[0] ?? '') : ''])),
      ...extra,
    });

    // countExclude: righe "speciali" (es. incantesimi sempre preparati) che non contano nei totali
    const flagKey = f.countExclude?.key;
    const rowEl = (row, ri) => {
      const line = styleRow(h('tr', { class: flagKey && row[flagKey] ? 'row-flag' : null }));
      for (const c of cols) {
        const td = h('td', { dataset: { label: c.label || c.key }, class: `cell-${c.type}` });
        const v = row[c.key];
        if (c.type === 'computed') {
          const out = h('output', { class: 'val small' });
          rowUpdaters.push(() => {
            const cur = rows()[ri];
            if (!cur) return;
            const eng = ctx.getEngine();
            const r = eng.safe(() => eng.rowValue(f, cur, c.key));
            out.textContent = r.ok ? formatValue(r.value, c.signed) : '⚠';
            out.title = r.ok ? '' : r.error;
          });
          td.append(out);
        } else if (c.type === 'checkbox') {
          // se la riga è "sempre preparata", la casella Prep. è spuntata e bloccata
          const locked = flagKey && row[flagKey] && f.countCheck?.key === c.key;
          td.append(h('input', {
            type: 'checkbox', checked: locked || !!v, disabled: locked, title: locked ? tr('Sempre preparato') : tr(c.title) || null, 'aria-label': tr(c.label),
            onchange: (e) => { updateCell(ri, c.key, e.target.checked); if (c.key === flagKey) rebuild(); else if (groupCol) drawCounts(); },
          }));
        } else if (c.type === 'number') {
          td.append(h('input', { type: 'number', inputmode: 'decimal', step: 'any', class: 'input num', value: v ?? '', 'aria-label': tr(c.label), oninput: (e) => updateCell(ri, c.key, parseNum(e.target.value)) }));
        } else if (c.type === 'select') {
          const sel = h('select', { class: 'input', 'aria-label': tr(c.label), onchange: (e) => updateCell(ri, c.key, e.target.value) },
            (c.options || []).map((o) => h('option', { value: o }, tr(o) || '—')));
          sel.value = v ?? (c.options?.[0] ?? '');
          td.append(sel);
        } else if (c.type === 'notes') {
          td.append(notesButton(c, () => rows()[ri], (text) => updateCell(ri, c.key, text), () => rowName(rows()[ri]) || f.label));
        } else {
          const input = h('input', { type: 'text', class: 'input', value: v ?? '', 'aria-label': tr(c.label), oninput: (e) => updateCell(ri, c.key, e.target.value) });
          // ricerca nell'elenco importato (es. incantesimi): sceglierne uno compila la riga
          if (c.lookup?.source === 'incantesimi') attachSpellLookup(input, c.lookup, ctx, (sp) => fillFromSpell(ri, c, sp));
          // cast: pulsante per lanciare l'incantesimo (consuma lo slot), a sinistra del nome
          if (f.cast && c === cols.find((x) => x.type === 'text') && !ctx.print) {
            td.classList.add('with-emoji', 'with-cast');
            td.append(h('button', { type: 'button', class: 'cast-btn', title: tr('Lancia'), 'aria-label': tr('Lancia'), onclick: () => castSpell(ri) }, icon('wand')));
          }
          // emoji: icona facoltativa a sinistra del nome (es. gli oggetti dell'inventario)
          if (c.emoji && !ctx.print) {
            td.classList.add('with-emoji');
            td.append(emojiButton(() => rows()[ri]?.[c.emoji] || '', (e) => updateCell(ri, c.emoji, e || undefined)));
          } else if (c.emoji && row[c.emoji]) {
            td.classList.add('with-emoji');
            td.append(h('span', { class: 'cell-emoji' }, row[c.emoji]));
          }
          td.append(input);
        }
        line.append(td);
      }
      line.append(h('td', { class: 'cell-actions' }, h('button', {
        type: 'button', class: 'btn ghost sq small', 'aria-label': tr('Elimina riga'), title: tr('Elimina riga'),
        onclick: () => { const next = structuredClone(rows()); next.splice(ri, 1); commit(next); rebuild(); },
      }, icon('x'))));
      return line;
    };

    // ---- lanciare un incantesimo: sceglie lo slot (dal livello dell'incantesimo in su) e lo consuma
    const castSpell = async (ri) => {
      const row = rows()[ri];
      if (!row) return;
      const name = rowName(row) || tr('Incantesimo');
      const lvl = Math.max(0, Math.min(9, Math.floor(toNum(row[groupCol?.key || 'liv']) || 0)));
      const conc = needsConcentration(row.durata);
      const prevConc = String(ctx.values._concentrazione || '').trim();
      const concNote = conc ? h('p', { class: 'cast-conc' }, icon('target'),
        h('span', {}, prevConc && prevConc !== name ? tr('Richiede concentrazione: smetterai di concentrarti su {nome}.', { nome: prevConc }) : tr('Richiede concentrazione.'))) : null;
      let slot = null; // { key, used, k }
      if (lvl > 0) {
        const eng = ctx.getEngine();
        const byKey = new Map(allFields(ctx.system).filter((x) => x.type === 'dots').map((x) => [x.key, x]));
        const num = (fn) => { const r = eng.safe(fn); return r.ok ? Math.floor(toNum(r.value)) || 0 : 0; };
        const opts = [];
        for (let k = lvl; k <= 9; k++) {
          const sf = byKey.get(`${f.cast.slots}_${k}`);
          if (!sf || !eng.visible(sf.showIf)) continue;
          const max = num(() => eng.max(sf));
          if (max <= 0) continue;
          const used = Math.min(max, num(() => eng.value(sf)));
          opts.push({ key: sf.key, k, used, left: max - used, max });
        }
        const free = opts.filter((o) => o.left > 0);
        let pick = free[0] || null;
        const chips = opts.map((o) => {
          const b = h('button', { type: 'button', class: 'cast-slot', disabled: !o.left, onclick: () => { pick = o; draw(); } },
            h('strong', {}, tr('{n}° livello', { n: o.k })), h('small', {}, tr('{n} di {tot} rimasti', { n: o.left, tot: o.max })));
          return { o, b };
        });
        const draw = () => chips.forEach(({ o, b }) => b.setAttribute('aria-pressed', String(pick === o)));
        draw();
        const r = await modal({
          title: tr('Lancia {nome}', { nome: name }),
          body: h('div', { class: 'stack gap' },
            free.length
              ? [h('p', { class: 'muted small' }, tr('Scegli lo slot da usare: con uno slot più alto l\'incantesimo può essere più potente.')), h('div', { class: 'cast-slots' }, chips.map((x) => x.b))]
              : h('p', {}, opts.length ? tr('Hai finito gli slot dal {liv} in su: recuperali con un riposo.', { liv: tr('{n}° livello', { n: lvl }) }) : tr('Non hai slot dal {liv} in su.', { liv: tr('{n}° livello', { n: lvl }) })),
            concNote),
          actions: [
            { label: tr('Annulla'), value: null },
            { label: tr('Senza slot'), value: 'free' },
            ...(free.length ? [{ label: tr('Lancia'), value: 'slot', cls: 'primary' }] : []),
          ],
        });
        if (!r) return;
        if (r === 'slot' && pick) slot = pick;
      }
      ctx.batch(tr('Lancia {nome}', { nome: name }), () => {
        if (slot) ctx.set(slot.key, slot.used + 1);
        if (conc) ctx.set('_concentrazione', name);
      });
      const what = slot ? tr('{nome}: usato uno slot di {liv}', { nome: name, liv: tr('{n}° livello', { n: slot.k }) }) : tr('Hai lanciato {nome}', { nome: name });
      toast(conc ? `${what} · ${tr('concentrazione')}` : what, 'ok');
    };

    // valori da copiare dall'elenco incantesimi nella riga `cur`
    const spellFill = (c, sp, cur = {}) => {
      const lk = c.lookup;
      const fill = { [c.key]: sp.name };
      for (const [col, field] of Object.entries(lk.fill || {})) {
        const val = sp[field];
        if (val === undefined || val === null || val === '') continue;
        if ((lk.keep || []).includes(col) && String(cur[col] ?? '').trim()) continue; // non sovrascrive ciò che hai scritto
        fill[col] = val;
      }
      // la riga sta già in un livello (es. aggiunta con "Aggiungi · livello 2"): ci resta, anche se
      // l'incantesimo nell'elenco è di un altro livello (si può mettere dove si vuole)
      if (groupCol && cur[groupCol.key] !== undefined && cur[groupCol.key] !== '') delete fill[groupCol.key];
      return fill;
    };
    const fillFromSpell = (ri, c, sp) => {
      const fill = spellFill(c, sp, rows()[ri] || {});
      const next = structuredClone(rows());
      next[ri] = { ...next[ri], ...fill };
      commit(next);
      if (groupCol && fill[groupCol.key] !== undefined) setOpen(fill[groupCol.key], true);
      rebuild();
    };

    const table = (entries) => {
      const head = h('thead', {}, styleRow(h('tr', {}, cols.map((c) => (c.type === 'notes'
        ? h('th', { class: 'th-icon', title: tr(c.label), 'aria-label': tr(c.label) }, icon('note'))
        : h('th', { title: tr(c.title) || null, class: c.type === 'checkbox' ? 'th-check' : c.type === 'number' ? 'th-num' : null }, tr(c.label) || c.key))), h('th', {}, ''))));
      const tbody = h('tbody', {}, entries.map(({ row, ri }) => rowEl(row, ri)));
      const wrap = h('div', { class: 'table-wrap' }, h('table', { class: `list${scroll ? ' list-scroll' : ''}` }, entries.length ? head : null, tbody));
      if (scroll) {
        wrap.addEventListener('scroll', () => clipUnderName(wrap), { passive: true });
        ctx.updaters.push(() => clipUnderName(wrap));
      }
      return wrap;
    };
    const addButton = (text, extra) => h('button', { type: 'button', class: 'btn small add-row', onclick: () => {
      commit([...structuredClone(rows()), emptyRow(extra)]);
      if (groupCol) setOpen(extra[groupCol.key], true);
      rebuild();
    } }, icon('plus'), h('span', {}, text));

    // ---- gruppi ----------------------------------------------------------
    const openKey = `${f.key}__aperti`;
    const allGroups = groupCol ? (f.groups || []).map((g) => (Array.isArray(g) ? { value: g[0], label: g[1] } : g)) : [];
    // un gruppo con "showIf" si mostra solo se la condizione è vera, oppure se contiene già righe
    // (così niente sparisce se, ad esempio, abbassi il livello del personaggio)
    const visibleGroups = () => {
      const eng = ctx.getEngine();
      const used = new Set(rows().map((r) => groupOf(r)));
      if (ctx.print) return allGroups.filter((g) => used.has(g.value)); // in stampa solo i livelli con incantesimi
      return allGroups.filter((g) => !g.showIf || used.has(g.value) || eng.visible(g.showIf));
    };
    const groups = allGroups;
    const groupOf = (row) => {
      const v = toNum(row?.[groupCol.key]);
      return groups.some((g) => g.value === v) ? v : groups[0]?.value;
    };
    const isOpen = (g, n) => { if (ctx.print) return true; const o = ctx.values[openKey]; return o && g.value in o ? !!o[g.value] : n > 0; };
    const setOpen = (value, open) => ctx.set(openKey, { ...(ctx.values[openKey] || {}), [value]: open });
    const countText = (g, list) => {
      const [one, many] = (f.itemLabel || ['voce', 'voci']).map((x) => tr(x));
      const always = flagKey ? list.filter(({ row }) => row[flagKey]) : [];
      const normal = flagKey ? list.filter(({ row }) => !row[flagKey]) : list;
      let t = `${normal.length} ${normal.length === 1 ? one : many}`;
      if (f.countCheck && g.value !== 0 && normal.length) t += ` · ${normal.filter(({ row }) => row[f.countCheck.key]).length} ${tr(f.countCheck.label)}`;
      if (always.length) t += ` · ${always.length} ${tr(f.countExclude.label)}`;
      return t;
    };
    const countEls = new Map();
    const drawCounts = () => {
      const all = rows().map((row, ri) => ({ row, ri }));
      for (const g of groups) countEls.get(g.value)?.replaceChildren(countText(g, all.filter(({ row }) => groupOf(row) === g.value)));
    };
    let groupSig = '';

    const body = h('div', { class: groupCol ? 'lgroups' : 'stack' });
    const draw = () => {
      const all = rows().map((row, ri) => ({ row, ri }));
      if (!groupCol) {
        body.replaceChildren(table(all), addButton(tr('Aggiungi riga'), {}));
        return;
      }
      const shownGroups = visibleGroups();
      groupSig = shownGroups.map((g) => g.value).join(',');
      if (!shownGroups.length) {
        body.replaceChildren(h('p', { class: 'muted small feats-empty' }, tr(f.emptyText) || tr('Niente da mostrare per ora.')));
        return;
      }
      body.replaceChildren(...shownGroups.map((g) => {
        const list = all.filter(({ row }) => groupOf(row) === g.value);
        const open = isOpen(g, list.length);
        const count = h('small', { class: 'lgroup-count' }, countText(g, list));
        countEls.set(g.value, count);
        return h('div', { class: `lgroup${open ? ' open' : ''}${list.length ? '' : ' empty-group'}`, dataset: { group: String(g.value) } },
          h('button', { type: 'button', class: 'lgroup-head', 'aria-expanded': String(open), onclick: () => { setOpen(g.value, !open); rebuild(); } },
            icon('down'), h('span', {}, tr(g.label)), count),
          open ? h('div', { class: 'lgroup-body' },
            list.length ? table(list) : null,
            addButton(f.addLabel ? `${tr(f.addLabel)} · ${tr(g.label).toLowerCase()}` : tr('Aggiungi riga'), { [groupCol.key]: g.value })) : null);
      }));
    };

    // Gli aggiornamenti delle celle calcolate sono raccolti qui: a ogni
    // aggiunta/rimozione di righe la tabella viene ridisegnata da capo.
    const rebuild = () => { rowUpdaters.length = 0; draw(); rowUpdaters.forEach((u) => u()); };
    ctx.updaters.push(() => {
      // se cambiano classe o livello, cambiano i gruppi da mostrare
      if (groupCol && visibleGroups().map((g) => g.value).join(',') !== groupSig) rebuild();
      else rowUpdaters.forEach((u) => u());
    });
    draw();
    // se la lista usa l'elenco incantesimi, un pulsante lo apre per vederlo e modificarlo
    let spellBtn = null;
    if (!ctx.print && (f.columns || []).some((c) => c.lookup?.source === 'incantesimi')) {
      const text = h('span');
      const setText = () => { const n = loadSpells(ctx.system.id)?.length; text.textContent = n ? tr('Elenco incantesimi ({n})', { n }) : tr('Elenco incantesimi: importa o aggiungi'); };
      setText();
      // dalla scheda l'elenco si apre per scegliere: un tocco aggiunge l'incantesimo a questa lista
      const lookupCol = cols.find((c) => c.lookup?.source === 'incantesimi');
      const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
      const pick = {
        has: (sp) => rows().some((r) => same(r[lookupCol.key], sp.name)),
        add: (sp) => {
          const row = { ...emptyRow({}), ...spellFill(lookupCol, sp) };
          commit([...structuredClone(rows()), row]);
          if (groupCol && row[groupCol.key] !== undefined) setOpen(row[groupCol.key], true);
          rebuild();
        },
      };
      spellBtn = h('div', { class: 'list-tools' }, h('button', { type: 'button', class: 'btn small ghost', onclick: async () => { await openSpellList(ctx.system.id, { pick }); setText(); } }, icon('book'), text));
    }
    wrap.append(h('div', { class: 'stack' }, f.label ? label(f) : null, spellBtn, body));
  },
};

// Pulsante "note" di una riga: il testo si legge e si modifica in una finestra
// a comparsa, così la tabella resta compatta.
function notesButton(c, getRow, save, getTitle) {
  const b = h('button', { type: 'button', class: 'note-btn' });
  const draw = () => {
    const text = String(getRow()?.[c.key] || '');
    b.classList.toggle('has', !!text.trim());
    b.replaceChildren(icon('note'));
    b.title = text.trim() ? text.slice(0, 200) : `${tr(c.label || 'Note')}: ${tr('vuoto')}`;
    b.setAttribute('aria-label', `${tr(c.label || 'Note')}${text.trim() ? '' : ` (${tr('vuoto')})`}`);
  };
  b.addEventListener('click', async () => {
    const ta = h('textarea', { class: 'input note-area', rows: 10, value: String(getRow()?.[c.key] || ''), placeholder: tr('Scrivi qui…'), oninput: (e) => { save(e.target.value); } });
    await modal({ title: `${tr(getTitle())} · ${tr(c.label || 'Note')}`, body: ta, actions: [{ label: tr('Fatto'), value: true, cls: 'primary' }] });
    draw();
  });
  draw();
  return b;
}

// Contatore degli usi: − [rotellina] rimasti/massimo +. La rotellina si
// svuota man mano che gli usi vengono spesi.
function usesControl({ max, used, recharge, label = '', onChange, getUsed = () => used }) {
  const left = Math.max(0, max - used);
  const pct = max > 0 ? left / max : 0;
  const R = 9;
  const C = 2 * Math.PI * R;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `ring${left === 0 ? ' ring-empty' : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  const circle = (cls, extra = {}) => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    Object.entries({ cx: 12, cy: 12, r: R, class: cls, ...extra }).forEach(([k, v]) => c.setAttribute(k, v));
    return c;
  };
  svg.append(circle('ring-track'), circle('ring-fill', { 'stroke-dasharray': `${C * pct} ${C}`, transform: 'rotate(-90 12 12)' }));
  return h('div', { class: 'uses', title: `${tr('{n} di {tot} rimasti', { n: left, tot: max })}${recharge ? ` · ${tr('si recupera')}: ${tr(recharge).toLowerCase()}` : ''}` },
    holdRepeat(h('button', { type: 'button', class: 'uses-btn hold', 'aria-label': tr('Usa {nome}', { nome: label }), disabled: left === 0 }, '−'),
      () => { const u = getUsed(); if (u >= max) return false; onChange(u + 1); return u + 1 < max; }),
    svg,
    h('span', { class: 'uses-num' }, h('b', {}, left), `/${max}`),
    holdRepeat(h('button', { type: 'button', class: 'uses-btn hold', 'aria-label': tr('Recupera {nome}', { nome: label }), disabled: used === 0 }, '+'),
      () => { const u = getUsed(); if (u <= 0) return false; onChange(u - 1); return u - 1 > 0; }),
    recharge ? h('small', { class: 'uses-recharge' }, tr(recharge).toLowerCase()) : null);
}

// Finestra di modifica di un privilegio. Restituisce i dati, 'delete' o null.
/** Nome di una scheda di appunti (nuova o esistente), con l'eliminazione. */
async function editNotebookTab(it, isNew = false) {
  const nome = h('input', { class: 'input', type: 'text', value: it.nome, placeholder: tr('es. PNG incontrati, Luoghi, Indizi…') });
  const r = await modal({
    title: isNew ? tr('Nuova scheda') : tr('Modifica scheda'),
    body: h('label', { class: 'stack' }, h('span', { class: 'lbl' }, tr('Nome della scheda')), nome),
    actions: [
      isNew ? null : { label: tr('Elimina'), value: 'delete', cls: 'danger' },
      { label: tr('Annulla'), value: null },
      { label: isNew ? tr('Crea') : tr('Salva'), value: 'save', cls: 'primary' },
    ].filter(Boolean),
  });
  if (r === 'delete') {
    const msg = it.testo.trim() ? '"{nome}" con tutto il suo contenuto verrà eliminata.' : '"{nome}" verrà eliminata.';
    return (await confirmDialog(tr('Eliminare la scheda?'), tr(msg, { nome: it.nome || tr('Senza nome') }), tr('Elimina'), true)) ? 'delete' : null;
  }
  if (r !== 'save') return null;
  return { nome: nome.value.trim() || tr('Senza nome'), testo: it.testo, usi: 0, usati: 0, ricarica: '', contatori: [] };
}

// ph: testi d'esempio diversi (es. per le voci dei compagni): { name, text }
export async function editFeature(it, { child = false, isNew = false, simple = false, ph = null } = {}) {
  const nome = h('input', { class: 'input', type: 'text', value: it.nome, placeholder: ph?.name || (simple ? tr('es. Sessione 4 · La cripta') : child ? tr('es. Metamagia') : tr('es. Sorgente di Magia')) });
  const testo = richEditor({ value: it.testo, rows: 8, placeholder: ph?.text || (simple ? tr('Cosa è successo…') : tr('Descrizione…')) });
  const usi = h('input', { class: 'input num', type: 'number', min: 0, max: MAX_USES, inputmode: 'numeric', value: it.usi || '', placeholder: '0' });
  const ricarica = rechargeSelect(it.ricarica);
  // con cosa si usa: lo mostra la sezione "Azioni disponibili" (vuoto = non è un'azione)
  const azione = h('select', { class: 'input' }, ACTION_TYPES.map((o) => h('option', { value: o }, o ? tr(o) : tr('Non è un\'azione'))));
  azione.value = it.azione || '';
  const field = (text, el, hint) => h('label', { class: 'stack' }, h('span', { class: 'lbl' }, text), el, hint ? h('small', { class: 'hint' }, hint) : null);

  // tabella dei contatori (es. Punti Stregoneria)
  const rows = it.contatori.map((c) => ({ ...c }));
  const countersBox = h('div', { class: 'counters-edit' });
  const drawCounters = () => countersBox.replaceChildren(...[
    rows.length ? h('div', { class: 'counter-edit-row head' }, ['Nome', 'Massimo', 'Si recupera con', 'Nota', ''].map((x) => h('span', { class: 'lbl' }, tr(x)))) : null,
    ...rows.map((c, k) => h('div', { class: 'counter-edit-row' },
      h('input', { class: 'input', value: c.nome, placeholder: tr('es. Punti Stregoneria'), 'aria-label': tr('Nome contatore'), oninput: (e) => { c.nome = e.target.value; } }),
      h('input', { class: 'input mono', value: c.max, placeholder: tr('4 o @livello'), 'aria-label': tr('Massimo'), title: tr('Un numero oppure una formula, es. @livello'), oninput: (e) => { c.max = e.target.value.trim(); } }),
      (() => { const sel = rechargeSelect(c.ricarica); sel.setAttribute('aria-label', tr('Si recupera con')); sel.addEventListener('change', () => { c.ricarica = sel.value; }); return sel; })(),
      h('input', { class: 'input', value: c.nota, placeholder: tr('es. 2 punti in più'), 'aria-label': tr('Nota'), oninput: (e) => { c.nota = e.target.value; } }),
      h('button', { type: 'button', class: 'btn ghost sq small danger', title: tr('Elimina contatore'), 'aria-label': tr('Elimina contatore'), onclick: () => { rows.splice(k, 1); drawCounters(); } }, icon('x')))),
    h('button', { type: 'button', class: 'btn ghost small', onclick: () => { rows.push(normalizeCounter({})); drawCounters(); countersBox.querySelector('.counter-edit-row:last-of-type input')?.focus(); } },
      icon('plus'), h('span', {}, tr('Aggiungi contatore'))),
  ].filter(Boolean));
  drawCounters();

  const r = await modal({
    title: simple ? (isNew ? tr('Nuova voce') : tr('Modifica voce')) : isNew ? (child ? tr('Nuovo sotto-privilegio') : tr('Nuovo privilegio')) : tr('Modifica: {nome}', { nome: it.nome || tr('privilegio') }),
    wide: true,
    body: h('div', { class: 'stack gap' },
      field(simple ? tr('Titolo') : tr('Nome'), nome),
      h('div', { class: 'stack' }, h('span', { class: 'lbl' }, simple ? tr('Testo') : tr('Descrizione')), testo.el),
      simple ? null : h('div', { class: 'feat-form-row' },
        field(tr('Usi del privilegio (0 = nessuno)'), usi),
        field(tr('Si recupera con'), ricarica),
        field(tr('Si usa con'), azione)),
      simple ? null : h('div', { class: 'stack' },
        h('span', { class: 'lbl' }, tr('Contatori')),
        h('small', { class: 'hint' }, tr('Risorse con un proprio massimo, mostrate come tabella dentro il privilegio (es. Punti Stregoneria). Il massimo può essere una formula come @livello.')),
        countersBox)),
    actions: [
      isNew ? null : { label: tr('Elimina'), value: 'delete', cls: 'danger' },
      { label: tr('Annulla'), value: null },
      { label: tr('Salva'), value: 'save', cls: 'primary' },
    ].filter(Boolean),
  });
  if (r === 'delete') {
    if (simple) return (await confirmDialog(tr('Eliminare la voce?'), tr('"{nome}" verrà eliminata.', { nome: it.nome || tr('Senza titolo') }), tr('Elimina'), true)) ? 'delete' : null;
    const msg = it.figli?.length ? '"{nome}" e i suoi {n} sotto-privilegi verrà eliminato.' : '"{nome}" verrà eliminato.';
    return (await confirmDialog(tr('Eliminare il privilegio?'), tr(msg, { nome: it.nome || tr('Senza nome'), n: it.figli?.length }), tr('Elimina'), true)) ? 'delete' : null;
  }
  if (r !== 'save') return null;
  const n = Math.max(0, Math.min(MAX_USES, Math.floor(Number(usi.value) || 0)));
  return {
    nome: nome.value.trim() || tr('Senza nome'), testo: testo.value, usi: n, usati: Math.min(it.usati, n), ricarica: ricarica.value, azione: simple ? '' : azione.value,
    contatori: rows.filter((c) => c.nome.trim() || c.max).map((c) => normalizeCounter({ ...c, nome: c.nome.trim() || tr('Contatore') })),
  };
}

// Azioni tolte dalla sezione "Azioni disponibili": si scelgono quelle da rimettere. Restituisce gli id scelti.
async function pickHiddenActions(entries) {
  const chosen = new Set();
  const ICONS = { atk: 'target', inc: 'wand', feat: 'book' };
  const rows = entries.map((e) => {
    const box = h('input', { type: 'checkbox', class: 'act-pick-box', onchange: (ev) => { if (ev.target.checked) chosen.add(e.id); else chosen.delete(e.id); } });
    return h('label', { class: 'act-pick' }, box,
      h('span', { class: `act-ico ${e.kind}` }, icon(ICONS[e.kind])),
      h('span', { class: 'act-txt' }, h('strong', {}, e.name), h('small', {}, tr(e.type))));
  });
  const r = await modal({
    title: tr('Rimetti nelle azioni disponibili'), outside: true,
    body: h('div', { class: 'stack' }, h('p', { class: 'muted small' }, tr('Scegli le voci da mostrare di nuovo.')), h('div', { class: 'act-pick-list' }, rows)),
    actions: [{ label: tr('Annulla'), value: null }, { label: tr('Rimetti'), value: 'ok', cls: 'primary' }],
  });
  return r === 'ok' ? [...chosen] : null;
}

function rechargeSelect(value) {
  const sel = h('select', { class: 'input' }, RECHARGE.map((o) => h('option', { value: o }, tr(o) || '—')));
  sel.value = value || '';
  return sel;
}

// "Scegli o scrivi": campo di testo con un elenco di proposte che si apre al
// tocco. Si può scegliere una voce oppure scrivere liberamente (es. classi homebrew).
function combo(f, ctx, input) {
  const list = h('div', { class: 'combo-list', role: 'listbox', hidden: true });
  const box = h('div', { class: 'combo' });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  if (!f.placeholder) input.placeholder = tr('Scegli o scrivi…');
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const open = (all = false) => {
    const q = input.value.trim().toLowerCase();
    const shown = (o) => tr(o); // nome mostrato (tradotto); si salva sempre quello originale
    const exact = f.suggestions.some((o) => shown(o).toLowerCase() === q);
    const items = all || exact || !q ? f.suggestions : f.suggestions.filter((o) => shown(o).toLowerCase().includes(q));
    list.replaceChildren(...items.map((o) => h('button', {
      type: 'button', class: `combo-item${shown(o).toLowerCase() === q ? ' on' : ''}`, role: 'option', 'aria-selected': String(shown(o).toLowerCase() === q),
      onmousedown: (e) => e.preventDefault(), // il fuoco resta nel campo
      onclick: () => { input.value = shown(o); ctx.set(f.key, o); close(); input.blur(); },
    }, shown(o))));
    if (q && !exact) list.append(h('div', { class: 'combo-free' }, tr('Userai "{testo}" come testo libero', { testo: input.value.trim() })));
    list.hidden = !list.children.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
  };
  input.addEventListener('focus', () => open(true));
  input.addEventListener('input', () => open());
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const toggle = h('button', { type: 'button', class: 'combo-toggle', tabindex: '-1', 'aria-label': tr('Mostra le proposte'),
    onmousedown: (e) => e.preventDefault(),
    onclick: () => { if (list.hidden) { input.focus(); open(true); } else close(); } }, icon('down'));
  box.append(input, toggle, list);
  return box;
}

// ---- emoji accanto al nome di una riga -------------------------------------
const EMOJI = [
  '🎒', '👜', '💰', '🪙', '💎', '💍', '📿', '👑', '🗡️', '⚔️', '🏹', '🪓', '🔨', '🛡️', '🪄', '🔮',
  '🧪', '⚗️', '📜', '📖', '📕', '🗺️', '🧭', '🗝️', '🔑', '🕯️', '🔦', '🪔', '🔥', '🪢', '⛓️', '🧰',
  '🔧', '🪛', '🎻', '🪕', '🥁', '🎲', '🃏', '🧥', '👢', '🎩', '🧤', '🥾', '🍖', '🍞', '🧀', '🍷',
  '🍺', '💧', '🌿', '🍄', '🌸', '🦴', '🥚', '🐉', '🪶', '❤️‍🩹', '🩹', '☠️', '⭐', '❄️', '⚡', '🌙',
];
// primo "carattere visibile" di un testo (un'emoji può essere fatta di più caratteri)
const firstGrapheme = (s) => {
  const t = String(s || '').trim();
  if (!t) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return [...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(t)][0]?.segment || '';
  return [...t][0] || '';
};

// faccina disegnata (il carattere ☺ usa caratteri di sistema molto alti che allungano la riga)
const smileIcon = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'emoji-ph');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8' }], ['circle', { cx: 9, cy: 10, r: '.6' }], ['circle', { cx: 15, cy: 10, r: '.6' }]]) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
};

function emojiButton(get, set) {
  const btn = h('button', { type: 'button', class: 'cell-emoji emoji-btn', 'aria-label': tr('Scegli un\'emoji'), title: tr('Emoji') });
  const draw = () => {
    const e = get();
    btn.classList.toggle('emoji-none', !e);
    btn.replaceChildren(e || smileIcon());
  };
  btn.addEventListener('click', () => openEmojiPicker(btn, get(), (e) => { set(e); draw(); }));
  draw();
  return btn;
}

function openEmojiPicker(anchor, current, onPick) {
  // nella finestra in cui sta il pulsante (anche la finestra mobile della scheda)
  const doc = anchor.ownerDocument, win = doc.defaultView;
  doc.querySelector('.emoji-pop')?.remove();
  const close = () => { pop.remove(); doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', onKey); win.removeEventListener('scroll', close, true); };
  const outside = (e) => { if (!pop.contains(e.target) && e.target !== anchor) close(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const choose = (e) => { close(); onPick(e); };
  const own = h('input', { class: 'input', type: 'text', placeholder: tr('Oppure scrivi o incolla un\'emoji'), 'aria-label': tr('Emoji personalizzata'), maxlength: 16,
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); const g = firstGrapheme(own.value); if (g) choose(g); } },
    oninput: () => { const g = firstGrapheme(own.value); if (g && /\p{Extended_Pictographic}/u.test(g)) choose(g); } });
  const pop = h('div', { class: 'emoji-pop', role: 'dialog', 'aria-label': tr('Scegli un\'emoji') },
    h('div', { class: 'emoji-grid' }, EMOJI.map((e) => h('button', { type: 'button', class: `emoji-opt${e === current ? ' on' : ''}`, 'aria-label': e, onclick: () => choose(e) }, e))),
    h('div', { class: 'emoji-foot' }, own,
      current ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => choose('') }, tr('Togli')) : null));
  doc.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const vh = win.visualViewport?.height || win.innerHeight;
  const w = Math.min(pop.offsetWidth, win.innerWidth - 16);
  pop.style.left = `${Math.max(8, Math.min(r.left, win.innerWidth - w - 8))}px`;
  const hgt = pop.offsetHeight;
  pop.style.top = `${vh - r.bottom < hgt + 12 && r.top > hgt + 12 ? r.top - hgt - 4 : r.bottom + 4}px`;
  setTimeout(() => { doc.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', onKey); win.addEventListener('scroll', close, true); });
}

// Suggerimenti dall'elenco di incantesimi importato. La tendina "galleggia"
// sopra la pagina (la tabella scorre di lato e la taglierebbe).
function attachSpellLookup(input, lookup, ctx, onPick) {
  const win = () => input.ownerDocument.defaultView; // anche nella finestra mobile della scheda
  let box = null;
  let items = [];
  let active = -1;
  const place = () => {
    if (!box) return;
    const r = input.getBoundingClientRect();
    const w = win(); const vh = w.visualViewport?.height || w.innerHeight;
    const width = Math.min(Math.max(r.width, 280), w.innerWidth - 16);
    box.style.width = `${width}px`;
    box.style.left = `${Math.max(8, Math.min(r.left, w.innerWidth - width - 8))}px`;
    const height = Math.min(box.scrollHeight, 300);
    const above = vh - r.bottom < height + 12 && r.top > height + 12;
    box.style.top = `${above ? r.top - height - 4 : r.bottom + 4}px`;
  };
  const close = () => {
    box?.remove();
    box = null;
    win()?.removeEventListener('scroll', place, true);
    win()?.removeEventListener('resize', place);
  };
  const pick = (i) => { const sp = items[i]; close(); if (sp) onPick(sp); };
  const open = () => {
    const list = loadSpells(ctx.system.id);
    if (!list?.length) return close();
    const eng = ctx.getEngine();
    const classes = (lookup.classes || []).map((k) => eng.safe(() => eng.resolve(k))).filter((r) => r.ok && r.value).map((r) => r.value);
    items = searchSpells(list, input.value, classes);
    if (!items.length) return close();
    if (!box) {
      box = h('div', { class: 'suggest', role: 'listbox' });
      input.ownerDocument.body.append(box);
      win().addEventListener('scroll', place, true);
      win().addEventListener('resize', place);
    }
    active = -1;
    box.replaceChildren(...items.map((sp, i) => h('button', {
      type: 'button', class: 'suggest-item', role: 'option',
      onmousedown: (e) => e.preventDefault(), // il fuoco resta nel campo
      onclick: () => pick(i),
    }, h('span', { class: 'suggest-name' }, sp.name),
    h('small', {}, `${sp.level === 0 ? tr('Trucchetto') : tr('{n}° livello', { n: sp.level })}${sp.school ? ` · ${tr(sp.school)}` : ''}`))));
    place();
  };
  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', open);
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2) open(); });
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...box.children].forEach((b, j) => b.classList.toggle('on', j === active));
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') close();
  });
}

// Finestra per cambiare a mano il massimo dei campi a pallini (es. quanti slot per livello).
// Vuoto = automatico (dalla classe e dal livello). Si salva tra i valori a mano (_manuale).
async function editDotsMax(s, ctx) {
  const fields = (s.fields || []).filter((f) => f.type === 'dots' && !f.hidden);
  const autoEngine = new Engine(ctx.system, { ...ctx.values, _manuale: {} });
  const manual = { ...(ctx.values._manuale || {}) };
  const rows = fields.map((f) => {
    const auto = autoEngine.safe(() => autoEngine.max(f));
    const own = manual[`${f.key}_max`];
    const limit = Number(f.maxLimit) || 30;
    const input = h('input', { class: 'input num', type: 'number', min: 0, max: limit, inputmode: 'numeric', value: own ?? '', placeholder: auto.ok ? String(auto.value) : '', 'aria-label': tr(f.label) });
    return { f, input, auto: auto.ok ? auto.value : 0, limit };
  });
  const r = await modal({
    title: tr(s.editMax),
    body: h('div', { class: 'stack gap' },
      h('p', { class: 'muted small' }, tr('Lascia vuoto per il numero automatico (in grigio, dalla classe e dal livello). Con 0 il livello si nasconde.')),
      fields.some((f) => f.maxLimit) ? h('p', { class: 'muted small' }, tr('Al massimo {n} per livello.', { n: Math.max(...fields.map((f) => Number(f.maxLimit) || 30)) })) : null,
      h('div', { class: 'max-rows' }, rows.map(({ f, input }) => h('label', { class: 'max-row' }, h('span', {}, tr(f.label)), input)))),
    actions: [
      { label: tr('Tutti automatici'), value: 'reset' },
      { label: tr('Annulla'), value: null },
      { label: tr('Salva'), value: 'save', cls: 'primary' },
    ],
  });
  if (!r) return;
  for (const { f, input, auto, limit } of rows) {
    const k = `${f.key}_max`;
    const typed = input.value.trim();
    const n = typed === '' ? NaN : Math.max(0, Math.min(limit, Math.floor(Number(typed))));
    if (r === 'reset' || Number.isNaN(n) || n === auto) delete manual[k]; // uguale al calcolo: torna automatico
    else manual[k] = n;
  }
  ctx.set('_manuale', Object.keys(manual).length ? manual : undefined);
}

// Finestra "Personalizza": rinominare i campi della sezione e scegliere quali usare.
async function customizeSection(s, ctx) {
  const fields = (s.fields || []).filter((f) => !f.hidden);
  const cur = ctx.values._sezioni?.[s.id] || {};
  const rows = fields.map((f) => {
    const on = h('input', { type: 'checkbox', checked: !cur[f.key]?.hidden, 'aria-label': tr('Usa {nome}', { nome: tr(f.label) }) });
    const name = h('input', { class: 'input', type: 'text', value: cur[f.key]?.label || '', placeholder: tr(f.label), 'aria-label': tr('Nome per {nome}', { nome: tr(f.label) }) });
    return { f, on, name };
  });
  const r = await modal({
    title: tr('Personalizza: {nome}', { nome: tr(s.title) || tr('sezione') }),
    body: h('div', { class: 'stack gap' },
      h('p', { class: 'muted small' }, tr('Rinomina e scegli quali usare (fino a {n}, almeno uno). Vale solo per questo personaggio.', { n: fields.length })),
      h('div', { class: 'custom-rows' }, rows.map(({ on, name }) => h('div', { class: 'custom-row' }, on, name)))),
    actions: [
      { label: tr('Predefiniti'), value: 'reset' },
      { label: tr('Annulla'), value: null },
      { label: tr('Salva'), value: 'save', cls: 'primary' },
    ],
  });
  if (!r) return;
  const all = { ...(ctx.values._sezioni || {}) };
  if (r === 'reset') delete all[s.id];
  else {
    if (!rows.some((x) => x.on.checked)) { toast(tr('Tienine attivo almeno uno'), 'error'); return; }
    const cfg = {};
    for (const { f, on, name } of rows) {
      const c = {};
      if (name.value.trim() && name.value.trim() !== f.label && name.value.trim() !== tr(f.label)) c.label = name.value.trim();
      if (!on.checked) c.hidden = true;
      if (Object.keys(c).length) cfg[f.key] = c;
    }
    if (Object.keys(cfg).length) all[s.id] = cfg; else delete all[s.id];
  }
  ctx.set('_sezioni', Object.keys(all).length ? all : undefined);
}

// Teschietto (tre fallimenti nei tiri contro morte): prende il posto del pallino.
function skullIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs) => { const n = document.createElementNS(ns, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  const skull = el('svg', { viewBox: '0 0 64 64', class: 'ds-skull', 'aria-hidden': 'true' });
  skull.append(
    el('path', { d: 'M32 5C17.6 5 7 15.4 7 29c0 8.2 4.1 13.6 9 16.6V52a5 5 0 005 5h22a5 5 0 005-5v-6.4c4.9-3 9-8.4 9-16.6C57 15.4 46.4 5 32 5z', class: 'ds-skull-head' }),
    el('circle', { cx: '22', cy: '30', r: '7', class: 'ds-skull-hole' }),
    el('circle', { cx: '42', cy: '30', r: '7', class: 'ds-skull-hole' }),
    el('path', { d: 'M32 38l-4.5 8h9z', class: 'ds-skull-hole' }),
    el('path', { d: 'M25 50v6M32 50v6M39 50v6', class: 'ds-skull-teeth' }));
  return skull;
}

/** Testo formattato che si legge impaginato e si modifica con un tocco: [vista, editor]. */
function inlineRichText({ get, set, placeholder, rows = 3, label: name = '' }) {
  const view = h('div', { class: 'rt-view', tabindex: '0', role: 'button', 'aria-label': tr('Modifica {nome}', { nome: name }), style: { minHeight: `${1.6 * rows + 1.3}em` } });
  const onImageSize = (id, pct) => { set(setImageSize(get(), id, pct)); drawView(); };
  const onTableEdit = (n, table) => { set(replaceTable(get(), n, table)); drawView(); };
  const drawView = () => view.replaceChildren(...(get().trim()
    ? richText(get(), { onImageSize, onTableEdit })
    : [h('span', { class: 'rt-empty' }, placeholder || tr('Tocca per scrivere…'))]));
  let picking = false; // mentre è aperta una finestra (tabella, immagine, collegamento) l'editor non si chiude
  const done = h('button', { type: 'button', class: 'btn small primary', onclick: () => close() }, tr('Fatto'));
  const ed = richEditor({ placeholder: placeholder || tr('Scrivi qui…'), rows, onInput: (v) => set(v), onBusy: (on) => { picking = on; }, extra: done });
  const editor = h('div', { class: 'rt-editor', hidden: true }, ed.el);
  const open = () => {
    ed.setValue(get());
    view.hidden = true;
    editor.hidden = false;
    ed.focus(true);
  };
  const close = () => { editor.hidden = true; view.hidden = false; drawView(); };
  view.addEventListener('click', (e) => { if (!e.target.closest('a')) open(); });
  view.addEventListener('keydown', (e) => { if (e.target === view && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } });
  editor.addEventListener('focusout', (e) => { if (!picking && !editor.contains(e.relatedTarget)) close(); });
  editor.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  drawView();
  return [view, editor];
}
