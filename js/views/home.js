import { h, icon, modal, toast, confirmDialog, download, pickFile, menuButton, relativeTime, slugify } from '../ui.js';
import { store } from '../store.js';
import { allFields, defaultValue, Engine } from '../engine.js';
import { applyAccent } from '../theme.js';
import { withImages, importImages } from '../images.js';
import { t, tValues } from '../i18n.js';
import { openSpellList } from './spell-list.js';
import { openConditionList, loadCustomConditions } from '../conditions.js';
import { loadSpells } from '../spells.js';
import { openGeneralSettings, askCharacterOptions, nameTitle } from '../settings.js';

// personaggi visibili nella home prima di "Mostra tutti" (la scelta vale finché resti nell'app)
const MAX_VISIBLE = 5;
let showAll = false;

export function renderHome(root) {
  const chars = store.characters();
  const builtins = store.systems();
  // l'ordine è quello delle schede incluse: D&D 5e, D&D 5.5, Cyberpunk RED

  const header = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, h('img', { class: 'brand-logo', src: 'icons/icon-192.png', alt: '' }), h('h1', {}, t('Schede GdR'))),
    h('div', { class: 'topbar-actions' },
      // impostazioni generali (lingua, tema…), elenchi di ogni scheda, importa ed esporta del backup
      h('button', { type: 'button', class: 'btn ghost sq', title: t('Impostazioni'), 'aria-label': t('Impostazioni'), onclick: async () => {
        await openGeneralSettings({ lists: builtins.map(listGroup).filter(Boolean), files: [
          { ico: 'upload', label: t('Importa personaggio o backup (.json)'), fn: () => importFile(root), now: true },
          { ico: 'download', label: t('Esporta backup completo'), fn: async () => { download(`schede-gdr-backup-${new Date().toISOString().slice(0, 10)}.json`, await withImages(store.exportAll())); toast(t('Backup esportato')); } },
        ] });
        rerender(root);
      } }, icon('gear'))));

  // al massimo MAX_VISIBLE personaggi; gli altri compaiono con "Mostra tutti"
  const visible = showAll ? chars : chars.slice(0, MAX_VISIBLE);
  const charGrid = h('div', { class: 'cards' },
    h('button', { type: 'button', class: 'card card-new', onclick: () => newCharacter() }, icon('plus'), h('span', {}, t('Nuovo personaggio'))),
    visible.map((c) => characterCard(c, root)));
  const more = chars.length > MAX_VISIBLE
    ? h('button', { type: 'button', class: 'btn small ghost show-all', onclick: () => { showAll = !showAll; rerender(root); } },
      icon(showAll ? 'up' : 'down'), h('span', {}, showAll ? t('Mostra meno') : t('Mostra tutti ({n})', { n: chars.length })))
    : null;

  root.append(header, h('main', { class: 'home' },
    h('section', { class: 'home-sec' },
      h('div', { class: 'home-sec-head' }, h('h2', {}, t('Personaggi')), h('span', { class: 'count' }, chars.length || '')),
      chars.length ? null : h('p', { class: 'muted intro' }, t('Crea il tuo primo personaggio: scheda di D&D (5ª edizione o 5.5) oppure di Cyberpunk RED. Tutto resta salvato in questo browser.')),
      charGrid, more),

    h('section', { class: 'home-sec' },
      h('div', { class: 'home-sec-head' }, h('h2', {}, t('Schede'))),
      h('div', { class: 'picks' }, builtins.map((s) => pickCard(s))))));
}

// Scheda inclusa da scegliere: un tocco crea un nuovo personaggio con quella scheda.
// Voci del menu ⋯ di una scheda (valgono per tutti i personaggi che la usano).
// D&D: l'elenco degli incantesimi importati.
function sheetMenu(s) {
  const out = [];
  if (allFields(s).some((f) => (f.columns || []).some((c) => c.lookup?.source === 'incantesimi'))) {
    out.push({ label: t('Elenco incantesimi'), short: t('Incantesimi'), icon: 'book', onClick: () => openSpellList(s.id) });
  }
  // condizioni (anche personalizzate) da scegliere nei personaggi
  if (s.status) out.push({ label: t('Elenco condizioni'), short: t('Condizioni'), icon: 'list', onClick: () => openConditionList(s.id) });
  return out;
}

