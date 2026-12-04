// Testo formattato leggero, usato da privilegi e note:
//   **grassetto**   *corsivo*   ***entrambi***   righe "- " = elenco puntato
//   righe "# " / "## " = titoli   riga "---" = linea di separazione
//   riga "![didascalia](img:ID)" = immagine (salvata a parte, vedi images.js);
//   "![didascalia](img:ID 50%)" = immagine larga metà del testo
//   righe "| a | b |" = tabella (con una riga "|---|---|" sotto la prima, quella è l'intestazione)
//   [[Nome]] o [[testo|Nome]] = collegamento: un tocco porta a "Nome" nella scheda (come la ricerca)
// Il testo resta semplice (si salva così com'è); qui lo si disegna senza innerHTML.
import { h, icon, modal, confirmDialog, uiDoc } from './ui.js';
import { t as tr } from './i18n.js';
import { IMG_LINE, IMG_MIN, cachedImageUrl, imageUrl } from './images.js';
import { TABLE_LINE, SEP_LINE, splitRow, parseTable, tableToText, MAX_TABLE_ROWS, MAX_TABLE_COLS } from './tables.js';
import { LINK_SPLIT, LINK_ONE, parseLink, stripLinks } from './links.js';

export { parseTable, tableToText, replaceTable } from './tables.js';
export { linkText } from './links.js';

/**
 * opts.onImageSize(id, pct): se c'è, sulle immagini compare il pulsante per cambiarne la
 * grandezza (pct = percentuale della larghezza del testo, null = automatica).
 * opts.onTableEdit(n, testo): se c'è, sulle tabelle compare il pulsante per modificarle
 * (n = quale tabella del testo, testo = la nuova tabella, '' = eliminata).
 */
export function richText(text, opts = {}) {
  // collegamenti [[Nome]] / [[testo|Nome]]: il tocco lo gestisce la scheda (vedi renderSheet)
  const links = (s) => s.split(LINK_SPLIT).map((p) => {
    const m = LINK_ONE.exec(p);
    if (!m) return p;
    const { label, target } = parseLink(m[1]);
    return h('a', { class: 'rt-link', href: '#', dataset: { target }, title: tr('Vai a «{nome}» nella scheda', { nome: target }) }, label);
  });
  const italic = (s) => s.split(/(\*[^*\s][^*]*\*)/).flatMap((p) => (/^\*[^*\s][^*]*\*$/.test(p) ? [h('em', {}, links(p.slice(1, -1)))] : links(p)));
  const inline = (s) => s.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*)/).flatMap((p) => {
    if (/^\*\*\*[^*]+\*\*\*$/.test(p)) return [h('strong', {}, h('em', {}, links(p.slice(3, -3))))];
    if (/^\*\*[^*]+\*\*$/.test(p)) return [h('strong', {}, italic(p.slice(2, -2)))];
    return italic(p);
  });
  const out = [];
  let ul = null;
  let tableLines = [];
  let tables = 0;
  const flushTable = () => {
    if (!tableLines.length) return;
    out.push(tableBlock(parseTable(tableLines), inline, tables++, opts.onTableEdit));
    tableLines = [];
  };
  for (const line of String(text ?? '').split('\n')) {
    if (TABLE_LINE.test(line)) { ul = null; tableLines.push(line); continue; }
    flushTable();
    if (/^\s*(-{3,}|_{3,}|\*{3,})\s*$/.test(line)) { ul = null; out.push(h('hr', { class: 'rt-hr' })); continue; }
    const pic = IMG_LINE.exec(line);
    if (pic) { ul = null; out.push(imageFigure(pic[2], pic[1], pic[3] ? Number(pic[3]) : null, opts.onImageSize)); continue; }
    const head = /^\s*(#{1,3})\s+(.*)$/.exec(line);
    if (head) { ul = null; out.push(h(head[1].length === 1 ? 'h4' : 'h5', { class: 'rt-h' }, inline(head[2]))); continue; }
    const m = /^\s*[-•]\s+(.*)$/.exec(line) || /^\s*\*\s+(.*)$/.exec(line);
    if (m) {
      if (!ul) out.push((ul = h('ul', {})));
      ul.append(h('li', {}, inline(m[1])));
      continue;
    }
    ul = null;
    if (line.trim()) out.push(h('p', {}, inline(line)));
  }
  flushTable();
  return out;
}

