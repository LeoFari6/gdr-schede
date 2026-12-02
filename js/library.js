// Cornice comune delle finestre "elenco" (incantesimi, condizioni): titolo, campo di ricerca
// grande, filtri a etichette, elenco a righe e una barra in fondo con le azioni.
// Stesso stile della ricerca nella scheda.
import { h, icon } from './ui.js';
import { t } from './i18n.js';

const fold = (c) => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() || c;
/** Testo normalizzato per cercare (senza maiuscole e accenti). */
export const normText = (s) => [...String(s || '')].map(fold).join('').trim();

/** Il nome con la parte cercata `q` (già normalizzata) in evidenza. */
export function markText(name, q) {
  const folded = [...name].map(fold).join('');
  const i = q ? folded.indexOf(q) : -1;
  if (i < 0 || folded.length !== name.length) return [name];
  return [name.slice(0, i), h('mark', {}, name.slice(i, i + q.length)), name.slice(i + q.length)];
}

/**
 * Corpo della finestra. `chips` = { items: [[valore, etichetta]], current, onPick } (facoltativo).
 * Restituisce { body, list, foot, setCount, input }.
 */
export function libraryFrame({ title, subtitle, placeholder, onQuery, chips, onEnter }) {
  const input = h('input', { class: 'lib-input', type: 'search', placeholder, 'aria-label': placeholder, autocomplete: 'off', enterkeyhint: 'search' });
  input.addEventListener('input', () => onQuery(normText(input.value)));
  // Invio non chiude la finestra (o fa ciò che chiede la finestra, es. scegliere il primo risultato)
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (onEnter) onEnter(); else input.blur(); } });
  const count = h('span', { class: 'lib-count' });
  const list = h('div', { class: 'lib-list' });
  const foot = h('div', { class: 'lib-foot' });
  let chipBox = null;
  if (chips) {
    const btns = chips.items.map(([v, label]) => h('button', { type: 'button', class: 'lib-chip', 'aria-pressed': String(v === chips.current), onclick: () => {
      btns.forEach((b) => b.setAttribute('aria-pressed', String(b === btnOf(v))));
      chips.onPick(v);
    } }, label));
    const btnOf = (v) => btns[chips.items.findIndex(([x]) => x === v)];
    chipBox = h('div', { class: 'lib-chips', role: 'group' }, btns);
  }
  const body = h('div', { class: 'lib' },
    h('header', { class: 'lib-head' },
      h('div', { class: 'lib-title' }, h('h2', {}, title), subtitle ? h('small', {}, subtitle) : null),
      h('button', { type: 'button', class: 'lib-close', 'aria-label': t('Chiudi'), onclick: (e) => e.currentTarget.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true })) }, icon('x'))),
    h('label', { class: 'lib-bar' }, icon('search'), input, count),
    chipBox,
    list,
    foot);
  return { body, list, foot, input, setCount: (text) => { count.textContent = text; } };
}

/** Intestazione delle finestre in questo stile: titolo, sottotitolo e × per chiudere. */
export const libraryHead = (title, subtitle) => h('header', { class: 'lib-head' },
  h('div', { class: 'lib-title' }, h('h2', {}, title), subtitle ? h('small', {}, subtitle) : null),
  h('button', { type: 'button', class: 'lib-close', 'aria-label': t('Chiudi'), onclick: (e) => e.currentTarget.closest('dialog').dispatchEvent(new Event('cancel', { cancelable: true })) }, icon('x')));

/** Riga dell'elenco: `badge` a sinistra, nome (con la ricerca in evidenza), sotto il dettaglio. */
export function libraryRow({ badge, badgeCls = '', name, q, sub, clamp = false, onClick, end }) {
  const tag = onClick ? 'button' : 'div';
  return h(tag, { ...(onClick ? { type: 'button', onclick: onClick } : {}), class: `lib-row${onClick ? ' click' : ''}` },
    h('span', { class: `lib-badge ${badgeCls}` }, badge),
    h('span', { class: 'lib-txt' }, h('strong', {}, markText(name, q)), sub ? h('small', { class: clamp ? 'clamp' : '' }, sub) : null),
    end || (onClick ? h('span', { class: 'lib-go' }, icon('edit')) : null));
}
