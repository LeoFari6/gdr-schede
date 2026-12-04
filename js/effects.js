// Effetti (facoltativi, si attivano dalle impostazioni della scheda): incantesimi, ire,
// ispirazioni ricevute da un compagno, benedizioni, oggetti indossati…
// Ognuno ha una durata (round, fino a un riposo o finché non lo togli), un testo con cosa fa
// e, se serve, di quanto cambia alcune statistiche (+2 alla CA…): la scheda le mostra già
// cambiate, con un segno che dice da quale effetto. Si salvano in _effetti (vedi engine.js).
// Le durate in round si scrivono solo in round (1 minuto = 10 round si calcola al tavolo), al massimo 600.
import { h, icon, modal } from './ui.js';
import { libraryHead } from './library.js';
import { t } from './i18n.js';
import { activeEffects, durationOf, effectMods, MODDABLE, MAX_MOD } from './engine.js';

export const MAX_ROUNDS = 600; // un'ora: il riposo breve li termina comunque

/** Effetti validi del personaggio. */
export const effectList = activeEffects;

/** Durata leggibile: "7 round". */
export const fmtRounds = (n) => t('{n} round', { n: Math.max(0, Math.round(Number(n) || 0)) });

const DUR_LABEL = { round: 'Round', breve: 'Fino al riposo breve', lungo: 'Fino al riposo lungo', sempre: 'Finché non lo tolgo' };
const DUR_SHORT = { breve: 'fino al riposo breve', lungo: 'fino al riposo lungo', sempre: 'attivo' };

/** Durata in breve, per l'etichetta: "7 round", "riposo lungo", "attivo". */
export const fmtDuration = (e) => (durationOf(e) === 'round' ? fmtRounds(e.rounds) : t(DUR_SHORT[durationOf(e)]));

/** Passano `n` round: { left (effetti rimasti), ended (nomi finiti) }. Gli effetti senza round restano. */
export function passRounds(list, n = 1) {
  const left = [], ended = [];
  for (const e of list) {
    if (durationOf(e) !== 'round') { left.push(e); continue; }
    const r = Number(e.rounds) - n;
    if (r > 0) left.push({ ...e, rounds: r }); else ended.push(e.name);
  }
  return { left, ended };
}

/** Effetti che restano dopo un riposo: il breve fa passare un'ora, il lungo lascia solo quelli "finché non lo tolgo". */
export function afterRest(list, kind) {
  if (kind === 'lungo') return list.filter((e) => durationOf(e) === 'sempre');
  return passRounds(list.filter((e) => durationOf(e) !== 'breve'), MAX_ROUNDS).left;
}

// la casella del testo cresce con quello che si scrive
const autoGrow = (ta) => { const fit = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; }; ta.addEventListener('input', fit); requestAnimationFrame(fit); return ta; };
const signed = (n) => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);
const cleanLabel = (s) => String(t(s || '')).replace(/\{[^{}]*\}/g, '').replace(/\s*·\s*$/, '').trim();

/** Statistiche che un effetto può cambiare, per sezione: [{ label, fields: [{ key, label }] }]. */
// La scheda dice quali (system.effects: sezioni, campi in più, campi da saltare): solo quelle che
// un effetto cambia davvero al tavolo (caratteristiche, CA, tiri salvezza, abilità…), niente livello o monete.
export function moddableGroups(system) {
  const cfg = system?.effects;
  if (!cfg) return [];
  const skip = new Set(cfg.skip || []);
  const all = new Map((system.sections || []).flatMap((s) => s.fields || []).filter((f) => f.key).map((f) => [f.key, f]));
  return (system.sections || []).filter((s) => (cfg.sections || []).includes(s.id)).map((s) => ({
    label: cleanLabel(cfg.labels?.[s.id] || s.title || s.id),
    fields: [
      ...(s.fields || []).filter((f) => f.key && MODDABLE.has(f.type) && !f.hidden && !skip.has(f.key)).map((f) => ({ key: f.key, label: cleanLabel(f.label) || f.key })),
      ...(cfg.extra || []).filter(([sid, key]) => sid === s.id && MODDABLE.has(all.get(key)?.type)).map(([, key, label]) => ({ key, label: cleanLabel(label) })),
    ],
  })).filter((g) => g.fields.length);
}

