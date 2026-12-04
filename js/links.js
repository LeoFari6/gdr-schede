// Collegamenti nei testi formattati (privilegi, note…): [[Nome]] oppure [[testo mostrato|Nome]].
// Un tocco porta a "Nome" nella scheda, con lo stesso meccanismo della ricerca (vedi search.js).
// Qui solo la lettura e la scrittura del testo: niente DOM.

export const LINK_SPLIT = /(\[\[[^\[\]\n]+\]\])/;
export const LINK_ONE = /^\[\[([^\[\]\n]+)\]\]$/;
const LINK_ALL = /\[\[([^\[\]\n]+)\]\]/g;

/** "testo|Nome" → { label: 'testo', target: 'Nome' }; "Nome" → entrambi "Nome". */
export function parseLink(inner) {
  const i = inner.indexOf('|');
  const target = (i < 0 ? inner : inner.slice(i + 1)).trim();
  const label = (i < 0 ? inner : inner.slice(0, i)).trim() || target;
  return { label, target };
}

/** Il testo da scrivere per un collegamento a `target` (con `label` se diverso). */
export const linkText = (target, label = '') => (label && label.trim() && label.trim() !== target ? `[[${label.trim()}|${target}]]` : `[[${target}]]`);

/** Il testo con i collegamenti al posto delle parentesi (per anteprime e ricerche). */
export const stripLinks = (text) => String(text ?? '').replace(LINK_ALL, (_, x) => parseLink(x).label);
