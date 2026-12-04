// Schede incluse nell'app (D&D 5e, D&D 5.5 con le regole 2024 e Cyberpunk RED). Contengono solo nomi di
// statistiche e regole di calcolo, nessun testo dei manuali.

const DND_STATS = [
  ['for', 'Forza'], ['des', 'Destrezza'], ['cos', 'Costituzione'],
  ['int', 'Intelligenza'], ['sag', 'Saggezza'], ['car', 'Carisma'],
];

const DND_SKILLS = [
  ['acrobazia', 'Acrobazia', 'des'], ['addestrare', 'Addestrare animali', 'sag'],
  ['arcano', 'Arcano', 'int'], ['atletica', 'Atletica', 'for'],
  ['furtivita', 'Furtività', 'des'], ['indagare', 'Indagare', 'int'],
  ['inganno', 'Inganno', 'car'], ['intimidire', 'Intimidire', 'car'],
  ['intrattenere', 'Intrattenere', 'car'], ['intuizione', 'Intuizione', 'sag'],
  ['medicina', 'Medicina', 'sag'], ['natura', 'Natura', 'int'],
  ['percezione', 'Percezione', 'sag'], ['persuasione', 'Persuasione', 'car'],
  ['rapidita', 'Rapidità di mano', 'des'], ['religione', 'Religione', 'int'],
  ['sopravvivenza', 'Sopravvivenza', 'sag'], ['storia', 'Storia', 'int'],
];

const statShort = Object.fromEntries(DND_STATS.map(([k, l]) => [k, l.slice(0, 3)]));

// Sezione di privilegi: voci richiudibili con descrizione, usi e sotto-privilegi.
const featureSection = (id, title, tab, extra = {}) => ({
  id, title, tab, columns: 1, ...extra,
  fields: [{ key: id, label: '', type: 'features', placeholder: extra.placeholder }],
});

const inventoryColumns = (weightLabel) => [
  { key: 'oggetto', label: 'Oggetto', type: 'text', width: 3, emoji: 'icona' }, // emoji facoltativa a sinistra
  { key: 'note', label: 'Note', type: 'notes' },
  { key: 'qta', label: 'Qtà', type: 'number', size: 4.2 },
  { key: 'peso', label: weightLabel, type: 'number', weight: true, size: 6 },
  { key: 'tot', label: 'Totale', type: 'computed', formula: '@row.qta * @row.peso', weight: true, size: 5.5 },
];

const SCHOOLS = ['', 'Abiurazione', 'Ammaliamento', 'Divinazione', 'Evocazione', 'Illusione', 'Invocazione', 'Necromanzia', 'Trasmutazione'];
const SLOT_MAX = [4, 3, 3, 3, 3, 2, 2, 1, 1];
// Classi proposte nel campo Classe (si può anche scrivere una classe homebrew).
export const DND_CLASSES = ['Artefice', 'Barbaro', 'Bardo', 'Chierico', 'Druido', 'Guerriero', 'Ladro', 'Mago', 'Monaco', 'Paladino', 'Ranger', 'Stregone', 'Warlock'];
// Caratteristica da incantatore per classe (Guerriero e Ladro: Cavaliere mistico e Mistificatore arcano).
const CASTING = {
  Intelligenza: ['Artefice', 'Mago', 'Guerriero', 'Ladro'],
  Saggezza: ['Chierico', 'Druido', 'Ranger', 'Monaco'],
  Carisma: ['Bardo', 'Paladino', 'Stregone', 'Warlock'],
};
const isClass = (key, list) => list.map((c) => `@${key} == "${c}"`).join(' || ');
// Nome della caratteristica scelta in automatico dalla classe (Intelligenza se non è riconosciuta).
const autoAbility = (key) => `if(${isClass(key, CASTING.Saggezza)}, "Saggezza", if(${isClass(key, CASTING.Carisma)}, "Carisma", "Intelligenza"))`;
// Dado vita per classe; per le classi homebrew lo sceglie il giocatore.
const HIT_DIE = {
  d12: ['Barbaro'],
  d10: ['Guerriero', 'Paladino', 'Ranger'],
  d8: ['Artefice', 'Bardo', 'Chierico', 'Druido', 'Ladro', 'Monaco', 'Warlock'],
  d6: ['Mago', 'Stregone'],
};
function hitDiceFields(n) {
  const sfx = n === 1 ? '' : `_${n}`;
  const cls = n === 1 ? 'classe' : 'classe_2';
  const lvl = n === 1 ? 'livello' : 'livello_2';
  const known = isClass(cls, Object.values(HIT_DIE).flat());
  const classDie = (fallback) => Object.entries(HIT_DIE).reduceRight((rest, [d, list]) => `if(${isClass(cls, list)}, "${d}", ${rest})`, fallback);
  const byClass = classDie(`@dado_hb${sfx}`);
  // il dado scelto a mano vale per la classe con cui è stato scelto (dado_hb_cls): cambiando
  // classe si torna al dado della classe; per le classi homebrew vale sempre la scelta
  const die = `if(@dado_hb_cls${sfx} == @${cls} && @${cls} != "", @dado_hb${sfx}, ${byClass})`;
  const name = n === 1
    ? '{if(@multiclasse, concat(" · ", if(@classe == "", "1ª classe", @classe)), "")}'
    : '{concat(" · ", if(@classe_2 == "", "2ª classe", @classe_2))}';
  return {
    // campi nascosti: si vedono e si modificano nel riquadro "Dadi vita" (tipo hitdice)
    fields: [
      { key: `tipo_dv${sfx}`, label: 'Dado vita', type: 'computed', hidden: true, formula: die },
      { key: `dado_classe${sfx}`, label: 'Dado vita della classe', type: 'computed', hidden: true, formula: classDie('""') }, // "" = homebrew
      // rimasti / totale (= livello della classe, oppure il numero scritto a mano in dv_tot);
      // il riposo lungo li recupera tutti
      { key: `dv${sfx}`, label: `Dadi vita${name} ({@tipo_dv${sfx}})`, type: 'resource', max: `if(@dv_tot${sfx} > 0, @dv_tot${sfx}, @${lvl})`, hidden: true },
      { key: `dv_tot${sfx}`, label: `Dadi vita massimi${name}`, type: 'number', hidden: true },
      { key: `dado_hb${sfx}`, label: `Dado vita${name}`, type: 'select', options: ['d6', 'd8', 'd10', 'd12'], default: 'd8', hidden: true },
      { key: `dado_hb_cls${sfx}`, label: `Classe del dado scelto${name}`, type: 'text', hidden: true },
    ],
    row: {
      count: `dv${sfx}`, die: `tipo_dv${sfx}`, choice: `dado_hb${sfx}`,
      choiceTag: `dado_hb_cls${sfx}`, tag: `@${cls}`, // con la scelta si ricorda per quale classe vale
      choiceAuto: `@dado_classe${sfx}`, // scegliendo il dado della classe si torna all'automatico
      maxKey: `dv_tot${sfx}`, auto: `@${lvl}`, // massimo modificabile; vuoto = livello della classe
      changed: `(${known}) && @dado_hb_cls${sfx} == @${cls} && @dado_hb${sfx} != @dado_classe${sfx}`, // dado diverso da quello della classe
      name: n === 1 ? '@classe' : 'if(@classe_2 == "", "2ª classe", @classe_2)',
      showIf: n === 1 ? undefined : '@multiclasse',
    },
  };
}
const HD = [hitDiceFields(1), hitDiceFields(2)];

