// Motore della scheda: dato un modello (system) e i valori di un personaggio,
// calcola i valori derivati e risolve i riferimenti @campo.
import { compile, evaluate, toNum, isTruthy, FormulaError, syntaxError } from './formula.js';
import { t } from './i18n.js';

export const KEY_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export const FIELD_TYPES = {
  text: { label: 'Testo' },
  textarea: { label: 'Testo lungo' },
  richtext: { label: 'Testo formattato (grassetto, elenchi)' },
  number: { label: 'Numero' },
  stat: { label: 'Caratteristica (valore + modificatore)' },
  computed: { label: 'Calcolato (formula)' },
  skill: { label: 'Abilità / competenza' },
  resource: { label: 'Risorsa (attuale / massimo)' },
  dots: { label: 'Pallini / caselle' },
  checkbox: { label: 'Casella' },
  select: { label: 'Scelta da elenco' },
  list: { label: 'Lista (tabella)' },
  deathsaves: { label: 'Tiri contro morte (successi e fallimenti)' },
  hitdice: { label: 'Dadi vita (una riga per classe)' },
  features: { label: 'Privilegi (voci richiudibili con usi)' },
  resources: { label: 'Riepilogo delle risorse (slot e usi)' },
  counters: { label: 'Contatori liberi' },
  companions: { label: 'Compagni ed evocazioni' },
  audio: { label: 'File audio' },
  image: { label: 'Immagine' },
};

export const allFields = (system) => (system?.sections || []).flatMap((s) => s.fields || []);

export function defaultValue(f) {
  if (f.default !== undefined && f.default !== null && f.default !== '') {
    return typeof f.default === 'object' ? structuredClone(f.default) : f.default;
  }
  switch (f.type) {
    case 'number': case 'stat': case 'dots': case 'skill': return 0;
    case 'checkbox': return false;
    case 'list': case 'features': case 'audio': case 'counters': case 'companions': return [];
    case 'resource': return null; // null = pari al massimo
    case 'select': return f.options?.[0] ?? '';
    default: return '';
  }
}

// ---- effetti (incantesimi, ire, ispirazioni, oggetti…) ------------------------------
// Si salvano in values._effetti = [{ id, name, durata, rounds, testo, mods: [{ key, val }] }].
// durata: 'round' (scala con "Fine turno"), 'breve' / 'lungo' (finisce con quel riposo),
// 'sempre' (finché non lo togli). Senza durata è un vecchio effetto a tempo: 'round'.
// mods: di quanto cambia una statistica (+2 alla CA, −1 alla Forza…): la scheda ne tiene conto.
export const DURATIONS = ['round', 'breve', 'lungo', 'sempre'];
export const durationOf = (e) => (DURATIONS.includes(e?.durata) ? e.durata : 'round');
export const MAX_MOD = 99;

/** Effetti validi del personaggio (con un nome; quelli a round con almeno un round). */
export const activeEffects = (values) => (Array.isArray(values?._effetti)
  ? values._effetti.filter((e) => e && String(e.name || '').trim() && (durationOf(e) !== 'round' || Number(e.rounds) > 0))
  : []);

/** Modifiche valide di un effetto: [{ key, val }] con val intero diverso da zero. */
export const effectMods = (e) => (Array.isArray(e?.mods) ? e.mods : [])
  .map((m) => ({ key: String(m?.key || ''), val: Math.max(-MAX_MOD, Math.min(MAX_MOD, Math.round(Number(m?.val) || 0))) }))
  .filter((m) => KEY_RE.test(m.key) && m.val);

/** Campi che un effetto può modificare: numeri, caratteristiche, valori calcolati e abilità. */
export const MODDABLE = new Set(['number', 'stat', 'computed', 'skill']);

export class Engine {
  constructor(system, values = {}) {
    this.system = system;
    this.values = values;
    this.fields = new Map();
    for (const f of allFields(system)) if (f.key) this.fields.set(f.key, f);
    this.cache = new Map();
    this.stack = new Set();
  }

