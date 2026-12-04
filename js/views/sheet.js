import { h, icon, toast, modal, confirmDialog, download, menuButton, slugify, setUiDoc, closeMenusOn } from '../ui.js';
import { store } from '../store.js';
import { allFields, applyRest, Engine } from '../engine.js';
import { interpolate } from '../formula.js';
import { renderSheet, compactSystem } from '../sheet-render.js';
import { applyAccent, pickAccent } from '../theme.js';
import { applyBackground } from '../backgrounds.js';
import { openSheetSearch, reveal } from '../search.js';
import { openSpellList } from './spell-list.js';
import { withImages } from '../images.js';
import { openImageViewer } from '../richtext.js';
import { t, tValues } from '../i18n.js';
import { statusBar, concentrationCheck, closeConcentrationCheck } from '../status.js';
import { openConditionList } from '../conditions.js';
import { runLevelUp, runLevelDown } from '../levelup.js';
import { showRestRecap, askHitDice } from '../rest.js';
import { effectList, afterRest } from '../effects.js';
import { keepAwake, isPhone, shareJSON, pipSupported } from '../device.js';
import { generalDraft, generalRows, saveGeneral, characterRows, toggleFieldsOf, actionButton, SETTINGS_ACTIONS } from '../settings.js';

// Tab aperta per ogni personaggio, per ritrovarla dopo un ridisegno.
const lastTab = new Map();

// ---- finestra mobile ------------------------------------------------------------
// Una finestrella con la vista compatta della scheda che resta sopra a tutte le altre
// finestre (es. accanto alla mappa di Owlbear). Solo Chrome ed Edge da computer
// (Document Picture-in-Picture). È collegata alla scheda: le modifiche valgono in entrambe.
let pip = null; // { win, id, tab, view: { sheet, status } }
// Larghezza minima della vista compatta: sotto questa misura i riquadri si accavallerebbero.
// Se la finestra diventa più stretta si prova a riallargarla; se il browser non lo permette,
// il contenuto si rimpicciolisce in proporzione (resta impaginato come a PIP_MIN px).
const PIP_MIN = { w: 340, h: 320 };
// Gli stili della pagina copiati nella finestra mobile come testo (in un <style> creato lì):
// non dipendono dal caricamento di un file, che nella finestra mobile può non partire.
function copyStyles(doc) {
  doc.head.querySelectorAll('style[data-copia], link[data-copia]').forEach((e) => e.remove());
  for (const sheet of document.styleSheets) {
    try {
      const style = doc.createElement('style');
      style.dataset.copia = '';
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      doc.head.append(style);
    } catch {
      // foglio non leggibile: si collega il file
      if (!sheet.href) continue;
      const link = doc.createElement('link');
      link.dataset.copia = '';
      link.rel = 'stylesheet';
      link.href = sheet.href;
      doc.head.append(link);
    }
  }
}
function fitPip(win) {
  const w = win.innerWidth, hgt = win.innerHeight;
  if (w < PIP_MIN.w || hgt < PIP_MIN.h) {
    try { win.resizeTo(Math.max(win.outerWidth, win.outerWidth - w + PIP_MIN.w), Math.max(win.outerHeight, win.outerHeight - hgt + PIP_MIN.h)); } catch { /* non permesso: si rimpicciolisce */ }
  }
  const root = win.document.querySelector('.pip-root');
  if (root) root.style.zoom = win.innerWidth < PIP_MIN.w ? String(Math.max(0.6, win.innerWidth / PIP_MIN.w)) : '';
}
/** Chiude la finestra mobile (se è di un altro personaggio di `keepId`, o sempre). */
export function closePip(keepId) {
  if (!pip || pip.id === keepId) return;
  const w = pip.win;
  pip = null;
  setUiDoc(null);
  try { w.close(); } catch { /* già chiusa */ }
}
// ---- scheda bloccata ----------------------------------------------------------------
// Si blocca davvero ogni modifica (non solo l'aspetto): un campo bloccato non prende il cursore,
// non riceve testo e i suoi pulsanti non rispondono. Restano liberi solo gli elementi del tavolo.
const LOCK_FREE = [
  '.f-resource', '.f-dots', '.f-deathsaves', '.f-hitdice', '.f-resources', '.f-checkbox', // PF, slot, tiri morte, dadi vita, risorse, ispirazione
  '.sec[data-sec="monete"]', 'td[data-label="Qtà"]', // monete e quantità degli oggetti
  '.feat-toggle', '.uses-btn', '.cast-btn', '.note-btn', // aprire i privilegi, usi, lancio, note
  '.ctr-row', '.comp-toggle', '.comp-pf', // contatori liberi, aprire i compagni e i loro PF
  '.rt-link', // collegamenti nei testi
  '.eff-tag', // etichetta di una statistica cambiata da effetti: apre l'effetto
  '.sec-head', '.lgroup-head', '.tabs', '.status-bar', '.pip-bar', // navigazione e barra di partita
].join(', ');
// dentro le parti libere, restano bloccati i pulsanti che modificano la scheda (es. creare o rinominare un contatore)
const LOCK_ALWAYS = '.ctr-name, .ctr-add';
const isLocked = (el) => !!el?.closest?.('.sheet') && (!el.closest(LOCK_FREE) || !!el.closest(LOCK_ALWAYS));
function guardLock(root) {
  let hint = 0;
  const say = () => { if (Date.now() - hint > 4000) { hint = Date.now(); toast(t('Scheda bloccata: tocca il lucchetto in alto per modificarla')); } };
  const stop = (e) => { if (!isLocked(e.target)) return; e.preventDefault(); e.stopImmediatePropagation(); say(); };
  for (const type of ['click', 'beforeinput', 'paste', 'drop', 'change']) root.addEventListener(type, stop, true);
  root.addEventListener('focusin', (e) => {
    if (!isLocked(e.target) || !e.target.matches('input, select, textarea, [contenteditable]')) return;
    e.target.blur();
    say();
  }, true);
  root.addEventListener('keydown', (e) => { if (isLocked(e.target) && e.target.matches('input, select, textarea, [contenteditable]')) { e.preventDefault(); say(); } }, true);
}