const slotKeys = (n) => SLOT_MAX.map((_, i) => `slot${n === 1 ? '' : n}_${i + 1}`);


// ---- slot incantesimo per classe e livello (regole 2014) ------------------
// Tabella dell'incantatore completo: per ogni livello da incantatore (0–20) gli
// slot di 1°…9° livello. Mezzi incantatori e terzi di incantatore usano la
// stessa tabella con un livello da incantatore ridotto.
const FULL_CASTER = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
];
const SPELLCASTER_TYPE = {
  pieno: ['Bardo', 'Chierico', 'Druido', 'Mago', 'Stregone'],
  mezzo: ['Paladino', 'Ranger'],
  artefice: ['Artefice'],
  terzo: ['Guerriero', 'Ladro'], // Cavaliere mistico e Mistificatore arcano
  patto: ['Warlock'],
  nessuno: ['Barbaro', 'Monaco'],
};

// Campi di appoggio (nascosti) e formule degli slot per la classe n (1 o 2).
// ed = '2014' o '2024' (nel 2024 Paladino e Ranger hanno gli slot già dal 1° livello).
function casterFields(n, ed = '2014') {
  const sfx = n === 1 ? '' : `_${n}`;
  const cls = n === 1 ? 'classe' : 'classe_2';
  const L = `min(@${n === 1 ? 'livello' : 'livello_2'}, 20)`;
  const tipo = `@tipo_inc${sfx}`;
  const typeFormula = Object.entries(SPELLCASTER_TYPE).reduceRight(
    (rest, [name, list]) => `if(${isClass(cls, list)}, "${name}", ${rest})`, '"libero"');
  // Magia del patto: livello degli slot e quanti sono
  const pactLevel = `if(${L} < 1, 0, if(${L} < 3, 1, if(${L} < 5, 2, if(${L} < 7, 3, if(${L} < 9, 4, 5)))))`;
  const pactCount = `if(${L} < 1, 0, if(${L} < 2, 1, if(${L} < 11, 2, if(${L} < 17, 3, 4))))`;
  const arcanum = `if(${L} >= 17, 9, if(${L} >= 15, 8, if(${L} >= 13, 7, if(${L} >= 11, 6, 0))))`;
  const column = (k) => FULL_CASTER.map((row) => row[k - 1] || 0).join(', ');
  return {
    hidden: [
      // "libero" = classe homebrew o non indicata: tutto visibile, come una scheda libera
      { key: `tipo_inc${sfx}`, label: 'Tipo di incantatore', type: 'computed', hidden: true, formula: typeFormula },
      {
        key: `liv_inc${sfx}`, label: 'Livello da incantatore', type: 'computed', hidden: true,
        formula: `if(${tipo} == "pieno", ${L}, if(${tipo} == "mezzo", ${ed === '2024' ? `ceil(${L} / 2)` : `if(${L} < 2, 0, ceil(${L} / 2))`}, if(${tipo} == "artefice", ceil(${L} / 2), if(${tipo} == "terzo", if(${L} < 3, 0, ceil(${L} / 3)), 0))))`,
      },
      {
        key: `liv_max_inc${sfx}`, label: 'Livello massimo degli incantesimi', type: 'computed', hidden: true,
        formula: `if(${tipo} == "libero", 9, if(${tipo} == "patto", max(${pactLevel}, ${arcanum}), pick(@liv_inc${sfx}, ${FULL_CASTER.map((r) => r.length).join(', ')})))`,
      },
    ],
    slotMax: (k) => `if(${tipo} == "libero", ${SLOT_MAX[k - 1]}, if(${tipo} == "patto", if(${pactLevel} == ${k}, ${pactCount}, 0), pick(@liv_inc${sfx}, ${column(k)})))`,
    groups: [
      { value: 0, label: 'Trucchetti' }, // sempre visibili, per ogni classe
      ...SLOT_MAX.map((_, i) => ({ value: i + 1, label: `Livello ${i + 1}`, showIf: `@liv_max_inc${sfx} >= ${i + 1}` })),
    ],
    sectionShowIf: n === 1 ? undefined : '@multiclasse',
  };
}