// Blocco di una scheda nelle impostazioni: i suoi elenchi, con quanti elementi contengono.
function listGroup(s) {
  const items = sheetMenu(s);
  if (!items.length) return null;
  const spells = loadSpells(s.id)?.length || 0;
  const conds = s.status ? loadCustomConditions(s.id).length : 0;
  return {
    name: t(s.name),
    info: [spells === 1 ? t('1 incantesimo') : t('{n} incantesimi', { n: spells }), s.status ? (conds === 1 ? t('1 condizione personalizzata') : t('{n} condizioni personalizzate', { n: conds })) : null].filter(Boolean).join(' · '),
    items: items.map((it) => ({ ico: it.icon, label: it.short || it.label, fn: it.onClick })),
  };
}

// Le schede incluse hanno tutte la stessa importanza, una sotto l'altra; ⋯ apre il loro menu.
function pickCard(s) {
  const items = sheetMenu(s);
  return h('article', { class: `pick${s.theme ? ` ${s.theme}` : ''}` },
    h('button', { type: 'button', class: 'pick-body', onclick: () => newCharacter(s.id) },
      h('h3', {}, t(s.name)),
      h('span', { class: 'pick-cta' }, icon('plus'), t('Nuovo personaggio'))),
    items.length
      ? menuButton(items, { title: t('Azioni per {nome}', { nome: t(s.name) }) })
      : h('span', { class: 'pick-gear-sp', 'aria-hidden': 'true' })); // spazio vuoto: le schede restano allineate
}

function subtitle(c, sys) {
  if (!sys) return t('Modello mancante');
  // multiclasse: le due classi e il livello totale (es. "Stregone / Warlock · Livello 7")
  const has = (k) => allFields(sys).some((f) => f.key === k);
  if (has('multiclasse') && has('livello_tot') && c.values.multiclasse) {
    const e = new Engine(sys, c.values);
    const classes = [c.values.classe, c.values.classe_2].map((x) => String(x ?? '').trim()).filter(Boolean).map((x) => tValues(x));
    const tot = e.safe(() => e.resolve('livello_tot'));
    return [classes.join(' / '), tot.ok && tot.value ? `${t('Livello')} ${tot.value}` : ''].filter(Boolean).join(' · ');
  }
  const parts = [];
  const eng = new Engine(sys, c.values);
  for (const f of allFields(sys)) {
    if (!['text', 'select', 'number'].includes(f.type) || f.hidden) continue;
    if (f.showIf && !eng.visible(f.showIf)) continue; // es. il livello della seconda classe senza multiclasse
    const v = c.values[f.key] ?? defaultValue(f);
    if (v === '' || v == null) continue;
    parts.push(f.type === 'number' ? `${t(f.label)} ${v}` : tValues(String(v)));
    if (parts.length >= 2) break;
  }
  return parts.join(' · ');
}

function portrait(c, sys) {
  const img = sys && allFields(sys).find((f) => f.type === 'image' && c.values[f.key]);
  if (img) return h('img', { class: 'avatar', src: c.values[img.key], alt: '' });
  const initials = c.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return h('span', { class: 'avatar avatar-ph', 'aria-hidden': 'true' }, initials || '?');
}

function characterCard(c, root) {
  const sys = store.system(c.systemId);
  const card = h('article', { class: `card card-char${sys?.theme ? ` ${sys.theme}` : ''}` },
    h('a', { href: `#/c/${c.id}`, class: 'card-link' },
      portrait(c, sys),
      h('div', { class: 'card-body' },
        h('h3', {}, c.pinned ? h('span', { class: 'pin-mark', title: t('Fissato in cima'), 'aria-label': t('Fissato in cima') }, icon('pin')) : null, c.name),
        h('p', { class: 'card-sub' }, subtitle(c, sys)),
        h('p', { class: 'card-meta' }, h('span', { class: 'chip' }, t(sys?.name) || '?'), h('span', { class: 'muted' }, relativeTime(c.updatedAt))))),
    menuButton([
      { label: c.pinned ? t('Togli dalla cima') : t('Fissa in cima'), icon: 'pin', onClick: () => { store.setPinned(c.id, !c.pinned); rerender(root); } },
      { label: t('Duplica'), icon: 'copy', onClick: () => { store.duplicateCharacter(c.id); rerender(root); } },
      { label: t('Esporta (.json)'), icon: 'download', onClick: async () => download(`${slugify(c.name)}.json`, await withImages(store.exportCharacter(c.id))) },
      { label: t('Elimina'), icon: 'trash', danger: true, onClick: async () => {
        if (await confirmDialog(t('Eliminare il personaggio?'), t('"{nome}" verrà eliminato da questo dispositivo. L\'operazione non si può annullare.', { nome: c.name }), t('Elimina'), true)) {
          store.deleteCharacter(c.id); rerender(root); toast(t('Personaggio eliminato'));
        }
      } },
    ], { title: t('Azioni per {nome}', { nome: c.name }) }));
  applyAccent(card, c.options?.accent);
  return card;
}

