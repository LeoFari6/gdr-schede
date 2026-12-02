// Finestra "Elenco incantesimi": vedere, cercare, modificare, aggiungere a mano,
// importare ed esportare l'elenco salvato su questo dispositivo.
import { h, icon, btn, modal, toast, confirmDialog, pickFile, download } from '../ui.js';
import { autoGrow } from '../richtext.js';
import { t } from '../i18n.js';
import { sheetName } from '../conditions.js';
import { libraryFrame, libraryRow, normText } from '../library.js';
import {
  loadSpells, saveSpells, clearSpells, spellsFromCSV, spellsToCSV, mergeSpells, sortSpells, blankSpell, SCHOOLS_IT,
} from '../spells.js';

const levelLabel = (n) => (n === 0 ? t('Trucchetto') : t('{n}° livello', { n }));

// sysId = scheda a cui appartiene l'elenco (D&D 5e e D&D 5.5 hanno elenchi separati).
// pick = { has(spell), add(spell) }: aperto da dentro una scheda, ogni incantesimo si aggiunge con
// un tocco e quelli già inseriti sono segnati.
export async function openSpellList(sysId, { pick = null } = {}) {
  let list = sortSpells(loadSpells(sysId) || []);
  let query = '';
  let level = 'tutti';

  const save = (next) => {
    try { saveSpells(sortSpells(next), sysId); list = sortSpells(next); return true; } catch (e) { toast(e.message, 'error', 5000); return false; }
  };

  // la finestra: ricerca, filtro per livello, elenco diviso per livello
  const frame = libraryFrame({
    title: pick ? t('Aggiungi incantesimi') : t('Elenco incantesimi'),
    subtitle: pick ? t('«Aggiungi» lo mette nella scheda, un tocco lo modifica · {scheda}', { scheda: sheetName(sysId) }) : sheetName(sysId),
    placeholder: t('Cerca incantesimo…'),
    onQuery: (q) => { query = q; draw(); },
    chips: { items: [['tutti', t('Tutti')], ...Array.from({ length: 10 }, (_, n) => [String(n), n === 0 ? t('Trucchetti') : `${n}°`])], current: 'tutti', onPick: (v) => { level = v; draw(); } },
  });
  const rowsBox = frame.list;
  const inSheetNote = h('span', { class: 'lib-insheet' });

  const draw = () => {
    const shown = list.filter((s) => (level === 'tutti' || s.level === Number(level)) && (!query || normText(s.name).includes(query)));
    frame.setCount(list.length ? (shown.length === list.length ? t('{n} incantesimi', { n: list.length }) : t('{n} di {tot}', { n: shown.length, tot: list.length })) : '');
    if (pick) inSheetNote.textContent = t('{n} nella scheda', { n: list.filter((s) => pick.has(s)).length });
    if (!list.length) {
      rowsBox.replaceChildren(h('div', { class: 'lib-empty' },
        h('span', { class: 'lib-empty-ico' }, icon('book')),
        h('strong', {}, t('L\'elenco è vuoto')),
        h('p', {}, t('Importa un file CSV o aggiungi gli incantesimi a mano: poi, scrivendo il nome nella scheda, la riga si compila da sola.'))));
      return;
    }
    if (!shown.length) { rowsBox.replaceChildren(h('div', { class: 'lib-empty' }, h('p', {}, t('Nessun incantesimo con questi filtri.')))); return; }
    const rows = [];
    let last = null;
    for (const s of shown) {
      // un titoletto per livello (quando si vedono più livelli)
      if (level === 'tutti' && s.level !== last) {
        last = s.level;
        const n = shown.filter((x) => x.level === s.level).length;
        rows.push(h('div', { class: 'lib-group' }, h('span', {}, s.level === 0 ? t('Trucchetti') : levelLabel(s.level)), h('small', {}, String(n))));
      }
      const inSheet = pick?.has(s);
      rows.push(libraryRow({
        badge: s.level === 0 ? 'T' : String(s.level), badgeCls: s.level === 0 ? 'cantrip' : '',
        name: s.name, q: query,
        sub: [t(s.school), s.castTime, s.range].filter(Boolean).join(' · ') || null,
        // un tocco sulla riga lo modifica; dalla scheda il pulsante "Aggiungi" lo inserisce (quelli già inseriti sono segnati)
        onClick: () => edit(s),
        end: pick ? h('span', { class: 'lib-ends' },
          inSheet ? h('span', { class: 'lib-in' }, icon('check'), h('span', {}, t('Nella scheda')))
            : h('button', { type: 'button', class: 'lib-add', 'aria-label': t('Aggiungi {nome}', { nome: s.name }), onclick: (e) => {
              e.stopPropagation(); pick.add(s); toast(t('{nome} aggiunto alla scheda', { nome: s.name }), 'ok'); draw();
            } }, icon('plus'), h('span', {}, t('Aggiungi')))) : null,
      }));
    }
    rowsBox.replaceChildren(...rows);
  };

  // modifica (o creazione) di un incantesimo
  const edit = async (orig) => {
    const isNew = !orig;
    const sp = { ...blankSpell(), ...(orig || {}) };
    const field = (label, el, wide) => h('label', { class: `stack${wide ? ' spl-wide' : ''}` }, h('span', { class: 'lbl' }, label), el);
    const text = (key, ph) => h('input', { class: 'input', type: 'text', value: sp[key] ?? '', placeholder: ph || '', oninput: (e) => { sp[key] = e.target.value; } });
    const lvl = h('select', { class: 'input', onchange: (e) => { sp.level = Number(e.target.value); } },
      Array.from({ length: 10 }, (_, n) => h('option', { value: String(n) }, levelLabel(n))));
    lvl.value = String(sp.level);
    const schools = SCHOOLS_IT.includes(sp.school) || !sp.school ? ['', ...SCHOOLS_IT] : ['', sp.school, ...SCHOOLS_IT];
    const school = h('select', { class: 'input', onchange: (e) => { sp.school = e.target.value; } }, schools.map((o) => h('option', { value: o }, t(o) || '—')));
    school.value = sp.school || '';
    const classes = h('input', { class: 'input', type: 'text', value: (sp.classes || []).join(', '), placeholder: t('es. Mago, Stregone') });
    const desc = autoGrow(h('textarea', { class: 'input note-area', rows: 8, value: sp.description || '', placeholder: t('Descrizione…'), oninput: (e) => { sp.description = e.target.value; } }), 8);
    const name = text('name', t('es. Palla di fuoco'));
    const r = await modal({
      title: isNew ? t('Nuovo incantesimo') : t('Modifica: {nome}', { nome: orig.name }),
      wide: true,
      body: h('div', { class: 'spl-form' },
        field(t('Nome'), name, true),
        field(t('Livello'), lvl), field(t('Scuola'), school),
        field(t('Tempo di lancio'), text('castTime', t('es. 1 azione'))), field(t('Gittata'), text('range', t('es. 18 m'))),
        field(t('Componenti'), text('components', t('es. V, S, M (un pizzico di zolfo)'))), field(t('Durata'), text('duration', t('es. Istantanea'))),
        field(t('Classi (separate da virgola)'), classes, true),
        field(t('Descrizione'), desc, true)),
      actions: [
        isNew ? null : { label: t('Elimina'), value: 'delete', cls: 'danger' },
        { label: t('Annulla'), value: null },
        { label: t('Salva'), value: 'save', cls: 'primary' },
      ].filter(Boolean),
    });
    if (r === 'delete') {
      if (!(await confirmDialog(t('Eliminare l\'incantesimo?'), t('"{nome}" verrà tolto dall\'elenco. Le schede in cui l\'hai già inserito non cambiano.', { nome: orig.name }), t('Elimina'), true))) return;
      if (save(list.filter((s) => s !== orig))) { toast(t('Incantesimo eliminato')); draw(); }
      return;
    }
    if (r !== 'save') return;
    sp.name = sp.name.trim();
    if (!sp.name) { toast(t('Serve almeno il nome'), 'error'); return; }
    sp.classes = classes.value.split(/[,;/]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const next = isNew ? [...list, sp] : list.map((s) => (s === orig ? sp : s));
    if (save(next)) { toast(isNew ? t('Incantesimo aggiunto') : t('Modifiche salvate'), 'ok'); draw(); }
  };

  const importCSV = async () => {
    const file = await pickFile('.csv,text/csv');
    if (!file) return;
    let incoming;
    try { incoming = spellsFromCSV(await file.text()); } catch (e) { toast(t('File non importato: {err}', { err: e.message }), 'error', 5000); return; }
    let mode = 'replace';
    if (list.length) {
      mode = await modal({
        title: t('Importa incantesimi'),
        body: h('div', { class: 'stack gap' },
          h('p', {}, t('Il file contiene {n} incantesimi; nell\'elenco ce ne sono già {tot}.', { n: incoming.length, tot: list.length })),
          h('p', { class: 'muted small' }, t('"Aggiungi solo i nuovi" lascia com\'è quello che hai già (anche le tue modifiche e traduzioni) e aggiunge gli incantesimi con un nome che ancora non c\'è.'))),
        actions: [
          { label: t('Annulla'), value: null },
          { label: t('Sostituisci tutto'), value: 'replace' },
          { label: t('Aggiungi solo i nuovi'), value: 'merge', cls: 'primary' },
        ],
      });
      if (!mode) return;
    }
    if (mode === 'merge') {
      const r = mergeSpells(list, incoming);
      if (save(r.list)) toast(r.added ? t('Aggiunti {n} incantesimi', { n: r.added }) : t('Nessun incantesimo nuovo da aggiungere'), 'ok', 4000);
    } else if (save(incoming)) toast(t('Importati {n} incantesimi', { n: incoming.length }), 'ok', 4000);
    draw();
  };

  const exportCSV = () => {
    if (!list.length) return toast(t('L\'elenco è vuoto'));
    download(`incantesimi-${new Date().toISOString().slice(0, 10)}.csv`, spellsToCSV(list), 'text/csv;charset=utf-8');
    toast(t('Elenco esportato'));
  };

  const clearAll = async () => {
    if (!list.length) return;
    if (!(await confirmDialog(t('Svuotare l\'elenco?'), t('Verranno tolti tutti i {n} incantesimi da questo dispositivo, comprese le tue modifiche. Le schede non cambiano. Se vuoi tenerne una copia, prima esportalo in CSV.', { n: list.length }), t('Svuota'), true))) return;
    clearSpells(sysId);
    list = [];
    toast(t('Elenco svuotato'));
    draw();
  };

  draw();
  if (pick) frame.foot.append(inSheetNote);
  frame.foot.append(
    btn(t('Nuovo incantesimo'), () => edit(null), { iconName: 'plus', cls: `small ${pick ? 'ghost' : 'primary'}` }),
    btn(t('Importa CSV'), importCSV, { iconName: 'upload', cls: 'small ghost' }),
    btn(t('Esporta CSV'), exportCSV, { iconName: 'download', cls: 'small ghost' }),
    h('span', { class: 'lib-sp' }),
    btn(t('Svuota'), clearAll, { iconName: 'trash', cls: 'small ghost danger' }),
    h('p', { class: 'lib-note' }, t('Salvato solo su questo dispositivo: per usarlo anche sul telefono esportalo e importalo lì.')));
  await modal({ cls: 'lib-modal', wide: true, outside: true, body: frame.body, actions: [{ label: 'ok', value: true, cls: 'primary sys-hidden' }] });
}
