// Stato del personaggio durante la partita: condizioni, indebolimento e concentrazione.
// Si salvano nei valori del personaggio: _condizioni (elenco di id), _condizioni_info (copia delle
// personalizzate attive), _indebolimento (0–6), _concentrazione (nome dell'incantesimo).
import { h, icon, modal, toast } from './ui.js';
import { t } from './i18n.js';
import { CONDITIONS, allConditions, conditionInfo, editCondition, openConditionList } from './conditions.js';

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

/** La durata di un incantesimo richiede concentrazione? (es. "Concentrazione, fino a 1 minuto") */
export const needsConcentration = (duration) => /concentra/i.test(String(duration || ''));

/** CD del tiro salvezza per mantenere la concentrazione dopo `damage` danni. */
export const concentrationDC = (damage) => Math.max(10, Math.floor((Number(damage) || 0) / 2));

const condList = (values) => (Array.isArray(values._condizioni) ? values._condizioni.filter((id) => conditionInfo(id, values)) : []);
const exhaustion = (values) => Math.max(0, Math.min(MAX_EXHAUSTION, Math.floor(Number(values._indebolimento) || 0)));

/**
 * Barra in cima alla scheda. `values()` = valori attuali, `set(key, v)` salva.
 * `spells()` = incantesimi del personaggio [{ nome, durata }] per i suggerimenti.
 * Restituisce { el, update }.
 */
export function statusBar({ values, set, spells = () => [] }) {
  const el = h('div', { class: 'status-bar' });

  const toggleCond = (id, on) => {
    const v = values();
    const cur = condList(v);
    const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    set('_condizioni', next.length ? next : undefined);
    // copia delle personalizzate attive: restano anche se le togli dall'elenco (o esporti il personaggio)
    const info = {};
    for (const x of next) { const c = conditionInfo(x, v); if (c?.custom) info[x] = { name: c.name, effect: c.effect }; }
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
      const list = allConditions();
      const orphans = condList(v).filter((id) => !list.some((c) => c.id === id)).map((id) => conditionInfo(id, v));
      chips = [...list, ...orphans].map((c) => {
        const b = h('button', { type: 'button', class: `cond-chip${c.custom ? ' cond-custom' : ''}`, title: c.effect || '', onclick: () => { toggleCond(c.id, !condList(values()).includes(c.id)); draw(); } },
          h('span', { class: 'cond-dot' }, icon('check')), h('span', {}, c.name));
        return { id: c.id, b };
      });
      chipsBox.replaceChildren(...chips.map((c) => c.b),
        h('button', { type: 'button', class: 'cond-chip cond-new', onclick: async () => {
          const c = await editCondition(null);
          if (c && c !== 'deleted') { toggleCond(c.id, true); buildChips(); draw(); }
        } }, icon('plus'), h('span', {}, t('Nuova'))));
    };
    buildChips();
    const manage = h('button', { type: 'button', class: 'btn ghost small cond-manage', onclick: async () => { await openConditionList(); buildChips(); draw(); } }, icon('edit'), h('span', {}, t('Elenco condizioni')));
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
      const on = condList(values());
      chips.forEach(({ id, b }) => b.setAttribute('aria-pressed', String(on.includes(id))));
      effects.replaceChildren(...(on.length
        ? on.map((id) => conditionInfo(id, values())).filter(Boolean).map((c) => h('div', { class: 'cond-eff' }, h('strong', {}, c.name), c.effect ? h('span', {}, c.effect) : null))
        : [h('p', { class: 'cond-none' }, t('Nessuna condizione attiva: tocca quelle che ti riguardano.'))]));
      const n = exhaustion(values());
      steps.forEach((s, i) => { s.classList.toggle('on', i > 0 && i <= n); s.setAttribute('aria-pressed', String(i === n)); });
      exhText.replaceChildren(...(n
        ? EXHAUSTION.slice(1, n + 1).map((e, i) => h('div', { class: `exh-row${i + 1 === n ? ' cur' : ''}` }, h('span', { class: 'exh-badge' }, String(i + 1)), h('span', {}, t(e))))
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
          h('h3', { class: 'cond-h' }, t('Indebolimento'), h('small', {}, t('ogni livello si somma ai precedenti'))),
          h('div', { class: 'exh-track' }, steps),
          exhText)),
      actions: [{ label: t('Fatto'), value: true, cls: 'primary' }],
    });
  };

  const showCondition = async (id) => {
    const c = conditionInfo(id, values());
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

  const update = () => {
    const v = values();
    const conc = String(v._concentrazione || '').trim();
    const on = condList(v);
    const n = exhaustion(v);
    el.replaceChildren(...[
      conc ? h('span', { class: 'st-chip st-conc' },
        icon('target'), h('span', {}, t('Concentrazione')), h('b', {}, conc),
        h('button', { type: 'button', class: 'st-x', title: t('Termina la concentrazione'), 'aria-label': t('Termina la concentrazione'),
          onclick: () => { set('_concentrazione', undefined); toast(t('Concentrazione terminata')); } }, icon('x'))) : null,
      ...on.map((id) => {
        const c = conditionInfo(id, v);
        return h('button', { type: 'button', class: 'st-chip st-cond', title: c.effect || '', onclick: () => showCondition(id) }, c.name);
      }),
      n ? h('button', { type: 'button', class: `st-chip st-cond st-exh${n >= MAX_EXHAUSTION ? ' st-dead' : ''}`, title: EXHAUSTION.slice(1, n + 1).map((e) => t(e)).join(' · '), onclick: openConditions },
        t('Indebolimento {n}', { n })) : null,
      h('button', { type: 'button', class: 'btn ghost small st-add', onclick: openConditions }, icon('plus'), h('span', {}, t('Condizione'))),
      conc ? null : h('button', { type: 'button', class: 'btn ghost small st-add', onclick: startConcentration }, icon('target'), h('span', {}, t('Concentrazione'))),
    ].filter(Boolean));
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
export function concentrationCheck({ spell, damage, save, onFail }) {
  alertEl?.remove();
  const dc = concentrationDC(damage);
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
  document.body.append(el);
  return el;
}
/** Toglie l'avviso (es. cambiando pagina). */
export function closeConcentrationCheck() { alertEl?.remove(); alertEl = null; }
