/* kn-ablage: Modell-Dateien von der eigenen Adresse laden, mit SHA-256 pruefen und auf dem Geraet zwischenspeichern. Der Rechenkern liegt bei; nichts kommt von fremden Adressen. */
const MODELL_URLS = [
  'assets/transkun.onnx.part0.wasm', 'assets/transkun.onnx.part1.wasm', 'assets/transkun.onnx.part2.wasm', 'assets/transkun.onnx.part3.wasm',
];
const KLEIN_URLS = {
  koepfe: 'assets/transkun-heads.onnx.wasm', f2m: 'assets/freq2mels.f32.wasm', fenster: 'assets/windows.f32.wasm', params: 'assets/params.json', ortwasm: 'assets/ort-wasm-simd-threaded.wasm',
};
const MODELL_PRUEFUNG = {
  haupt: { sha256: '6d6960ecbce5c3d51051ebc1ebdeec4d3018ea6cfd360fb1ae96359aa7a075a3', bytes: 53391226 },
  koepfe: { sha256: 'f609f53fbb4df0a2165f941aff1d5a1c1063ba40aaa699365448dca5d9f3544d', bytes: 3422740 },
  f2m: { sha256: '449f2a5269cde41f6705cfde7157240ce7c8930f20b50909d57e633395bbf0f4', bytes: 1876884 },
  fenster: { sha256: 'b059ebf1e5550a8186b120ddf3f068dd9075e72338051bcd0349c1f436ddb14f', bytes: 98304 },
  params: { sha256: '4d52da9e78782329be6119a68fe4f0a2f98561d2874782e2bb17426620aed065', bytes: 237 },
  ortwasm: { sha256: '207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea', bytes: 11246032 },
};
const BEISPIEL_PRUEFUNG = { url: 'assets/beispiel.mp3', sha256: '0cffb215fc00eb8bb82833f57e1f7189ca4fb60c5b4cccbc602bf8f337903bf0', bytes: 240579 };
const ORT_URLS = { skript: new URL('js/ort.wasm.min.js', document.baseURI).href, mjs: new URL('js/ort-wasm-simd-threaded.mjs', document.baseURI).href };

