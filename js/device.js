// Funzioni del dispositivo: archivio persistente, schermo sempre acceso e condivisione di file.
// Tutto locale: nessuna richiesta in rete.

// ---- archivio persistente ------------------------------------------------------
// Chiede al browser di non cancellare da solo i dati dell'app (spazio pieno, sito non aperto
// da tempo). Si chiede una volta sola, quando c'è almeno un personaggio da proteggere.
export async function keepData() {
  try {
    const s = navigator.storage;
    if (!s?.persist || (await s.persisted?.())) return;
    await s.persist();
  } catch { /* non supportato: i dati restano come prima */ }
}

// ---- schermo sempre acceso -----------------------------------------------------
// Mentre la scheda è aperta il telefono non si spegne. Il browser toglie il blocco quando
// l'app va in secondo piano: tornando visibile lo si richiede.
let lock = null;
let wanted = false;
/** Telefono o tablet (schermo touch, niente mouse): lo schermo acceso serve solo lì. */
export const isPhone = () => typeof matchMedia !== 'undefined' && matchMedia('(hover: none) and (pointer: coarse)').matches;
/** Finestra mobile sempre in primo piano (Chrome ed Edge da computer). */
export const pipSupported = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window && !isPhone();
export const awakeSupported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;
async function acquire() {
  if (!wanted || lock || document.visibilityState !== 'visible' || !awakeSupported()) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
    if (!wanted) release(); // spento nel frattempo
  } catch { lock = null; /* es. batteria scarica: niente blocco */ }
}
function release() { const l = lock; lock = null; l?.release().catch(() => {}); }
/** Accende (true) o spegne (false) lo schermo sempre acceso. */
export function keepAwake(on) {
  wanted = !!on;
  if (wanted) acquire(); else release();
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', acquire);

// ---- condivisione --------------------------------------------------------------
// Apre il pannello di condivisione del dispositivo (WhatsApp, AirDrop, mail…) con un file JSON.
// Alcuni browser (Chrome su Android) non condividono i .json: si prova allora come .txt,
// che l'app sa importare lo stesso.
// Restituisce 'shared', 'cancel', 'gesture' (serve un nuovo tocco) o 'unsupported'.
export async function shareJSON(base, data, title) {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return 'unsupported';
  const text = JSON.stringify(data, null, 2);
  const file = [new File([text], `${base}.json`, { type: 'application/json' }), new File([text], `${base}.txt`, { type: 'text/plain' })]
    .find((f) => { try { return navigator.canShare({ files: [f] }); } catch { return false; } });
  if (!file) return 'unsupported';
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if (e?.name === 'AbortError') return 'cancel';
    if (e?.name === 'NotAllowedError') return 'gesture';
    return 'unsupported';
  }
}