// Nuovo personaggio: si crea subito (il nome si scrive poi nella scheda, già selezionato).
// Dalla card "Nuovo personaggio" si sceglie solo la scheda; dalle schede in basso nemmeno quella.
async function newCharacter(preselected) {
  let sysId = preselected && store.system(preselected) ? preselected : null;
  let name = '';
  if (!sysId) {
    const ordered = store.systems();
    const picked = ordered.length === 1 ? { id: ordered[0].id } : await pickSystem(ordered);
    if (!picked?.id) return;
    sysId = picked.id;
    name = picked.name || '';
  }
  // D&D: prima si scelgono le opzioni facoltative (seconda classe, effetti a tempo…), col nome già scritto
  const sys = store.system(sysId);
  const pre = sys?.status ? await askCharacterOptions(sys, name) : { name };
  if (!pre) return; // annullato
  store.setSetting('lastSystem', sysId);
  const c = store.createCharacter(sysId, pre.name || t('Nuovo personaggio'));
  if (pre.options && Object.keys(pre.options).length) store.updateCharacter(c.id, { options: pre.options });
  for (const [k, v] of Object.entries(pre.values || {})) store.setValue(c.id, k, v);
  // nome non ancora scritto: nella scheda è già selezionato, basta scrivere.
  // Se esci senza cambiare niente, il personaggio non viene tenuto (vedi store.markFresh).
  if (!pre.name) {
    store.markFresh(c.id);
    try { sessionStorage.setItem('gdr-schede/nuovo', c.id); } catch { /* il nome resta solo da cambiare a mano */ }
  }
  location.hash = `#/c/${c.id}`;
}

// Scelta della scheda per un nuovo personaggio: una riga per scheda, con il suo carattere
// (lo stesso della home) e una riga di descrizione. Un tocco la sceglie.
// Il titolo "Nuovo personaggio" si può riscrivere: diventa il nome. Restituisce { id, name } o null.
function pickSystem(systems) {
  let chosen = null;
  // Invio: chiude la tastiera, la scheda si sceglie toccandola
  const { input: nameInput, el: nameHead } = nameTitle('', (e) => e.target.blur());
  const row = (s) => h('button', { type: 'button', class: `sys-opt${s.theme ? ` ${s.theme}` : ''}`, onclick: (e) => { chosen = s.id; e.currentTarget.closest('form').requestSubmit(); } },
    h('span', { class: 'sys-opt-txt' }, h('strong', { class: 'sys-opt-name' }, t(s.name)), s.tagline ? h('small', {}, t(s.tagline)) : null),
    h('span', { class: 'sys-opt-go' }, icon('plus')));
  const open = modal({
    body: h('div', { class: 'stack gap' },
      nameHead,
      h('p', { class: 'muted small' }, t('Con quale scheda?')),
      h('div', { class: 'sys-opts' }, systems.map(row))),
    outside: true,
    actions: [{ label: t('Annulla'), value: null }, { label: 'ok', value: () => (chosen ? { id: chosen, name: nameInput.value.trim() } : null), cls: 'primary sys-hidden' }],
  });
  nameInput.blur(); // la tastiera si apre solo se tocchi il nome
  return open;
}

async function importFile(root) {
  const file = await pickFile();
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const r = store.importData(data);
    // immagini incluse nel file (appunti, diario, privilegi…)
    if (data && data.images) {
      try { r.images = await importImages(data.images); } catch (e) { r.warnings.push(t('Immagini non importate: {err}', { err: e.message })); }
    }
    const parts = [];
    if (r.characters) parts.push(t('{n} personaggi', { n: r.characters }));
    toast(parts.length ? t('Importati: {cosa}', { cosa: parts.join(', ') }) : t('Niente di nuovo da importare'), 'ok');
    if (r.warnings.length) {
      await modal({ title: t('Importazione completata con avvisi'), body: h('ul', {}, r.warnings.map((w) => h('li', {}, w))) });
    }
    rerender(root);
  } catch (e) {
    toast(t('Importazione non riuscita: {err}', { err: e.message }), 'error', 5000);
  }
}

function rerender(root) {
  root.replaceChildren();
  renderHome(root);
}
