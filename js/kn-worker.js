/* kn-worker: rechnet im Web Worker (Mel-Vorstufe, Netz, Auswertung). Mehrere Worker teilen sich das grosse Netz. */
(function () {
  'use strict';
  const sende = m => self.postMessage(m);
  let ortGeladen = false;

  function ortLaden(o, wasmBinary) {
    if (ortGeladen) return;
    importScripts(o.skript);
    const env = self.ort.env.wasm;
    env.wasmPaths = { mjs: o.mjs };
    if (!wasmBinary) throw new Error('Der Rechenkern (wasm) fehlt: Bytes wurden nicht uebergeben.');
    env.wasmBinary = new Uint8Array(wasmBinary);
    env.numThreads = self.crossOriginIsolated ? Math.min(4, self.navigator.hardwareConcurrency || 2) : 1;
    env.proxy = false;
    ortGeladen = true;
  }
  const sitzungOptionen = optim => ({ executionProviders: ['wasm'], graphOptimizationLevel: optim || 'all', enableMemPattern: false, enableCpuMemArena: false });
  const frei = a => (a.byteOffset === 0 && a.buffer.byteLength === a.byteLength) ? a.buffer : a.slice().buffer;

  async function netzLauf(sitzung, feat, T) {
    const r = await sitzung.run({ featuresBatch: new self.ort.Tensor('float32', feat, [1, T, 229, 6]) });
    return { S: r.S.data, ctx: r.ctx.data };
  }

  async function dienst(m) {
    sende({ typ: 'status', text: 'Rechenkern laden …' });
    ortLaden(m.ort, m.wasmBinary);
    const sitzung = await self.ort.InferenceSession.create(new Uint8Array(m.haupt), sitzungOptionen(m.optim));
    const port = m.port;
    port.onmessage = async e => {
      const { id, feat, T } = e.data;
      try {
        const { S, ctx } = await netzLauf(sitzung, new Float32Array(feat), T);
        const bs = frei(S), bc = frei(ctx);
        port.postMessage({ id, S: bs, ctx: bc }, [bs, bc]);
      } catch (err) { port.postMessage({ id, fehler: String(err && err.message || err) }); }
    };
    port.postMessage({ typ: 'bereit' });
  }

  async function lauf(m) {
    const t0 = Date.now();
    sende({ typ: 'status', text: 'Rechenkern laden …' });
    ortLaden(m.ort, m.wasmBinary);
    const opt = sitzungOptionen(m.optim);
    const koepfe = await self.ort.InferenceSession.create(new Uint8Array(m.koepfe), opt);
    let lokal = null;
    if (m.haupt) { sende({ typ: 'status', text: 'Modell einrichten …' }); lokal = await self.ort.InferenceSession.create(new Uint8Array(m.haupt), opt); }
    const peers = m.ports.map(port => ({ port, frei: false, offen: new Map() }));
    await Promise.all(peers.map(p => new Promise((ok) => {
      p.port.onmessage = e => { if (e.data.typ === 'bereit') { p.frei = true; ok(); } };
    })));
    let nextId = 1;
    const warteschlange = [];
    const ziehen = () => {
      while (warteschlange.length) {
        const p = peers.find(x => x.frei);
        if (!p) return;
        const job = warteschlange.shift();
        p.frei = false;
        const id = nextId++;
        p.offen.set(id, job);
        p.port.postMessage({ id, feat: job.feat.buffer, T: job.T }, [job.feat.buffer]);
      }
    };
    for (const p of peers) {
      p.port.onmessage = e => {
        const r = e.data, job = p.offen.get(r.id);
        if (!job) return;
        p.offen.delete(r.id); p.frei = true;
        if (r.fehler) job.nein(new Error(r.fehler)); else job.ja({ S: new Float32Array(r.S), ctx: new Float32Array(r.ctx) });
        ziehen();
      };
    }
    const p = m.params;
    const M = KN.melModell(p, new Float32Array(m.f2m), new Float32Array(m.fenster));
    const modell = {
      p, M, parallel: peers.length ? peers.length : 1,
      laufHaupt(feat, T) {
        if (lokal) return netzLauf(lokal, feat, T);
        return new Promise((ja, nein) => { warteschlange.push({ feat, T, ja, nein }); ziehen(); });
      },
      async laufKoepfe(attr, n) {
        const velLogits = new Float32Array(n * 128), ofRaw = new Float32Array(n * 4);
        const BLOCK = 2048;
        for (let o = 0; o < n; o += BLOCK) {
          const k = Math.min(BLOCK, n - o);
          const r = await koepfe.run({ attr: new self.ort.Tensor('float32', attr.slice(o * 768, (o + k) * 768), [k, 768]) });
          velLogits.set(r.velLogits.data, o * 128); ofRaw.set(r.ofRaw.data, o * 4);
        }
        return { velLogits, ofRaw };
      },
    };
    const z = { mel: 0, netz: 0, viterbi: 0, koepfe: 0 };
    const mitZeit = (obj, name, key) => { const f = obj[name]; obj[name] = function () { const a = performance.now(); const r = f.apply(this, arguments); if (r && r.then) return r.then(v => { z[key] += performance.now() - a; return v; }); z[key] += performance.now() - a; return r; }; };
    mitZeit(KN, 'merkmale', 'mel'); mitZeit(KN, 'viterbi', 'viterbi'); mitZeit(modell, 'laufKoepfe', 'koepfe');
    sende({ typ: 'status', text: 'Erkennen …' });
    const t1 = Date.now();
    const ergebnis = await KN.erkenne(m.audio, modell, {
      segment: m.segment || undefined, schritt: m.segment ? m.segment / 2 : undefined,
      fortschritt: (i, n) => sende({ typ: 'fortschritt', i, n }),
    });
    sende({ typ: 'fertig', ergebnis, ms: { gesamt: Date.now() - t0, erkennen: Date.now() - t1, rechner: peers.length || 1, stufen: Object.fromEntries(Object.entries(z).map(([k, v]) => [k, Math.round(v)])) } });
  }

  self.onmessage = e => {
    const m = e.data;
    const fehler = err => sende({ typ: 'fehler', text: String(err && err.message || err) });
    if (m.typ === 'dienst') dienst(m).catch(fehler);
    else if (m.typ === 'start') lauf(m).catch(fehler);
  };
})();
