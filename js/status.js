// Stato del personaggio durante la partita: condizioni, indebolimento e concentrazione.
// Si salvano nei valori del personaggio: _condizioni (elenco di id), _condizioni_info (copia delle
// personalizzate attive), _indebolimento (0–6), _concentrazione (nome dell'incantesimo),
// _effetti (effetti a tempo, solo se attivati nelle impostazioni: vedi effects.js).
import { h, icon, modal, toast, uiDoc } from './ui.js';
import { t } from './i18n.js';
import { CONDITIONS, allConditions, conditionInfo, editCondition, openConditionList } from './conditions.js';
import { effectList, editEffect, effectChip, passRounds } from './effects.js';

export { CONDITIONS };

// effetto di ogni livello di indebolimento (si sommano)
export const EXHAUSTION = [
  '',
  'Svantaggio alle prove di caratteristica',
  'Velocità dimezzata',
  'Svantaggio ai tiri per colpire e ai tiri salvezza',
  'Punti ferita massimi dimezzati',
  'Velocità 0',
  'Morte',
];
export const MAX_EXHAUSTION = 6;

/**
 * Effetti del livello `n` di indebolimento, una riga per livello.
 * Regole 2014: ogni livello aggiunge un effetto (si sommano). Regole 2024 (`mode` = '2024'):
 * −2 ai tiri di d20 e −1,5 m di velocità per livello; al 6° la morte.
 */
export function exhaustionRows(n, mode) {
  if (mode !== '2024') return EXHAUSTION.slice(1, n + 1).map((e) => t(e));
  if (n >= MAX_EXHAUSTION) return [t('Morte')];
  return n ? [t('−{d} ai tiri di d20, velocità −{v} m', { d: 2 * n, v: String(1.5 * n).replace('.', ',') })] : [];
}

/** La durata di un incantesimo richiede concentrazione? (es. "Concentrazione, fino a 1 minuto") */
export const needsConcentration = (duration) => /concentra/i.test(String(duration || ''));

/** CD del tiro salvezza per mantenere la concentrazione dopo `damage` danni. */
export const concentrationDC = (damage, max = Infinity) => Math.min(max, Math.max(10, Math.floor((Number(damage) || 0) / 2)));

const condList = (values, sysId) => (Array.isArray(values._condizioni) ? values._condizioni.filter((id) => conditionInfo(id, values, sysId)) : []);
const exhaustion = (values) => Math.max(0, Math.min(MAX_EXHAUSTION, Math.floor(Number(values._indebolimento) || 0)));

/**
 * Barra in cima alla scheda. `values()` = valori attuali, `set(key, v)` salva.
 * `spells()` = incantesimi del personaggio [{ nome, durata }] per i suggerimenti.
 * `effects()` = true se gli effetti a tempo sono attivi per questo personaggio.
 * Restituisce { el, update }.
 */
