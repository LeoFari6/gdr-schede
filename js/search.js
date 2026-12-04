// Ricerca nella scheda: trova al volo un incantesimo, un privilegio, un oggetto, un'abilità
// o un campo scrivendone il nome, e ci porta (apre la tab, la sezione e il gruppo giusti).
// Cerca in ciò che la scheda mostra, quindi vale per tutte le schede e anche nella finestra mobile.
import { h, icon, modal } from './ui.js';
import { t } from './i18n.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const textOf = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

// tipi di risultato: icona ed etichetta (es. "Incantesimo")
const KINDS = {
  spell: ['wand', 'Incantesimo'], item: ['weight', 'Oggetto'], attack: ['target', 'Attacco'], row: ['list', 'Voce'],
  feat: ['book', 'Privilegio'], note: ['note', 'Appunto'], skill: ['check', 'Abilità'], field: ['edit', 'Campo'], section: ['list', 'Sezione'],
};
// righe delle tabelle: il tipo dalla tabella in cui stanno
const rowKind = (el) => {
  const key = el.closest('.f')?.dataset.key || '';
  return /^incantesimi/.test(key) ? 'spell' : /inventario|equip|cyberware/.test(key) ? 'item' : /attacchi|armi/.test(key) ? 'attack' : 'row';
};

/** Tutto ciò che si può cercare nella scheda `root`: [{ name, where, tab, kind, el }]. */
export function searchTargets(root) {
  const out = [];
  const pageName = (el) => el.closest('.sheet-page')?.dataset.tab || '';
  const secName = (el) => textOf(el.closest('.sec')?.querySelector('.sec-head h2'));
  const add = (name, el, kind) => { if (name) out.push({ name, el, kind, where: kind === 'section' ? '' : secName(el), tab: pageName(el) }); };
  // righe delle tabelle (incantesimi, inventario, attacchi…): il nome è nella prima colonna
  root.querySelectorAll('table.list tbody tr').forEach((tr) => {
    const cell = tr.firstElementChild;
    const input = cell?.querySelector('input:not([type=checkbox])');
    add(input ? input.value.trim() : textOf(cell), tr, rowKind(tr));
  });
  // privilegi, voci del diario, schede di appunti
  root.querySelectorAll('.feat-toggle > span:not(.feat-count)').forEach((s) => add(textOf(s), s.closest('.feat-child, .feat') || s, s.closest('.journal') ? 'note' : 'feat'));
  // abilità e tiri salvezza
  root.querySelectorAll('.skill-name').forEach((s) => add((s.firstChild?.nodeType === 3 ? s.firstChild.textContent : textOf(s)).trim(), s.closest('.f') || s, 'skill'));
  // campi (classe armatura, livello, punti ferita…)
  root.querySelectorAll('.f > .lbl, .f > .stack > .lbl, .f .res-head .lbl, .f.tile > .lbl').forEach((l) => add(textOf(l), l.closest('.f'), 'field'));
  // titoli delle sezioni
  root.querySelectorAll('.sec-head h2').forEach((h2) => add(textOf(h2), h2.closest('.sec'), 'section'));
  // niente doppioni (stesso elemento) e niente campi nascosti
  const seen = new Set();
  return out.filter((r) => !r.el.closest('[hidden]:not(.sheet-page)') && !seen.has(r.el) && seen.add(r.el));
}

// per i collegamenti nei testi: a parità di nome, prima le cose "vere" della scheda, poi campi e sezioni
const KIND_ORDER = ['feat', 'spell', 'item', 'attack', 'row', 'skill', 'note', 'field', 'section'];
/**
 * L'elemento della scheda con quel nome (per i collegamenti [[Nome]] nei testi): prima il nome
 * esatto, poi uno che inizia così, poi uno che lo contiene. `from` = il collegamento stesso, che
 * non porta mai alla voce in cui è scritto. Restituisce un risultato come searchTargets, o null.
 */
export function findTarget(root, name, from = null) {
  const q = norm(name);
  if (!q) return null;
  const own = from?.closest('.feat-child, .feat, .f');
  const all = searchTargets(root).filter((r) => r.el !== own)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return all.find((r) => norm(r.name) === q) || all.find((r) => norm(r.name).startsWith(q)) || all.find((r) => norm(r.name).includes(q)) || null;
}

// il nome con la parte cercata in evidenza (senza badare a maiuscole e accenti)
function marked(name, q) {
  const folded = [...name].map((c) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() || c).join('');
  const i = q ? folded.indexOf(q) : -1;
  if (i < 0 || folded.length !== name.length) return [name];
  return [name.slice(0, i), h('mark', {}, name.slice(i, i + q.length)), name.slice(i + q.length)];
}

/** Porta in vista il risultato: apre la sua tab, la sezione e il gruppo, poi lo evidenzia. */
export function reveal(root, hit) {
  const { el } = hit;
  const page = el.closest('.sheet-page');
  if (page?.hidden) {
    const pages = [...root.querySelectorAll('.sheet-page')];
    root.querySelector('.tabs')?.children[pages.indexOf(page)]?.click();
  }
  const sec = el.closest('.sec.collapsed');
  if (sec) sec.querySelector('.sec-head')?.click();
  const group = el.closest('.lgroup:not(.open)');
  if (group) group.querySelector('.lgroup-head')?.click();
  setTimeout(() => { // dopo che tab e gruppi si sono aperti
    // aprendo un gruppo la lista si ridisegna: si ritrova lo stesso risultato
    const target = el.isConnected ? el : searchTargets(root).find((r) => r.name === hit.name && r.where === hit.where && r.tab === hit.tab)?.el;
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    highlight(target);
  }, 50);
}