// Sezioni da incantatore per una classe. Con il multiclasse ogni classe ha
// caratteristica, CD, slot ed elenco propri: gli slot non sono condivisi.
function spellcasting(n, ed = '2014') {
  const sfx = n === 1 ? '' : `_${n}`;
  const cls = n === 1
    ? '{if(@multiclasse, concat(" · ", if(@classe == "", "1ª classe", @classe)), "")}'
    : '{concat(" · ", if(@classe_2 == "", "2ª classe", @classe_2))}';
  const mod = `mod_inc${sfx}`;
  const clsKey = n === 1 ? 'classe' : 'classe_2';
  const abil = `if(@car_inc${sfx} == "Automatica", ${autoAbility(clsKey)}, @car_inc${sfx})`;
  const caster = casterFields(n, ed);
  // Una sola sezione per classe, su 9 colonne: in alto i valori da incantatore
  // (3 + 2 + 2 + 2), poi gli slot usati di ogni livello, poi l'elenco.
  return {
    id: `magia${sfx}`, title: `Incantesimi${cls}`, tab: 'Incantesimi', columns: 9, showIf: caster.sectionShowIf,
    editMax: 'Numero di slot', // pulsante per cambiare a mano quanti slot ha ogni livello
    fields: [
      ...caster.hidden,
      {
        key: `car_inc${sfx}`, label: 'Caratteristica', type: 'select', options: ['Automatica', 'Intelligenza', 'Saggezza', 'Carisma'], default: 'Automatica', span: 3, tile: true,
        sub: `{if(@this == "Automatica", concat("dalla classe: ", ${autoAbility(clsKey)}), "")}`,
      },
      { key: mod, label: 'Modificatore', type: 'computed', signed: true, span: 2, tile: true, formula: `if(${abil} == "Intelligenza", @int_mod, if(${abil} == "Saggezza", @sag_mod, @car_mod))` },
      { key: `cd_inc${sfx}`, label: 'CD tiro salvezza', type: 'computed', span: 2, tile: true, formula: `8 + @comp + @${mod}` },
      { key: `att_inc${sfx}`, label: 'Bonus attacco', type: 'computed', signed: true, span: 2, tile: true, formula: `@comp + @${mod}` },
      // slot: quanti pallini dipende da classe e livello; si vedono solo i livelli sbloccati
      ...SLOT_MAX.map((_, i) => {
        const key = `slot${n === 1 ? '' : n}_${i + 1}`;
        return { key, label: `Slot ${i + 1}°`, type: 'dots', max: caster.slotMax(i + 1), maxLimit: 9, showIf: `@${key}_max > 0` }; // a mano al massimo 9 slot per livello
      }),
      {
        // divisi per livello (trucchetti, 1°…9°), ogni riga su una linea che scorre di lato
        key: `incantesimi${sfx}`, label: '', type: 'list',
        groupBy: 'liv', groups: caster.groups, scroll: true,
        cast: { slots: `slot${n === 1 ? '' : n}` }, // pulsante per lanciare: consuma uno slot di questa classe
        itemLabel: ['conosciuto', 'conosciuti'], countCheck: { key: 'prep', label: 'preparati' }, countExclude: { key: 'sempre', label: 'sempre' }, addLabel: 'Aggiungi',
        emptyText: 'Nessun incantesimo a questo livello: i livelli compaiono man mano che si sbloccano.',
        columns: [
          {
            key: 'nome', label: 'Nome', type: 'text', width: 3,
            // se è stato importato un elenco di incantesimi, scrivendo il nome compaiono i suggerimenti
            lookup: {
              source: 'incantesimi', classes: [clsKey],
              fill: { liv: 'level', scuola: 'school', tempo: 'castTime', gittata: 'range', componenti: 'components', durata: 'duration', note: 'description' },
              keep: ['note'],
            },
          },
          { key: 'note', label: 'Descrizione', type: 'notes' },
          { key: 'liv', label: 'Livello', type: 'number' },
          { key: 'scuola', label: 'Scuola', type: 'select', options: SCHOOLS, width: 2 },
          { key: 'tempo', label: 'Tempo di lancio', type: 'text', width: 2 },
          { key: 'gittata', label: 'Gittata', type: 'text', width: 2 },
          { key: 'componenti', label: 'Componenti', type: 'text', width: 2 },
          { key: 'durata', label: 'Durata', type: 'text', width: 2 },
          { key: 'prep', label: 'Prep.', type: 'checkbox' },
          // sempre conosciuti/preparati (es. incantesimi di dominio o di sottoclasse): non contano nei totali
          { key: 'sempre', label: 'Sempre', type: 'checkbox', title: 'Sempre conosciuto/preparato (es. da sottoclasse): non conta nei totali' },
        ],
      },
    ],
  };
}

// statistiche che un effetto può cambiare (vedi effects.js): sezioni intere, più singoli campi,
// meno quelli che non ha senso toccare
const DND_EFFECTS = {
  settingText: 'Incantesimi, ira, ispirazioni ricevute: quanto durano e cosa cambiano.', // testo nelle impostazioni
  sections: ['caratteristiche', 'combattimento', 'salvezza', 'abilita', 'magia', 'magia_2'],
  extra: [['combattimento', 'pf_max', 'PF massimi']],
  skip: ['comp', 'mod_inc', 'mod_inc_2'],
  labels: { magia: 'Incantesimi · 1ª classe', magia_2: 'Incantesimi · 2ª classe' },
};

