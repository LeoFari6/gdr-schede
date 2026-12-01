// Effetti a tempo (facoltativi, si attivano dalle impostazioni della scheda): incantesimi,
// ire, benedizioni… con una durata in round. Si salvano nei valori del personaggio come
// _effetti = [{ id, name, rounds }]: "Fine turno" toglie un round a tutti, a zero l'effetto finisce.
// Le durate si scrivono solo in round (1 minuto = 10 round si calcola al tavolo), al massimo 600 (un'ora).
import { h, icon, modal } from './ui.js';
import { t } from './i18n.js';

export const MAX_ROUNDS = 600; // un'ora: il riposo breve li termina comunque

/** Effetti validi del personaggio. */
export const effectList = (values) => (Array.isArray(values?._effetti)
  ? values._effetti.filter((e) => e && String(e.name || '').trim() && Number(e.rounds) > 0)
  : []);

/** Durata leggibile: "7 round". */
export const fmtRounds = (n) => t('{n} round', { n: Math.max(0, Math.round(Number(n) || 0)) });

/** Passano `n` round: { left (effetti rimasti), ended (nomi finiti) }. */
export function passRounds(list, n = 1) {
  const left = [], ended = [];
  for (const e of list) {
    const r = Number(e.rounds) - n;
    if (r > 0) left.push({ ...e, rounds: r }); else ended.push(e.name);
  }
  return { left, ended };
}

/**
 * Finestra per creare o modificare un effetto (durata in round: le conversioni si fanno al tavolo).
 * Restituisce l'effetto, 'remove' se lo togli, null se annulli.
 */
export async function editEffect(orig) {
  const name = h('input', { class: 'input', type: 'text', value: orig?.name || '', placeholder: t('es. Benedizione, Ira'), 'aria-label': t('Nome dell\'effetto') });
  const amount = h('input', { class: 'input eff-amount', type: 'number', inputmode: 'numeric', min: 1, max: MAX_ROUNDS, value: orig ? Number(orig.rounds) : 10, 'aria-label': t('Round') });
  const read = () => {
    const n = name.value.trim();
    const r = Math.min(MAX_ROUNDS, Math.round(Number(amount.value) || 0));
    if (!n || r <= 0) return null;
    return { id: orig?.id || `ef_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: n, rounds: r };
  };
  return modal({
    title: orig ? t('Effetto a tempo') : t('Nuovo effetto a tempo'),
    body: h('div', { class: 'stack gap' },
      h('label', { class: 'stack' }, h('span', { class: 'lbl' }, t('Nome')), name),
      h('label', { class: 'stack' }, h('span', { class: 'lbl' }, orig ? t('Round rimasti') : t('Durata in round')), h('div', { class: 'eff-dur' }, amount)),
      h('p', { class: 'muted small' }, t('"Fine turno" toglie un round a tutti gli effetti (1 minuto = 10 round). Il riposo breve fa passare un\'ora, il riposo lungo li termina tutti.'))),
    actions: [
      { label: t('Annulla'), value: null },
      orig ? { label: t('Togli'), value: 'remove', cls: 'danger' } : null,
      { label: t('Salva'), value: read, cls: 'primary' },
    ].filter(Boolean),
  });
}

/** Etichetta di un effetto nella barra di stato. */
export const effectChip = (e, onClick) => h('button', { type: 'button', class: 'st-chip st-eff', title: t('Tocca per modificare'), onclick: onClick },
  icon('hourglass'), h('span', {}, e.name), h('b', {}, fmtRounds(e.rounds)));