  /** Modifiche degli effetti attivi su un campo: [{ name, val }]. */
  bonusInfo(key) {
    if (!this.bonuses) {
      this.bonuses = new Map();
      for (const e of activeEffects(this.values)) {
        for (const m of effectMods(e)) {
          if (!this.bonuses.has(m.key)) this.bonuses.set(m.key, []);
          this.bonuses.get(m.key).push({ id: e.id, name: String(e.name).trim(), val: m.val });
        }
      }
    }
    return this.bonuses.get(key) || [];
  }

  /** Somma delle modifiche degli effetti su un campo (0 se nessuna). */
  bonus(key) {
    return this.bonusInfo(key).reduce((s, x) => s + x.val, 0);
  }

  withBonus(f, v) {
    const b = this.bonus(f.key);
    return b && typeof v === 'number' && Number.isFinite(v) ? v + b : v;
  }

  raw(f) {
    const v = this.values[f.key];
    return v === undefined ? defaultValue(f) : v;
  }

  memo(id, fn) {
    if (this.cache.has(id)) return this.cache.get(id);
    if (this.stack.has(id)) throw new FormulaError(t('Riferimento circolare su @{id}', { id }));
    this.stack.add(id);
    try {
      const v = fn();
      this.cache.set(id, v);
      return v;
    } finally {
      this.stack.delete(id);
    }
  }

  /** Crea una funzione di risoluzione dei nomi per un certo contesto. */
  resolver(scope = {}) {
    return (name) => this.resolve(name, scope);
  }

  resolve(name, scope = {}) {
    // @this: dentro la formula "propria" di un campo è il valore grezzo;
    // altrove (tiri, testo secondario di campi derivati) è un alias del campo.
    if (scope.self && (name === 'this' || name.startsWith('this_') || name.startsWith('this.'))) {
      if (name === 'this' && scope.own) return this.rawNumberish(scope.self);
      name = scope.self.key + name.slice(4);
    }
    if (name.startsWith('row.')) {
      if (!scope.row) throw new FormulaError(t('@row si usa solo dentro le liste'));
      return this.rowValue(scope.list, scope.row, name.slice(4));
    }
    const dot = name.indexOf('.');
    if (dot > 0) {
      const base = name.slice(0, dot);
      const col = name.slice(dot + 1);
      const f = this.fields.get(base);
      if (!f || f.type !== 'list') throw new FormulaError(t('@{nome} non è una lista', { nome: base }));
      return (this.raw(f) || []).map((r) => this.rowValue(f, r, col));
    }
    let f = this.fields.get(name);
    if (f) return this.value(f);
    const m = /^(.*)_(mod|max|level)$/.exec(name);
    if (m && (f = this.fields.get(m[1]))) {
      if (m[2] === 'mod' && f.type === 'stat') return this.mod(f);
      if (m[2] === 'max' && (f.type === 'resource' || f.type === 'dots')) return this.max(f);
      if (m[2] === 'level' && f.type === 'skill') return toNum(this.raw(f));
    }
    throw new FormulaError(t('Campo @{nome} inesistente', { nome: name }));
  }

  rawNumberish(f) {
    const v = this.raw(f);
    if (f.type === 'checkbox') return v ? 1 : 0;
    if (f.type === 'resource') return this.value(f);
    if (f.type === 'number' || f.type === 'stat') return this.value(f); // con le modifiche degli effetti (es. il punteggio per il modificatore)
    if (['dots', 'skill'].includes(f.type)) return toNum(v);
    return v;
  }

  ownFormula(src, f) {
    return evaluate(compile(src), { resolve: this.resolver({ self: f, own: true }) });
  }

  /** Valore inserito a mano al posto di quello calcolato (undefined = si usa il calcolo). */
  manual(key) {
    const m = this.values?._manuale;
    return m && Object.prototype.hasOwnProperty.call(m, key) ? m[key] : undefined;
  }

