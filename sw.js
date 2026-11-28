/* Kleiner Helfer fuer das Rechnen mit mehreren Kernen: Er reicht jede Anfrage unveraendert durch und ergaenzt nur die drei
   Kopfzeilen, mit denen der Browser gemeinsamen Speicher fuer mehrere Rechen-Threads freigibt (bekanntes Muster, hier eigene Fassung).
   Er speichert nichts und wird nur auf Wunsch eingeschaltet (Knopf in Schritt 4). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.cache === 'only-if-cached' && r.mode !== 'same-origin') return;
  if (new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(fetch(r).then(antwort => {
    if (antwort.status === 0 || antwort.type === 'opaque' || antwort.type === 'opaqueredirect') return antwort;
    const k = new Headers(antwort.headers);
    k.set('Cross-Origin-Opener-Policy', 'same-origin');
    k.set('Cross-Origin-Embedder-Policy', 'require-corp');
    k.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(antwort.body, { status: antwort.status, statusText: antwort.statusText, headers: k });
  }));
});
