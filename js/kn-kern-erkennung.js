/* kn-kern-erkennung: Audio -> Noten-Ereignisse mit Transkun (eigene Umsetzung nach dem MIT-Original transkun/ModelTransformer.py:
   transcribe, transcribeFrames; Util.py; Data.py resolveOverlapping). Gleicher Code im Browser-Worker und in Node.
   Das Rechnen der beiden ONNX-Netze uebernimmt ein "Laeufer" (modell.laufHaupt, modell.laufKoepfe), damit dieser Kern
   weder onnxruntime-web noch -node kennt. */
globalThis.KN = globalThis.KN || {};
(function (KN) {
  'use strict';
  const SPUR_SYMBOLE = [-64, -67]; for (let m = 21; m <= 108; m++) SPUR_SYMBOLE.push(m);
  KN.SPUR_SYMBOLE = SPUR_SYMBOLE;

  /* ContinuousBernoulli-Mittelwert (torch.distributions) aus dem Logit, dann (m-0.5)/0.99, begrenzt auf [-0.5, 0.5] */
  function cbMittel(logit) {
    const eps = 1.1920928955078125e-7;
    let p = 1 / (1 + Math.exp(-logit));
    p = Math.min(Math.max(p, eps), 1 - eps);
    let m;
    if (p <= 0.499 || p > 0.501) m = p / (2 * p - 1) + 1 / (Math.log1p(-p) - Math.log(p));
    else { const x = p - 0.5; m = 0.5 + (1 / 3 + 16 / 45 * x * x) * x; }
    return Math.min(0.5, Math.max(-0.5, (m - 0.5) / 0.99));
  }
  KN._cbMittel = cbMittel;

  /* Ein Segment: Netz-Ausgabe {S, ctx} -> Noten (relativ zum Segmentanfang, Sekunden). Entspricht transcribeFrames ab dem Netz. */
  KN.segmentNoten = async function (modell, netz, T, startPos, lastFrameIdx) {
    const nSpur = SPUR_SYMBOLE.length, hop = modell.p.hopSize, fs = modell.p.fs;
    const { S, ctx } = netz;
    const iv = KN.viterbi(S, T, nSpur, startPos);
    let n = 0; for (const l of iv) n += l.length;
    if (n === 0) return { noten: [], letztes: new Array(nSpur).fill(0) };
    const D = 256;
    const attr = new Float32Array(n * 3 * D);
    let r = 0;
    for (let k = 0; k < nSpur; k++) for (const [a, b] of iv[k]) {
      const oa = (k * T + a) * D, ob = (k * T + b) * D, o = r * 3 * D;
      for (let c = 0; c < D; c++) {
        const va = ctx[oa + c], vb = ctx[ob + c];
        attr[o + c] = va; attr[o + D + c] = vb; attr[o + 2 * D + c] = Math.fround(va * vb);
      }
      r++;
    }
    const { velLogits, ofRaw } = await modell.laufKoepfe(attr, n);
    const frameDur = hop / fs;
    const noten = [], letztes = [];
    r = 0;
    for (let k = 0; k < nSpur; k++) {
      let lastEnd = 0, curLastP = 0;
      for (const [a, b] of iv[k]) {
        let vm = -Infinity, v = 0; const o = r * 128;
        for (let c = 0; c < 128; c++) if (velLogits[o + c] > vm) { vm = velLogits[o + c]; v = c; }
        const f0 = cbMittel(ofRaw[r * 4]), f1 = cbMittel(ofRaw[r * 4 + 1]);
        const pres0 = ofRaw[r * 4 + 2] > 0, pres1 = ofRaw[r * 4 + 3] > 0;
        let start = (a + f0) * frameDur, end = (b + f1) * frameDur;
        const hasOnset = a > 0 || pres0, hasOffset = b < lastFrameIdx || pres1;
        start = Math.max(start, lastEnd); end = Math.max(end, start + 1e-8); lastEnd = end;
        noten.push({ start, end, pitch: SPUR_SYMBOLE[k], velocity: v, hasOnset, hasOffset });
        if (hasOffset) curLastP = b;
        r++;
      }
      letztes.push(curLastP);
    }
    return { noten, letztes };
  };

  /* Grosse Netz-Ausgaben (S: 170 MB, ctx: 60 MB je Segment) sofort zurueckgeben statt auf die Muellabfuhr zu warten: den ArrayBuffer per Transfer ablösen
     (der Speicher wird dabei freigegeben); geht das nicht (z. B. native Puffer in Node), passiert nichts. */
  KN.freigeben = a => { try { if (a && a.buffer && a.buffer.byteLength > 1e6) structuredClone(a.buffer, { transfer: [a.buffer] }); } catch (e) { /* bleibt bis zur Muellabfuhr liegen */ } };

  /* Entspricht Data.resolveOverlapping: gleiche Tonhoehe darf sich nicht ueberlappen, Noten ohne Laenge fliegen raus */
  KN.ueberlappungenLoesen = function (ev) {
    const cmp = (x, y) => x.start - y.start || x.end - y.end || x.pitch - y.pitch;
    ev.sort(cmp);
    const buf = new Map(), out = [];
    for (const e of ev) {
      if (buf.has(e.pitch)) { const p = buf.get(e.pitch); if (p.end > e.start) p.end = e.start; }
      buf.set(e.pitch, e); out.push(e);
    }
    out.sort(cmp);
    return out.filter(n => n.start < n.end);
  };

  /* Ganzes Audio (Mono, 44,1 kHz, Float32Array) -> { noten:[{start,end,pitch,velocity}], pedal:[{start,end,velocity}], weich:[...] }
     opt: { segment (s, Vorgabe 16), schritt (s, Vorgabe 8), fortschritt(i, n), abbrechen() -> bool } */
  KN.erkenne = async function (audio, modell, opt) {
    opt = opt || {};
    const p = modell.p, fs = p.fs, hop = p.hopSize;
    const seg = opt.segment || p.segmentSizeSeconds, step = opt.schritt || p.segmentHopSeconds;
    const padB = seg - step, padN = Math.ceil(padB * fs);
    const nSample = audio.length + 2 * padN;
    const xp = new Float32Array(nSample); xp.set(audio, padN);
    const startFrame = Math.floor(padB * fs / hop);
    let startPos = new Array(SPUR_SYMBOLE.length).fill(startFrame);
    const stepSize = Math.ceil(step * fs / hop) * hop, segSize = Math.ceil(seg * fs);
    const lastFrameIdx = Math.round(segSize / hop);
    const nSeg = Math.ceil(nSample / stepSize);
    const byType = new Map();
    // Netz-Aufgaben duerfen vorauslaufen (modell.parallel Segmente gleichzeitig, Vorgabe 1 = streng nacheinander). Das Netz haengt nicht
    // von startPos ab, nur Viterbi und Koepfe (die laufen immer der Reihe nach).
    const P = Math.max(1, modell.parallel || 1);
    const jobs = new Map();
    const starte = i0 => {
      if (jobs.has(i0)) return;
      const i = i0 * stepSize, j = Math.min(i + segSize, nSample);
      const slice = new Float32Array(segSize); slice.set(xp.subarray(i, j));
      let leer = true; for (let c = 0; c < slice.length; c++) if (slice[c] !== 0) { leer = false; break; }
      if (leer) { jobs.set(i0, Promise.resolve(null)); return; }   // reine Stille (Auffuellung): keine Noten, kein Netzlauf
      const { T, merkmale } = KN.merkmale(modell.M, slice);
      const pr = modell.laufHaupt(merkmale, T).then(netz => ({ T, netz }));
      pr.catch(() => {});
      jobs.set(i0, pr);
    };
    for (let si = 0; si < nSeg; si++) {
      if (opt.abbrechen && opt.abbrechen()) throw new Error('abgebrochen');
      if (opt.fortschritt) opt.fortschritt(si, nSeg);
      for (let k = si; k < Math.min(si + P, nSeg); k++) starte(k);
      const job = await jobs.get(si); jobs.delete(si);
      const beginTime = si * stepSize / fs - padB;
      let noten = [], letztes = new Array(SPUR_SYMBOLE.length).fill(0);
      if (job) ({ noten, letztes } = await KN.segmentNoten(modell, job.netz, job.T, startPos, lastFrameIdx));
      if (job) { if (modell.freigeben !== false) { KN.freigeben(job.netz.S); KN.freigeben(job.netz.ctx); } job.netz = null; }
      startPos = letztes.map(k => Math.max(k - Math.floor(stepSize / hop), 0));
      for (const e of noten) {
        e.start += beginTime; e.end += beginTime;
        e.start = Math.max(e.start, 0); e.end = Math.max(e.end, e.start);
      }
      for (const e of noten) {
        const list = byType.get(e.pitch);
        if (list && list.length) {
          const last = list[list.length - 1];
          if (e.start < last.end) {
            if (e.hasOnset) list[list.length - 1] = e;
            else { last.hasOffset = e.hasOffset; last.end = Math.max(e.end, last.end); }
            continue;
          }
        }
        if (e.hasOnset) { if (!list) byType.set(e.pitch, [e]); else list.push(e); }
      }
    }
    if (opt.fortschritt) opt.fortschritt(nSeg, nSeg);
    let all = [];
    for (const list of byType.values()) { if (list.length) list[list.length - 1].hasOffset = true; all = all.concat(list); }
    all = all.filter(e => e.hasOffset);
    all = KN.ueberlappungenLoesen(all);
    const mk = e => ({ start: e.start, end: e.end, pitch: e.pitch, velocity: e.velocity });
    return {
      noten: all.filter(e => e.pitch > 0).map(mk),
      pedal: all.filter(e => e.pitch === -64).map(mk),
      weich: all.filter(e => e.pitch === -67).map(mk),
    };
  };
})(globalThis.KN);
