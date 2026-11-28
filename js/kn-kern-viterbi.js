/* kn-kern-viterbi: Semi-CRF-Viterbi rueckwaerts fuer die Intervall-Werte S von Transkun (eigene Umsetzung nach dem MIT-Original
   transkun/CRF/NeuralSemiCRFInterval.py, viterbiBackward; Skip-Wert = 0). S: Float32Array [T(Ende)][T(Anfang)][nSpur], Zeile e,b,k = (e*T+b)*nSpur+k.
   Rechnet wie torch in float32 (Math.fround nach jeder Addition), Gleichstand entscheidet "Auslassen" vor dem ersten Intervall.
   Rueckgabe: je Spur eine Liste [anfang, ende] (Bildzeilen). forcedStart: je Spur Startposition (Vorgabe 0). */
globalThis.KN = globalThis.KN || {};
(function (KN) {
  'use strict';
  const fr = Math.fround;
  KN.viterbi = function (S, T, nSpur, forcedStart) {
    const result = [];
    const q = new Float32Array(T);
    const ptr = new Int32Array(T);
    const stride = T * nSpur;
    for (let k = 0; k < nSpur; k++) {
      const diagAt = j => S[(j * T + j) * nSpur + k];
      let d = diagAt(T - 1);
      q[T - 1] = d > 0 ? d : 0;
      for (let j = T - 2; j >= 0; j--) {
        let best = q[j + 1], sel = -1;
        let idx = (j + 1) * stride + j * nSpur + k;
        for (let e = j + 1; e < T; e++, idx += stride) {
          const v = fr(q[e] + S[idx]);
          if (v > best) { best = v; sel = e - (j + 1); }
        }
        ptr[j] = sel;
        d = diagAt(j);
        q[j] = fr(best + (d > 0 ? d : 0));
      }
      const cur = [];
      let j = forcedStart ? forcedStart[k] : 0;
      while (j < T - 1) {
        const sel = ptr[j];
        if (diagAt(j) > 0) cur.push([j, j]);
        if (sel < 0) j += 1;
        else { const i = sel + j + 1; cur.push([j, i]); j = i; }
      }
      if (diagAt(T - 1) > 0) cur.push([T - 1, T - 1]);
      result.push(cur);
    }
    return result;
  };
})(globalThis.KN);
