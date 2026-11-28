/* kn-kern-mel: Mel-Frontend fuer Transkun (eigene Umsetzung nach dem MIT-Original transkun/Util.py: makeFrame, Spectrum, MelSpectrum;
   Gain-Normalisierung aus ModelTransformer.processFramesBatch). Gleicher Code im Browser-Worker und in Node (Tests).
   Eingabe: Mono-Segment (Float32Array, schon auf die Segmentlaenge aufgefuellt). Ausgabe: Merkmale [T][229][6] (Float32Array). */
globalThis.KN = globalThis.KN || {};
(function (KN) {
  'use strict';

  /* Radix-2-FFT (komplex, N Potenz von 2), Tabellen je N einmal */
  function fftPlan(N) {
    const bits = Math.round(Math.log2(N));
    const rev = new Uint32Array(N);
    for (let i = 0; i < N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      rev[i] = r;
    }
    const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
    return { N, rev, cos, sin };
  }
  function fft(plan, re, im) {
    const { N, rev, cos, sin } = plan;
    for (let i = 0; i < N; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let start = 0; start < N; start += size) {
        for (let k = 0, tw = 0; k < half; k++, tw += step) {
          const a = start + k, b = a + half;
          const wr = cos[tw], wi = sin[tw];
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  /* Mel-Filterbank als Spalten mit Nichtnull-Bereich (die Dreiecke sind schmal): ein Eintrag je Mel-Bin */
  function melSpalten(f2m, nBins, nMels) {
    const sp = [];
    for (let m = 0; m < nMels; m++) {
      let lo = -1, hi = -1;
      for (let k = 0; k < nBins; k++) if (f2m[k * nMels + m] !== 0) { if (lo < 0) lo = k; hi = k; }
      if (lo < 0) { sp.push({ lo: 0, w: new Float64Array(0) }); continue; }
      const w = new Float64Array(hi - lo + 1);
      for (let k = lo; k <= hi; k++) w[k - lo] = f2m[k * nMels + m];
      sp.push({ lo, w });
    }
    return sp;
  }

  /* Mel-Modell: p = params.json, f2m [2049*229], windows [6*4096] */
  KN.melModell = function (p, f2m, windows) {
    const N = p.windowSize;
    return {
      p, N, plan: fftPlan(N), nBins: p.rfftBins, nMels: p.nMels, nWin: p.nWindows,
      windows: Float64Array.from(windows), spalten: melSpalten(f2m, p.rfftBins, p.nMels),
    };
  };

  /* makeFrame: Anzahl Rahmen, Auffuellung links/rechts (Nullen) */
  KN.rahmenZahl = function (n, hop) { return Math.ceil(n / hop) + 1; };

  /* Merkmale eines Segments. x = Float32Array (Laenge n), Rueckgabe { T, merkmale } */
  KN.merkmale = function (M, x) {
    const { N, nMels, nWin, nBins } = M;
    const hop = M.p.hopSize, n = x.length;
    const T = KN.rahmenZahl(n, hop);
    const lPad = N >> 1, rPad = (T - 1) * hop + (N >> 1) - n;
    const xp = new Float64Array(lPad + n + rPad);
    for (let i = 0; i < n; i++) xp[lPad + i] = x[i];
    // Gain-Normalisierung ueber alle Rahmen (torch.mean / unverzerrte torch.std ueber den ganzen Rahmen-Tensor)
    let s = 0, cnt = 0;
    for (let t = 0; t < T; t++) { const o = t * hop; for (let j = 0; j < N; j++) s += xp[o + j]; }
    cnt = T * N;
    const mean = s / cnt;
    let q = 0;
    for (let t = 0; t < T; t++) { const o = t * hop; for (let j = 0; j < N; j++) { const d = xp[o + j] - mean; q += d * d; } }
    const std = Math.sqrt(q / (cnt - 1));
    const inv = 1 / (std + 1e-8);
    const eps = M.p.eps, lnEps = Math.log(eps);
    const out = new Float32Array(T * nMels * nWin);
    const re = new Float64Array(N), im = new Float64Array(N);
    const P = [];
    for (let w = 0; w < nWin; w++) P.push(new Float64Array(nBins));
    const scale = 1 / N; // ortho: Betrag^2 / N
    const sp = M.spalten;
    for (let t = 0; t < T; t++) {
      const o = t * hop;
      for (let pr = 0; pr < nWin; pr += 2) {
        const wa = pr * N, wb = (pr + 1) * N;
        for (let j = 0; j < N; j++) {
          const v = (xp[o + j] - mean) * inv;
          re[j] = v * M.windows[wa + j]; im[j] = v * M.windows[wb + j];
        }
        fft(M.plan, re, im);
        const Pa = P[pr], Pb = P[pr + 1];
        for (let k = 0; k < nBins; k++) {
          const k2 = (N - k) & (N - 1);
          const zr = re[k], zi = im[k], cr = re[k2], ci = -im[k2];  // Z[k], conj(Z[N-k])
          const ar = 0.5 * (zr + cr), ai = 0.5 * (zi + ci);          // X_a = (Z + conj(Z'))/2
          const br = 0.5 * (zi - ci), bi = -0.5 * (zr - cr);         // X_b = (Z - conj(Z'))/(2i)
          Pa[k] = (ar * ar + ai * ai) * scale; Pb[k] = (br * br + bi * bi) * scale;
        }
      }
      for (let m = 0; m < nMels; m++) {
        const { lo, w } = sp[m];
        for (let wi = 0; wi < nWin; wi++) {
          const Pw = P[wi];
          let a = 0;
          for (let k = 0; k < w.length; k++) a += Pw[lo + k] * w[k];
          out[(t * nMels + m) * nWin + wi] = (Math.log(a + eps) - lnEps) / (-lnEps);
        }
      }
    }
    return { T, merkmale: out };
  };
})(globalThis.KN);