// ---- tabelle --------------------------------------------------------------
function tableBlock({ header, rows }, inline, n, onEdit) {
  const cells = (r, tag) => h('tr', {}, r.map((c) => h(tag, {}, inline(c))));
  const table = h('table', { class: 'rt-table' },
    header ? h('thead', {}, cells(rows[0], 'th')) : null,
    h('tbody', {}, (header ? rows.slice(1) : rows).map((r) => cells(r, 'td'))));
  const wrap = h('div', { class: 'rt-table-wrap' }, h('div', { class: 'rt-table-scroll' }, table));
  if (onEdit) {
    wrap.append(h('button', { type: 'button', class: 'rt-table-btn', title: tr('Modifica tabella'), 'aria-label': tr('Modifica tabella'),
      onclick: async (e) => {
        e.stopPropagation();
        const r = await editTableDialog({ header, rows });
        if (r === 'delete') onEdit(n, '');
        else if (r) onEdit(n, tableToText(r));
      } }, '✎'));
  }
  return wrap;
}

/**
 * Editor a griglia di una tabella. Restituisce { header, rows }, 'delete' o null.
 * Senza argomento crea una tabella nuova (3 colonne, intestazione + 1 riga).
 */
export async function editTableDialog(table) {
  const isNew = !table;
  const t = table ? { header: table.header, rows: table.rows.map((r) => [...r]) } : { header: true, rows: [['', '', ''], ['', '', '']] };
  // la griglia somiglia alla tabella vera: si scrive nelle celle, "+" a destra e sotto aggiunge,
  // la ✕ di riga e colonna compare solo per la cella in cui si sta scrivendo
  const grid = h('div', { class: 'tbl-grid' });
  const cols = () => t.rows[0]?.length || 0;
  let active = { r: 0, c: 0 };
  const cell = (r, c) => grid.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
  const mark = () => {
    grid.querySelectorAll('[data-del-r]').forEach((b) => b.classList.toggle('on', Number(b.dataset.delR) === active.r));
    grid.querySelectorAll('[data-del-c]').forEach((b) => b.classList.toggle('on', Number(b.dataset.delC) === active.c));
  };
  const headToggle = h('button', { type: 'button', class: 'tbl-head-toggle', 'aria-pressed': String(t.header),
    onclick: () => { t.header = !t.header; headToggle.setAttribute('aria-pressed', String(t.header)); draw(); } },
  icon('check'), h('span', {}, tr('Prima riga come intestazione')));
  const del = (label, attr, i, fn, disabled) => h('button', { type: 'button', class: 'tbl-del', title: label, 'aria-label': label, disabled, dataset: { [attr]: String(i) },
    onmousedown: (e) => e.preventDefault(),
    onclick: () => { fn(); draw(); } }, icon('x'));
  const draw = (focus = null) => {
    const n = cols();
    const m = t.rows.length;
    active = { r: Math.min(active.r, m - 1), c: Math.min(active.c, n - 1) };
    grid.style.setProperty('--tbl-cols', String(n));
    grid.style.setProperty('--tbl-rows', String(m));
    const full = { r: m >= MAX_TABLE_ROWS, c: n >= MAX_TABLE_COLS };
    grid.replaceChildren(
      h('span', {}),
      ...Array.from({ length: n }, (_, c) => del(tr('Elimina colonna {n}', { n: c + 1 }), 'delC', c, () => t.rows.forEach((r) => r.splice(c, 1)), n <= 1)),
      h('span', {}),
      ...t.rows.flatMap((row, i) => [
        del(tr('Elimina riga {n}', { n: i + 1 }), 'delR', i, () => t.rows.splice(i, 1), m <= 1),
        ...row.map((v, j) => h('input', {
          class: `tbl-cell${t.header && i === 0 ? ' tbl-head' : ''}${i === 0 ? ' top' : ''}${i === m - 1 ? ' bottom' : ''}${j === 0 ? ' left' : ''}${j === n - 1 ? ' right' : ''}`,
          value: v, dataset: { r: String(i), c: String(j) }, 'aria-label': tr('Riga {r}, colonna {c}', { r: i + 1, c: j + 1 }),
          placeholder: t.header && i === 0 ? tr('Titolo') : '',
          oninput: (e) => { row[j] = e.target.value; },
          onfocus: () => { active = { r: i, c: j }; mark(); },
        })),
        i === 0 ? h('button', { type: 'button', class: 'tbl-add tbl-add-col', disabled: full.c,
          title: full.c ? tr('Massimo {n} colonne', { n: MAX_TABLE_COLS }) : tr('Aggiungi colonna'), 'aria-label': tr('Aggiungi colonna'),
          onclick: () => { t.rows.forEach((r) => r.push('')); draw({ r: 0, c: n }); } }, icon('plus')) : null,
      ].filter(Boolean)),
      h('span', {}),
      h('button', { type: 'button', class: 'tbl-add tbl-add-row', disabled: full.r,
        title: full.r ? tr('Massimo {n} righe', { n: MAX_TABLE_ROWS }) : tr('Aggiungi riga'),
        onclick: () => { t.rows.push(Array(n).fill('')); draw({ r: m, c: 0 }); } }, icon('plus'), h('span', {}, tr('Riga'))));
    mark();
    if (focus) cell(focus.r, focus.c)?.focus();
  };
  draw();
  const r = await modal({
    title: isNew ? tr('Nuova tabella') : tr('Modifica tabella'),
    wide: true,
    body: h('div', { class: 'stack gap' },
      headToggle,
      h('div', { class: 'tbl-scroll' }, grid)),
    actions: [
      isNew ? null : { label: tr('Elimina'), value: 'delete', cls: 'danger' },
      { label: tr('Annulla'), value: null },
      { label: isNew ? tr('Inserisci') : tr('Salva'), value: 'save', cls: 'primary' },
    ].filter(Boolean),
  });
  if (r === 'delete') return (await confirmDialog(tr('Eliminare la tabella?'), tr('La tabella verrà tolta dal testo.'), tr('Elimina'), true)) ? 'delete' : null;
  if (r !== 'save') return null;
  // via le righe e le colonne rimaste del tutto vuote (tranne l'intestazione)
  let rows = t.rows.filter((row, i) => (t.header && i === 0) || row.some((c) => c.trim()));
  const keep = rows[0].map((_, j) => rows.some((row) => row[j].trim()));
  if (keep.some(Boolean)) rows = rows.map((row) => row.filter((_, j) => keep[j]));
  return { header: t.header, rows };
}