// toccando la pagina, finestre e messaggi tornano a comparire qui (non nella finestra mobile)
document.addEventListener('pointerdown', () => setUiDoc(null), true);

// ---- annulla -------------------------------------------------------------------
// Per ogni personaggio: copia dei valori (per sapere com'erano prima) e pila delle modifiche.
// Le modifiche ravvicinate allo stesso campo (scrivere, tenere premuto −) contano come una.
const MAX_UNDO = 50;
const undoState = new Map(); // id → { shadow, stack: [{ label?, changes: [{ key, old }], at }], batch }
let currentUndo = null; // annulla del personaggio aperto
const drawUndo = (id) => {
  const off = !undoState.get(id)?.stack.length;
  for (const d of [document, pip?.win.document]) d?.querySelectorAll('.undo-btn').forEach((b) => { b.disabled = off; });
};
function undoKey(e) {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  // nei campi di testo vale l'annulla del browser
  const doc = e.target.ownerDocument || document;
  if (e.target.closest?.('input:not([type=checkbox]):not([type=range]), textarea, select, [contenteditable]') || doc.querySelector('dialog[open]')) return;
  if (!currentUndo || !location.hash.startsWith('#/c/')) return;
  e.preventDefault();
  currentUndo();
}
document.addEventListener('keydown', undoKey);

// danni subiti mentre ci si concentra: si sommano per un attimo (es. − tenuto premuto)
const damage = { total: 0, timer: 0 };

// ---- stampa / PDF ------------------------------------------------------------
// Al momento di stampare si costruisce una versione apposta per la carta: tutte le
// tab in fila, tutto aperto, senza pulsanti né sezioni vuote. Vale anche per Cmd+P.
let printTarget = null; // { sys, id } del personaggio aperto
let statusNow = null; // { apply, update } della barra di stato della scheda aperta

// Costruisce la versione da stampare di un personaggio (usata da buildPrint).
export function makePrintRoot({ sys, name, values, options = {} }) {
  const sheet = renderSheet({ system: sys, values: structuredClone(values), options: { ...options, print: true } });
  const root = h('div', { id: 'print-root', class: sys.theme || '' },
    h('header', { class: 'print-head' }, h('h1', {}, name), h('p', {}, t(sys.name))),
    sheet.el);
  root.querySelectorAll('.rt-editor, .list-tools').forEach((e) => e.remove()); // parti solo per modificare
  // su carta i campi diventano testo semplice, che va a capo invece di essere tagliato
  root.querySelectorAll('input:not([type=checkbox]), select').forEach((el) => {
    if (el.hidden) { el.remove(); return; } // es. la scelta del dado vita quando la classe è nota
    const text = el.tagName === 'SELECT' ? (el.value ? el.options[el.selectedIndex]?.text ?? '' : '') : el.value;
    el.replaceWith(h('span', { class: `${el.className} print-value` }, text));
  });
  root.querySelectorAll('.feats-empty, .rt-empty').forEach((e) => e.remove());
  // testi vuoti (es. Ideali non compilati): via anche l'etichetta
  root.querySelectorAll('.f-richtext').forEach((f) => { if (!f.querySelector('.rt-view p, .rt-view li')) f.remove(); });
  // via le sezioni (e le tab) rimaste senza contenuto
  // (i campi qui sono già diventati testo: contano se hanno un valore; le tabelle se hanno righe)
  const filled = 'input, select, textarea, .val, .feat, .lgroup, .dot, .stat-box, .skill-row, .rt-view p, .rt-view li, .counters, img, table.list tbody tr';
  const hasValue = (s) => [...s.querySelectorAll('.print-value')].some((v) => !['', '0'].includes(v.textContent.trim())); // es. monete tutte a 0: via
  root.querySelectorAll('.sec').forEach((s) => { if (!s.querySelector('.f') || !(s.querySelector(filled) || hasValue(s))) s.remove(); });
  root.querySelectorAll('.sheet-page').forEach((p) => { if (!p.querySelector('.sec')) p.remove(); });
  // titolo di sezione uguale a quello della tab (es. Incantesimi / Incantesimi): ne basta uno
  root.querySelectorAll('.sheet-page').forEach((p) => {
    const tab = p.querySelector('.print-tab')?.textContent;
    p.querySelectorAll('.sec-head h2').forEach((h2) => { if (h2.textContent === tab) h2.closest('.sec-head').remove(); });
  });
  return root;
}

