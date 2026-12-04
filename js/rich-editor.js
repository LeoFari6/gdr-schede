// Editor visuale del testo formattato (privilegi, note, appunti, voci dei compagni…).
// Si scrive vedendo già il risultato; grassetto, titoli, elenchi, tabelle, immagini e
// collegamenti si mettono con i pulsanti della barra, uguale ovunque.
// Il testo si salva comunque nel formato leggero di richtext.js (**grassetto**, "- " …),
// così ricerca, anteprime, stampa ed esportazione restano come prima.
import { h, icon, modal, toast, pickFile } from './ui.js';
import { t as tr } from './i18n.js';
import { richText, editTableDialog, parseTable, tableToText } from './richtext.js';
import { IMG_LINE, addImageFromFile } from './images.js';
import { TABLE_LINE } from './tables.js';
import { linkText } from './links.js';
import { openSheetSearch } from './search.js';

const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|HR|BLOCKQUOTE|PRE|TABLE|FIGURE|SECTION|ARTICLE)$/;
const emptyPara = () => h('p', {}, h('br'));
const imgLine = (id, cap, pct) => `![${String(cap || '').replace(/[\[\]\n]/g, '').trim()}](img:${id}${pct != null ? ` ${pct}%` : ''})`;

// ---- dal testo salvato all'editor ------------------------------------------------
function linkChip(target, label) {
  return h('a', { class: 'rt-link', href: '#', contenteditable: 'false', dataset: { target }, title: tr('Collegamento a «{nome}»', { nome: target }) }, label || target);
}

function lineEl(line) {
  if (!line.trim()) return emptyPara();
  const [el] = richText(line);
  if (!el) return emptyPara();
  el.querySelectorAll('a.rt-link').forEach((a) => {
    a.setAttribute('contenteditable', 'false');
    a.title = tr('Collegamento a «{nome}»', { nome: a.dataset.target });
  });
  return el;
}

/** Il testo salvato come elementi dell'editor (le immagini e le tabelle sono blocchi interi). */
function build(value, block) {
  const out = [];
  let table = [];
  const flush = () => { if (table.length) { out.push(block(table.join('\n'))); table = []; } };
  for (const line of String(value ?? '').split('\n')) {
    if (TABLE_LINE.test(line)) { table.push(line); continue; }
    flush();
    if (IMG_LINE.test(line)) { out.push(block(line.trim())); continue; }
    const el = lineEl(line);
    const prev = out[out.length - 1];
    if (el.tagName === 'UL' && prev?.tagName === 'UL') prev.append(...el.children);
    else out.push(el);
  }
  flush();
  while (out.length > 1 && isEmptyPara(out[out.length - 1]) && isEmptyPara(out[out.length - 2])) out.pop();
  if (!out.length || out[out.length - 1].classList?.contains('rte-block') || out[out.length - 1].tagName === 'HR') out.push(emptyPara());
  return out;
}

const isEmptyPara = (el) => el?.nodeType === 1 && /^(P|DIV)$/.test(el.tagName) && !el.querySelector('img, hr, a, .rte-block') && !el.textContent.replace(/[​ \s]/g, '');

// ---- dall'editor al testo salvato ---------------------------------------------------
function runs(nodes, b, i, out) {
  for (const n of nodes) {
    if (n.nodeType === 3) { out.push({ t: n.data.replace(/ /g, ' ').replace(/[​\n\r]/g, (c) => (c === '​' ? '' : ' ')), b, i }); continue; }
    if (n.nodeType !== 1) continue;
    if (n.tagName === 'BR') { out.push({ br: true }); continue; }
    if (n.matches('a.rt-link')) {
      const label = n.textContent.replace(/\s+/g, ' ').trim();
      const target = n.dataset.target || label;
      out.push({ t: linkText(target, label && label !== target ? label : ''), b, i, raw: true });
      continue;
    }
    if (n.dataset?.md || n.tagName === 'UL' || n.tagName === 'OL') continue; // gestiti come blocchi
    const st = n.style || {};
    let nb = b || /^(B|STRONG)$/.test(n.tagName);
    let ni = i || /^(I|EM)$/.test(n.tagName);
    if (/^(normal|400|lighter)$/.test(st.fontWeight || '')) nb = false;
    if (st.fontStyle === 'normal') ni = false;
    runs(n.childNodes, nb, ni, out);
  }
  return out;
}

