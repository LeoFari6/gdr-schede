// Elenco delle condizioni: quelle del manuale più quelle personalizzate dal giocatore.
// Ogni scheda ha il suo elenco (D&D 5e e D&D 5.5 sono separati, `sysId`): le condizioni del
// manuale seguono le regole di quell'edizione e le personalizzate valgono per tutti i
// personaggi di quella scheda, salvate su questo dispositivo come l'elenco degli incantesimi.
// Ogni personaggio ne tiene anche una copia (_condizioni_info), così una condizione attiva
// non sparisce se la togli dall'elenco.
import { h, icon, btn, modal, toast, confirmDialog } from './ui.js';
import { autoGrow } from './richtext.js';
import { t } from './i18n.js';
import { listKey } from './spells.js';
import { BUILTIN_SYSTEMS } from './systems.js';

const KEY = 'gdr-schede/condizioni';
/** Nome della scheda (per i titoli degli elenchi). */
export const sheetName = (sysId) => t(BUILTIN_SYSTEMS.find((s) => s.id === (sysId || 'dnd5e'))?.name || '');

// [id, nome, effetto in breve] (regole 2014)
export const CONDITIONS = [
  ['accecato', 'Accecato', 'Non vedi: fallisci le prove che richiedono la vista. Chi ti attacca ha vantaggio, i tuoi attacchi hanno svantaggio.'],
  ['affascinato', 'Affascinato', 'Non puoi attaccare chi ti ha affascinato né colpirlo con effetti dannosi. Ha vantaggio nelle prove sociali con te.'],
  ['afferrato', 'Afferrato', 'La tua velocità è 0. Finisce se chi ti afferra è incapacitato o vieni allontanato.'],
  ['assordato', 'Assordato', 'Non senti: fallisci le prove che richiedono l\'udito.'],
  ['avvelenato', 'Avvelenato', 'Svantaggio ai tiri per colpire e alle prove di caratteristica.'],
  ['incapacitato', 'Incapacitato', 'Non puoi fare azioni né reazioni.'],
  ['invisibile', 'Invisibile', 'Non ti si vede senza magia o sensi speciali. Chi ti attacca ha svantaggio, i tuoi attacchi hanno vantaggio.'],
  ['paralizzato', 'Paralizzato', 'Incapacitato, non ti muovi e non parli. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio e sono critici se l\'attaccante è entro 1,5 m.'],
  ['pietrificato', 'Pietrificato', 'Trasformato in sostanza inanimata: incapacitato, resistenza a tutti i danni, immune a veleno e malattie. Fallisci i tiri salvezza di Forza e Destrezza.'],
  ['prono', 'Prono', 'Puoi solo strisciare (rialzarti costa metà movimento). Svantaggio ai tuoi attacchi. Chi ti attacca entro 1,5 m ha vantaggio, da più lontano svantaggio.'],
  ['spaventato', 'Spaventato', 'Svantaggio alle prove e ai tiri per colpire finché vedi la fonte della paura. Non puoi avvicinarti a lei.'],
  ['stordito', 'Stordito', 'Incapacitato, non ti muovi e parli a fatica. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio.'],
  ['privo_di_sensi', 'Privo di sensi', 'Incapacitato, prono, lasci cadere ciò che tieni. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio e sono critici entro 1,5 m.'],
  ['trattenuto', 'Trattenuto', 'Velocità 0. Svantaggio ai tuoi attacchi e ai tiri salvezza di Destrezza. Gli attacchi contro di te hanno vantaggio.'],
];

// Regole 2024 (D&D 5.5): solo gli effetti cambiati; le altre condizioni restano come nel 2014.
const CHANGES_2024 = {
  afferrato: 'Velocità 0. Svantaggio ai tiri per colpire contro chiunque non sia chi ti afferra, che può trascinarti con sé (muovendosi più lentamente). Finisce se è incapacitato o vieni allontanato.',
  incapacitato: 'Non puoi fare azioni, azioni bonus né reazioni e non puoi parlare. La concentrazione si interrompe. Svantaggio all\'iniziativa.',
  invisibile: 'Vantaggio all\'iniziativa. Gli effetti che richiedono di vederti non ti colpiscono. Chi ti attacca ha svantaggio, i tuoi attacchi hanno vantaggio (se chi ti affronta non può vederti).',
  paralizzato: 'Incapacitato e velocità 0. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio e sono critici se l\'attaccante è entro 1,5 m.',
  pietrificato: 'Trasformato in sostanza inanimata: incapacitato, velocità 0, resistenza a tutti i danni, immune all\'avvelenamento. Fallisci i tiri salvezza di Forza e Destrezza e gli attacchi contro di te hanno vantaggio.',
  stordito: 'Incapacitato. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio.',
  privo_di_sensi: 'Incapacitato, prono e velocità 0; lasci cadere ciò che tieni e non ti accorgi di ciò che ti circonda. Fallisci i tiri salvezza di Forza e Destrezza. Gli attacchi contro di te hanno vantaggio e sono critici entro 1,5 m.',
};
export const CONDITIONS_2024 = CONDITIONS.map(([id, name, effect]) => [id, name, CHANGES_2024[id] || effect]);

/** Condizioni del manuale per la scheda `sysId` (regole 2014 o 2024). */
export const manualConditions = (sysId) => (sysId === 'dnd2024' ? CONDITIONS_2024 : CONDITIONS);

/** Condizioni personalizzate della scheda `sysId`: [{ id, name, effect }]. */
export function loadCustomConditions(sysId) {
  try {
    const v = JSON.parse(localStorage.getItem(listKey(KEY, sysId)) || '[]');
    return Array.isArray(v) ? v.filter((c) => c && c.id && String(c.name || '').trim()) : [];
  } catch { return []; }
}
export function saveCustomConditions(list, sysId) {
  try { localStorage.setItem(listKey(KEY, sysId), JSON.stringify(list)); } catch { throw new Error(t('spazio di archiviazione del browser esaurito')); }
}