  value(f) {
    switch (f.type) {
      case 'computed': { const m = this.manual(f.key); return this.withBonus(f, m !== undefined ? m : this.memo(f.key, () => this.ownFormula(f.formula || '0', f))); }
      case 'skill': { const m = this.manual(f.key); return this.withBonus(f, m !== undefined ? m : this.memo(f.key, () => this.ownFormula(f.formula || '@this', f))); }
      case 'resource': {
        const v = this.raw(f);
        return v === null || v === '' || v === undefined ? this.max(f) : toNum(v);
      }
      case 'list': case 'features': case 'audio': return (this.raw(f) || []).length;
      case 'number': case 'stat': return this.withBonus(f, toNum(this.raw(f)));
      case 'dots': return toNum(this.raw(f));
      case 'checkbox': return this.raw(f) ? 1 : 0;
      case 'image': return 0;
      default: return this.raw(f) ?? '';
    }
  }

  mod(f) {
    const m = this.manual(`${f.key}_mod`);
    if (m !== undefined) return m;
    return this.memo(`${f.key}_mod`, () => this.ownFormula(f.mod || '0', f));
  }

  max(f) {
    // pallini: il massimo può essere un numero o una formula (es. gli slot in base alla classe)
    if (f.type === 'dots') {
      // massimo scritto a mano dal giocatore (es. slot incantesimo in più o in meno)
      const own = this.manual(`${f.key}_max`);
      if (own !== undefined && own !== '') return Math.max(0, Math.min(Number(f.maxLimit) || 30, Math.floor(toNum(own)))); // maxLimit: tetto per il valore a mano
      const src = String(f.max ?? 5).trim();
      if (/^\d+$/.test(src)) return Number(src);
      return this.memo(`${f.key}_max`, () => Math.max(0, Math.floor(toNum(this.ownFormula(src, f)))));
    }
    return this.memo(`${f.key}_max`, () => this.ownFormula(String(f.max ?? '10'), f));
  }

  rowValue(list, row, col) {
    const c = (list.columns || []).find((x) => x.key === col);
    if (!c) throw new FormulaError(t('Colonna "{col}" inesistente in @{lista}', { col, lista: list.key }));
    const v = row?.[col];
    switch (c.type) {
      case 'computed':
        return evaluate(compile(c.formula || '0'), { resolve: this.resolver({ self: list, row, list }) });
      case 'number': return toNum(v);
      case 'checkbox': return v ? 1 : 0;
      default: return v ?? '';
    }
  }

  /** Versione "sicura" per l'interfaccia: non lancia mai. */
  safe(fn) {
    try { return { ok: true, value: fn() }; } catch (e) { return { ok: false, error: e.message }; }
  }

  /** Valuta una condizione di visibilità (showIf). Vuota = sempre visibile. */
  visible(cond) {
    if (cond === undefined || cond === null || cond === '') return true;
    const r = this.safe(() => isTruthy(evaluate(compile(String(cond)), { resolve: this.resolver() })));
    return r.ok ? r.value : true;
  }
}

/** Il peso/ingombro è attivo per questo personaggio? */
export const weightEnabled = (options) => !!options?.weight;

/** Il modello contiene campi o colonne legati al peso? */
export const hasWeight = (system) => allFields(system).some((f) => f.weight || (f.columns || []).some((c) => c.weight));

const restName = (kind) => (kind === 'breve' ? t('Riposo breve') : kind === 'lungo' ? t('Riposo lungo') : kind);