/** Testo senza formattazione, su una riga (per le anteprime). */
export function plainText(text) {
  return String(text ?? '').split('\n')
    .map((l) => (IMG_LINE.test(l) ? '🖼' : SEP_LINE.test(l) ? '' : TABLE_LINE.test(l) ? splitRow(l).filter(Boolean).join(' ') : l))
    .map(stripLinks) // dei collegamenti resta il testo
    .map((l) => l.replace(/^\s*(#{1,3}|[-•*])\s+/, '').replace(/^\s*(-{3,}|_{3,}|\*{3,})\s*$/, '').replace(/\*+/g, '').trim())
    .filter(Boolean).join(' · ');
}

/** Adatta l'altezza della textarea al contenuto. */
export function autoGrow(ta, min = 4) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(ta.scrollHeight + 2, min * 24)}px`; };
  ta.addEventListener('input', fit);
  ta.fit = fit;
  requestAnimationFrame(fit);
  return ta;
}

// Immagine nel testo: si carica dall'archivio; un tocco la apre a schermo intero.
const SIZES = [['Piccola', 33], ['Media', 50], ['Grande', 75], ['Intera', 100]];

function imageFigure(id, caption, pct, onSize) {
  const img = h('img', { alt: caption || tr('Immagine'), loading: 'lazy' });
  const fig = h('figure', { class: 'rt-img' }, img, caption ? h('figcaption', {}, caption) : null);
  const applySize = (p) => {
    fig.classList.toggle('sized', p != null);
    fig.style.width = p != null ? `${p}%` : '';
  };
  applySize(pct);
  if (onSize) {
    // pulsante per la grandezza e, aperto, la barra con le misure e il cursore
    let bar = null;
    let current = pct;
    const close = () => { bar?.remove(); bar = null; fig.classList.remove('sizing'); };
    const choose = (p) => { current = p; applySize(p); mark(); };
    const presets = SIZES.map(([label, p]) => h('button', { type: 'button', class: 'btn small', 'data-p': String(p), onclick: () => { choose(p); slider.value = String(p); } }, tr(label)));
    const auto = h('button', { type: 'button', class: 'btn small ghost', onclick: () => { choose(null); slider.value = '100'; } }, tr('Automatica'));
    const slider = h('input', { type: 'range', min: String(IMG_MIN), max: '100', step: '1', value: String(pct ?? 100), 'aria-label': tr('Grandezza dell\'immagine'),
      oninput: (e) => choose(Number(e.target.value)) });
    const label = h('span', { class: 'rt-size-val' });
    const mark = () => {
      label.textContent = current == null ? 'auto' : `${current}%`;
      presets.forEach((b) => b.classList.toggle('active', Number(b.dataset.p) === current));
      auto.classList.toggle('active', current == null);
    };
    const open = () => {
      if (bar) return;
      current = pct; slider.value = String(pct ?? 100); mark();
      bar = h('div', { class: 'rt-size' },
        h('div', { class: 'rt-size-presets' }, presets, auto),
        h('div', { class: 'rt-size-range' }, slider, label),
        h('div', { class: 'rt-size-actions' },
          h('button', { type: 'button', class: 'btn small ghost', onclick: () => { applySize(pct); close(); } }, tr('Annulla')),
          h('button', { type: 'button', class: 'btn small primary', onclick: () => { close(); if (current !== pct) onSize(id, current); } }, tr('Fatto'))));
      bar.addEventListener('click', (e) => e.stopPropagation());
      fig.classList.add('sizing');
      fig.after(bar);
    };
    fig.append(h('button', { type: 'button', class: 'rt-size-btn', title: tr('Grandezza'), 'aria-label': tr('Cambia la grandezza dell\'immagine'),
      onclick: (e) => { e.stopPropagation(); if (bar) close(); else open(); } }, '⤢'));
  }
  const show = (url) => { img.src = url; };
  const cached = cachedImageUrl(id);
  if (cached) show(cached);
  else imageUrl(id).then(show).catch(() => { fig.classList.add('rt-img-missing'); fig.replaceChildren(h('span', {}, tr('Immagine non disponibile su questo dispositivo'))); });
  fig.addEventListener('click', (e) => {
    e.stopPropagation(); // non apre la modifica del testo
    if (e.target.closest('.rt-size-btn')) return;
    if (img.src) openImageViewer(img.src, caption);
  });
  return fig;
}

/** Visualizzatore a schermo intero: un tocco passa da "adatta allo schermo" a "grandezza piena". */
export function openImageViewer(src, caption) {
  const doc = uiDoc(); // anche nella finestra mobile della scheda
  doc.querySelector('.viewer')?.remove();
  const img = h('img', { src, alt: caption || tr('Immagine') });
  const stage = h('div', { class: 'viewer-stage' }, img);
  const close = () => { viewer.remove(); doc.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const viewer = h('div', { class: 'viewer', role: 'dialog', 'aria-label': caption || tr('Immagine') },
    h('div', { class: 'viewer-bar' },
      h('span', { class: 'viewer-caption' }, caption || ''),
      h('span', { class: 'viewer-hint' }, tr('Tocca per ingrandire')),
      h('button', { type: 'button', class: 'viewer-close', 'aria-label': tr('Chiudi'), onclick: close }, '✕')),
    stage);
  stage.addEventListener('click', (e) => {
    if (e.target !== img) return close(); // tocco fuori dall'immagine: chiude
    const r = img.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    viewer.classList.toggle('full');
    // ingrandendo, resta centrato il punto toccato
    if (viewer.classList.contains('full')) {
      stage.scrollLeft = fx * img.scrollWidth - stage.clientWidth / 2;
      stage.scrollTop = fy * img.scrollHeight - stage.clientHeight / 2;
    }
  });
  doc.addEventListener('keydown', onKey);
  doc.body.append(viewer);
}