export const DND5E = {
  effects: DND_EFFECTS,
  id: 'dnd5e',
  name: 'D&D 5ª edizione',
  tagline: 'Regole del 2014', // sotto il nome, nella scelta della scheda
  levelUp: true, // voce "Sali di livello" nel menu della scheda (vedi levelup.js)
  // condizioni, indebolimento e concentrazione in cima alla scheda (vedi status.js)
  status: { hp: 'pf', save: 'ts_cos' },
  theme: 'fantasy', // titoli e numeri con un carattere graziato
  // Cosa recupera ogni riposo (menu ⋯ della scheda). Gli usi dei privilegi si
  // recuperano in base alla loro ricarica, senza bisogno di regole qui.
  rests: {
    breve: [
      // Magia del patto: il Warlock recupera gli slot con un riposo breve
      { if: '@classe == "Warlock"', reset: slotKeys(1), label: 'slot del Warlock' },
      { if: '@multiclasse && @classe_2 == "Warlock"', reset: slotKeys(2), label: 'slot del Warlock' },
    ],
    lungo: [
      { reset: ['pf', 'pf_temp', 'morte_ok', 'morte_ko'], label: 'punti ferita' },
      { reset: ['dv', 'dv_2'], label: 'dadi vita' }, // tutti i dadi vita di ogni classe
      { reset: [...slotKeys(1), ...slotKeys(2)], label: 'slot incantesimo' },
    ],
  },
  description: 'Caratteristiche, competenze, tiri salvezza, attacchi, incantesimi con slot (anche multiclasse), privilegi e inventario.',
  // vista compatta della finestra mobile: [tab, sezioni]
  compact: [
    ['Partita', ['combattimento', 'pf', 'attacchi', 'forme', 'compagni', 'risorse']],
    ['Abilità', ['caratteristiche', 'salvezza', 'abilita']],
    ['Equipaggiamento', ['equip', 'monete']],
    ['Incantesimi', ['magia', 'magia_2']],
    ['Privilegi', ['competenze', 'privilegi_classe', 'privilegi_classe_2', 'privilegi_razza', 'privilegi_background', 'privilegi_altri']],
  ],
  builtin: true,
  version: 2,
  sections: [
    {
      id: 'info', title: 'Personaggio', tab: 'Principale', columns: 4,
      fields: [
        { key: 'ritratto', label: 'Ritratto', type: 'image', rowSpan: 2 },
        { key: 'classe', label: 'Classe', type: 'text', suggestions: DND_CLASSES, placeholder: 'Scegli o scrivi (homebrew)' },
        { key: 'livello', label: 'Livello', type: 'number', default: 1 },
        { key: 'livello_tot', label: 'Livello del personaggio', type: 'computed', formula: '@livello + if(@multiclasse, @livello_2, 0)', showIf: '@multiclasse' },
        { key: 'classe_2', label: 'Seconda classe', type: 'text', suggestions: DND_CLASSES, placeholder: 'Scegli o scrivi (homebrew)', showIf: '@multiclasse' },
        { key: 'livello_2', label: 'Livello seconda classe', type: 'number', default: 1, showIf: '@multiclasse' },
        // Si attiva dal menu ⋯ della scheda, non è mostrata nella griglia.
        { key: 'multiclasse', label: 'Multiclasse', type: 'checkbox', menu: true, settingLabel: 'Seconda classe (multiclasse)', settingText: 'Classe, dadi vita, incantesimi e privilegi in più.' },
        { key: 'specie', label: 'Razza', type: 'text' },
        { key: 'background', label: 'Background', type: 'text' },
        { key: 'allineamento', label: 'Allineamento', type: 'select', options: ['', 'Legale buono', 'Neutrale buono', 'Caotico buono', 'Legale neutrale', 'Neutrale', 'Caotico neutrale', 'Legale malvagio', 'Neutrale malvagio', 'Caotico malvagio'] },
        { key: 'px', label: 'Punti esperienza', type: 'number' },
        { key: 'ispirazione', label: 'Ispirazione', type: 'checkbox', counterOption: 'inspirationCounter', counterLabel: 'Ispirazioni multiple' }, // dalle impostazioni può diventare un contatore (con massimo)
      ],
    },
    {
      id: 'caratteristiche', title: 'Caratteristiche', tab: 'Principale', columns: 6,
      fields: DND_STATS.map(([key, label]) => ({ key, label, type: 'stat', default: 10, mod: 'floor((@this - 10) / 2)' })),
    },
    {
      // valori da avere sempre sotto mano (non solo in combattimento: anche percezione passiva e velocità)
      id: 'combattimento', title: 'In gioco', tab: 'Principale', columns: 5, tiles: true,
      fields: [
        { key: 'ca', label: 'Classe armatura', type: 'number', default: 10, shield: true },
        { key: 'iniziativa', label: 'Iniziativa', type: 'computed', formula: '@des_mod', signed: true },
        { key: 'velocita', label: 'Velocità', type: 'text', default: '9 m' },
        { key: 'comp', label: 'Bonus competenza', type: 'computed', formula: '2 + floor((@livello_tot - 1) / 4)', signed: true },
        { key: 'perc_passiva', label: 'Percezione passiva', type: 'computed', formula: '10 + @percezione', sub: '10 {if(@percezione < 0, "−", "+")} {abs(@percezione)}' },
      ],
    },
    {
      id: 'pf', title: 'Punti ferita', tab: 'Principale', columns: 3,
      fields: [
        // il massimo si cambia direttamente nel contatore (il campo pf_max resta per le formule)
        // i temporanei si scrivono nel contatore e il − li toglie per primi (il campo pf_temp resta per le formule)
        { key: 'pf', label: 'Punti ferita', type: 'resource', max: '@pf_max', editableMax: true, temp: 'pf_temp', span: 2, emphasis: 'primary' },
        { key: 'pf_max', label: 'PF massimi', type: 'number', default: 10, hidden: true },
        { key: 'pf_temp', label: 'PF temporanei', type: 'number', hidden: true },
        // dadi vita di tutte le classi in un solo riquadro, una riga per classe
        // a destra, alto quanto punti ferita + tiri contro morte
        { key: 'dadi_vita', label: 'Dadi vita', type: 'hitdice', rowSpan: 2, rows: HD.map((x) => x.row) },
        ...HD.flatMap((x) => x.fields),
        // un solo contatore a pallini per successi e fallimenti (i valori restano in morte_ok / morte_ko)
        { key: 'tiri_morte', label: 'Tiri contro morte', type: 'deathsaves', success: 'morte_ok', fail: 'morte_ko', span: 2 },
        { key: 'morte_ok', label: 'Tiri contro morte: successi', type: 'dots', max: 3, hidden: true },
        { key: 'morte_ko', label: 'Tiri contro morte: fallimenti', type: 'dots', max: 3, hidden: true },
      ],
    },
    {
      id: 'salvezza', title: 'Tiri salvezza', tab: 'Principale', columns: 3,
      fields: DND_STATS.map(([k, label]) => ({
        key: `ts_${k}`, label, type: 'skill', levels: 1, signed: true, formula: `@${k}_mod + @this * @comp`,
      })),
    },
    {
      id: 'abilita', title: 'Abilità', tab: 'Principale', columns: 3,
      fields: DND_SKILLS.map(([key, label, stat]) => ({
        key, label: `${label} (${statShort[stat]})`, type: 'skill', levels: 2, signed: true, formula: `@${stat}_mod + @this * @comp`,
        ...(key === 'percezione' ? { passive: 'perc_passiva' } : {}), // accanto al nome: il valore passivo
      })),
    },
    {
      id: 'attacchi', title: 'Attacchi', tab: 'Principale', columns: 1,
      fields: [{
        key: 'attacchi', label: 'Armi e attacchi', type: 'list', scroll: true,
        columns: [
          { key: 'nome', label: 'Nome', type: 'text', width: 3 },
          { key: 'colpire', label: 'Per colpire', type: 'text', width: 1 },
          { key: 'danni', label: 'Danni', type: 'text', width: 2 },
          { key: 'note', label: 'Note', type: 'text', width: 3 },
        ],
      }],
    },
    {
      // tutto ciò che si consuma in un colpo d'occhio: slot e usi dei privilegi (si segna anche qui),
      // e sotto le azioni disponibili (attacchi, incantesimi preparati, privilegi con "Si usa con");
      // ultima della tab Principale, si può togliere dalle impostazioni della scheda
      id: 'risorse', title: 'Risorse e azioni', tab: 'Principale', columns: 1,
      // counters: i contatori scelti dal giocatore (frecce, cariche…), dentro il riquadro sotto gli usi
      fields: [
        { key: 'riepilogo_risorse', label: '', type: 'resources', counters: 'contatori_liberi' },
        { key: 'contatori_liberi', label: 'Contatori', type: 'counters', hidden: true },
      ],
    },
    {
      // lingue parlate e competenze che non hanno un posto nella scheda (armature, armi, strumenti)
      id: 'competenze', title: 'Lingue e competenze', tab: 'Privilegi', columns: 2,
      fields: [
        { key: 'lingue', label: 'Lingue', type: 'richtext', rows: 2, placeholder: 'es. Comune, Elfico' },
        { key: 'comp_armature', label: 'Armature', type: 'richtext', rows: 2, placeholder: 'es. Leggere, medie, scudi' },
        { key: 'comp_armi', label: 'Armi', type: 'richtext', rows: 2, placeholder: 'es. Semplici, da guerra' },
        { key: 'comp_strumenti', label: 'Strumenti', type: 'richtext', rows: 2, placeholder: 'es. Arnesi da scasso, liuto' },
      ].map((f) => ({ ...f, span: 1 })),
    },
    featureSection('privilegi_razza', 'Privilegi di razza{if(@specie == "", "", concat(" · ", @specie))}', 'Privilegi'),
    featureSection('privilegi_background', 'Privilegi di background{if(@background == "", "", concat(" · ", @background))}', 'Privilegi'),
    featureSection('privilegi_classe', 'Privilegi di classe{if(@classe == "", "", concat(" · ", @classe))}', 'Privilegi'),
    featureSection('privilegi_classe_2', 'Privilegi di classe{concat(" · ", if(@classe_2 == "", "2ª classe", @classe_2))}', 'Privilegi', { showIf: '@multiclasse' }),
    featureSection('privilegi_altri', 'Talenti e altri privilegi', 'Privilegi'),
    {
      id: 'equip', title: 'Equipaggiamento', tab: 'Equipaggiamento', columns: 4,
      fields: [
        { key: 'inventario', label: 'Inventario', type: 'list', span: 4, scroll: true, columns: inventoryColumns('Peso (kg)') },
        { key: 'carico', label: 'Peso trasportato', type: 'computed', formula: 'sum(@inventario.tot)', sub: 'capacità {@for * 7.5} kg', weight: true },
      ],
    },
    {
      id: 'monete', title: 'Monete', tab: 'Equipaggiamento', columns: 5, tiles: true, customizable: true, // nomi e tagli scelti dal giocatore
      fields: [
        { key: 'mr', label: 'Rame (mr)', type: 'number' },
        { key: 'ma', label: 'Argento (ma)', type: 'number' },
        { key: 'me', label: 'Electrum (me)', type: 'number' },
        { key: 'mo', label: 'Oro (mo)', type: 'number' },
        { key: 'mp', label: 'Platino (mp)', type: 'number' },
      ],
    },
    spellcasting(1),
    spellcasting(2),
    // ---- tab Storia: chi è il personaggio ----
    // ---- compagni e forme selvatiche: due opzioni delle impostazioni (spente nei personaggi nuovi).
    // Con una sola accesa la tab ha il suo nome; con tutte e due stanno nella stessa tab ("tabWith").
    {
      // le forme in cui ci si trasforma: stessa mini-scheda, una si segna come quella assunta
      id: 'forme', title: 'Forme selvatiche', tab: 'Forme selvatiche', option: 'wildShapes', tabWith: { option: 'companions', tab: 'Compagni e forme' }, columns: 1,
      fields: [{ key: 'forme_selvatiche', label: '', type: 'companions', variant: 'forms', stats: [
        { key: 'ca', label: 'Classe armatura', short: 'CA', placeholder: 'es. 13' },
        { key: 'vel', label: 'Velocità', placeholder: 'es. 12 m, nuotare 9 m' },
        { key: 'gs', label: 'Grado di sfida', short: 'GS', placeholder: 'es. 1/4' },
      ] }],
    },
    {
      // famigli, cavalcature, evocazioni: una mini-scheda ciascuno
      id: 'compagni', title: 'Compagni ed evocazioni', tab: 'Compagni', option: 'companions', tabWith: { option: 'wildShapes', tab: 'Compagni e forme' }, columns: 1,
      fields: [{ key: 'compagni', label: '', type: 'companions', settingText: 'Famigli, cavalcature, evocazioni: una mini-scheda ciascuno.', stats: [
        { key: 'ca', label: 'Classe armatura', short: 'CA', placeholder: 'es. 13' },
        { key: 'vel', label: 'Velocità', placeholder: 'es. 12 m, volare 18 m' },
      ] }],
    },
    {
      id: 'aspetto', title: 'Aspetto', tab: 'Storia', columns: 6,
      fields: [
        { key: 'eta', label: 'Età', type: 'text' },
        { key: 'altezza', label: 'Altezza', type: 'text', placeholder: 'es. 1,75 m' },
        { key: 'peso_pg', label: 'Peso', type: 'text', placeholder: 'es. 70 kg' },
        { key: 'occhi', label: 'Occhi', type: 'text' },
        { key: 'capelli', label: 'Capelli', type: 'text' },
        { key: 'pelle', label: 'Carnagione', type: 'text' },
        { key: 'aspetto', label: 'Descrizione', type: 'richtext', rows: 3, span: 6, placeholder: 'Come appare, segni particolari, abbigliamento… Tocca per scrivere.' },
      ],
    },
    {
      id: 'personalita', title: 'Personalità', tab: 'Storia', columns: 2,
      fields: [
        { key: 'tratti', label: 'Tratti caratteriali', type: 'richtext', rows: 3 },
        { key: 'ideali', label: 'Ideali', type: 'richtext', rows: 3 },
        { key: 'legami', label: 'Legami', type: 'richtext', rows: 3 },
        { key: 'difetti', label: 'Difetti', type: 'richtext', rows: 3 },
      ].map((f) => ({ ...f, span: 1 })),
    },
    {
      id: 'storia', title: 'Storia del personaggio', tab: 'Storia', columns: 1,
      fields: [{ key: 'biografia', label: '', type: 'richtext', rows: 6, placeholder: 'Da dove viene, cosa ha vissuto, cosa cerca… Tocca per scrivere.' }],
    },
    {
      id: 'alleati', title: 'Alleati e organizzazioni', tab: 'Storia', columns: 1,
      fields: [{ key: 'alleati', label: '', type: 'richtext', rows: 3, placeholder: 'Persone, gilde, fazioni con cui hai legami… Tocca per scrivere.' }],
    },
    // ---- tab Note: per giocare ----
    {
      id: 'appunti', title: 'Appunti', tab: 'Note', columns: 1,
      fields: [{ key: 'schede_note', label: '', type: 'features', variant: 'notebook', legacyKey: 'note', placeholder: 'Nessuna scheda. Creane una per ogni argomento: PNG, luoghi, indizi, tabelle…', textPlaceholder: 'Nomi, indizi, cose da ricordare… Tocca per scrivere.' }],
    },
    {
      id: 'audio', title: 'Audio', tab: 'Note', columns: 1,
      fields: [{ key: 'audio', label: '', type: 'audio', placeholder: 'Nessun audio. Carica musiche, effetti o registrazioni (massimo 10 MB ciascuno).' }],
    },
    {
      id: 'diario', title: 'Diario delle sessioni', tab: 'Note', columns: 1,
      fields: [{ key: 'diario', label: '', type: 'features', variant: 'journal', placeholder: 'Nessuna sessione annotata. Le nuove voci compaiono in cima.' }],
    },
  ],
};