/** Controlla un modello e restituisce l'elenco dei problemi trovati. */
export function validateSystem(system) {
  const problems = [];
  const add = (msg, where) => problems.push(where ? `${where}: ${msg}` : msg);
  if (!system || typeof system !== 'object') return [t('Il modello non è un oggetto valido')];
  if (!system.name) add(t('Il modello non ha un nome'));
  if (!Array.isArray(system.sections)) return [...problems, t('Manca l\'elenco "sections"')];
  const seen = new Map();
  const formulas = [];
  for (const [si, s] of system.sections.entries()) {
    if (s.showIf) formulas.push([String(s.showIf), `${s.title || t('Sezione {n}', { n: si + 1 })} (${t('visibile se')})`]);
    for (const m of String(s.title || '').matchAll(/\{([^{}]+)\}/g)) formulas.push([m[1], `${s.title} (${t('titolo')})`]);
    if (!Array.isArray(s.fields)) { add(t('la sezione non ha "fields"'), s.title || t('Sezione {n}', { n: si + 1 })); continue; }
    for (const f of s.fields) {
      const where = `${s.title || t('Sezione')} › ${f.label || f.key || t('(senza nome)')}`;
      if (!FIELD_TYPES[f.type]) add(t('tipo "{tipo}" sconosciuto', { tipo: f.type }), where);
      if (!f.key) { add(t('manca la chiave'), where); continue; }
      if (!KEY_RE.test(f.key)) add(t('chiave "{k}" non valida (lettere, numeri, _; non iniziare con un numero)', { k: f.key }), where);
      if (f.key === 'this' || f.key === 'row') add(t('la chiave "{k}" è riservata', { k: f.key }), where);
      if (seen.has(f.key)) add(t('chiave "{k}" duplicata (già usata in {dove})', { k: f.key, dove: seen.get(f.key) }), where);
      seen.set(f.key, where);
      for (const prop of ['formula', 'mod', 'max', 'showIf']) {
        if (f[prop] !== undefined && f[prop] !== '') formulas.push([String(f[prop]), `${where} (${prop})`]);
      }
      if (f.type === 'list') {
        const cols = new Set();
        if (f.type === 'hitdice') {
          for (const r of f.rows || []) {
            for (const k of [r.count, r.die]) if (!system.sections.some((x) => (x.fields || []).some((y) => y.key === k))) add(t('dadi vita: manca il campo "{k}"', { k }), where);
            for (const prop of ['choiceIf', 'name', 'showIf']) if (r[prop]) formulas.push([String(r[prop]), `${where} (${prop})`]);
          }
        }
        if (f.type === 'deathsaves') {
          for (const k of [f.success || 'morte_ok', f.fail || 'morte_ko']) if (!system.sections.some((x) => (x.fields || []).some((y) => y.key === k))) add(t('tiri contro morte: manca il campo "{k}"', { k }), where);
        }
        if (f.groupBy && !(f.columns || []).some((c) => c.key === f.groupBy)) add(t('raggruppa per "{k}": colonna inesistente', { k: f.groupBy }), where);
        for (const g of f.groups || []) if (g && !Array.isArray(g) && g.showIf) formulas.push([String(g.showIf), `${where} › ${t('gruppo')} ${g.label} (${t('visibile se')})`]);
        for (const c of f.columns || []) {
          if (!c.key || !KEY_RE.test(c.key)) add(t('colonna con chiave non valida "{k}"', { k: c.key ?? '' }), where);
          if (cols.has(c.key)) add(t('colonna "{k}" duplicata', { k: c.key }), where);
          cols.add(c.key);
          if (c.type === 'computed') formulas.push([c.formula || '0', `${where} › ${c.label || c.key}`]);
        }
      }
    }
  }
  for (const [src, where] of formulas) {
    const err = syntaxError(src);
    if (err) add(err, where);
  }
  for (const [kind, rules] of Object.entries(system.rests || {})) {
    for (const r of rules || []) {
      const err = r.if ? syntaxError(String(r.if)) : null;
      if (err) add(err, `${restName(kind)} (${t('condizione')})`);
      for (const k of r.reset || []) if (!seen.has(k)) add(t('il riposo {tipo} azzera "{k}", che non esiste', { tipo: t(kind), k }));
      for (const x of r.restore || []) {
        if (!seen.has(x.key)) add(t('il riposo {tipo} recupera "{k}", che non esiste', { tipo: t(kind), k: x.key }));
        const e2 = syntaxError(String(x.amount ?? ''));
        if (e2) add(e2, `${restName(kind)} (${t('quanto recuperare')})`);
      }
    }
  }
  // Prova a calcolare tutto con valori di default per scovare riferimenti errati.
  if (problems.length === 0) {
    const engine = new Engine(system, {});
    for (const f of allFields(system)) {
      const where = f.label || f.key;
      const r = engine.safe(() => {
        engine.value(f);
        if (f.type === 'stat') engine.mod(f);
        if (f.type === 'resource' || f.type === 'dots') engine.max(f);
        if (f.type === 'list') {
          const fakeRow = Object.fromEntries((f.columns || []).map((c) => [c.key, c.type === 'number' ? 0 : '']));
          for (const c of f.columns || []) if (c.type === 'computed') engine.rowValue(f, fakeRow, c.key);
        }
        if (f.showIf) evaluate(compile(String(f.showIf)), { resolve: engine.resolver() });
      });
      if (!r.ok) add(r.error, where);
    }
    for (const [kind, rules] of Object.entries(system.rests || {})) {
      for (const r of rules || []) {
        if (!r.if) continue;
        const res = engine.safe(() => evaluate(compile(String(r.if)), { resolve: engine.resolver() }));
        if (!res.ok) add(res.error, `${restName(kind)} (${t('condizione')})`);
      }
    }
    for (const s of system.sections) {
      if (!s.showIf) continue;
      const r = engine.safe(() => evaluate(compile(String(s.showIf)), { resolve: engine.resolver() }));
      if (!r.ok) add(r.error, `${s.title || t('Sezione')} (${t('visibile se')})`);
    }
  }
  return problems;
}