/** Tutte le condizioni da scegliere nella scheda `sysId`: { id, name, effect, custom }. Nomi ed effetti già tradotti. */
export function allConditions(sysId) {
  return [
    ...manualConditions(sysId).map(([id, name, effect]) => ({ id, name: t(name), effect: t(effect), custom: false })),
    ...loadCustomConditions(sysId).map((c) => ({ id: c.id, name: c.name, effect: c.effect || '', custom: true })),
  ];
}

/** Dati di una condizione per il personaggio (dall'elenco o, se tolta dall'elenco, dalla sua copia). */
export function conditionInfo(id, values = {}, sysId) {
  const found = allConditions(sysId).find((c) => c.id === id);
  if (found) return found;
  const own = values._condizioni_info?.[id];
  return own ? { id, name: own.name, effect: own.effect || '', custom: true } : null;
}

const newId = () => `cp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Crea o modifica una condizione personalizzata. Restituisce la condizione salvata,
 * 'deleted' se eliminata, oppure null.
 */
export async function editCondition(orig = null, sysId) {
  const isNew = !orig;
  const name = h('input', { class: 'input', type: 'text', value: orig?.name || '', placeholder: t('es. Maledetto, Benedetto, Infuocato…'), maxlength: 40 });
  const effect = autoGrow(h('textarea', { class: 'input note-area', rows: 4, value: orig?.effect || '', placeholder: t('Cosa comporta: vantaggi, svantaggi, danni, quando finisce…') }), 4);
  const r = await modal({
    title: isNew ? t('Nuova condizione') : t('Modifica: {nome}', { nome: orig.name }),
    body: h('div', { class: 'stack gap' },
      h('label', { class: 'stack' }, h('span', { class: 'lbl' }, t('Nome')), name),
      h('label', { class: 'stack' }, h('span', { class: 'lbl' }, t('Effetto')), effect)),
    actions: [
      isNew ? null : { label: t('Elimina'), value: 'delete', cls: 'danger' },
      { label: t('Annulla'), value: null },
      { label: t('Salva'), value: 'save', cls: 'primary' },
    ].filter(Boolean),
  });
  const list = loadCustomConditions(sysId);
  if (r === 'delete') {
    if (!(await confirmDialog(t('Eliminare la condizione?'), t('"{nome}" verrà tolta dall\'elenco. Chi la ha già attiva la tiene finché non la togli.', { nome: orig.name }), t('Elimina'), true))) return null;
    saveCustomConditions(list.filter((c) => c.id !== orig.id), sysId);
    toast(t('Condizione eliminata'));
    return 'deleted';
  }
  if (r !== 'save') return null;
  const nome = name.value.trim();
  if (!nome) { toast(t('Serve almeno il nome'), 'error'); return null; }
  const taken = allConditions(sysId).some((c) => c.id !== orig?.id && c.name.toLowerCase() === nome.toLowerCase());
  if (taken) { toast(t('Esiste già una condizione con questo nome'), 'error'); return null; }
  const item = { id: orig?.id || newId(), name: nome, effect: effect.value.trim() };
  try { saveCustomConditions(isNew ? [...list, item] : list.map((c) => (c.id === item.id ? item : c)), sysId); } catch (e) { toast(e.message, 'error', 5000); return null; }
  toast(isNew ? t('Condizione aggiunta') : t('Modifiche salvate'), 'ok');
  return item;
}

/** Finestra "Elenco condizioni": quelle del manuale e le tue, che puoi aggiungere, modificare ed eliminare. */
export async function openConditionList(sysId) {
  const box = h('div', { class: 'cl-list' });
  const draw = () => {
    const all = allConditions(sysId);
    const custom = all.filter((c) => c.custom);
    const row = (c) => h(c.custom ? 'button' : 'div', c.custom ? { type: 'button', class: 'cl-row cl-custom', onclick: async () => { if (await editCondition(c, sysId)) draw(); } } : { class: 'cl-row' },
      h('span', { class: 'cl-txt' }, h('strong', {}, c.name), c.effect ? h('small', {}, c.effect) : h('small', { class: 'muted' }, t('Nessun effetto scritto'))),
      c.custom ? icon('edit') : null);
    box.replaceChildren(
      h('h3', { class: 'cl-h' }, t('Le tue condizioni'), h('small', {}, String(custom.length))),
      ...(custom.length ? custom.map(row) : [h('p', { class: 'cl-empty' }, t('Ancora nessuna: aggiungi quelle della tua campagna (es. Maledetto, Benedetto, Sanguinante).'))]),
      h('h3', { class: 'cl-h' }, t('Dal manuale'), h('small', {}, String(all.length - custom.length))),
      ...all.filter((c) => !c.custom).map(row));
  };
  draw();
  await modal({
    title: `${t('Elenco condizioni')} · ${sheetName(sysId)}`,
    wide: true,
    body: h('div', { class: 'stack gap' },
      h('div', { class: 'spl-tools' }, btn(t('Nuova condizione'), async () => { if (await editCondition(null, sysId)) draw(); }, { iconName: 'plus', cls: 'small primary' })),
      box,
      h('p', { class: 'muted small spl-note' }, t('Le condizioni che aggiungi si possono scegliere in tutti i personaggi con la scheda {scheda}. Restano salvate su questo dispositivo.', { scheda: sheetName(sysId) }))),
    actions: [{ label: t('Chiudi'), value: true, cls: 'primary' }],
  });
}