// ---- Cyberpunk RED ---------------------------------------------------------
// Statistiche (chiave, sigla, nome). Le sigle italiane si traducono con quelle ufficiali inglesi.
const CPR_STATS = [
  ['int', 'INT', 'Intelligenza'], ['rif', 'RIF', 'Riflessi'], ['des', 'DES', 'Destrezza'],
  ['tec', 'TEC', 'Tecnica'], ['fre', 'FRE', 'Freddezza'], ['vol', 'VOL', 'Volontà'],
  ['fort', 'FORT', 'Fortuna'], ['mov', 'MOV', 'Movimento'], ['cor', 'COR', 'Corpo'], ['emp', 'EMP', 'Empatia'],
];
const CPR_SHORT = Object.fromEntries(CPR_STATS.map(([k, s]) => [k, s]));
// Abilità per categoria: [chiave, nome, statistica]
const CPR_SKILLS = [
  ['Consapevolezza', [
    ['concentrazione', 'Concentrazione', 'vol'], ['nascondere', 'Nascondere/Rivelare oggetti', 'int'],
    ['labbra', 'Leggere le labbra', 'int'], ['percezione', 'Percezione', 'int'], ['tracce', 'Seguire tracce', 'int'],
  ]],
  ['Corpo', [
    ['atletica', 'Atletica', 'des'], ['contorsionismo', 'Contorsionismo', 'des'], ['danza', 'Danza', 'des'],
    ['resistenza', 'Resistenza', 'vol'], ['torture', 'Resistere a torture/droghe', 'vol'], ['furtivita', 'Furtività', 'des'],
  ]],
  ['Controllo', [
    ['guida', 'Guidare veicoli terrestri', 'rif'], ['pilota_aereo', 'Pilotare veicoli aerei', 'rif'],
    ['pilota_mare', 'Pilotare veicoli marini', 'rif'], ['cavalcare', 'Cavalcare', 'rif'],
  ]],
  ['Istruzione', [
    ['contabilita', 'Contabilità', 'int'], ['animali', 'Addestrare animali', 'int'], ['burocrazia', 'Burocrazia', 'int'],
    ['affari', 'Affari', 'int'], ['composizione', 'Composizione', 'int'], ['criminologia', 'Criminologia', 'int'],
    ['crittografia', 'Crittografia', 'int'], ['deduzione', 'Deduzione', 'int'], ['istruzione', 'Istruzione', 'int'],
    ['azzardo', 'Gioco d\'azzardo', 'int'], ['slang', 'Lingua (Slang di strada)', 'int'], ['lingua', 'Lingua (altra)', 'int'],
    ['biblioteca', 'Ricerca in biblioteca', 'int'], ['locale', 'Esperto locale', 'int'], ['scienza', 'Scienza', 'int'],
    ['tattica', 'Tattica', 'int'], ['sopravvivenza', 'Sopravvivenza nelle terre selvagge', 'int'],
  ]],
  ['Combattimento', [
    ['rissa', 'Rissa', 'des'], ['schivare', 'Schivare', 'des'], ['arti_marziali', 'Arti marziali', 'des'], ['mischia', 'Armi da mischia', 'des'],
  ]],
  ['Spettacolo', [
    ['recitazione', 'Recitazione', 'fre'], ['strumento', 'Suonare uno strumento', 'tec'],
  ]],
  ['Armi a distanza', [
    ['arco', 'Tiro con l\'arco', 'rif'], ['automatico', 'Fuoco automatico', 'rif'], ['pistole', 'Pistole', 'rif'],
    ['pesanti', 'Armi pesanti', 'rif'], ['spalla', 'Armi a spalla', 'rif'],
  ]],
  ['Sociali', [
    ['corruzione', 'Corruzione', 'fre'], ['conversazione', 'Conversazione', 'emp'], ['percezione_umana', 'Percezione umana', 'emp'],
    ['interrogatorio', 'Interrogatorio', 'fre'], ['persuasione', 'Persuasione', 'fre'], ['aspetto', 'Cura dell\'aspetto', 'fre'],
    ['strada', 'Conoscenza della strada', 'fre'], ['commercio', 'Commercio', 'fre'], ['stile', 'Guardaroba e stile', 'fre'],
  ]],
  ['Tecniche', [
    ['tec_aerei', 'Tecnologia veicoli aerei', 'tec'], ['tec_base', 'Tecnologia di base', 'tec'], ['cibertec', 'Cibertecnologia', 'tec'],
    ['demolizioni', 'Demolizioni', 'tec'], ['elettronica', 'Elettronica/Sicurezza', 'tec'], ['pronto_soccorso', 'Pronto soccorso', 'tec'],
    ['falsificazione', 'Falsificazione', 'tec'], ['tec_terra', 'Tecnologia veicoli terrestri', 'tec'], ['arte', 'Pittura/Disegno/Scultura', 'tec'],
    ['paramedico', 'Paramedico', 'tec'], ['foto', 'Fotografia/Film', 'tec'], ['scassinare', 'Scassinare', 'tec'],
    ['borseggiare', 'Borseggiare', 'tec'], ['tec_mare', 'Tecnologia veicoli marini', 'tec'], ['armaiolo', 'Armaiolo', 'tec'],
  ]],
];
const CPR_ROLES = ['Rockerboy', 'Solo', 'Netrunner', 'Tech', 'Medtech', 'Media', 'Exec', 'Lawman', 'Fixer', 'Nomad'];
// Abilità di ruolo per ruolo
const CPR_ROLE_ABILITY = {
  Rockerboy: 'Impatto carismatico', Solo: 'Consapevolezza in combattimento', Netrunner: 'Interfaccia', Tech: 'Inventore',
  Medtech: 'Medicina', Media: 'Credibilità', Exec: 'Lavoro di squadra', Lawman: 'Rinforzi', Fixer: 'Operatore', Nomad: 'Moto',
};
const roleAbility = Object.entries(CPR_ROLE_ABILITY).reduceRight((rest, [r, a]) => `if(@ruolo == "${r}", "${a}", ${rest})`, '""');
// abilità d'arma: nome mostrato nella lista delle armi → chiave del campo abilità
const CPR_WEAPON_SKILLS = [['Pistole', 'pistole'], ['Armi a spalla', 'spalla'], ['Armi pesanti', 'pesanti'], ['Fuoco automatico', 'automatico'],
  ['Tiro con l\'arco', 'arco'], ['Armi da mischia', 'mischia'], ['Arti marziali', 'arti_marziali'], ['Rissa', 'rissa']];
