// Impostazioni: righe con interruttore usate nella home (impostazioni generali),
// nella scheda (generali + del personaggio) e alla creazione di un personaggio D&D.
import { h, icon, modal } from './ui.js';
import { store } from './store.js';
import { t, lang, setLang, LANGS } from './i18n.js';
import { allFields, hasWeight, weightEnabled } from './engine.js';
import { applyTheme } from './theme.js';
import { keepAwake, awakeSupported, isPhone } from './device.js';

/** Riga con icona, titolo, spiegazione e interruttore. */
export const switchRow = ({ ico, title, text, on, disabled, onChange }) => h('label', { class: `set-row${disabled ? ' off' : ''}` },
  h('span', { class: 'set-ico' }, icon(ico)),
  h('span', { class: 'set-txt' }, h('strong', {}, title), text ? h('small', {}, text) : null),
  h('input', { type: 'checkbox', class: 'switch', checked: on, disabled, onchange: (e) => onChange(e.target.checked) }));

// riga con una scelta tra pochi valori (pulsanti affiancati)
const segRow = ({ ico, title, text, choices, current, onPick }) => {
  const btns = choices.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === current), onclick: () => {
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn(k))));
    onPick(k);
  } }, label));
  const btn = (k) => btns[choices.findIndex(([x]) => x === k)];
  return h('div', { class: 'set-row' },
    h('span', { class: 'set-ico' }, icon(ico)),
    h('span', { class: 'set-txt' }, h('strong', {}, title), text ? h('small', {}, text) : null),
    h('div', { class: 'set-seg', role: 'group', 'aria-label': title }, btns));
};

// ---- impostazioni generali (valgono per tutta l'app su questo dispositivo) ------
// Si modificano su una bozza, salvata alla chiusura della finestra (saveGeneral).

/** Bozza delle impostazioni generali attuali. */
export const generalDraft = () => ({ lang, theme: store.setting('theme') || 'auto', awake: !!store.setting('awake') });

/** Righe delle impostazioni generali: modificano la bozza `draft`. */
export function generalRows(draft) {
  return [
    segRow({
      ico: 'globe', title: t('Lingua'), text: t('Vale per tutta l\'app su questo dispositivo.'),
      choices: Object.entries(LANGS), current: draft.lang, onPick: (k) => { draft.lang = k; },
    }),
    segRow({
      ico: 'moon', title: t('Tema'),
      choices: [['auto', t('Automatico')], ['light', t('Chiaro')], ['dark', t('Scuro')]], current: draft.theme,
      // il tema si vede subito (alla chiusura le impostazioni si salvano comunque)
      onPick: (k) => { draft.theme = k; store.setSetting('theme', k); applyTheme(); },
    }),
    // schermo sempre acceso: solo su telefono e tablet (al computer non serve)
    isPhone() ? switchRow({
      ico: 'awake', title: t('Schermo sempre acceso'),
      text: awakeSupported() ? t('Mentre una scheda è aperta il telefono non si spegne.') : t('Questo browser non lo permette.'),
      on: awakeSupported() && draft.awake, disabled: !awakeSupported(),
      onChange: (on) => { draft.awake = on; },
    }) : null,
  ].filter(Boolean);
}

/** Salva la bozza. Se cambia la lingua la pagina si ricarica (restituisce true). */
export function saveGeneral(draft) {
  if (draft.theme !== (store.setting('theme') || 'auto')) { store.setSetting('theme', draft.theme); applyTheme(); }
  if (draft.awake !== !!store.setting('awake')) {
    store.setSetting('awake', draft.awake || undefined);
    if (location.hash.startsWith('#/c/')) keepAwake(isPhone() && draft.awake);
  }
  if (draft.lang !== lang) { store.flush(); setLang(draft.lang); return true; }
  return false;
}

// caselle del modello che si scelgono dalle impostazioni (es. seconda classe)
export const toggleFieldsOf = (sys) => allFields(sys).filter((f) => f.menu && f.type === 'checkbox');

/**
 * Opzioni facoltative di un personaggio. `get()` = { options, values } attuali,
 * `setOpt(k, on)` e `setValue(k, v)` le salvano.
 */
export function characterRows(sys, { get, setOpt, setValue }) {
  return [
    ...toggleFieldsOf(sys).map((f) => switchRow({
      ico: 'plus', title: t(f.settingLabel || f.label), text: f.settingText ? t(f.settingText) : null,
      on: !!(get().values[f.key] ?? f.default),
      onChange: (on) => setValue(f.key, on || undefined),
    })),
    sys.status ? switchRow({
      ico: 'alert', title: t('Privo di sensi a 0 PF'),
      text: t('A 0 punti ferita la condizione si attiva da sola, e si toglie quando recuperi PF.'),
      on: !get().options.noAutoKO, onChange: (on) => setOpt('noAutoKO', !on),
    }) : null,
    sys.status ? switchRow({
      ico: 'hourglass', title: t('Effetti a tempo'),
      text: t('Effetti con una durata in round (incantesimi, ira…) che scalano con "Fine turno".'),
      on: !!get().options.effects, onChange: (on) => setOpt('effects', on),
    }) : null,
    hasWeight(sys) ? switchRow({
      ico: 'weight', title: t('Peso e ingombro'),
      text: t('Peso degli oggetti e capacità di carico nell\'equipaggiamento.'),
      on: weightEnabled(get().options), onChange: (on) => setOpt('weight', on),
    }) : null,
  ].filter(Boolean);
}

