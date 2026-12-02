// Sfondi delle schede personaggio (si scelgono nelle impostazioni della scheda).
//
// Due tipi di sfondo:
//  - a linee (senza `fixed`): un disegno che si ripete e prende il colore della scheda,
//    leggero, sia col tema chiaro sia con quello scuro. Va disegnato con linee scure su
//    sfondo TRASPARENTE, meglio se si ripete senza giunture ai bordi;
//  - tematici (`fixed: true`): un'immagine a colori che copre tutta la pagina, con i suoi
//    colori a prescindere dal colore del personaggio e dal tema chiaro/scuro.
// Per aggiungerne uno:
//   1. salva il file (PNG, JPG o SVG) nella cartella backgrounds/;
//   2. aggiungi una riga qui sotto: { id, name, file } (+ fixed: true per i tematici;
//      size facoltativo per quelli a linee, es. '300px');
//   3. aggiungi il file anche all'elenco ASSETS di sw.js, così funziona offline.
// Il nome si traduce in i18n-en.js come gli altri testi.
export const BACKGROUNDS = [
  { id: 'notte', name: 'Notte stellata', file: 'backgrounds/notte.svg', fixed: true },
  { id: 'neon', name: 'Città neon', file: 'backgrounds/neon.svg', fixed: true },
  { id: 'foresta', name: 'Foresta di notte', file: 'backgrounds/foresta.svg', fixed: true },
  { id: 'sotterraneo', name: 'Sotterraneo', file: 'backgrounds/sotterraneo.svg', fixed: true },
  { id: 'tramonto', name: 'Montagne al tramonto', file: 'backgrounds/tramonto.svg', fixed: true },
  { id: 'aurora', name: 'Aurora boreale', file: 'backgrounds/aurora.svg', fixed: true },
  { id: 'dune', name: 'Dune al crepuscolo', file: 'backgrounds/dune.svg', fixed: true },
];

export const backgroundById = (id) => BACKGROUNDS.find((b) => b.id === id) || null;

/** Mostra lo sfondo `id` (o nessuno) nel documento `doc` (pagina o finestra mobile). */
export function applyBackground(doc, id) {
  const bg = backgroundById(id);
  const root = doc.documentElement;
  root.classList.toggle('bg-art', !!bg && !bg.fixed); // a linee, del colore della scheda
  root.classList.toggle('bg-fixed', !!bg?.fixed); // tematico, a colori fissi
  if (bg) {
    // indirizzo completo: la finestra mobile non ha un indirizzo suo da cui partire
    root.style.setProperty('--bg-art', `url("${new URL(bg.file, location.href).href}")`);
    root.style.setProperty('--bg-art-size', bg.size || 'auto');
  } else {
    root.style.removeProperty('--bg-art');
    root.style.removeProperty('--bg-art-size');
  }
}