const weaponRoll = CPR_WEAPON_SKILLS.reduceRight((rest, [l, k]) => `if(@row.abilita == "${l.replace(/'/g, "\\'")}", @${k}, ${rest})`, '0');

export const CYBERPUNK_RED = {
  effects: { settingText: 'Droghe, programmi, cyberware attivato: quanto durano e cosa cambiano.', sections: ['stat', 'combattimento', 'ab_0', 'ab_1', 'ab_2', 'ab_3', 'ab_4', 'ab_5', 'ab_6', 'ab_7', 'ab_8'] }, // statistiche che un effetto può cambiare
  id: 'cyberpunk-red',
  name: 'Cyberpunk RED',
  tagline: 'Edgerunner a Night City',
  description: 'Statistiche, abilità, punti ferita, umanità, armi, armatura, cyberware e lifepath.',
  // barra di partita: stato di salute, ferite critiche, condizioni personalizzate ed effetti a tempo
  // (niente concentrazione, indebolimento e privo di sensi, che sono di D&D)
  status: { hp: 'pf', health: 'condizione', injuries: { key: 'ferite', name: 'ferita', effect: 'effetto' }, noConcentration: true, noExhaustion: true, noKO: true },
  compact: [
    ['Partita', ['salute', 'combattimento', 'armi', 'compagni', 'ferite']],
    ['Abilità', ['stat', ...CPR_SKILLS.map((_, i) => `ab_${i}`)]],
    ['Equipaggiamento', ['cyberware', 'equip', 'net']],
  ],
  builtin: true,
  version: 1,
  theme: 'cyber',
  sections: [
    // ---- tab Principale ----
    {
      id: 'info', title: 'Edgerunner', tab: 'Principale', columns: 4,
      fields: [
        { key: 'ritratto', label: 'Ritratto', type: 'image', rowSpan: 2 },
        { key: 'ruolo', label: 'Ruolo', type: 'text', suggestions: CPR_ROLES, placeholder: 'Scegli o scrivi' },
        { key: 'ruolo_abilita', label: 'Abilità di ruolo', type: 'computed', formula: roleAbility, showIf: '@ruolo != ""' },
        { key: 'rango', label: 'Rango', type: 'number', default: 4 },
        { key: 'reputazione', label: 'Reputazione', type: 'number' },
        { key: 'pm', label: 'Punti miglioramento', type: 'number' },
        { key: 'eddies', label: 'Eurodollari (eb)', type: 'number' },
      ],
    },
    {
      id: 'stat', title: 'Statistiche', tab: 'Principale', columns: 5, tiles: true,
      fields: CPR_STATS.map(([key, short, name]) => ({ key, label: short, type: 'number', default: 5, sub: name })),
    },
    {
      id: 'salute', title: 'Salute', tab: 'Principale', columns: 3,
      fields: [
        // PF massimi = 10 + 5 × (media di COR e VOL, per eccesso)
        { key: 'pf', label: 'Punti ferita', type: 'resource', max: '10 + 5 * ceil((@cor + @vol) / 2)', span: 2, emphasis: 'primary' },
        {
          key: 'condizione', label: 'Condizione', type: 'computed', tile: true,
          formula: 'if(@pf <= 0, "Morente", if(@pf < ceil(@pf_max / 2), "Gravemente ferito", if(@pf < @pf_max, "Leggermente ferito", "Illeso")))',
          sub: '{if(@pf <= 0, "−4 alle azioni, −6 MOV", if(@pf < ceil(@pf_max / 2), "−2 alle azioni", concat("gravemente ferito sotto ", ceil(@pf_max / 2))))}',
        },
        { key: 'umanita', label: 'Umanità', type: 'resource', max: '@emp * 10', span: 2 },
        { key: 'emp_att', label: 'EMP attuale', type: 'computed', formula: 'floor(@umanita / 10)', tile: true, sub: 'Umanità ÷ 10' },
        { key: 'ts_morte', label: 'Tiro salvezza contro morte', type: 'computed', formula: '@cor', tile: true, sub: 'penalità +{@pen_morte}' },
        { key: 'pen_morte', label: 'Penalità ai tiri contro morte', type: 'number' },
        { key: 'fortuna', label: 'Punti fortuna', type: 'resource', max: '@fort', emphasis: 'compact' },
      ],
    },
    {
      id: 'combattimento', title: 'Combattimento', tab: 'Principale', columns: 4,
      fields: [
        { key: 'iniziativa', label: 'Iniziativa', type: 'computed', formula: '@rif', sub: 'RIF + 1d10', tile: true },
        { key: 'movimento', label: 'Movimento', type: 'computed', formula: '@mov * 2', sub: 'metri per azione', tile: true },
        { key: 'sp_testa', label: 'SP testa', type: 'resource', max: '@sp_testa_max', editableMax: true, emphasis: 'compact' },
        { key: 'sp_testa_max', label: 'SP testa massima', type: 'number', default: 0, hidden: true },
        { key: 'sp_corpo', label: 'SP corpo', type: 'resource', max: '@sp_corpo_max', editableMax: true, emphasis: 'compact' },
        { key: 'sp_corpo_max', label: 'SP corpo massima', type: 'number', default: 0, hidden: true },
        { key: 'contatori_liberi', label: 'Contatori', type: 'counters' },
      ],
    },
    {
      id: 'armi', title: 'Armi', tab: 'Principale', columns: 1,
      fields: [{
        key: 'armi', label: '', type: 'list', scroll: true, columns: [
          { key: 'arma', label: 'Arma', type: 'text', width: 3, emoji: 'icona' },
          { key: 'abilita', label: 'Abilità', type: 'select', options: ['', ...CPR_WEAPON_SKILLS.map(([l]) => l)], width: 2 },
          { key: 'tiro', label: 'Tiro', type: 'computed', formula: weaponRoll, size: 4 },
          { key: 'danni', label: 'Danni', type: 'text', size: 5 },
          { key: 'rof', label: 'CdF', type: 'number', size: 3.6 },
          { key: 'munizioni', label: 'Munizioni', type: 'text', size: 6 },
          { key: 'note', label: 'Note', type: 'notes' },
        ],
      }],
    },
    {
      id: 'ferite', title: 'Ferite critiche', tab: 'Principale', columns: 1,
      fields: [{
        key: 'ferite', label: '', type: 'list', columns: [
          { key: 'ferita', label: 'Ferita', type: 'text', width: 2 },
          { key: 'effetto', label: 'Effetto', type: 'text', width: 3 },
          { key: 'note', label: 'Note', type: 'notes' },
        ],
      }],
    },
    // ---- tab Abilità ----
    ...CPR_SKILLS.map(([cat, skills], i) => ({
      id: `ab_${i}`, title: cat, tab: 'Abilità', columns: 3,
      fields: skills.map(([key, label, stat]) => ({
        key, label: `${label} (${CPR_SHORT[stat]})`, type: 'skill', input: 'number', max: 10, signed: false, formula: `@${stat} + @this`,
      })),
    })),
    // ---- tab Equipaggiamento ----
    {
      id: 'cyberware', title: 'Cyberware', tab: 'Equipaggiamento', columns: 4,
      fields: [
        {
          key: 'cyberware', label: '', type: 'list', span: 4, scroll: true, columns: [
            { key: 'nome', label: 'Cyberware', type: 'text', width: 3, emoji: 'icona' },
            { key: 'posizione', label: 'Posizione', type: 'text', width: 2 },
            { key: 'um', label: 'Perdita', title: 'Perdita di umanità', type: 'number', size: 5.5 },
            { key: 'note', label: 'Note', type: 'notes' },
          ],
        },
        { key: 'um_persa', label: 'Umanità persa con il cyberware', type: 'computed', formula: 'sum(@cyberware.um)', span: 2 },
      ],
    },
    {
      id: 'equip', title: 'Equipaggiamento', tab: 'Equipaggiamento', columns: 1,
      fields: [{
        key: 'equipaggiamento', label: '', type: 'list', scroll: true, columns: [
          { key: 'oggetto', label: 'Oggetto', type: 'text', width: 3, emoji: 'icona' },
          { key: 'note', label: 'Note', type: 'notes' },
          { key: 'qta', label: 'Qtà', type: 'number', size: 4.2 },
        ],
      }],
    },
    {
      id: 'net', title: 'Netrunning', tab: 'Equipaggiamento', columns: 3, showIf: '@ruolo == "Netrunner"',
      fields: [
        { key: 'cyberdeck', label: 'Cyberdeck', type: 'text', span: 2 },
        { key: 'slot_deck', label: 'Slot', type: 'number', default: 7 },
        {
          key: 'programmi', label: 'Programmi', type: 'list', span: 3, scroll: true, columns: [
            { key: 'nome', label: 'Programma', type: 'text', width: 3 },
            { key: 'classe', label: 'Classe', type: 'text', width: 2 },
            { key: 'atk', label: 'ATK', type: 'number', size: 3.6 },
            { key: 'def', label: 'DEF', type: 'number', size: 3.6 },
            { key: 'rez', label: 'REZ', type: 'number', size: 3.6 },
            { key: 'note', label: 'Note', type: 'notes' },
          ],
        },
      ],
    },
    // ---- tab Storia (lifepath) ----
    // ---- tab Compagni (facoltativa, dalle impostazioni: spenta nei personaggi nuovi) ----
    {
      // droni, animali, alleati: una mini-scheda ciascuno
      id: 'compagni', title: 'Compagni e droni', tab: 'Compagni', option: 'companions', columns: 1,
      fields: [{ key: 'compagni', label: '', type: 'companions', settingText: 'Droni, animali, alleati: una mini-scheda ciascuno.', stats: [
        { key: 'sp', label: 'SP', placeholder: 'es. 11' },
        { key: 'mov', label: 'MOV', placeholder: 'es. 4' },
      ] }],
    },
    {
      id: 'lifepath', title: 'Lifepath', tab: 'Storia', columns: 2,
      fields: [
        ['origine', 'Origine culturale'], ['personalita', 'Personalità'], ['abbigliamento', 'Stile di abbigliamento'],
        ['capelli', 'Acconciatura'], ['vezzo', 'Vezzo da cui non ti separi mai'], ['valori', 'Cosa conta di più per te'],
        ['persone', 'Cosa pensi della gente'], ['persona', 'La persona più importante'], ['oggetto_caro', 'Il tuo oggetto più caro'],
        ['famiglia', 'Origini familiari'], ['infanzia', 'Ambiente dell\'infanzia'], ['crisi', 'Crisi familiare'],
      ].map(([key, label]) => ({ key, label, type: 'text', span: 1 })),
    },
    {
      id: 'relazioni', title: 'Amici, nemici e amori', tab: 'Storia', columns: 3,
      fields: [
        { key: 'amici', label: 'Amici', type: 'richtext', rows: 3 },
        { key: 'nemici', label: 'Nemici', type: 'richtext', rows: 3 },
        { key: 'amori', label: 'Amori tragici', type: 'richtext', rows: 3 },
      ],
    },
    {
      id: 'obiettivi', title: 'Obiettivi e storia', tab: 'Storia', columns: 1,
      fields: [
        { key: 'obiettivi', label: 'Obiettivi di vita', type: 'richtext', rows: 3 },
        { key: 'biografia', label: 'Storia del personaggio', type: 'richtext', rows: 6, placeholder: 'Da dove viene, cosa ha vissuto, cosa cerca… Tocca per scrivere.' },
      ],
    },
    // ---- tab Note ----
    {
      id: 'appunti', title: 'Appunti', tab: 'Note', columns: 1,
      fields: [{ key: 'schede_note', label: '', type: 'features', variant: 'notebook', placeholder: 'Nessuna scheda. Creane una per ogni argomento: PNG, luoghi, indizi, tabelle…', textPlaceholder: 'Nomi, indizi, cose da ricordare… Tocca per scrivere.' }],
    },
    {
      id: 'audio', title: 'Audio', tab: 'Note', columns: 1,
      fields: [{ key: 'audio', label: '', type: 'audio', placeholder: 'Nessun audio. Carica musiche, effetti o registrazioni (massimo 10 MB ciascuno).' }],
    },
    {
      id: 'diario', title: 'Diario delle sessioni', tab: 'Note', columns: 1,
      fields: [{ key: 'diario', label: '', type: 'features', variant: 'journal', placeholder: 'Nessuna sessione annotata. Le nuove voci compaiono in cima.' }],
    },
  ],
};