function buildPrint() {
  removePrint();
  if (!printTarget || !location.hash.startsWith(`#/c/${encodeURIComponent(printTarget.id)}`)) return;
  const c = store.character(printTarget.id);
  if (!c) return;
  document.body.append(makePrintRoot({ sys: printTarget.sys, name: c.name, values: c.values, options: c.options || {} }));
}
function removePrint() { document.getElementById('print-root')?.remove(); }
addEventListener('beforeprint', buildPrint);
addEventListener('afterprint', removePrint);

export function renderCharacter(root, id) {
  const c = store.character(id);
  if (!c) {
    root.append(h('main', { class: 'empty' }, h('h1', {}, t('Personaggio non trovato')), h('a', { class: 'btn', href: '#/' }, t('Torna alla home'))));
    return;
  }
  const sys = store.system(c.systemId);
  if (!sys) {
    root.append(h('main', { class: 'empty' },
      h('h1', {}, t('Modello mancante')),
      h('p', {}, t('Il modello usato da "{nome}" ({id}) non è presente. Importalo dalla home e riapri la scheda.', { nome: c.name, id: c.systemId })),
      h('a', { class: 'btn', href: '#/' }, t('Torna alla home'))));
    return;
  }

  // il campo del nome è largo quanto il testo, così il ritratto gli sta subito accanto
  const fitName = () => {
    const cs = getComputedStyle(nameInput);
    const g = (fitName.canvas ||= document.createElement('canvas')).getContext('2d');
    g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let text = nameInput.value || nameInput.placeholder || ' ';
    if (cs.textTransform === 'uppercase') text = text.toUpperCase(); // es. Cyberpunk RED: maiuscolo e lettere spaziate
    const spacing = (parseFloat(cs.letterSpacing) || 0) * text.length;
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
    nameInput.style.width = `${Math.ceil(g.measureText(text).width + spacing + pad + 6)}px`;
  };
  const nameInput = h('input', {
    class: 'title-input', value: c.name, 'aria-label': t('Nome del personaggio'),
    oninput: (e) => { store.updateCharacter(c.id, { name: e.target.value }); document.title = `${e.target.value} · ${t('Schede GdR')}`; fitName(); },
    // nome lasciato vuoto: torna "Senza nome"
    onblur: (e) => { if (!e.target.value.trim()) { e.target.value = t('Senza nome'); store.updateCharacter(c.id, { name: e.target.value }); fitName(); } },
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
  });

  // ritratto in un cerchio a sinistra del nome (il primo campo immagine della scheda)
  const portraitField = allFields(sys).find((f) => f.type === 'image');
  const portrait = h('button', { type: 'button', class: 'title-avatar', title: t('Ritratto'), 'aria-label': t('Ritratto'),
    onclick: () => { const cur = store.character(c.id); const src = cur?.values?.[portraitField?.key]; if (src) openImageViewer(src, cur.name); } });
  const drawPortrait = () => {
    const src = portraitField ? store.character(c.id)?.values?.[portraitField.key] : null;
    portrait.hidden = !src;
    portrait.replaceChildren(...(src ? [h('img', { src, alt: '' })] : []));
  };
  drawPortrait();
  document.title = `${c.name} · ${t('Schede GdR')}`;

  printTarget = { sys, id: c.id };

  // ---- annulla: registra il valore precedente di ogni modifica
  let us = undoState.get(c.id);
  if (!us) undoState.set(c.id, (us = { stack: [], batch: null }));
  us.shadow = structuredClone(c.values);
  const clone = (v) => (v === undefined ? undefined : structuredClone(v));
  const track = (key) => {
    const now = store.character(c.id)?.values[key];
    if (!key.includes('__') && key !== '_condizioni_info') { // es. gruppi aperti/chiusi, originali delle immagini, copie delle condizioni: non contano
      const entry = { key, old: clone(us.shadow[key]) };
      if (us.batch) { if (!us.batch.changes.some((x) => x.key === key)) us.batch.changes.push(entry); }
      else {
        const last = us.stack.at(-1);
        if (last && !last.label && last.changes.length === 1 && last.changes[0].key === key && Date.now() - last.at < 1200) last.at = Date.now();
        else { us.stack.push({ changes: [entry], at: Date.now() }); if (us.stack.length > MAX_UNDO) us.stack.shift(); }
        drawUndo(c.id);
      }
    }
    us.shadow[key] = clone(now);
  };
  const apply = (key, v) => { store.setValue(c.id, key, v); track(key); };
  // più modifiche annullate insieme (riposo, livello, incantesimo lanciato)
  const batch = async (label, fn) => {
    if (us.batch) return fn();
    us.batch = { label, changes: [], at: Date.now() };
    try { return await fn(); } finally {
      const b = us.batch;
      us.batch = null;
      if (b.changes.length) { us.stack.push(b); if (us.stack.length > MAX_UNDO) us.stack.shift(); }
      drawUndo(c.id);
    }
  };
  const fieldsByKey = new Map(allFields(sys).map((f) => [f.key, f]));
  const SPECIAL = { _condizioni: 'Condizioni', _indebolimento: 'Indebolimento', _concentrazione: 'Concentrazione', _effetti: 'Effetti' };
  const labelOf = (key) => {
    if (SPECIAL[key]) return t(SPECIAL[key]);
    const f = fieldsByKey.get(key);
    if (!f?.label) return '';
    const e = new Engine(sys, store.character(c.id).values);
    return tValues(interpolate(t(f.label), e.resolver()).trim());
  };
  const undo = () => {
    const e = us.stack.pop();
    if (!e) return;
    closeConcentrationCheck();
    for (const { key, old } of [...e.changes].reverse()) store.setValue(c.id, key, clone(old));
    const what = e.label || (e.changes.length === 1 ? labelOf(e.changes[0].key) : '');
    toast(what ? t('Annullato: {cosa}', { cosa: what }) : t('Modifica annullata'));
    redraw();
  };
  currentUndo = undo;

  // ---- concentrazione: dopo un danno ricorda il tiro salvezza; a 0 PF si perde
  const hpField = sys.status ? fieldsByKey.get(sys.status.hp) : null;
  const hpOf = (vals) => {
    const e = new Engine(sys, vals);
    const r = e.safe(() => e.value(hpField));
    const hp = r.ok ? Number(r.value) || 0 : 0;
    return { hp, total: hp + (Number(vals[hpField.temp]) || 0) };
  };
  // aggiorna la barra di stato (e la finestra mobile, se aperta)
  const others = () => { if (pip?.id === c.id) { pip.view?.sheet.refresh(); pip.view?.status?.update(); } };
  const updateStatus = () => { status?.update(); others(); };
  const endConcentration = (msg) => { apply('_concentrazione', undefined); updateStatus(); if (msg) toast(msg); };
  const watchDamage = (key, before) => {
    if (!hpField || (key !== hpField.key && key !== hpField.temp)) return;
    const vals = store.character(c.id).values;
    const spell = String(vals._concentrazione || '').trim();
    if (!spell) return;
    const a = hpOf(before);
    const b = hpOf(vals);
    if (b.total >= a.total) return;
    if (b.hp <= 0) { clearTimeout(damage.timer); damage.total = 0; closeConcentrationCheck(); endConcentration(t('Concentrazione persa: sei a 0 PF')); return; }
    damage.total += a.total - b.total;
    clearTimeout(damage.timer);
    damage.timer = setTimeout(() => {
      const cur = store.character(c.id);
      const name = String(cur?.values._concentrazione || '').trim();
      const dmg = damage.total;
      damage.total = 0;
      if (!name || !location.hash.startsWith(`#/c/${encodeURIComponent(c.id)}`)) return;
      const e = new Engine(sys, cur.values);
      const sv = e.safe(() => e.resolve(sys.status.save));
      concentrationCheck({ spell: name, damage: dmg, save: sv.ok ? Number(sv.value) : null, dcMax: sys.status.dcMax,
        onFail: () => { const st = statusNow; st.apply('_concentrazione', undefined); st.update(); toast(t('Concentrazione terminata')); } });
    }, 1200);
  };

  // ---- 0 PF: privo di sensi in automatico (si può spegnere dalle impostazioni); curato torna cosciente
  const KO = 'privo_di_sensi';
  const watchKO = (key, before) => {
    if (!hpField || sys.status.noKO || (key !== hpField.key && key !== hpField.temp) || store.character(c.id)?.options?.noAutoKO) return;
    const vals = store.character(c.id).values;
    const a = hpOf(before).hp;
    const b = hpOf(vals).hp;
    const conds = Array.isArray(vals._condizioni) ? vals._condizioni : [];
    if (a > 0 && b <= 0 && !conds.includes(KO)) {
      apply('_condizioni', [...conds, KO]);
      updateStatus();
      toast(t('Sei a 0 PF: privo di sensi'), 'error');
    } else if (a <= 0 && b > 0 && conds.includes(KO)) {
      const next = conds.filter((x) => x !== KO);
      apply('_condizioni', next.length ? next : undefined);
      updateStatus();
      toast(t('Hai recuperato PF: non sei più privo di sensi'), 'ok');
    }
  };

  // una modifica fatta nella scheda (o nella finestra mobile)
  // forme selvatiche: quella assunta compare nella barra in alto, con la sua foto
  const formField = (sys.sections || []).flatMap((s) => s.fields || []).find((f) => f.type === 'companions' && f.variant === 'forms');
  const handleChange = (key, v) => {
    store.setValue(c.id, key, v);
    const before = { ...us.shadow };
    track(key);
    if (key === portraitField?.key) drawPortrait();
    // es. concentrazione da un incantesimo lanciato; in Cyberpunk RED salute e ferite dipendono da PF e tabella
    if (status && (key.startsWith('_') || key === formField?.key || sys.status.health || sys.status.injuries)) status.update();
    watchDamage(key, before);
    if (sys.status) watchKO(key, before);
  };

  const sheet = renderSheet({
    system: sys,
    values: c.values,
    options: c.options || {},
    initialTab: lastTab.get(c.id),
    onTab: (name) => lastTab.set(c.id, name),
    batch,
    onChange: (key, v) => { handleChange(key, v); others(); },
    onEffect: (ids) => status?.openEffect(ids), // tocco su una statistica cambiata: si apre l'effetto
  });

  // condizioni e concentrazione in cima alla scheda
  // stato di salute e ferite (Cyberpunk RED): calcolati dai valori della scheda
  const HEALTH_LEVEL = { 'Leggermente ferito': 'lieve', 'Gravemente ferito': 'grave', Morente: 'morente' };
  const healthNow = () => {
    const vals = store.character(c.id)?.values || {};
    const e = new Engine(sys, vals);
    const r = e.safe(() => e.resolve(sys.status.health));
    const raw = r.ok ? String(r.value || '') : '';
    if (!HEALTH_LEVEL[raw]) return null; // illeso: niente da mostrare
    const f = fieldsByKey.get(sys.status.health);
    const note = f?.sub ? tValues(interpolate(t(f.sub), e.resolver())) : '';
    return { label: tValues(raw), level: HEALTH_LEVEL[raw], note };
  };
  const injuriesNow = () => {
    const inj = sys.status.injuries;
    const rows = store.character(c.id)?.values?.[inj.key];
    return Array.isArray(rows) ? rows.filter((x) => String(x?.[inj.name] || '').trim()).map((x) => ({ name: x[inj.name], effect: x[inj.effect] || '' })) : [];
  };
  // un tocco sulla pillola della forma assunta porta alla sua mini-scheda (aperta), in quella scheda
  const showForm = (root) => {
    let card = root?.querySelector('.comp.active');
    if (!card) return;
    if (!card.classList.contains('open')) { card.querySelector('.comp-toggle')?.click(); card = root.querySelector('.comp.active'); }
    if (card) reveal(root, { el: card });
  };
  const statusConfig = (getRoot = () => sheet.el) => ({
    values: () => store.character(c.id).values,
    spells: () => Object.entries(store.character(c.id).values).filter(([k, v]) => k.startsWith('incantesimi') && Array.isArray(v)).flatMap(([, v]) => v),
    effects: () => !!store.character(c.id)?.options?.effects,
    exhaustionMode: sys.status.exhaustion, // regole 2024: indebolimento diverso
    useConc: !sys.status.noConcentration,
    useExh: !sys.status.noExhaustion,
    health: sys.status.health ? healthNow : null,
    injuries: sys.status.injuries ? injuriesNow : null,
    sysId: sys.id, // condizioni dell'elenco di questa scheda
    system: sys, // statistiche che gli effetti possono cambiare
    formKey: formField && store.character(c.id)?.options?.wildShapes ? formField.key : null,
    onForm: () => showForm(getRoot()),
    // gli effetti cambiano le statistiche; la forma tolta dalla barra si toglie anche dalla sua mini-scheda
    set: (key, v) => { apply(key, v); updateStatus(); if (key === '_effetti' || key === formField?.key) sheet.refresh(); },
  });
  const status = sys.status ? statusBar({ ...statusConfig(), split: true }) : null; // attivi sopra, pulsanti sotto
  statusNow = { apply, update: updateStatus };

  applyAccent(document.documentElement, c.options?.accent);
  applyBackground(document, c.options?.background);
  const chooseColor = async () => {
    const color = await pickAccent(c.options?.accent, (col) => { applyAccent(document.documentElement, col); if (pip?.id === c.id) applyAccent(pip.win.document.documentElement, col); });
    if (color === undefined) return;
    const options = { ...(c.options || {}) };
    if (color) options.accent = color; else delete options.accent;
    store.updateCharacter(c.id, { options });
  };

  // ---- finestra mobile: vista compatta collegata a questa scheda
  const mountPip = (win) => {
    const doc = win.document;
    const cur = store.character(c.id) || c;
    doc.title = `${cur.name} · ${t('Schede GdR')}`;
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
    doc.documentElement.lang = document.documentElement.lang;
    applyAccent(doc.documentElement, cur.options?.accent);
    applyBackground(doc, cur.options?.background);
    const compact = renderSheet({
      system: compactSystem(sys),
      values: c.values,
      options: c.options || {},
      initialTab: pip.tab,
      onTab: (name) => { if (pip) pip.tab = name; },
      batch,
      onChange: (key, v) => { handleChange(key, v); sheet.refresh(); status?.update(); pip?.view?.status?.update(); },
    });
    const pipStatus = sys.status ? statusBar(statusConfig(() => compact.el)) : null;
    // niente intestazione (più spazio): in alto solo condizioni e concentrazione (Annulla resta su Ctrl/Cmd+Z)
    const bar = h('div', { class: 'pip-bar' }, pipStatus?.el || h('span', { class: 'pip-bar-sp' }));
    const pipRoot = h('div', { class: `pip-root${locked ? ' locked' : ''}` }, bar, compact.el);
    // Cerca: pulsante tondo fisso in basso a destra, resta lì cambiando tab e scorrendo
    const find = h('button', { type: 'button', class: 'pip-find', title: t('Cerca nella scheda'), 'aria-label': t('Cerca nella scheda'), onclick: () => openSheetSearch(compact.el) }, icon('search'));
    doc.body.replaceChildren(pipRoot, find);
    if (locked) guardLock(pipRoot);
    pip.view = { sheet: compact, status: pipStatus };
    fitPip(win);
  };
  const openPip = async () => {
    if (pip && !pip.win.closed) { const same = pip.id === c.id; closePip(); if (same) return; } // stesso pulsante: chiude
    let win;
    try {
      win = await window.documentPictureInPicture.requestWindow({ width: 420, height: 720 });
    } catch (e) { toast(t('Finestra mobile non disponibile: {err}', { err: e.message }), 'error', 5000); return; }
    const doc = win.document;
    copyStyles(doc);
    // icona della finestra (il logo senza sfondo, come nella scheda del browser) e titolo
    doc.head.append(Object.assign(doc.createElement('link'), { rel: 'icon', type: 'image/png', href: new URL('icons/icon-64.png', location.href).href }));
    doc.title = document.title;
    doc.body.classList.add('floatwin');
    closeMenusOn(doc);
    doc.addEventListener('pointerdown', () => setUiDoc(doc), true); // finestre e messaggi si aprono lì
    doc.addEventListener('keydown', undoKey);
    win.addEventListener('pagehide', () => { if (pip?.win === win) { pip = null; setUiDoc(null); } });
    win.addEventListener('resize', () => fitPip(win));
    pip = { win, id: c.id, tab: 'Partita', view: null };
    mountPip(win);
  };

  const redraw = () => {
    const y = window.scrollY;
    root.replaceChildren();
    renderCharacter(root, id);
    window.scrollTo(0, y);
  };
  // schermo sempre acceso (impostazione del dispositivo, vale per tutte le schede)
  keepAwake(isPhone() && !!store.setting('awake'));

  // ---- impostazioni: le opzioni facoltative, ognuna con il suo interruttore
  // Le modifiche si salvano alla chiusura: con Fatto o toccando fuori dalla finestra.
  const openSettings = async () => {
    const cur = () => store.character(c.id);
    const toggles = toggleFieldsOf(sys);
    // bozza: impostazioni generali e opzioni del personaggio
    const general = generalDraft();
    const themeBefore = general.theme; // il tema si applica subito: serve per l'icona sole/luna in alto
    const draft = {
      options: { ...(cur()?.options || {}) },
      values: { ...Object.fromEntries(toggles.map((f) => [f.key, cur()?.values[f.key]])), _effetti: cur()?.values._effetti }, // effetti: si tolgono se li spegni
    };
    let after = null; // azione da fare dopo aver chiuso la finestra (esporta, stampa, duplica)
    const body = h('div', { class: 'set-list' });
    const later = (fn) => { after = fn; body.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true })); };
    const action = (ico, label, fn) => actionButton(later, ico, label, fn);
    const personal = characterRows(sys, {
      get: () => draft,
      setOpt: (k, on) => { if (on) draft.options[k] = true; else delete draft.options[k]; },
      setValue: (k, v) => { draft.values[k] = v; },
      background: true,
      // lo sfondo si vede subito (alla chiusura le impostazioni si salvano comunque)
      onBackground: (bg) => { applyBackground(document, bg); if (pip?.id === c.id) applyBackground(pip.win.document, bg); },
    });
    body.append(
      h('h3', { class: 'set-h' }, t('Questo dispositivo')),
      ...generalRows(general),
      personal.length ? h('h3', { class: 'set-h' }, t('Questo personaggio')) : '',
      ...personal,
      h('h3', { class: 'set-h' }, t('File e copie')),
      h('div', { class: 'set-acts' },
        action('download', t('Esporta (.json)'), async () => { download(`${slugify(c.name)}.json`, await withImages(store.exportCharacter(c.id))); toast(t('Scheda esportata')); }),
        action('print', t('Stampa / PDF'), () => { buildPrint(); window.print(); }),
        action('copy', t('Duplica'), () => { const d = store.duplicateCharacter(c.id); location.hash = `#/c/${d.id}`; }),
        // D&D 5e ↔ 5.5: stessi campi, cambia solo la scheda (e con lei regole ed elenchi)
        SWAP[sys.id] ? action('swap', t('Passa a {scheda}', { scheda: t(store.system(SWAP[sys.id])?.name) }), switchEdition) : null));
    await modal({ title: t('Impostazioni'), body, outside: true, cls: 'settings', actions: SETTINGS_ACTIONS() });
    // salva solo ciò che è cambiato
    let changed = false;
    if (JSON.stringify(draft.options) !== JSON.stringify(cur()?.options || {})) { store.updateCharacter(c.id, { options: draft.options }); changed = true; }
    for (const f of toggles) {
      if ((draft.values[f.key] || undefined) !== (cur()?.values[f.key] || undefined)) { store.setValue(c.id, f.key, draft.values[f.key] || undefined); changed = true; }
    }
    if (draft.values._effetti === undefined && cur()?.values._effetti) { store.setValue(c.id, '_effetti', undefined); changed = true; }
    const themeChanged = general.theme !== themeBefore;
    if (saveGeneral(general)) return; // lingua cambiata: la pagina si ricarica
    if (changed || themeChanged) redraw(); // il tema: per l'icona sole/luna in alto
    after?.(); // esporta, stampa, duplica
  };

  // ---- blocco: la scheda è di sola lettura, tranne ciò che si usa al tavolo
  // (PF, dadi vita, tiri contro morte, slot, usi dei privilegi, condizioni, monete, quantità)
  const locked = !!c.options?.locked;
  if (locked) nameInput.readOnly = true;
  const toggleLock = () => {
    const options = { ...(store.character(c.id)?.options || {}) };
    if (locked) delete options.locked; else options.locked = true;
    store.updateCharacter(c.id, { options });
    toast(locked ? t('Scheda sbloccata') : t('Scheda bloccata: puoi segnare PF, slot, usi e condizioni'), 'ok');
    redraw();
  };

  // ---- passa il personaggio all'altra edizione di D&D (i campi sono gli stessi)
  const SWAP = { dnd5e: 'dnd2024', dnd2024: 'dnd5e' };
  const switchEdition = async () => {
    const target = store.system(SWAP[sys.id]);
    if (!target) return;
    const ok = await confirmDialog(t('Passare a {scheda}?', { scheda: t(target.name) }),
      t('"{nome}" userà le regole e gli elenchi di incantesimi e condizioni di {scheda}. Tutto ciò che hai scritto resta com\'è, e puoi sempre tornare indietro.', { nome: store.character(c.id)?.name || c.name, scheda: t(target.name) }),
      t('Passa'));
    if (!ok) return;
    store.updateCharacter(c.id, { systemId: target.id });
    toast(t('Ora usa la scheda {scheda}', { scheda: t(target.name) }), 'ok');
    redraw();
  };

  // ---- invia il personaggio con il pannello di condivisione del dispositivo
  const send = async () => {
    const base = slugify(c.name);
    const data = await withImages(store.exportCharacter(c.id));
    let r = await shareJSON(base, data, c.name);
    // preparare le immagini può far scadere il tocco: il browser ne vuole uno nuovo
    if (r === 'gesture') {
      const ok = await modal({ title: t('Personaggio pronto'), body: h('p', {}, t('Tocca Invia per scegliere a chi mandarlo.')),
        actions: [{ label: t('Annulla'), value: false }, { label: t('Invia'), value: true, cls: 'primary' }] });
      if (ok) r = await shareJSON(base, data, c.name);
    }
    if (r === 'unsupported' || r === 'gesture') {
      download(`${base}.json`, data);
      toast(t('Questo browser non può inviare file: la scheda è stata scaricata, mandala tu dal file salvato.'), 'info', 5000);
    }
  };
  // Riposi: applicano le regole del modello (es. slot del Warlock col riposo
  // breve, PF e slot col lungo) e recuperano gli usi dei privilegi.
  const canRest = !!sys.rests || allFields(sys).some((f) => f.type === 'features' && !f.variant); // diario e appunti non hanno usi
  // elenco incantesimi: solo nelle schede che lo usano (D&D)
  const usesSpellList = allFields(sys).some((f) => (f.columns || []).some((c) => c.lookup?.source === 'incantesimi'));
  // riposo: applica le modifiche, aggiorna la scheda e mostra il riepilogo di cosa è stato recuperato
  const rest = async (kind) => {
    const before = structuredClone(store.character(c.id).values);
    // riposo breve: prima si possono spendere dadi vita per recuperare PF
    const dice = kind === 'breve' ? await askHitDice(sys, before) : {};
    if (dice === null) return; // annullato
    const changes = { ...applyRest(sys, before, kind).changes, ...dice };
    // riposo lungo: un livello di indebolimento in meno e fine della concentrazione
    if (sys.status && kind === 'lungo') {
      const exh = Math.floor(Number(before._indebolimento) || 0);
      if (exh > 0) changes._indebolimento = exh - 1 || undefined;
      if (before._concentrazione) changes._concentrazione = undefined;
    }
    // effetti: il riposo breve fa passare un'ora (600 round) e termina quelli "fino al riposo breve";
    // il lungo lascia solo quelli "finché non lo tolgo"
    const effs = effectList(before);
    if (effs.length) {
      const left = afterRest(effs, kind);
      if (left.length !== effs.length || left.some((e, i) => e !== effs[i])) changes._effetti = left.length ? left : undefined;
    }
    const keys = Object.keys(changes);
    await batch(kind === 'breve' ? t('Riposo breve') : t('Riposo lungo'), () => keys.forEach((k) => apply(k, changes[k])));
    if (keys.length) redraw();
    showRestRecap(sys, before, changes, kind);
  };


  const header = h('header', { class: `topbar sheet-top${sys.theme ? ` ${sys.theme}` : ''}${locked ? ' locked' : ''}` },
    h('a', { href: '#/', class: 'btn ghost sq', 'aria-label': t('Indietro'), title: t('Tutti i personaggi') }, icon('back')),
    h('div', { class: 'title-wrap' }, portrait, nameInput, h('span', { class: 'chip' }, t(sys.name))),
    h('div', { class: 'topbar-actions' },
      locked ? h('button', { type: 'button', class: 'btn ghost sq lock-btn', title: t('Scheda bloccata: tocca per sbloccarla'), 'aria-label': t('Sblocca la scheda'), onclick: toggleLock }, icon('lock')) : null,
      h('button', { type: 'button', class: 'btn ghost sq undo-btn', title: t('Annulla l\'ultima modifica'), 'aria-label': t('Annulla l\'ultima modifica'), disabled: !us.stack.length, onclick: undo }, icon('undo')),
      h('button', { type: 'button', class: 'btn ghost sq', title: t('Cerca nella scheda'), 'aria-label': t('Cerca nella scheda'), onclick: () => openSheetSearch(sheet.el) }, icon('search')),
      pipSupported() ? h('button', { type: 'button', class: 'btn ghost sq pip-btn', title: t('Finestra mobile: la scheda resta sopra le altre finestre'), 'aria-label': t('Finestra mobile'), onclick: openPip }, icon('pip')) : null,
      menuButton([
        sys.levelUp ? { label: t('Sali di livello'), icon: 'up', onClick: async () => {
          const r = await batch(t('Sali di livello'), () => runLevelUp(sys, store.character(c.id).values, apply, redraw));
          if (r?.homebrew) toast(t('Livello {n} (+{pf} PF massimi). Classe personalizzata: il resto aggiornalo a mano.', { n: r.level, pf: r.hp }), 'ok', 4500);
        } } : null,
        sys.levelUp ? { label: t('Scendi di livello'), icon: 'down', onClick: () => batch(t('Scendi di livello'), () => runLevelDown(sys, store.character(c.id).values, apply, redraw)) } : null,
        canRest ? { label: t('Riposo breve'), icon: 'sun', onClick: () => rest('breve') } : null,
        canRest ? { label: t('Riposo lungo'), icon: 'moon', onClick: () => rest('lungo') } : null,
        usesSpellList ? { label: t('Elenco incantesimi'), icon: 'book', onClick: () => openSpellList(sys.id) } : null,
        sys.status ? { label: t('Elenco condizioni'), icon: 'list', onClick: async () => { await openConditionList(sys.id); updateStatus(); } } : null,
        { label: locked ? t('Sblocca la scheda') : t('Blocca la scheda'), icon: locked ? 'unlock' : 'lock', onClick: toggleLock },
        { label: t('Colore della scheda'), icon: 'palette', onClick: chooseColor },
        { label: t('Impostazioni'), icon: 'gear', onClick: openSettings },
        { label: t('Invia personaggio'), icon: 'share', onClick: send },
        { label: t('Elimina'), icon: 'trash', danger: true, onClick: async () => {
          if (await confirmDialog(t('Eliminare il personaggio?'), t('"{nome}" verrà eliminato da questo dispositivo.', { nome: c.name }), t('Elimina'), true)) {
            store.deleteCharacter(c.id); location.hash = '#/';
          }
        } },
      ], { title: t('Altre azioni') })));

  const main = h('main', { class: `sheet-main${locked ? ' locked' : ''}` }, status?.el, sheet.el);
  if (locked) guardLock(main);
  root.append(header, main);
  // finestra mobile già aperta per questo personaggio: si ridisegna con la scheda
  if (pip?.id === c.id && !pip.win.closed) mountPip(pip.win);
  requestAnimationFrame(fitName);
  // personaggio appena creato: il nome è già selezionato, basta scrivere
  let fresh = false;
  try { fresh = sessionStorage.getItem('gdr-schede/nuovo') === c.id; if (fresh) sessionStorage.removeItem('gdr-schede/nuovo'); } catch { /* niente */ }
  if (fresh) requestAnimationFrame(() => { nameInput.focus(); nameInput.select(); });
  document.fonts?.ready.then(fitName); // il carattere della scheda può arrivare dopo
}