// `split`: due righe, sopra ciò che è attivo (scorre di lato), sotto i pulsanti fissi (scheda normale);
// senza, tutto su una riga che scorre (finestra mobile).
export function statusBar({ values, set, spells = () => [], effects = () => false, exhaustionMode, sysId, split = false }) {
  const el = h('div', { class: `status-bar${split ? ' st-split' : ''}` });
  // la riga che scorre di lato: con la rotellina del mouse si scorre anche in verticale
  const active = split ? h('div', { class: 'st-active' }) : el;
  const actions = split ? h('div', { class: 'st-actions' }) : null;
  active.addEventListener('wheel', (e) => {
    if (active.scrollWidth <= active.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    active.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });

  const toggleCond = (id, on) => {
    const v = values();
    const cur = condList(v, sysId);
    const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    set('_condizioni', next.length ? next : undefined);
    // copia delle personalizzate attive: restano anche se le togli dall'elenco (o esporti il personaggio)
    const info = {};
    for (const x of next) { const c = conditionInfo(x, v, sysId); if (c?.custom) info[x] = { name: c.name, effect: c.effect }; }
    if (JSON.stringify(info) !== JSON.stringify(v._condizioni_info || {})) set('_condizioni_info', Object.keys(info).length ? info : undefined);
  };
  const setExhaustion = (n) => set('_indebolimento', Math.max(0, Math.min(MAX_EXHAUSTION, n)) || undefined);

  // finestra con tutte le condizioni: si accendono e spengono subito
  const openConditions = async () => {
    // condizioni: etichette compatte da accendere; sotto, gli effetti di quelle attive
    // quelle dell'elenco, più eventuali personalizzate attive tolte dall'elenco nel frattempo
    const chipsBox = h('div', { class: 'cond-chips' });
    let chips = [];
    const buildChips = () => {
      const v = values();
      const list = allConditions(sysId);
      const orphans = condList(v, sysId).filter((id) => !list.some((c) => c.id === id)).map((id) => conditionInfo(id, v, sysId));
      chips = [...list, ...orphans].map((c) => {
        const b = h('button', { type: 'button', class: `cond-chip${c.custom ? ' cond-custom' : ''}`, title: c.effect || '', onclick: () => { toggleCond(c.id, !condList(values(), sysId).includes(c.id)); draw(); } },
          h('span', { class: 'cond-dot' }, icon('check')), h('span', {}, c.name));
        return { id: c.id, b };
      });
      chipsBox.replaceChildren(...chips.map((c) => c.b),
        h('button', { type: 'button', class: 'cond-chip cond-new', onclick: async () => {
          const c = await editCondition(null, sysId);
          if (c && c !== 'deleted') { toggleCond(c.id, true); buildChips(); draw(); }
        } }, icon('plus'), h('span', {}, t('Nuova'))));
    };
    buildChips();
    const manage = h('button', { type: 'button', class: 'btn ghost small cond-manage', onclick: async () => { await openConditionList(sysId); buildChips(); draw(); } }, icon('edit'), h('span', {}, t('Elenco condizioni')));
    const effects = h('div', { class: 'cond-effects' });
    // indebolimento: una scala da 0 a 6, si tocca il livello
    const steps = Array.from({ length: MAX_EXHAUSTION + 1 }, (_, i) => {
      const b = h('button', {
        type: 'button', class: `exh-step${i === MAX_EXHAUSTION ? ' exh-last' : ''}`,
        'aria-label': i ? t('Indebolimento {n}', { n: i }) : t('Nessun indebolimento'),
        onclick: () => { setExhaustion(i); draw(); },
      }, String(i));
      b.style.setProperty('--p', `${Math.round(35 + (i / MAX_EXHAUSTION) * 65)}%`); // più scuro a ogni livello
      return b;
    });
    const exhText = h('div', { class: 'exh-text' });
    const draw = () => {
      const on = condList(values(), sysId);
      chips.forEach(({ id, b }) => b.setAttribute('aria-pressed', String(on.includes(id))));
      effects.replaceChildren(...(on.length
        ? on.map((id) => conditionInfo(id, values(), sysId)).filter(Boolean).map((c) => h('div', { class: 'cond-eff' }, h('strong', {}, c.name), c.effect ? h('span', {}, c.effect) : null))
        : [h('p', { class: 'cond-none' }, t('Nessuna condizione attiva: tocca quelle che ti riguardano.'))]));
      const n = exhaustion(values());
      steps.forEach((s, i) => { s.classList.toggle('on', i > 0 && i <= n); s.setAttribute('aria-pressed', String(i === n)); });
      exhText.replaceChildren(...(n
        ? exhaustionRows(n, exhaustionMode).map((e, i, all) => h('div', { class: `exh-row${i + 1 === all.length ? ' cur' : ''}` }, h('span', { class: 'exh-badge' }, String(exhaustionMode === '2024' ? n : i + 1)), h('span', {}, e)))
        : [h('p', { class: 'cond-none' }, t('Nessun indebolimento'))]));
    };
    draw();
    await modal({
      title: t('Condizioni e indebolimento'),
      wide: true,
      body: h('div', { class: 'cond-modal' },
        h('section', { class: 'cond-block' },
          h('h3', { class: 'cond-h' }, t('Condizioni'), manage),
          chipsBox,
          effects),
        h('section', { class: 'cond-block' },
          h('h3', { class: 'cond-h' }, t('Indebolimento'), exhaustionMode === '2024' ? null : h('small', {}, t('ogni livello si somma ai precedenti'))),
          h('div', { class: 'exh-track' }, steps),
          exhText)),
      actions: [{ label: t('Fatto'), value: true, cls: 'primary' }],
    });
  };

  const showCondition = async (id) => {
    const c = conditionInfo(id, values(), sysId);
    if (!c) return;
    const r = await modal({ title: c.name, body: h('p', { class: c.effect ? null : 'muted' }, c.effect || t('Nessun effetto scritto')),
      actions: [{ label: t('Chiudi'), value: null }, { label: t('Togli'), value: 'off', cls: 'primary' }] });
    if (r === 'off') toggleCond(id, false);
  };

  const startConcentration = async () => {
    // incantesimi del personaggio che richiedono concentrazione (senza doppioni), per livello
    const seen = new Set();
    const list = spells()
      .filter((s) => needsConcentration(s.durata) && String(s.nome || '').trim())
      .filter((s) => { const k = String(s.nome).trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => (Number(a.liv) || 0) - (Number(b.liv) || 0) || String(a.nome).localeCompare(String(b.nome)));
    let chosen = null;
    const input = h('input', { class: 'input', type: 'text', placeholder: list.length ? t('Un altro incantesimo…') : t('es. Benedizione'), 'aria-label': t('Nome dell\'incantesimo') });
    const level = (s) => { const n = Number(s.liv) || 0; return n ? t('{n}° livello', { n }) : t('Trucchetto'); };
    const duration = (s) => String(s.durata).replace(/^\s*(concentrazione|concentration)\s*,?\s*/i, '');
    // toccare un incantesimo lo sceglie subito
    const pickRow = (s) => h('button', { type: 'button', class: 'conc-opt', onclick: (e) => { chosen = String(s.nome).trim(); e.currentTarget.closest('form').requestSubmit(); } },
      h('span', { class: 'conc-opt-ico' }, icon('target')),
      h('span', { class: 'conc-opt-txt' }, h('strong', {}, s.nome), h('small', {}, [level(s), duration(s)].filter(Boolean).join(' · '))));
    const open = modal({
      title: t('Concentrazione'),
      body: h('div', { class: 'stack gap' },
        list.length ? [h('p', { class: 'muted small' }, t('Su quale incantesimo ti concentri?')), h('div', { class: 'conc-opts' }, list.map(pickRow))]
          : h('p', { class: 'muted small' }, t('Nessun incantesimo a concentrazione nella scheda: scrivi il nome.')),
        h('label', { class: 'stack' }, list.length ? h('span', { class: 'lbl' }, t('Oppure scrivi il nome')) : null, input)),
      actions: [{ label: t('Annulla'), value: null }, { label: t('Inizia'), value: () => chosen || input.value.trim() || null, cls: 'primary' }],
    });
    if (list.length) input.blur(); // con l'elenco non serve la tastiera subito (telefono)
    const r = await open;
    if (r) set('_concentrazione', r);
  };

  // effetti a tempo
  const saveEffects = (list) => set('_effetti', list.length ? list : undefined);
  const editEff = async (e) => {
    const r = await editEffect(e);
    if (!r) return;
    const list = effectList(values());
    if (r === 'remove') saveEffects(list.filter((x) => x.id !== e.id));
    else saveEffects(e ? list.map((x) => (x.id === e.id ? r : x)) : [...list, r]);
  };
  const endTurn = () => {
    const { left, ended } = passRounds(effectList(values()), 1);
    saveEffects(left);
    toast(ended.length ? t('Finito: {nomi}', { nomi: ended.join(', ') }) : t('Fine turno: un round in meno'), ended.length ? 'ok' : undefined);
  };

  const update = () => {
    const v = values();
    const effs = effects() ? effectList(v) : [];
    const conc = String(v._concentrazione || '').trim();
    const on = condList(v, sysId);
    const n = exhaustion(v);
    const chips = [
      conc ? h('span', { class: 'st-chip st-conc' },
        icon('target'), h('span', {}, t('Concentrazione')), h('b', {}, conc),
        h('button', { type: 'button', class: 'st-x', title: t('Termina la concentrazione'), 'aria-label': t('Termina la concentrazione'),
          onclick: () => { set('_concentrazione', undefined); toast(t('Concentrazione terminata')); } }, icon('x'))) : null,
      ...on.map((id) => {
        const c = conditionInfo(id, v, sysId);
        return h('button', { type: 'button', class: 'st-chip st-cond', title: c.effect || '', onclick: () => showCondition(id) }, c.name);
      }),
      n ? h('button', { type: 'button', class: `st-chip st-cond st-exh${n >= MAX_EXHAUSTION ? ' st-dead' : ''}`, title: exhaustionRows(n, exhaustionMode).join(' · '), onclick: openConditions },
        t('Indebolimento {n}', { n })) : null,
      ...effs.map((e) => effectChip(e, () => editEff(e))),
    ].filter(Boolean);
    // prima tutto ciò che è attivo (concentrazione per prima), poi i pulsanti per aggiungere
    const buttons = [
      h('button', { type: 'button', class: 'btn ghost small st-add', onclick: openConditions }, icon('plus'), h('span', {}, t('Condizione'))),
      conc ? null : h('button', { type: 'button', class: 'btn ghost small st-add', onclick: startConcentration }, icon('target'), h('span', {}, t('Concentrazione'))),
      effects() ? h('button', { type: 'button', class: 'btn ghost small st-add', onclick: () => editEff(null) }, icon('hourglass'), h('span', {}, t('Effetto'))) : null,
      effs.length ? h('button', { type: 'button', class: 'btn small st-turn', title: t('Toglie un round a tutti gli effetti'), onclick: endTurn }, icon('next'), h('span', {}, t('Fine turno'))) : null,
    ].filter(Boolean);
    if (!split) { el.replaceChildren(...chips, ...buttons); return; }
    const x = active.scrollLeft;
    active.replaceChildren(...chips);
    active.hidden = !chips.length;
    active.scrollLeft = x; // aggiornando non si torna all'inizio della riga
    actions.replaceChildren(...buttons);
    if (!el.firstChild) el.append(active, actions);
  };
  update();
  return { el, update };
}

// ---- tiro per mantenere la concentrazione --------------------------------------
let alertEl = null;
/**
 * Avviso (non bloccante) dopo aver subito danni mentre ci si concentra.
 * `save` = bonus al tiro salvezza su Costituzione (o null), `onFail` termina la concentrazione.
 */
export function concentrationCheck({ spell, damage, save, onFail, dcMax }) {
  alertEl?.remove();
  const dc = concentrationDC(damage, dcMax);
  const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); if (alertEl === el) alertEl = null; };
  const el = h('div', { class: 'conc-alert', role: 'alertdialog', 'aria-label': t('Concentrazione') },
    h('div', { class: 'conc-ico' }, icon('target')),
    h('div', { class: 'conc-txt' },
      h('strong', {}, t('Concentrazione su {nome}', { nome: spell })),
      h('span', {}, t('Hai subito {n} danni: tiro salvezza su Costituzione, CD {cd}', { n: damage, cd: dc }) + (Number.isFinite(save) ? ` (${signed(save)})` : ''))),
    h('div', { class: 'conc-btns' },
      h('button', { type: 'button', class: 'btn small', onclick: () => { close(); onFail(); } }, t('Fallito')),
      h('button', { type: 'button', class: 'btn small primary', onclick: close }, t('Riuscito'))));
  alertEl = el;
  uiDoc().body.append(el); // anche nella finestra mobile della scheda
  return el;
}
/** Toglie l'avviso (es. cambiando pagina). */
export function closeConcentrationCheck() { alertEl?.remove(); alertEl = null; }