const KN_ABLAGE = (function () {
  'use strict';
  const DB = 'klaviernoten-modell', STORE = 'dateien';

  function dbOeffnen() {
    return new Promise((ja) => {
      try {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => { try { r.result.createObjectStore(STORE); } catch (e) { /* schon da */ } };
        r.onsuccess = () => ja(r.result);
        r.onerror = () => ja(null); r.onblocked = () => ja(null);
      } catch (e) { ja(null); }
    });
  }
  async function cacheLesen(schluessel) {
    try {
      const db = await dbOeffnen(); if (!db) return null;
      return await new Promise((ja) => {
        try { const q = db.transaction(STORE, 'readonly').objectStore(STORE).get(schluessel); q.onsuccess = () => ja(q.result || null); q.onerror = () => ja(null); } catch (e) { ja(null); }
      });
    } catch (e) { return null; }
  }
  async function cacheSchreiben(schluessel, buf) {
    try {
      const db = await dbOeffnen(); if (!db) return false;
      return await new Promise((ja) => {
        try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(buf, schluessel); tx.oncomplete = () => ja(true); tx.onerror = () => ja(false); tx.onabort = () => ja(false); } catch (e) { ja(false); }
      });
    } catch (e) { return false; }
  }
  async function cacheLeeren() {
    try {
      const db = await dbOeffnen(); if (!db) return false;
      return await new Promise((ja) => { try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); tx.oncomplete = () => ja(true); tx.onerror = () => ja(false); } catch (e) { ja(false); } });
    } catch (e) { return false; }
  }

  function sha256Rein(buf) {
    const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const src = new Uint8Array(buf), n = src.length, total = (((n + 9 + 63) >> 6) << 6);
    const w = new Uint32Array(64);
    const rotr = (x, k) => (x >>> k) | (x << (32 - k));
    const block = (b, off) => {
      for (let i = 0; i < 16; i++) { const o = off + i * 4; w[i] = (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; }
      for (let i = 16; i < 64; i++) { const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      let [a, b2, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b2) ^ (a & c) ^ (b2 & c), t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b2; b2 = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b2; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    };
    const full = n - (n % 64);
    for (let off = 0; off < full; off += 64) block(src, off);
    const rest = new Uint8Array(total - full); rest.set(src.subarray(full)); rest[n - full] = 0x80;
    const dv = new DataView(rest.buffer); dv.setUint32(rest.length - 4, (n * 8) >>> 0); dv.setUint32(rest.length - 8, Math.floor(n / 0x20000000));
    for (let off = 0; off < rest.length; off += 64) block(rest, off);
    return Array.from(H).map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  async function sha256(buf) {
    try { if (globalThis.crypto && crypto.subtle) { const d = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join(''); } } catch (e) { /* Fallback */ }
    return sha256Rein(buf);
  }

  const modellFehler = (text, art) => { const e = new Error(text); e.art = art || 'modell'; return e; };
  const NAMEN = { haupt: 'Modell', koepfe: 'Modell (Köpfe)', f2m: 'Mel-Filter', fenster: 'Fenster-Datei', params: 'Modell-Einstellungen', ortwasm: 'Rechenkern' };
  async function holen(url, bei, abbruch, art) {
    let r;
    try { r = await fetch(url, abbruch && abbruch.steuer ? { signal: abbruch.steuer.signal } : undefined); }
    catch (e) { if (e && e.name === 'AbortError') throw new Error('abgebrochen'); throw modellFehler('Keine Verbindung (' + (e && e.message || e) + '): ' + url, art); }
    if (!r.ok) throw modellFehler('Datei nicht erreichbar (' + r.status + '): ' + url, art);
    if (!r.body || !r.body.getReader) { const b = await r.arrayBuffer(); bei && bei(b.byteLength); return new Uint8Array(b); }
    const rd = r.body.getReader(), teile = []; let n = 0;
    for (;;) { if (abbruch && abbruch.aus) { try { rd.cancel(); } catch (e) { /* egal */ } throw new Error('abgebrochen'); } const { done, value } = await rd.read(); if (done) break; teile.push(value); n += value.length; bei && bei(value.length); }
    const out = new Uint8Array(n); let o = 0; for (const t of teile) { out.set(t, o); o += t.length; }
    return out;
  }

  async function laden(fortschritt, abbruch) {
    const pruefen = () => { if (abbruch && abbruch.aus) throw new Error('abgebrochen'); };
    const namen = ['haupt', 'koepfe', 'f2m', 'fenster', 'params', 'ortwasm'];
    const urls = { haupt: MODELL_URLS, koepfe: [KLEIN_URLS.koepfe], f2m: [KLEIN_URLS.f2m], fenster: [KLEIN_URLS.fenster], params: [KLEIN_URLS.params], ortwasm: [KLEIN_URLS.ortwasm] };
    const erg = {}; let ausCacheAlle = true;
    const gesamtBytes = namen.reduce((s, n) => s + (MODELL_PRUEFUNG[n].bytes || 0), 0) || 1;
    let geladen = 0;
    for (const n of namen) {
      const soll = MODELL_PRUEFUNG[n].sha256;
      pruefen();
      let buf = await cacheLesen('v1:' + soll);
      if (buf) {
        const h = await sha256(buf);
        if (h !== soll) buf = null;
      }
      if (buf) { geladen += MODELL_PRUEFUNG[n].bytes; fortschritt && fortschritt(n === 'ortwasm' ? 'Rechenkern aus dem Zwischenspeicher …' : 'Modell aus dem Zwischenspeicher …', Math.min(1, geladen / gesamtBytes), true); erg[n] = buf; continue; }
      ausCacheAlle = false;
      const teile = [];
      for (const u of urls[n]) {
        teile.push(await holen(u, k => { geladen += k; fortschritt && fortschritt(n === 'ortwasm' ? 'Rechenkern laden …' : 'Modell laden …', Math.min(1, geladen / gesamtBytes), false); }, abbruch, n === 'ortwasm' ? 'rechenkern' : 'modell'));
      }
      let len = 0; for (const t of teile) len += t.length;
      const ganz = new Uint8Array(len); let o = 0; for (const t of teile) { ganz.set(t, o); o += t.length; }
      const h = await sha256(ganz.buffer);
      pruefen();
      if (h !== soll) throw modellFehler('Die Prüfsumme von „' + (NAMEN[n] || n) + '“ stimmt nicht (' + h.slice(0, 12) + '… statt ' + soll.slice(0, 12) + '…). Die Datei ist beschädigt oder verändert.', n === 'ortwasm' ? 'rechenkern' : 'modell');
      buf = ganz.buffer;
      cacheSchreiben('v1:' + soll, buf);   // ohne await: ein volles Geraet soll den Ablauf nicht aufhalten
      erg[n] = buf;
    }
    erg.paramsObjekt = JSON.parse(new TextDecoder().decode(new Uint8Array(erg.params)));
    erg.ausCache = ausCacheAlle;
    return erg;
  }
  return { laden, cacheLeeren, sha256 };
})();