// ---- privilegi ---------------------------------------------------------------
export const RECHARGE = ['', 'Riposo breve', 'Riposo lungo', 'Alba', 'Altro'];
export const MAX_USES = 99;
/** Con cosa si usa un privilegio (per la sezione "Azioni disponibili"); '' = non è un'azione. */
export const ACTION_TYPES = ['', 'Azione', 'Azione bonus', 'Reazione', 'Altro'];

/** Contatore dentro un privilegio (es. Punti Stregoneria): max è un numero o una formula. */
export function normalizeCounter(r = {}) {
  return {
    nome: String(r.nome ?? ''),
    max: r.max === undefined || r.max === null ? '' : String(r.max),
    usati: Math.max(0, Math.floor(toNum(r.usati))),
    ricarica: RECHARGE.includes(r.ricarica) ? r.ricarica : '',
    nota: String(r.nota ?? ''),
  };
}

/**
 * Porta una voce di privilegio alla forma attuale:
 * { nome, testo, usi, usati, ricarica, azione, aperto, contatori: [...], figli: [...] }.
 * Accetta anche le righe delle vecchie liste ({ nome, note, usi: "2/riposo lungo" }).
 * I sotto-privilegi senza stato salvato partono aperti.
 */
export function normalizeFeature(r = {}, depth = 0) {
  const out = {
    nome: String(r.nome ?? ''),
    testo: String(r.testo ?? r.note ?? ''),
    usi: 0,
    usati: toNum(r.usati),
    ricarica: RECHARGE.includes(r.ricarica) ? r.ricarica : '',
    azione: ACTION_TYPES.includes(r.azione) ? r.azione : '',
    aperto: r.aperto === undefined ? depth === 1 : !!r.aperto,
    contatori: Array.isArray(r.contatori) ? r.contatori.map(normalizeCounter) : [],
    figli: depth === 0 && Array.isArray(r.figli) ? r.figli.map((c) => normalizeFeature(c, 1)) : [],
  };
  if (typeof r.usi === 'number') out.usi = r.usi;
  else if (r.usi) {
    const text = String(r.usi);
    const n = parseInt(text.match(/\d+/)?.[0] ?? '', 10);
    out.usi = Number.isFinite(n) ? n : 0;
    if (!out.ricarica) out.ricarica = /breve/i.test(text) ? 'Riposo breve' : /lungo/i.test(text) ? 'Riposo lungo' : '';
    if (!out.usi) out.testo = [out.testo, `Usi: ${text}`].filter(Boolean).join('\n');
  }
  out.usi = Math.max(0, Math.min(MAX_USES, Math.floor(toNum(out.usi))));
  out.usati = Math.max(0, Math.min(out.usi, Math.floor(out.usati)));
  return out;
}

