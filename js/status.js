// Stato del personaggio durante la partita: condizioni, indebolimento e concentrazione.
// Si salvano nei valori del personaggio: _condizioni (elenco di id), _condizioni_info (copia delle
// personalizzate attive), _indebolimento (0–6), _concentrazione (nome dell'incantesimo),
// _effetti (effetti, solo se attivati nelle impostazioni: vedi effects.js).
import { h, icon, btn, modal, toast, uiDoc } from './ui.js';
import { libraryFrame, libraryRow, normText } from './library.js';
import { t } from './i18n.js';
import { CONDITIONS, allConditions, conditionInfo, editCondition, openConditionList } from './conditions.js';
import { effectList, editEffect, effectChip, passRounds } from './effects.js';
import { durationOf } from './engine.js';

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
 * `effects()` = true se gli effetti sono attivi per questo personaggio.
 * Restituisce { el, update }.
 */
// `split`: due righe, sopra ciò che è attivo (scorre di lato), sotto i pulsanti fissi (scheda normale);
// senza, tutto su una riga che scorre (finestra mobile).
// Ogni scheda sceglie cosa mostrare: `useConc` (concentrazione) e `useExh` (indebolimento) per D&D;
// `health()` = stato di salute da mostrare ({ label, note } o null) e `injuries()` = ferite
// ([{ name, effect }]) per Cyberpunk RED.
export function statusBar({ values, set, spells = () => [], effects = () => false, exhaustionMode, sysId, system = null, split = false,
  useConc = true, useExh = true, health = null, injuries = null, formKey = null, onForm = null }) {
  const el = h('div', { class: `status-bar${split ? ' st-split' : ''}` });
  // la riga che scorre di lato: con la rotellina del mouse si scorre anche in verticale
  const active = split ? h('div', { class: 'st-active' }) : el;
  const actions = split ? h('div', { class: 'st-actions' }) : null;
  active.addEventListener('wheel', (e) => {
    if (active.scrollWidth <= active.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    active.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  // sfumatura sui bordi quando gli elementi attivi non ci stanno tutti (come per le tab)
  const fade = () => {
    const max = active.scrollWidth - active.clientWidth;
    active.classList.toggle('fade-l', active.scrollLeft > 2);
    active.classList.toggle('fade-r', active.scrollLeft < max - 2);
  };
  active.addEventListener('scroll', fade, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(fade).observe(active);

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

  // finestra con tutte le condizioni: si accendono e spengono subito (sopra le attive, poi le altre);
  // sotto, l'indebolimento come una scala da 0 a 6
  const openConditions = async () => {
    let q = '';
    const frame = libraryFrame({
      title: useExh ? t('Condizioni e indebolimento') : t('Condizioni'), subtitle: t('Tocca una condizione per attivarla o toglierla.'),
      placeholder: t('Cerca condizione…'), onQuery: (x) => { q = x; draw(); },
    });
    // indebolimento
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
    const exhBlock = useExh ? h('div', { class: 'lib-exh' },
      h('div', { class: 'lib-group' }, h('span', {}, t('Indebolimento')), exhaustionMode === '2024' ? null : h('em', {}, t('ogni livello si somma ai precedenti'))),
      h('div', { class: 'exh-track' }, steps), exhText) : null;
    const draw = () => {
      const v = values();
      const on = condList(v, sysId);
      const list = allConditions(sysId);
      const orphans = on.filter((id) => !list.some((c) => c.id === id)).map((id) => conditionInfo(id, v, sysId)).filter(Boolean);
      const all = [...list, ...orphans].filter((c) => !q || normText(c.name).includes(q) || normText(c.effect).includes(q));
      const row = (c) => {
        const active = on.includes(c.id);
        return libraryRow({
          badge: icon(active ? 'check' : c.custom ? 'edit' : 'list'), badgeCls: active ? 'on' : c.custom ? 'mine' : '',
          name: c.name, q, sub: c.effect || t('Nessun effetto scritto'), clamp: true,
          onClick: () => { toggleCond(c.id, !active); draw(); },
          end: h('span', { class: `lib-switch${active ? ' on' : ''}`, 'aria-hidden': 'true' }),
        });
      };
      const act = all.filter((c) => on.includes(c.id));
      const rest = all.filter((c) => !on.includes(c.id));
      const group = (label, n) => h('div', { class: 'lib-group' }, h('span', {}, label), h('small', {}, String(n)));
      const rows = [];
      if (act.length) rows.push(group(t('Attive'), act.length), ...act.map(row));
      if (rest.length) rows.push(group(act.length ? t('Le altre') : t('Condizioni'), rest.length), ...rest.map(row));
      if (!all.length) rows.push(h('div', { class: 'lib-empty' }, h('p', {}, q ? t('Niente trovato per «{q}».', { q: frame.input.value.trim() }) : t('Nessuna condizione: creane una con "Nuova condizione".'))));
      frame.setCount(on.length ? t('{n} attive', { n: on.length }) : '');
      // indebolimento
      const n = exhaustion(v);
      steps.forEach((s, i) => { s.classList.toggle('on', i > 0 && i <= n); s.setAttribute('aria-pressed', String(i === n)); });
      exhText.replaceChildren(...(n
        ? exhaustionRows(n, exhaustionMode).map((e, i, rws) => h('div', { class: `exh-row${i + 1 === rws.length ? ' cur' : ''}` }, h('span', { class: 'exh-badge' }, String(exhaustionMode === '2024' ? n : i + 1)), h('span', {}, e)))
        : [h('p', { class: 'cond-none' }, t('Nessun indebolimento'))]));
      frame.list.replaceChildren(...rows, ...(exhBlock && !q ? [exhBlock] : []));
    };
    frame.foot.append(
      btn(t('Nuova condizione'), async () => { const c = await editCondition(null, sysId); if (c && c !== 'deleted') { toggleCond(c.id, true); draw(); } }, { iconName: 'plus', cls: 'small primary' }),
      btn(t('Elenco condizioni'), async () => { await openConditionList(sysId); draw(); }, { iconName: 'list', cls: 'small ghost' }));
    draw();
    const open = modal({ cls: 'lib-modal', wide: true, outside: true, body: frame.body, actions: [{ label: 'ok', value: true, cls: 'primary sys-hidden' }] });
    frame.input.blur(); // la tastiera si apre solo se tocchi la ricerca
    await open;
  };

  // elenco delle ferite (es. ferite critiche di Cyberpunk RED), da rileggere al volo
  const showInjuries = (list) => modal({
    title: t('Ferite critiche'), outside: true,
    body: h('div', { class: 'cond-effects' }, list.map((x) => h('div', { class: 'cond-eff' }, h('strong', {}, x.name), x.effect ? h('span', {}, x.effect) : null))),
    actions: [{ label: t('Chiudi'), value: true, cls: 'primary' }],
  });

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
    const duration = (s) => String(s.durata).replace(/^\s*(concentrazione|concentration)\s*,?\s*/i, '');
    let q = '';
    let chosen = null;
    let first = null; // ciò che sceglie Invio
    const frame = libraryFrame({
      title: t('Concentrazione'), subtitle: t('Su quale incantesimo ti concentri?'),
      placeholder: list.length ? t('Cerca o scrivi un incantesimo…') : t('Scrivi il nome dell\'incantesimo…'),
      onQuery: (x) => { q = x; draw(); },
      onEnter: () => { if (first) choose(first); },
    });
    const choose = (name) => { chosen = name; frame.body.closest('form')?.requestSubmit(); };
    const draw = () => {
      const typed = frame.input.value.trim();
      const shown = list.filter((s) => !q || normText(s.nome).includes(q));
      const exact = shown.some((s) => normText(s.nome) === q);
      frame.setCount(list.length ? (shown.length === list.length ? t('{n} a concentrazione', { n: list.length }) : t('{n} di {tot}', { n: shown.length, tot: list.length })) : '');
      const rows = [];
      // un nome scritto che non è nella scheda: si può usare lo stesso
      if (typed && !exact) rows.push(libraryRow({ badge: icon('plus'), badgeCls: 'mine', name: typed, sub: t('Concentrati su questo nome'), onClick: () => choose(typed), end: h('span', {}) }));
      shown.forEach((s) => rows.push(libraryRow({
        badge: Number(s.liv) ? String(Number(s.liv)) : 'T', badgeCls: Number(s.liv) ? '' : 'cantrip',
        name: String(s.nome).trim(), q, sub: duration(s) || null,
        onClick: () => choose(String(s.nome).trim()), end: h('span', { class: 'lib-go' }, icon('target')),
      })));
      if (!rows.length) {
        rows.push(h('div', { class: 'lib-empty' }, h('span', { class: 'lib-empty-ico' }, icon('target')),
          h('p', {}, list.length ? t('Niente trovato per «{q}».', { q: typed }) : t('Nessun incantesimo a concentrazione nella scheda: scrivi il nome qui sopra.'))));
      }
      first = typed && !exact ? typed : shown[0] ? String(shown[0].nome).trim() : null;
      frame.list.replaceChildren(...rows);
    };
    draw();
    const open = modal({ cls: 'lib-modal lib-narrow', wide: true, outside: true, body: frame.body, actions: [{ label: 'ok', value: () => chosen, cls: 'primary sys-hidden' }] });
    if (list.length) frame.input.blur(); // con l'elenco non serve la tastiera subito (telefono)
    const r = await open;
    if (r) set('_concentrazione', r);
  };


  // effetti a tempo
  const saveEffects = (list) => set('_effetti', list.length ? list : undefined);
  const editEff = async (e) => {
    const r = await editEffect(e, system);
    if (!r) return;
    const list = effectList(values());
    if (r === 'remove') saveEffects(list.filter((x) => x.id !== e.id));
    else saveEffects(e ? list.map((x) => (x.id === e.id ? r : x)) : [...list, r]);
  };
  // da una statistica cambiata: si apre l'effetto, o si sceglie quale se sono più d'uno
  const openEffect = async (ids) => {
    const list = effectList(values()).filter((e) => ids.includes(e.id));
    if (!list.length) return;
    let e = list[0];
    if (list.length > 1) {
      e = await modal({
        title: t('Quale effetto?'),
        body: h('p', { class: 'muted small' }, t('Questa statistica è cambiata da più effetti.')),
        actions: [{ label: t('Annulla'), value: null }, ...list.map((x) => ({ label: x.name, value: x }))],
      });
      if (!e) return;
    }
    await editEff(e);
  };
  const endTurn = () => {
    const { left, ended } = passRounds(effectList(values()), 1);
    saveEffects(left);
    toast(ended.length ? t('Finito: {nomi}', { nomi: ended.join(', ') }) : t('Fine turno: un round in meno'), ended.length ? 'ok' : undefined);
  };

  const update = () => {
    const v = values();
    const effs = effects() ? effectList(v) : [];
    const conc = useConc ? String(v._concentrazione || '').trim() : '';
    const on = condList(v, sysId);
    const n = useExh ? exhaustion(v) : 0;
    const hp = health?.(); // es. "Gravemente ferito" (Cyberpunk RED)
    const inj = injuries?.() || [];
    // forma selvatica assunta (segnata nella sua mini-scheda): foto e nome; un tocco porta alla mini-scheda
    const forms = formKey && Array.isArray(v[formKey]) ? v[formKey] : [];
    const form = forms.find((x) => x && x.attiva);
    const chips = [
      form ? h('button', { type: 'button', class: 'st-chip st-form', title: t('Apri la forma'), onclick: () => onForm?.() },
        form.foto ? h('img', { class: 'st-form-pic', src: form.foto, alt: '' })
          : h('span', { class: 'st-form-pic st-form-ph', 'aria-hidden': 'true' }, String(form.nome || '').trim().charAt(0).toUpperCase() || icon('paw')),
        h('span', {}, String(form.nome || '').trim() || t('Senza nome'))) : null,
      hp ? h('span', { class: `st-chip st-health${hp.level ? ` st-${hp.level}` : ''}`, title: hp.note || '' }, icon('alert'), h('span', {}, hp.label)) : null,
      inj.length ? h('button', { type: 'button', class: 'st-chip st-inj', onclick: () => showInjuries(inj) }, h('span', {}, t('Ferite critiche')), h('b', {}, String(inj.length))) : null,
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
      ...effs.map((e) => effectChip(e, () => editEff(e), system)),
    ].filter(Boolean);
    // prima tutto ciò che è attivo (concentrazione per prima), poi i pulsanti per aggiungere
    const buttons = [
      h('button', { type: 'button', class: 'btn ghost small st-add', onclick: openConditions }, icon('plus'), h('span', {}, t('Condizione'))),
      conc || !useConc ? null : h('button', { type: 'button', class: 'btn ghost small st-add', onclick: startConcentration }, icon('target'), h('span', {}, t('Concentrazione'))),
      effects() ? h('button', { type: 'button', class: 'btn ghost small st-add', onclick: () => editEff(null) }, icon('wand'), h('span', {}, t('Effetto'))) : null,
      effs.some((e) => durationOf(e) === 'round') ? h('button', { type: 'button', class: 'btn small st-turn', title: t('Toglie un round a tutti gli effetti'), onclick: endTurn }, icon('next'), h('span', {}, t('Fine turno'))) : null,
    ].filter(Boolean);
    if (!split) { el.replaceChildren(...chips, ...buttons); fade(); return; }
    const x = active.scrollLeft;
    active.replaceChildren(...chips);
    active.hidden = !chips.length;
    active.scrollLeft = x; // aggiornando non si torna all'inizio della riga
    fade();
    actions.replaceChildren(...buttons);
    if (!el.firstChild) el.append(active, actions);
  };
  update();
  return { el, update, openEffect };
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