/** Opzioni con un valore da salvare: true = attiva, false = tolta. */
const setFlag = (obj, k, on) => { if (on) obj[k] = true; else delete obj[k]; };

/**
 * Pulsante che chiude la finestra e poi fa l'azione (con `later`).
 * `now`: l'azione parte subito, nel tocco stesso (serve per scegliere un file: Safari lo vuole così).
 */
export const actionButton = (later, ico, label, fn, now = false, sub = '') => h('button', { type: 'button', class: 'set-act', onclick: () => {
  if (now) { fn(); later(null); } else later(fn);
} }, icon(ico), h('span', {}, label), sub ? h('small', {}, sub) : null);

/** Pulsante in fondo alle impostazioni. Fatto, un tocco fuori o Esc chiudono e salvano. */
export const SETTINGS_ACTIONS = () => [{ label: t('Fatto'), value: true, cls: 'primary' }];

/**
 * Finestra delle impostazioni generali (dalla home).
 * `files` = azioni sui file [{ ico, label, fn, now? }] (es. importa ed esporta il backup).
 * `lists` = elenchi da modificare, uno blocco per scheda: [{ name, info, items: [{ ico, label, fn }] }].
 * Le modifiche si salvano alla chiusura (Fatto o un tocco fuori).
 */
export async function openGeneralSettings({ files = [], lists = [] } = {}) {
  let after = null;
  const draft = generalDraft();
  const body = h('div', { class: 'set-list' });
  const later = (fn) => { after = fn; body.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true })); };
  body.append(...generalRows(draft),
    lists.length ? h('h3', { class: 'set-h' }, t('Elenchi')) : '',
    // un blocco per edizione: nome, cosa contiene e i pulsanti dei suoi elenchi
    ...lists.map((g) => h('div', { class: 'set-group' },
      h('div', { class: 'set-group-head' }, h('strong', {}, g.name), g.info ? h('small', {}, g.info) : null),
      h('div', { class: 'set-group-btns' }, g.items.map((it) => h('button', { type: 'button', class: 'set-chipbtn', onclick: () => later(it.fn) }, icon(it.ico), h('span', {}, it.label)))))),
    files.length ? h('h3', { class: 'set-h' }, t('File e backup')) : '',
    files.length ? h('div', { class: 'set-acts' }, files.map((a) => actionButton(later, a.ico, a.label, a.fn, a.now))) : '',
    h('p', { class: 'muted small set-note' }, t('Le opzioni di ogni personaggio (seconda classe, effetti a tempo…) sono nelle impostazioni della sua scheda.')));
  await modal({ title: t('Impostazioni'), body, outside: true, cls: 'settings', actions: SETTINGS_ACTIONS() });
  if (saveGeneral(draft)) return; // lingua cambiata: la pagina si ricarica
  after?.();
}

/**
 * Alla creazione di un personaggio: chiede le opzioni facoltative della scheda.
 * Si può scrivere subito anche il nome.
 * Restituisce { name, options, values } da salvare, null se annulli, {} se la scheda non ne ha.
 */
/**
 * Titolo "Nuovo personaggio" che si può riscrivere: diventa il nome del personaggio.
 * Restituisce { el, input }. `onEnter` = cosa fa Invio (di base invia la finestra).
 */
export function nameTitle(value = '', onEnter) {
  const input = h('input', { class: 'np-name', type: 'text', maxlength: 60, value, placeholder: t('Nuovo personaggio'), 'aria-label': t('Nome del personaggio'), autocomplete: 'off',
    onkeydown: onEnter ? (e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(e); } } : null });
  return { input, el: h('label', { class: 'np-head', title: t('Tocca per scrivere il nome') }, input, icon('edit')) };
}

export async function askCharacterOptions(sys, startName = '') {
  const state = { name: startName, options: {}, values: {} };
  const rows = characterRows(sys, {
    get: () => state,
    setOpt: (k, on) => setFlag(state.options, k, on),
    setValue: (k, v) => { if (v === undefined) delete state.values[k]; else state.values[k] = v; },
  });
  if (!rows.length) return { name: startName };
  const { input: name, el: head } = nameTitle(startName); // Invio = Crea
  const open = modal({
    outside: true, cls: 'settings',
    body: h('div', { class: 'set-list' },
      head,
      h('p', { class: 'muted small' }, t('Scegli le opzioni che ti servono. Potrai cambiarle quando vuoi dalle impostazioni della scheda (menu ⋯).')),
      ...rows),
    actions: [{ label: t('Annulla'), value: null }, { label: t('Crea'), value: true, cls: 'primary' }],
  });
  name.blur(); // la tastiera si apre solo se tocchi il nome
  const ok = await open;
  state.name = name.value.trim();
  return ok ? state : null;
}