/**
 * Evidenzia un elemento con un riquadro luminoso disegnato SOPRA di lui (copre tutto, anche la
 * colonna del nome che resta ferma nelle tabelle), che appare, pulsa e svanisce.
 */
export function highlight(el) {
  el.querySelector(':scope > .search-glow')?.remove();
  const pos = getComputedStyle(el).position;
  if (pos === 'static') el.style.position = 'relative';
  const glow = el.ownerDocument.createElement('span');
  glow.className = 'search-glow';
  glow.setAttribute('aria-hidden', 'true');
  el.append(glow);
  setTimeout(() => {
    glow.remove();
    if (pos === 'static' && !el.querySelector(':scope > .search-glow')) el.style.position = '';
  }, 2200);
}

/**
 * Finestra di ricerca per la scheda `root` (in stile "tavolozza": campo grande, risultati divisi per tab).
 * `pick`: invece di portare al risultato lo restituisce (per scegliere a cosa collegare un testo);
 * `query`: testo già scritto nel campo.
 */
export async function openSheetSearch(root, { pick = false, query = '' } = {}) {
  const all = searchTargets(root);
  const input = h('input', { class: 'srch-input', type: 'search', value: query, placeholder: pick ? t('Cerca la parte della scheda da collegare…') : t('Cerca incantesimi, privilegi, oggetti, abilità…'), 'aria-label': t('Cerca nella scheda'), autocomplete: 'off', enterkeyhint: 'search' });
  const list = h('div', { class: 'srch-list', role: 'listbox' });
  const foot = h('div', { class: 'srch-foot' });
  let shown = [];
  let active = 0;
  let picked = null;
  const tabs = [...root.querySelectorAll('.sheet-page')].map((p) => p.dataset.tab); // ordine delle tab della scheda
  const setActive = (i) => {
    active = Math.max(0, Math.min(shown.length - 1, i));
    list.querySelectorAll('.srch-item').forEach((b, j) => b.setAttribute('aria-selected', String(j === active)));
    list.querySelectorAll('.srch-item')[active]?.scrollIntoView({ block: 'nearest' });
  };
  const draw = () => {
    const q = norm(input.value);
    shown = q
      ? all.filter((r) => norm(r.name).includes(q))
        .sort((a, b) => tabs.indexOf(a.tab) - tabs.indexOf(b.tab) || norm(a.name).indexOf(q) - norm(b.name).indexOf(q))
        .slice(0, 50)
      : [];
    active = 0;
    if (!q) {
      list.replaceChildren(h('div', { class: 'srch-hint' }, icon('search'), h('span', {}, pick ? t('Scrivi un nome: il testo porterà lì con un tocco.') : t('Scrivi un nome: ti porto dove si trova nella scheda.'))));
      foot.textContent = '';
      return;
    }
    if (!shown.length) {
      list.replaceChildren(h('div', { class: 'srch-hint' }, h('span', {}, t('Niente trovato per «{q}».', { q: input.value.trim() }))));
      foot.textContent = '';
      return;
    }
    const rows = [];
    let lastTab = null;
    shown.forEach((r, i) => {
      if (r.tab !== lastTab) { lastTab = r.tab; rows.push(h('div', { class: 'srch-group' }, t(r.tab) || t('Scheda'))); }
      const [ico, kind] = KINDS[r.kind] || KINDS.field;
      rows.push(h('button', {
        type: 'button', class: 'srch-item', role: 'option', 'aria-selected': String(i === active),
        onmousemove: () => { if (active !== i) setActive(i); },
        onclick: (e) => { picked = r; e.currentTarget.closest('form').requestSubmit(); },
      },
        h('span', { class: 'srch-ico' }, icon(ico)),
        h('span', { class: 'srch-txt' }, h('strong', {}, marked(r.name, q)), h('small', {}, [t(kind), r.where].filter(Boolean).join(' · '))),
        h('span', { class: 'srch-go' }, icon('back'))));
    });
    list.replaceChildren(...rows);
    foot.textContent = shown.length === 1 ? t('1 risultato') : t('{n} risultati', { n: shown.length });
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
  });
  draw();
  const r = await modal({
    outside: true, cls: 'srch-modal',
    body: h('div', { class: 'srch' },
      h('label', { class: 'srch-bar' }, icon('search'), input,
        h('button', { type: 'button', class: 'srch-close', 'aria-label': t('Chiudi'), onclick: (e) => e.currentTarget.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true })) }, icon('x'))),
      list, foot),
    // Invio: il risultato evidenziato (il primo, se non ti sei spostato con le frecce)
    actions: [{ label: 'ok', value: () => picked || shown[active] || null, cls: 'primary sys-hidden' }],
  });
  if (pick) return r || null;
  if (r) reveal(root, r);
  return null;
}