// ---- D&D 5.5 (regole 2024) -------------------------------------------------
// Stessa scheda della 5e (stessi campi: un personaggio si legge allo stesso modo), con le
// differenze delle regole 2024:
//  - Specie al posto di Razza, Ispirazione eroica;
//  - Paladino e Ranger hanno gli slot incantesimo già dal 1° livello;
//  - indebolimento: −2 ai tiri di d20 e −1,5 m di velocità per livello (vedi status.js);
//  - concentrazione: la CD del tiro salvezza arriva al massimo a 30;
//  - maestria delle armi negli attacchi.
export const DND2024 = (() => {
  const s = structuredClone(DND5E);
  Object.assign(s, {
    id: 'dnd2024',
    name: 'D&D 5.5 (2024)',
    tagline: 'Regole del 2024',
    description: 'La scheda di D&D con le regole del 2024: specie, maestria delle armi, nuovo indebolimento e incantatori aggiornati.',
    status: { ...DND5E.status, exhaustion: '2024', dcMax: 30 },
  });
  const field = (k) => s.sections.flatMap((x) => x.fields).find((f) => f.key === k);
  field('specie').label = 'Specie';
  field('ispirazione').label = 'Ispirazione eroica';
  field('ispirazione').counterLabel = 'Ispirazioni eroiche multiple';
  s.sections.find((x) => x.id === 'privilegi_razza').title = 'Privilegi di specie{if(@specie == "", "", concat(" · ", @specie))}';
  s.sections.find((x) => x.id === 'privilegi_altri').title = 'Talenti (anche d\'origine) e altri privilegi';
  // maestria: la proprietà dell'arma che il personaggio padroneggia (es. Spinta, Rallentare)
  const atk = field('attacchi').columns;
  atk.splice(atk.findIndex((c) => c.key === 'danni') + 1, 0, { key: 'maestria', label: 'Maestria', type: 'text', width: 2 });
  // incantesimi con le tabelle 2024
  s.sections = s.sections.map((x) => (x.id === 'magia' ? spellcasting(1, '2024') : x.id === 'magia_2' ? spellcasting(2, '2024') : x));
  return s;
})();

export const BUILTIN_SYSTEMS = [DND5E, DND2024, CYBERPUNK_RED];