function fmt(parts) {
  const merged = [];
  for (const p of parts) {
    const t = p.raw || !(p.b || p.i) ? p.t : p.t.replace(/\*/g, ''); // un asterisco in mezzo romperebbe il grassetto
    const last = merged[merged.length - 1];
    if (last && last.b === p.b && last.i === p.i) last.t += t;
    else merged.push({ t, b: p.b, i: p.i });
  }
  return merged.map(({ t, b, i }) => {
    if (!b && !i) return t;
    const core = t.trim();
    if (!core) return t;
    const mark = b && i ? '***' : b ? '**' : '*';
    return `${t.match(/^\s*/)[0]}${mark}${core}${mark}${t.match(/\s*$/)[0]}`;
  }).join('');
}

/** Righe di testo di un gruppo di nodi in linea (un <br> manda a capo). */
function inlineLines(nodes, b = false, i = false) {
  const lines = [[]];
  for (const r of runs(nodes, b, i, [])) {
    if (r.br) lines.push([]);
    else lines[lines.length - 1].push(r);
  }
  if (lines.length > 1 && !lines[lines.length - 1].length) lines.pop(); // il <br> finale non conta
  return lines.map(fmt);
}

function serialize(area) {
  const lines = [];
  const walk = (parent) => {
    let inl = [];
    const flush = () => { if (inl.length) { lines.push(...inlineLines(inl)); inl = []; } };
    for (const n of parent.childNodes) {
      const el = n.nodeType === 1 ? n : null;
      if (!el || (!BLOCK.test(el.tagName) && !el.dataset.md)) { if (n.nodeType === 3 || el) inl.push(n); continue; }
      flush();
      if (el.dataset.md) { lines.push(el.dataset.md); continue; }
      const tag = el.tagName;
      if (tag === 'HR') { lines.push('---'); continue; }
      if (/^H[1-6]$/.test(tag)) {
        const pre = /^H[1-4]$/.test(tag) ? '# ' : '## ';
        lines.push(...inlineLines(el.childNodes).filter((l) => l.trim()).map((l) => pre + l.trim()));
        continue;
      }
      if (tag === 'UL' || tag === 'OL' || tag === 'LI') { list(el); continue; }
      if ([...el.children].some((c) => BLOCK.test(c.tagName) || c.dataset.md)) walk(el);
      else lines.push(...inlineLines(el.childNodes));
    }
    flush();
  };
  const list = (el) => {
    if (el.tagName === 'LI') {
      const own = [...el.childNodes].filter((c) => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)));
      const text = inlineLines(own).map((l) => l.trim()).filter(Boolean).join(' ');
      lines.push(`- ${text}`);
      el.querySelectorAll(':scope > ul, :scope > ol').forEach(list);
      return;
    }
    for (const c of el.children) list(c);
  };
  walk(area);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines.map((l) => l.replace(/\s+$/, '')).join('\n');
}

// ---- l'editor ---------------------------------------------------------------------
/**
 * Editor visuale. opts: value, placeholder, onInput(testo), onBusy(sì/no) mentre una finestra
 * (tabella, collegamento, immagine) è aperta, extra = pulsanti in fondo alla barra (es. "Fatto"),
 * rows = altezza minima in righe. Restituisce { el, area, value, setValue(testo), focus(fine) }.
 */