/** Massimo di un contatore: numero o formula (es. @livello). */
export function counterMax(engine, c) {
  const src = String(c.max ?? '').trim();
  if (src === '') return { ok: true, value: 0 };
  if (/^\d+$/.test(src)) return { ok: true, value: Number(src) };
  const r = engine.safe(() => toNum(evaluate(compile(src), { resolve: engine.resolver() })));
  return r.ok ? { ok: true, value: Math.max(0, Math.floor(r.value)) } : r;
}

/** Recupera usi e contatori dei privilegi con una delle ricariche indicate. Restituisce le chiavi modificate. */
export function resetFeatureUses(system, values, recharges) {
  const changed = {};
  for (const f of allFields(system)) {
    if (f.type !== 'features' || !Array.isArray(values[f.key])) continue;
    let touched = false;
    const reset = (it) => {
      const n = normalizeFeature(it);
      const next = { ...it };
      if (Array.isArray(it.figli)) next.figli = it.figli.map(reset);
      if (recharges.includes(n.ricarica) && n.usati) { next.usati = 0; touched = true; }
      if (Array.isArray(it.contatori)) {
        next.contatori = it.contatori.map((c) => {
          const nc = normalizeCounter(c);
          if (recharges.includes(nc.ricarica) && nc.usati) { touched = true; return { ...c, usati: 0 }; }
          return c;
        });
      }
      return next;
    };
    const next = values[f.key].map(reset);
    if (touched) changed[f.key] = next;
  }
  return changed;
}

/**
 * Applica un riposo ("breve" o "lungo"):
 *  - le regole del modello (system.rests[kind]): ogni regola, se la sua
 *    condizione "if" è vera, riporta al valore iniziale i campi in "reset"
 *    (es. gli slot del Warlock con il riposo breve, i PF con il lungo);
 *  - gli usi e i contatori dei privilegi con la ricarica corrispondente.
 * Restituisce { changes: { chiave: valore | undefined }, labels: [cosa è stato recuperato] }.
 * undefined = torna al valore iniziale.
 */
export function applyRest(system, values, kind) {
  const engine = new Engine(system, values);
  const changes = {};
  const labels = [];
  for (const rule of system.rests?.[kind] || []) {
    if (rule.if && !engine.visible(rule.if)) continue;
    const touched = (rule.reset || []).filter((k) => values[k] !== undefined && engine.fields.has(k));
    touched.forEach((k) => { changes[k] = undefined; });
    // restore: recupera solo una parte di una risorsa (es. metà dei dadi vita)
    for (const { key, amount } of rule.restore || []) {
      const f = engine.fields.get(key);
      if (!f || f.type !== 'resource' || values[key] === undefined || values[key] === null || values[key] === '') continue;
      const r = engine.safe(() => {
        const max = toNum(engine.max(f));
        const next = Math.min(max, toNum(engine.value(f)) + Math.max(0, toNum(evaluate(compile(String(amount)), { resolve: engine.resolver() }))));
        return next >= max ? undefined : next; // undefined = pieno
      });
      if (r.ok && r.value !== toNum(values[key])) { changes[key] = r.value; touched.push(key); }
    }
    if (touched.length && rule.label && !labels.includes(rule.label)) labels.push(rule.label);
  }
  const recharges = kind === 'lungo' ? ['Riposo breve', 'Riposo lungo'] : ['Riposo breve'];
  const feats = resetFeatureUses(system, values, recharges);
  if (Object.keys(feats).length) { Object.assign(changes, feats); labels.push('usi dei privilegi'); }
  return { changes, labels };
}

// ---- personaggi appena creati (vedi store.markFresh) ------------------------------
/** Valori di un personaggio da confrontare: senza lo stato dell'interfaccia (es. "x__aperto"). */
export const valuesSnapshot = (values) => JSON.stringify(Object.fromEntries(Object.entries(values || {})
  .filter(([k]) => !k.includes('__')).sort(([a], [b]) => (a < b ? -1 : 1))));
/** Personaggio nuovo rimasto com'era alla creazione (stesso nome, stessi valori)? */
export const isUntouched = (c) => !!c?.fresh && c.name === c.fresh.name && valuesSnapshot(c.values) === c.fresh.values;