/** Nome leggibile di una statistica ("Classe armatura"), o la chiave se non c'è più. */
export function statLabel(system, key) {
  for (const g of moddableGroups(system)) {
    const f = g.fields.find((x) => x.key === key);
    if (f) return f.label;
  }
  return key;
}

/** Riassunto delle modifiche: "CA +2 · Forza −1". */
export const modsSummary = (e, system) => effectMods(e).map((m) => `${statLabel(system, m.key)} ${signed(m.val)}`).join(' · ');

/**
 * Finestra per creare o modificare un effetto. `system` serve per scegliere le statistiche.
 * Restituisce l'effetto, 'remove' se lo togli, null se annulli.
 */
export async function editEffect(orig, system = null) {
  let result = null;
  let dur = orig ? durationOf(orig) : 'round';
  const name = h('input', { class: 'eff-name', type: 'text', value: orig?.name || '', placeholder: t('es. Ispirazione bardica, Ira, Benedizione'), 'aria-label': t('Nome dell\'effetto'), maxlength: 60 });
  const amount = h('input', { class: 'eff-amount', type: 'number', inputmode: 'numeric', min: 1, max: MAX_ROUNDS, value: orig && durationOf(orig) === 'round' ? Number(orig.rounds) : 10, 'aria-label': t('Round') });
  const step = (d) => { amount.value = String(Math.max(1, Math.min(MAX_ROUNDS, (Number(amount.value) || 0) + d))); };
  const testo = autoGrow(h('textarea', { class: 'input eff-text', rows: 2, value: orig?.testo || '', placeholder: t('es. Un dado d6 da aggiungere a una prova, un attacco o un tiro salvezza entro 10 minuti') }));
  const stepBtn = (label, d, aria) => h('button', { type: 'button', class: 'eff-step', 'aria-label': aria, onclick: () => step(d) }, label);

  // durata: quattro scelte; con "Round" compare il contatore
  const roundsBox = h('div', { class: 'eff-field' }, h('span', { class: 'lbl' }, orig && durationOf(orig) === 'round' ? t('Round rimasti') : t('Durata in round')),
    h('div', { class: 'eff-stepper' }, stepBtn('−', -1, t('Un round in meno')), amount, stepBtn('+', 1, t('Un round in più'))),
    h('p', { class: 'eff-hint' }, icon('hourglass'), h('span', {}, t('1 minuto = 10 round. "Fine turno" toglie un round; il riposo breve fa passare un\'ora.'))));
  const durBtns = Object.keys(DUR_LABEL).map((k) => h('button', { type: 'button', class: 'eff-dur', dataset: { d: k }, onclick: () => { dur = k; drawDur(); } }, t(DUR_LABEL[k])));
  const drawDur = () => {
    durBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.d === dur)));
    roundsBox.hidden = dur !== 'round';
  };
  drawDur();

  // modifiche alle statistiche: [statistica] [− valore +] [✕]
  const groups = moddableGroups(system);
  const mods = effectMods(orig).map((m) => ({ ...m }));
  const modsBox = h('div', { class: 'eff-mods' });
  const statSelect = (m) => {
    const sel = h('select', { class: 'input eff-stat', 'aria-label': t('Statistica'), onchange: () => { m.key = sel.value; } },
      h('option', { value: '' }, t('Scegli la statistica…')),
      groups.map((g) => h('optgroup', { label: g.label }, g.fields.map((f) => h('option', { value: f.key }, f.label)))));
    if (m.key && !groups.some((g) => g.fields.some((f) => f.key === m.key))) sel.append(h('option', { value: m.key }, m.key));
    sel.value = m.key || '';
    return sel;
  };
  const drawMods = () => modsBox.replaceChildren(
    ...mods.map((m, i) => {
      const val = h('input', { class: 'input eff-mod-val', type: 'number', inputmode: 'numeric', value: m.val, 'aria-label': t('Di quanto'),
        oninput: () => { m.val = Math.max(-MAX_MOD, Math.min(MAX_MOD, Math.round(Number(val.value) || 0))); } });
      const bump = (d) => { m.val = Math.max(-MAX_MOD, Math.min(MAX_MOD, (Number(m.val) || 0) + d)); val.value = String(m.val); };
      return h('div', { class: 'eff-mod' },
        statSelect(m),
        h('div', { class: 'eff-mod-step' },
          h('button', { type: 'button', class: 'eff-mini', 'aria-label': t('Uno in meno'), onclick: () => bump(-1) }, '−'),
          val,
          h('button', { type: 'button', class: 'eff-mini', 'aria-label': t('Uno in più'), onclick: () => bump(1) }, '+')),
        h('button', { type: 'button', class: 'btn ghost sq small danger', title: t('Togli la modifica'), 'aria-label': t('Togli la modifica'), onclick: () => { mods.splice(i, 1); drawMods(); } }, icon('x')));
    }),
    groups.length ? h('button', { type: 'button', class: 'btn ghost small eff-add-mod', onclick: () => { mods.push({ key: '', val: 1 }); drawMods(); modsBox.querySelector('.eff-mod:last-of-type select')?.focus(); } },
      icon('plus'), h('span', {}, t('Cambia una statistica'))) : null);
  drawMods();

  const read = () => {
    const n = name.value.trim();
    if (!n) return null;
    const r = Math.min(MAX_ROUNDS, Math.round(Number(amount.value) || 0));
    if (dur === 'round' && r <= 0) return null;
    const out = { id: orig?.id || `ef_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: n, durata: dur };
    if (dur === 'round') out.rounds = r;
    if (testo.value.trim()) out.testo = testo.value.trim();
    const ok = effectMods({ mods });
    if (ok.length) out.mods = ok;
    return out;
  };
  const finish = (e, value) => { result = value; e.currentTarget.closest('form').requestSubmit(); };
  const save = (e) => { const v = read(); if (!v) { (name.value.trim() ? amount : name).focus(); return; } finish(e, v); };
  const body = h('div', { class: 'lib eff' },
    libraryHead(orig ? t('Effetto') : t('Nuovo effetto'), t('Cosa fa, quanto dura e quali statistiche cambia.')),
    h('div', { class: 'eff-body' },
      h('label', { class: 'eff-field' }, h('span', { class: 'lbl' }, t('Nome')), name),
      h('div', { class: 'eff-field' }, h('span', { class: 'lbl' }, t('Quanto dura')), h('div', { class: 'eff-durs' }, durBtns)),
      roundsBox,
      h('label', { class: 'eff-field' }, h('span', { class: 'lbl' }, t('Cosa fa')), testo),
      groups.length ? h('div', { class: 'eff-field' }, h('span', { class: 'lbl' }, t('Cambia le statistiche')),
        h('p', { class: 'eff-hint' }, icon('wand'), h('span', {}, t('Solo numeri fissi (es. +2 alla Classe armatura): la scheda li somma e segna da quale effetto vengono. I dadi (es. +1d4) scrivili in "Cosa fa".'))),
        modsBox) : null),
    h('div', { class: 'lib-foot' },
      orig ? h('button', { type: 'button', class: 'btn small ghost danger', onclick: (e) => finish(e, 'remove') }, icon('trash'), h('span', {}, t('Togli'))) : null,
      h('span', { class: 'lib-sp' }),
      h('button', { type: 'button', class: 'btn small primary', onclick: save }, icon('check'), h('span', {}, t('Salva')))));
  // Invio dal nome o dalla durata: salva
  for (const el of [name, amount]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = read(); if (v) { result = v; el.closest('form').requestSubmit(); } } });
  await modal({ cls: 'lib-modal lib-narrow', wide: true, outside: true, body, actions: [{ label: 'ok', value: true, cls: 'primary sys-hidden' }] });
  return result;
}

/** Etichetta di un effetto nella barra di stato (il testo e le modifiche nel suggerimento). */
export const effectChip = (e, onClick, system = null) => {
  const tip = [e.testo, modsSummary(e, system)].filter(Boolean).join('\n');
  return h('button', { type: 'button', class: `st-chip st-eff${durationOf(e) === 'round' ? '' : ' st-eff-long'}`, title: tip || t('Tocca per modificare'), onclick: onClick },
    icon(durationOf(e) === 'round' ? 'hourglass' : 'wand'), h('span', {}, e.name), h('b', {}, fmtDuration(e)));
};