export function richEditor({ value = '', placeholder = '', onInput = () => {}, onBusy = () => {}, extra = null, rows = 4 } = {}) {
  const area = h('div', {
    class: 'rte-area', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true',
    spellcheck: 'true', 'data-placeholder': placeholder || tr('Scrivi qui…'), style: { minHeight: `${1.65 * rows + 1.3}em` },
  });
  let saved = null; // ultima posizione del cursore dentro il testo
  const doc = () => area.ownerDocument;
  const win = () => doc().defaultView || window;
  const sel = () => win().getSelection();

  const busy = async (fn) => { onBusy(true); try { return await fn(); } finally { onBusy(false); } };
  const emit = () => { normalize(); area.classList.toggle('is-empty', isBlank()); onInput(serialize(area)); state(); };
  // alcuni browser mettono un elenco dentro un paragrafo: lo si riporta al primo livello
  const normalize = () => {
    const s = sel();
    const an = s.anchorNode;
    const ao = s.anchorOffset;
    let moved = false;
    for (let again = true; again;) {
      again = false;
      for (const el of [...area.children]) {
        if (!/^(P|DIV)$/.test(el.tagName) || el.dataset.md) continue;
        if (![...el.children].some((c) => BLOCK.test(c.tagName) || c.dataset.md)) continue;
        const out = [];
        let para = null;
        for (const c of [...el.childNodes]) {
          if (c.nodeType === 1 && (BLOCK.test(c.tagName) || c.dataset.md)) { para = null; out.push(c); continue; }
          if (c.nodeType === 3 && !c.data.trim() && !para) continue;
          if (!para) { para = doc().createElement('p'); out.push(para); }
          para.append(c);
        }
        el.replaceWith(...out);
        moved = again = true;
      }
    }
    if (moved && an && area.contains(an)) {
      try { s.collapse(an, Math.min(ao, an.nodeType === 3 ? an.length : an.childNodes.length)); } catch { /* il punto non c'è più */ }
    }
  };
  const isBlank = () => !area.querySelector('.rte-block, hr, a.rt-link, li') && !area.textContent.replace(/[​ \s]/g, '');

  // blocchi interi: immagini e tabelle (si modificano con ✎, si tolgono anche cancellando)
  const block = (md) => {
    const pic = IMG_LINE.exec(md);
    const w = h('div', { class: `rte-block ${pic ? 'rte-img' : 'rte-table'}`, contenteditable: 'false', dataset: { md } });
    const fill = (src) => {
      w.dataset.md = src;
      const p = IMG_LINE.exec(src);
      const els = richText(src, p ? { onImageSize: (id, pct) => { fill(imgLine(id, p[1], pct)); emit(); } } : {});
      const edit = h('button', { type: 'button', class: p ? 'rt-size-btn rte-edit-btn' : 'rt-table-btn', title: p ? tr('Didascalia o elimina') : tr('Modifica tabella'),
        'aria-label': p ? tr('Didascalia o elimina') : tr('Modifica tabella'),
        onmousedown: (e) => e.preventDefault(),
        onclick: (e) => { e.stopPropagation(); (p ? editImage : editTable)(w); } }, p ? icon('edit') : '✎');
      (els[0]?.matches?.('figure, .rt-table-wrap') ? els[0] : w).append(edit);
      w.replaceChildren(...els);
    };
    fill(md);
    return w;
  };
  const editTable = (w) => busy(async () => {
    const r = await editTableDialog(parseTable(w.dataset.md.split('\n')));
    if (r === 'delete') removeBlock(w);
    else if (r) { w.replaceWith(block(tableToText(r))); emit(); }
  });
  const editImage = (w) => busy(async () => {
    const p = IMG_LINE.exec(w.dataset.md);
    if (!p) return;
    const cap = h('input', { class: 'input', type: 'text', value: p[1], placeholder: tr('es. Mappa della cripta') });
    const r = await modal({
      title: tr('Immagine'),
      body: h('label', { class: 'stack' }, h('span', { class: 'lbl' }, tr('Didascalia (facoltativa)')), cap),
      actions: [{ label: tr('Elimina'), value: 'delete', cls: 'danger' }, { label: tr('Annulla'), value: null }, { label: tr('Salva'), value: 'save', cls: 'primary' }],
    });
    if (r === 'delete') removeBlock(w);
    else if (r === 'save') { w.replaceWith(block(imgLine(p[2], cap.value, p[3] ? Number(p[3]) : null))); emit(); }
  });
  const removeBlock = (w) => {
    const next = w.nextElementSibling;
    w.remove();
    if (!area.lastElementChild || area.lastElementChild.classList.contains('rte-block')) area.append(emptyPara());
    caretIn(next && area.contains(next) ? next : area.lastElementChild, true);
    emit();
  };

  const setValue = (v) => {
    area.replaceChildren(...build(v, block));
    area.classList.toggle('is-empty', isBlank());
    saved = null;
  };

  // ---- cursore
  const inArea = (node) => node && (node === area || area.contains(node));
  const caretIn = (el, start = false) => {
    if (!el) return;
    const r = doc().createRange();
    r.selectNodeContents(el);
    r.collapse(start);
    const s = sel();
    s.removeAllRanges();
    s.addRange(r);
    saved = r.cloneRange();
  };
  const restore = () => {
    if (doc().activeElement !== area) area.focus({ preventScroll: true });
    const s = sel();
    if (saved && inArea(saved.startContainer)) { s.removeAllRanges(); s.addRange(saved); }
    else if (!s.rangeCount || !inArea(s.anchorNode)) caretIn(area.lastElementChild || area);
  };
  const focus = (end = true) => { area.focus({ preventScroll: true }); if (end) caretIn(area.lastElementChild || area); state(); };
  const topOf = (node) => {
    while (node && node.parentNode !== area) node = node.parentNode;
    return node && node !== area ? node : null;
  };
  const onSel = () => {
    const s = sel();
    if (s.rangeCount && inArea(s.anchorNode)) { saved = s.getRangeAt(0).cloneRange(); state(); }
  };
  area.addEventListener('focus', () => {
    doc().addEventListener('selectionchange', onSel);
    try { doc().execCommand('defaultParagraphSeparator', false, 'p'); doc().execCommand('styleWithCSS', false, false); } catch { /* browser vecchio */ }
  });
  area.addEventListener('blur', () => { doc().removeEventListener('selectionchange', onSel); state(); });

  // ---- comandi della barra
  const exec = (cmd, val = null) => { restore(); doc().execCommand(cmd, false, val); emit(); };
  const blockTag = () => String(doc().queryCommandValue('formatBlock') || '').toLowerCase().replace(/[<>]/g, '');
  const heading = () => {
    restore();
    const cur = blockTag();
    if (doc().queryCommandState('insertUnorderedList')) doc().execCommand('insertUnorderedList'); // da elenco a titolo
    doc().execCommand('formatBlock', false, cur === 'h4' ? '<h5>' : cur === 'h5' ? '<p>' : '<h4>');
    emit();
  };
  const insertBlock = (el) => {
    restore();
    const top = topOf(saved?.startContainer);
    if (top && isEmptyPara(top)) top.replaceWith(el);
    else if (top) top.after(el);
    else area.append(el);
    let next = el.nextElementSibling;
    if (!next || next.classList.contains('rte-block') || next.tagName === 'HR') { next = emptyPara(); el.after(next); }
    caretIn(next, true);
    emit();
  };
  const addTable = () => busy(async () => {
    const t = await editTableDialog();
    if (t) insertBlock(block(tableToText(t)));
    else restore();
  });
  const addImage = () => busy(async () => {
    try {
      const file = await pickFile('image/*');
      if (!file) return;
      insertBlock(block(await addImageFromFile(file)));
    } catch (e) {
      toast(tr('Immagine non aggiunta: {err}', { err: e.message }), 'error', 5000);
    }
  });
  const addLink = () => busy(async () => {
    restore();
    const range = sel().rangeCount ? sel().getRangeAt(0).cloneRange() : null;
    const text = range && !range.collapsed ? range.toString().replace(/\s+/g, ' ').trim() : '';
    // la scheda aperta (anche dalla finestra mobile, o con una finestra di modifica sopra)
    const root = doc().querySelector('.sheet-main .sheet, .pip-root .sheet') || document.querySelector('.sheet-main .sheet');
    if (!root) return;
    const hit = await openSheetSearch(root, { pick: true, query: text });
    area.focus({ preventScroll: true });
    if (!hit) { restore(); return; }
    const r = range && inArea(range.startContainer) ? range : null;
    const a = linkChip(hit.name, text || hit.name);
    const after = doc().createTextNode(' ');
    if (r) {
      r.deleteContents();
      r.insertNode(after);
      r.insertNode(a);
    } else {
      (area.lastElementChild || area).append(a, after);
    }
    const c = doc().createRange();
    c.setStart(after, 1);
    c.collapse(true);
    sel().removeAllRanges();
    sel().addRange(c);
    saved = c.cloneRange();
    emit();
  });
  // un tocco su un collegamento, mentre si scrive: dove porta, cambiarlo o toglierlo
  const editLink = (a) => busy(async () => {
    const r = await modal({
      title: tr('Collegamento'),
      body: h('p', {}, tr('Porta a «{nome}» nella scheda.', { nome: a.dataset.target })),
      actions: [{ label: tr('Togli'), value: 'remove', cls: 'danger' }, { label: tr('Annulla'), value: null }, { label: tr('Cambia'), value: 'change', cls: 'primary' }],
    });
    if (r === 'remove') { a.replaceWith(doc().createTextNode(a.textContent)); emit(); return; }
    if (r !== 'change') return;
    const root = doc().querySelector('.sheet-main .sheet, .pip-root .sheet') || document.querySelector('.sheet-main .sheet');
    const hit = root && await openSheetSearch(root, { pick: true, query: a.dataset.target });
    if (!hit) return;
    const label = a.textContent === a.dataset.target ? hit.name : a.textContent;
    a.replaceWith(linkChip(hit.name, label));
    emit();
  });

  const tool = (name, label, run, ico) => h('button', {
    type: 'button', class: 'rte-btn', title: label, 'aria-label': label, dataset: { cmd: name },
    onmousedown: (e) => e.preventDefault(), // il cursore resta nel testo
    onclick: run,
  }, ico);
  const tools = [
    tool('bold', tr('Grassetto'), () => exec('bold'), icon('bold')),
    tool('italic', tr('Corsivo'), () => exec('italic'), icon('italic')),
    tool('heading', tr('Titolo (un altro tocco: sottotitolo)'), heading, icon('heading')),
    tool('list', tr('Elenco puntato'), () => exec('insertUnorderedList'), icon('list')),
    tool('rule', tr('Linea di separazione'), () => insertBlock(h('hr', { class: 'rt-hr' })), icon('rule')),
    tool('table', tr('Tabella'), addTable, icon('table')),
    tool('image', tr('Immagine'), addImage, icon('image')),
    tool('link', tr('Collegamento a una parte della scheda'), addLink, icon('link')),
  ];
  const bar = h('div', { class: 'rte-bar', role: 'toolbar', 'aria-label': tr('Formattazione') }, h('div', { class: 'rte-tools' }, tools), extra);

  // pulsanti accesi secondo il punto in cui si scrive
  const state = () => {
    const active = doc().activeElement === area;
    const q = (c) => { try { return active && doc().queryCommandState(c); } catch { return false; } };
    const tag = active ? blockTag() : '';
    const on = { bold: q('bold') && !/^h\d$/.test(tag), italic: q('italic'), list: q('insertUnorderedList'), heading: /^h[1-6]$/.test(tag) };
    for (const b of tools) {
      const k = b.dataset.cmd;
      if (k in on) b.setAttribute('aria-pressed', on[k] ? 'true' : 'false');
    }
    tools[2].classList.toggle('sub', tag === 'h5' || tag === 'h6');
  };

  area.addEventListener('input', emit);
  area.addEventListener('keyup', state);
  area.addEventListener('mouseup', state);
  // si incolla solo il testo (niente colori o caratteri di altri siti)
  area.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData('text/plain') || '';
    if (text) doc().execCommand('insertText', false, text.replace(/\r\n?/g, '\n'));
  });
  area.addEventListener('drop', (e) => e.preventDefault());
  area.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.rt-link');
    if (a && area.contains(a)) { e.preventDefault(); editLink(a); }
  });
  area.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); exec(e.key === 'b' ? 'bold' : 'italic'); }
  });

  setValue(value);
  const el = h('div', { class: 'rte' }, bar, area);
  // nelle finestre la barra resta in alto scorrendo: "stuck" quando è davvero ferma lì
  requestAnimationFrame(() => {
    const dlg = el.closest('dialog');
    if (!dlg) return;
    const check = () => bar.classList.toggle('stuck', el.getBoundingClientRect().top < dlg.getBoundingClientRect().top + 2);
    dlg.addEventListener('scroll', check, { passive: true });
    check();
  });
  return {
    el, area,
    get value() { return serialize(area); },
    setValue, focus,
  };
}
