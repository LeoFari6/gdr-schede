import { store } from './store.js';
import { toast } from './ui.js';
import { applyTheme, applyAccent } from './theme.js';
import { applyBackground } from './backgrounds.js';
import { renderHome } from './views/home.js';
import { renderCharacter, closePip } from './views/sheet.js';
import { t, lang } from './i18n.js';
import { keepAwake, keepData } from './device.js';
import { cleanUnusedFiles } from './images.js';

document.documentElement.lang = lang;

const root = document.getElementById('app');
applyTheme();
store.onEvent((e) => {
  if (e.type === 'error') toast(e.error, 'error', 6000);
  if (e.type === 'external' && !document.activeElement?.matches('input, textarea, select')) route();
});

function route() {
  store.flush();
  const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
  root.replaceChildren();
  document.querySelectorAll('dialog, .suggest, .viewer, .emoji-pop, .conc-alert').forEach((d) => d.remove());
  document.dispatchEvent(new CustomEvent('gdr-audio-play', { detail: null })); // cambiando pagina si ferma l'audio
  document.title = t('Schede GdR');
  applyAccent(document.documentElement, null);
  applyBackground(document, null); // lo sfondo è del personaggio: la scheda lo rimette
  window.scrollTo(0, 0);
  keepAwake(false); // lo riaccende la scheda, se l'impostazione è attiva
  if (store.characters().length) keepData(); // c'è qualcosa da proteggere: niente pulizie automatiche
  // personaggi appena creati e lasciati vuoti: non si tengono
  const opening = parts[0] === 'c' && parts[1] ? decodeURIComponent(parts[1]) : null;
  closePip(opening); // la finestra mobile resta solo se riapri lo stesso personaggio
  if (store.cleanupFresh(opening)) toast(t('Personaggio vuoto non salvato'));
  if (parts[0] === 'c' && parts[1]) renderCharacter(root, decodeURIComponent(parts[1]));
  else renderHome(root);
}

// Niente zoom con due dita su telefono: Safari su iPhone ignora user-scalable=no,
// quindi blocchiamo anche i suoi gesti di zoom. Lo scorrimento con un dito resta libero.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

addEventListener('hashchange', route);
route();

// pulizia dei file non più usati, a pagina già pronta. Solo se ci sono personaggi:
// se l'archivio dei personaggi non si fosse caricato, non si tocca niente.
if (store.characters().length && 'indexedDB' in window) {
  const clean = () => cleanUnusedFiles(store.characters()).catch(() => { /* si riprova al prossimo avvio */ });
  if ('requestIdleCallback' in window) requestIdleCallback(clean, { timeout: 5000 }); else setTimeout(clean, 3000);
}

// Service worker: uso offline e installazione come app (non attivo su file://)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* facoltativo */ });
}
