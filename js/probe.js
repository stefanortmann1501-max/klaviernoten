/* probe: Test-Seite fuer Mikrofon, Aufnahme und Erkennung auf dem Handy. Nutzt unveraendert die Bausteine des Programms
   (kn-ablage, kn-audio, im Worker kn-kern-mel, kn-kern-viterbi, kn-kern-erkennung, kn-worker). Alles rechnet auf dem Geraet. */
(function () {
  'use strict';
  const VERSION = 'Probe 0.2';
  const $ = id => document.getElementById(id);
  const SCHMAL = ' ';
  const M = { geraet: {}, mikro: null, live: { toene: [], verzug: [] }, aufnahme: null, erkennung: [] };
  const S = { modell: null, modellLaden: null, audio: null, dauer: 0, arbeiter: null, laeuft: false, lauf: 0, sperre: null, schaltet: false, mikroStartet: false, prueft: false, ruhe: false, sperreFrei: null, abbruchRuf: null };

  /* ---------- kleine Helfer ---------- */
  const zahl = (x, n) => (x == null || !isFinite(x)) ? '–' : x.toLocaleString('de-DE', { minimumFractionDigits: n || 0, maximumFractionDigits: n || 0 });
  const mb = b => zahl(b / 1048576, b < 10485760 ? 1 : 0) + SCHMAL + 'MB';
  const sek = ms => zahl(ms / 1000, ms < 9950 ? 1 : 0) + SCHMAL + 's';
  const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const db = x => x > 0 ? 20 * Math.log10(x) : -Infinity;
  /* dB als Text: Minuszeichen U+2212, kein „−0“, alles unter −100 dB ist Stille */
  const dbZahl = (d, n) => { if (!isFinite(d) || d < -100) return 'unter −100'; const f = Math.pow(10, n || 0), r = Math.round(d * f) / f; return (r < 0 ? '−' : '') + zahl(Math.abs(r), n || 0); };
  const dbText = (d, n) => (!isFinite(d) || d < -100 ? 'Stille (unter −100' + SCHMAL + 'dB)' : dbZahl(d, n) + SCHMAL + 'dB');
  const toene = n => n + SCHMAL + (n === 1 ? 'Ton' : 'Töne');
  const uhr = ms => { const d = new Date(ms); return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); };
  const janein = b => b ? 'ja' : 'nein';
  function lies(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function merke(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* gilt nur fuer diesen Besuch */ } }
  function vergiss(k) { try { localStorage.removeItem(k); } catch (e) { /* egal */ } }
  function werte(id, zeilen) {
    const dl = $(id); dl.textContent = '';
    for (const z of zeilen) {
      if (!z) continue;
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = z[0]; dd.textContent = z[1]; if (z[2]) dd.className = z[2];
      dl.append(dt, dd);
    }
  }
  function meldung(id, text, technik) {
    const el = $(id); el.textContent = '';
    if (!text) { el.hidden = true; return; }
    el.append(text);
    if (technik) { const t = document.createElement('span'); t.className = 'technik'; t.textContent = technik; el.append(t); }
    el.hidden = false;
  }

  /* ---------- Ansicht hell / dunkel ---------- */
  function look() { return document.documentElement.getAttribute('data-look') === 'dunkel' ? 'dunkel' : 'hell'; }
  function lookZeigen() {
    for (const b of $('wahl-look').querySelectorAll('button')) { const an = b.dataset.wert === look(); b.setAttribute('aria-checked', String(an)); b.tabIndex = an ? 0 : -1; }
    try { const f = getComputedStyle(document.documentElement).getPropertyValue('--page').trim(); if (f) $('theme-farbe').setAttribute('content', f); } catch (e) { /* egal */ }
    walzeZeichnen();
  }
  function lookSetzen(wert) { document.documentElement.setAttribute('data-look', wert); merke('klaviernoten-probe-look', wert); lookZeigen(); }
  $('wahl-look').addEventListener('click', e => { const b = e.target.closest('button'); if (b) lookSetzen(b.dataset.wert); });
  $('wahl-look').addEventListener('keydown', e => {   // Auswahlgruppe: Pfeiltasten wechseln und nehmen den Fokus mit
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) < 0) return;
    e.preventDefault(); lookSetzen(look() === 'hell' ? 'dunkel' : 'hell');
    const b = $('wahl-look').querySelector('button[aria-checked="true"]'); if (b) b.focus();
  });

  /* Zahl der Rechen-Threads: dieselbe Regel wie im Rechen-Worker des Programms */
  function threads() { return self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1; }

  /* ---------- 1 Geraet ---------- */
  function wasmSimd() {
    try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; }
  }
  async function geraetLesen() {
    const n = navigator, g = M.geraet;
    g.browser = n.userAgent;
    g.kerne = n.hardwareConcurrency || null;
    g.speicher = n.deviceMemory || null;
    g.sicher = !!window.isSecureContext;
    g.app = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || n.standalone === true;
    g.isoliert = !!self.crossOriginIsolated;
    g.simd = wasmSimd();
    g.mikroApi = !!(n.mediaDevices && n.mediaDevices.getUserMedia);
    g.rekorder = !!window.MediaRecorder;
    g.fenster = window.innerWidth + ' × ' + window.innerHeight + ', Faktor ' + zahl(window.devicePixelRatio || 1, 2).replace(/,?0+$/, '');
    geraetZeigen();
    try {
      if (n.userAgentData && n.userAgentData.getHighEntropyValues) {
        const h = await n.userAgentData.getHighEntropyValues(['model', 'platformVersion']);
        g.modell = [h.model, n.userAgentData.platform, h.platformVersion].filter(Boolean).join(', ');
      }
    } catch (e) { /* nicht jeder Browser nennt das Geraet */ }
    try {
      if (n.storage && n.storage.estimate) { const s = await n.storage.estimate(); g.platzFrei = (s.quota || 0) - (s.usage || 0); }
    } catch (e) { /* egal */ }
    geraetZeigen();
  }
  function browserKurz(ua) {
    const m = ua.match(/(Firefox|FxiOS|EdgA?|SamsungBrowser|OPR|CriOS|Chrome|Version)\/(\d+)/);
    const namen = { FxiOS: 'Firefox', EdgA: 'Edge', Edg: 'Edge', SamsungBrowser: 'Samsung Internet', OPR: 'Opera', CriOS: 'Chrome', Version: 'Safari' };
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return (m ? (namen[m[1]] || m[1]) + ' ' + m[2] : 'unbekannt') + (os ? ' auf ' + os : '');
  }
  function geraetZeigen() {
    const g = M.geraet;
    werte('geraet-werte', [
      ['Browser', browserKurz(g.browser || '')],
      g.modell ? ['Gerät', g.modell] : null,
      ['Rechenkerne', g.kerne ? String(g.kerne) : 'nicht genannt'],
      ['Arbeitsspeicher', g.speicher ? (g.speicher >= 8 ? 'mindestens 8' : zahl(g.speicher, g.speicher < 1 ? 2 : 0)) + SCHMAL + 'GB (Angabe des Browsers)' : 'nicht genannt'],
      g.platzFrei != null ? ['Platz für das Modell', g.platzFrei > 70035423 * 1.5 ? 'reicht (' + mb(g.platzFrei) + ' frei)' : 'knapp (' + mb(g.platzFrei) + ' frei)', g.platzFrei > 70035423 * 1.5 ? 'gut' : 'achtung'] : null,
      ['Sichere Verbindung', g.sicher ? 'ja' : 'nein, das Mikrofon geht so nicht', g.sicher ? 'gut' : 'schlecht'],
      ['Mikrofon im Browser', g.mikroApi && g.rekorder ? 'vorhanden' : 'fehlt', g.mikroApi && g.rekorder ? 'gut' : 'schlecht'],
      ['Schnelles Rechnen (SIMD)', g.simd ? 'ja' : 'nein, die Erkennung läuft hier nicht', g.simd ? 'gut' : 'schlecht'],
      ['Rechnet mit', threads() > 1 ? threads() + ' Kernen gleichzeitig' : 'einem Kern'],
      ['Als App geöffnet', janein(g.app)],
    ]);
    ergebnisSchreiben();
  }

  /* ---------- 2 Mikrofon live ---------- */
  const TON_NAMEN = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'B', 'H'];
  const STRICHE = ['', '′', '″', '‴', '⁗', '⁵'];
  function tonName(midi) {
    const pc = ((midi % 12) + 12) % 12, okt = Math.floor(midi / 12) - 1;   // okt 4 = eingestrichene Oktave (c′ = 60)
    const n = TON_NAMEN[pc];
    if (okt >= 3) return n.toLowerCase() + (STRICHE[okt - 3] || '');
    if (okt === 2) return n;
    return n + (okt === 1 ? '₁' : '₂');
  }
  /* Grundton eines einzelnen Tons (normierte Differenzfunktion nach McLeod/Wyvill). Lange Perioden (tiefe Toene) werden auf halber Abtastrate
     gerechnet, kurze Perioden (hohe Toene ab etwa 900 Hz) auf voller Abtastrate, damit auch die hoechsten Tasten genau liegen. null = kein klarer Ton. */
  function nsdf(x, n, maxLag) {
    const W = n - maxLag, q = new Float64Array(n + 1); for (let i = 0; i < n; i++) q[i + 1] = q[i] + x[i] * x[i];
    const a0 = q[W]; if (W < 64 || a0 / W < 1e-7) return null;
    const d = new Float32Array(maxLag + 1);
    for (let t = 0; t <= maxLag; t++) { let ac = 0; for (let i = 0; i < W; i++) ac += x[i] * x[i + t]; const m = a0 + (q[W + t] - q[t]); d[t] = m > 0 ? 2 * ac / m : 0; }
    return d;
  }
  function tonhoehe(buf, fs) {
    const n2 = buf.length >> 1, x = new Float32Array(n2);
    for (let i = 0; i < n2; i++) x[i] = (buf[2 * i] + buf[2 * i + 1]) * 0.5;
    const fs2 = fs / 2, max2 = Math.min(n2 >> 1, Math.ceil(fs2 / 26));
    const nV = Math.min(buf.length, 2048), maxV = Math.ceil(fs / 900) + 1, RAND = 4, FEIN = 4;
    const d2 = nsdf(x, n2, max2), dR = nsdf(buf.subarray(buf.length - nV), nV, maxV + RAND);
    if (!d2 || !dR) return null;
    // kurze Perioden (hohe Toene) liegen zwischen zwei Abtastwerten: die Kurve dort viermal feiner auswerten (Lanczos-Zwischenwerte)
    const dV = new Float32Array((maxV - 1) * FEIN + 2);
    for (let k = 0; k < dV.length; k++) {
      const pos = k / FEIN, g = Math.floor(pos);
      if (pos === g) { dV[k] = dR[g]; continue; }
      let s = 0, ws = 0;
      for (let j = g - RAND + 1; j <= g + RAND; j++) { const u = (pos - j) * Math.PI, w = Math.sin(u) / u * (Math.sin(u / RAND) / (u / RAND)); s += w * dR[Math.abs(j)]; ws += w; }
      dV[k] = s / ws;
    }
    // eine Folge nach der Periodenlaenge: erst die volle Rate (fein), dann die halbe Rate
    const P = [];
    for (let t = 1; t <= (maxV - 1) * FEIN; t++) P.push({ t, d: dV, rate: fs * FEIN });
    for (let t = Math.floor((maxV - 1) / 2) + 1; t < max2; t++) P.push({ t, d: d2, rate: fs2 });
    const wert = k => P[k].d[P[k].t];
    // Maxima je positivem Abschnitt nach dem ersten Nulldurchgang
    const spitzen = []; let k = 0; while (k < P.length && wert(k) > 0) k++;
    while (k < P.length) {
      while (k < P.length && wert(k) <= 0) k++;
      let best = -1, bk = -1;
      while (k < P.length && wert(k) > 0) { if (wert(k) > best) { best = wert(k); bk = k; } k++; }
      if (bk >= 0 && bk < P.length - 1) spitzen.push(bk);
    }
    if (!spitzen.length) return null;
    let hoch = 0; for (const s of spitzen) hoch = Math.max(hoch, wert(s));
    const wahl = spitzen.find(s => wert(s) >= 0.9 * hoch && P[s].t / P[s].rate >= 1 / 4500); if (wahl == null) return null;
    const e = P[wahl], y0 = e.d[e.t - 1], y1 = e.d[e.t], y2 = e.d[e.t + 1], nen = y0 - 2 * y1 + y2;
    const versatz = nen ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / nen)) : 0;
    return { f: e.rate / (e.t + versatz), klar: y1 };
  }

  const L = { strom: null, ac: null, analyser: null, puffer: null, takt: null, letzter: null, gleich: 0, anzeige: null, leise: 3, onset: 0, grund: null };
  const MIKRO_FEHLER = {
    NotAllowedError: 'Das Mikrofon ist nicht erlaubt. Tippe in der Adresszeile auf das Schloss oder die Regler, erlaube dort das Mikrofon und versuche es noch einmal.',
    NotFoundError: 'Der Browser findet kein Mikrofon an diesem Gerät.',
    NotReadableError: 'Das Mikrofon ist gerade belegt, zum Beispiel durch ein Telefonat oder eine andere App. Schließe sie und versuche es noch einmal.',
    SecurityError: 'Diese Seite darf das Mikrofon hier nicht benutzen. Öffne sie direkt im Browser über ihre https-Adresse.',
  };
  function mikroFehlerText(e) {
    const n = e && e.name === 'PermissionDeniedError' ? 'NotAllowedError' : e && e.name === 'DevicesNotFoundError' ? 'NotFoundError' : e && e.name;
    return MIKRO_FEHLER[n] || 'Das Mikrofon lässt sich nicht einschalten.';
  }
  async function mikroAn() {
    meldung('mikro-meldung', '');
    if (!M.geraet.mikroApi) { meldung('mikro-meldung', 'Dieser Browser gibt einer Seite kein Mikrofon.'); return; }
    if (A.lauf || A.startet || S.mikroStartet) return;
    S.mikroStartet = true; knoepfe();
    const AC = window.AudioContext || window.webkitAudioContext;
    let strom;
    try {
      strom = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      S.mikroStartet = false; knoepfe();
      M.mikro = { fehler: (e && e.name) || String(e), zeit: Date.now() };
      meldung('mikro-meldung', mikroFehlerText(e), 'Technisch: ' + ((e && e.name) || 'Fehler') + (e && e.message ? ' (' + e.message + ')' : ''));
      ergebnisSchreiben(); return;
    }
    try {
      L.strom = strom; L.ac = new AC();
      if (L.ac.state === 'suspended') { try { await L.ac.resume(); } catch (e) { /* egal */ } }
      const quelle = L.ac.createMediaStreamSource(strom);
      L.analyser = L.ac.createAnalyser(); L.analyser.fftSize = 4096; L.analyser.smoothingTimeConstant = 0;
      quelle.connect(L.analyser); L.puffer = new Float32Array(L.analyser.fftSize);
      const spur = strom.getAudioTracks()[0], e = (spur.getSettings && spur.getSettings()) || {};
      M.mikro = {
        name: spur.label || '', echo: e.echoCancellation, rausch: e.noiseSuppression, agc: e.autoGainControl, rate: e.sampleRate || null, kanaele: e.channelCount || null,
        kontextRate: L.ac.sampleRate, latenz: (typeof e.latency === 'number' ? e.latency : null), basisLatenz: (typeof L.ac.baseLatency === 'number' ? L.ac.baseLatency : null),
        spitze: 0, grund: null, zeit: Date.now(),
      };
      M.live = { toene: [], verzug: [] };
      spur.addEventListener('ended', () => { if (L.strom === strom) { mikroAus(); meldung('mikro-meldung', 'Das Mikrofon wurde vom Gerät beendet. Bitte neu einschalten.'); } });
    } catch (e) {
      try { strom.getTracks().forEach(t => t.stop()); } catch (x) { /* egal */ }
      L.strom = null; S.mikroStartet = false; knoepfe();
      meldung('mikro-meldung', 'Das Mikrofon ist an, aber der Browser kann den Ton nicht auswerten.', 'Technisch: ' + (e && e.message || e));
      return;
    }
    L.letzter = null; L.gleich = 0; L.anzeige = null; L.leise = 3; L.onset = 0; L.grundWerte = [];
    $('live-verlauf').textContent = '';
    S.mikroStartet = false; knoepfe();
    $('mikro-bereich').hidden = false; $('mikro-an').hidden = true; $('mikro-aus').hidden = false;
    mikroZeigen();
    L.takt = setInterval(liveTakt, 40);
  }
  function mikroAus() {
    if (L.takt) { clearInterval(L.takt); L.takt = null; }
    try { L.strom && L.strom.getTracks().forEach(t => t.stop()); } catch (e) { /* egal */ }
    try { L.ac && L.ac.close(); } catch (e) { /* egal */ }
    L.strom = null; L.ac = null; L.analyser = null;
    $('mikro-an').hidden = false; $('mikro-aus').hidden = true;
    $('live-pegel').style.width = '0'; $('live-db').textContent = '–'; $('live-ton').textContent = '–'; $('live-neben').textContent = 'Mikrofon ist aus';
  }
  const pegelGemessen = m => m.grund != null || m.spitze > 0;
  const einAus = (v, gutWenn) => v === undefined ? ['nicht genannt', ''] : [v ? 'an' : 'aus', v === gutWenn ? 'gut' : 'achtung'];
  function mikroZeigen() {
    const m = M.mikro; if (!m || m.fehler) return;
    const med = M.live.verzug.length ? median(M.live.verzug) : null;
    const e = einAus(m.echo, false), r = einAus(m.rausch, false), a = einAus(m.agc, false);
    werte('mikro-werte', [
      m.name ? ['Mikrofon', m.name] : null,
      ['Echo-Unterdrückung', e[0], e[1]],
      ['Rausch-Unterdrückung', r[0], r[1]],
      ['Automatische Lautstärke', a[0], a[1]],
      ['Abtastrate', zahl((m.rate || m.kontextRate) / 1000, 1) + SCHMAL + 'kHz'],
      ['Lautester Moment', pegelGemessen(m) ? dbText(db(m.spitze)) + (m.spitze >= 0.99 ? ', übersteuert' : '') : 'noch nicht gemessen', m.spitze >= 0.99 ? 'achtung' : ''],
      ['Ruhe im Raum', m.grund != null ? dbText(db(m.grund)) : 'noch nicht gemessen'],
      ['Ton erkannt nach', med != null ? 'etwa ' + zahl(med, 0) + SCHMAL + 'ms (' + toene(M.live.verzug.length) + ')' : 'noch nicht gemessen'],
    ]);
  }
  const median = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  let zeigeZaehler = 0;
  function liveTakt() {
    if (!L.analyser) return;
    const buf = L.puffer, m = M.mikro; L.analyser.getFloatTimeDomainData(buf);
    let q = 0, sp = 0; for (let i = 0; i < buf.length; i++) { const v = buf[i]; q += v * v; const b = v < 0 ? -v : v; if (b > sp) sp = b; }
    const rms = Math.sqrt(q / buf.length);
    let qk = 0; for (let i = buf.length - 512; i < buf.length; i++) qk += buf[i] * buf[i];
    const kurz = Math.sqrt(qk / 512), jetzt = performance.now();
    if (sp > m.spitze) m.spitze = sp;
    // Grundpegel: laufendes Minimum der letzten Messungen (rund 4 s)
    L.grundWerte.push(rms); if (L.grundWerte.length > 100) L.grundWerte.shift();
    if (L.grundWerte.length >= 25) { let mn = Infinity; for (const v of L.grundWerte) if (v < mn) mn = v; m.grund = m.grund == null ? mn : Math.min(m.grund, mn); }
    const d = db(rms);
    $('live-pegel').style.width = Math.max(0, Math.min(100, (d + 60) / 60 * 100)) + '%'; $('live-db').textContent = dbText(d);
    // Einsatz: nach Ruhe springt der Kurzpegel deutlich hoch
    const schwelle = Math.max(0.004, Math.min(0.05, (m.grund || 0) * 4));   /* gedeckelt: auch in lauter Umgebung wird weiter nach Toenen gesucht */
    if (kurz < schwelle * 0.6) L.leise++; else { if (L.leise >= 3 && kurz > schwelle) L.onset = jetzt; L.leise = 0; }
    const t = rms > schwelle * 0.7 ? tonhoehe(buf, L.ac.sampleRate) : null;
    let midi = null, cent = 0;
    if (t && t.klar >= 0.8 && t.f >= 26 && t.f <= 4300) { const genau = 69 + 12 * Math.log2(t.f / 440); midi = Math.round(genau); cent = Math.round((genau - midi) * 100); }
    if (midi != null && midi === L.letzter) L.gleich++; else { L.gleich = midi != null ? 1 : 0; L.letzter = midi; }
    if (midi != null && L.gleich >= 2) {
      $('live-ton').textContent = tonName(midi);
      $('live-neben').textContent = zahl(t.f, t.f < 200 ? 1 : 0) + SCHMAL + 'Hz, ' + (cent > 0 ? '+' : cent < 0 ? '−' : '±') + Math.abs(cent) + SCHMAL + 'Cent';
      if (L.anzeige !== midi) {
        L.anzeige = midi;
        M.live.toene.push(midi); if (M.live.toene.length > 200) M.live.toene.shift();
        const li = document.createElement('li'); li.textContent = tonName(midi); const v = $('live-verlauf'); v.append(li); while (v.children.length > 12) v.firstChild.remove();
        if (L.onset) { const dt = jetzt - L.onset; if (dt < 1500) { M.live.verzug.push(Math.round(dt)); if (M.live.verzug.length > 40) M.live.verzug.shift(); } L.onset = 0; }
        ergebnisSchreiben();
      }
    } else if (midi == null && L.leise >= 6) { L.anzeige = null; $('live-neben').textContent = d < -45 ? 'Stille' : 'kein einzelner Ton'; }
    else if (midi == null && L.gleich === 0 && rms > schwelle * 2 && !t) { L.anzeige = null; $('live-neben').textContent = 'kein einzelner Ton'; }
    if (++zeigeZaehler % 12 === 0) mikroZeigen();
  }
  $('mikro-an').addEventListener('click', mikroAn);
  $('mikro-aus').addEventListener('click', () => { mikroAus(); ergebnisSchreiben(); });

  /* ---------- 3 Aufnahme ---------- */
  const A = { lauf: null, takt: null, url: null, startet: false };
  /* Ein Ort fuer alle Sperren: waehrend Aufnahme oder Erkennung ist nur bedienbar, was dazu passt */
  function knoepfe() {
    const auf = !!A.lauf || A.startet, rechnet = S.laeuft, halt = S.prueft || S.ruhe;   // halt: Spur wird geprueft oder kurze Ruhe nach „Abbrechen“
    $('aufnahme-start').disabled = auf || rechnet || S.mikroStartet;
    $('erkennen-beispiel').disabled = auf || rechnet || halt;
    $('erkennen-aufnahme').disabled = auf || rechnet || halt || !S.audio;
    $('erkennen-abbruch').hidden = !rechnet;
    $('mehrkern').disabled = auf || rechnet || S.schaltet || halt;
    $('mikro-an').disabled = auf || S.mikroStartet;
  }
  const AUFNAHME_S = 10;
  async function aufnahmeStart() {
    meldung('aufnahme-meldung', '');
    if (A.lauf || A.startet || S.laeuft || S.mikroStartet) return;
    if (L.strom) mikroAus();   // ein Mikrofon-Zugriff zur Zeit
    A.startet = true; knoepfe();
    try { A.lauf = await KN_AUDIO.aufnahmeStarten(); }
    catch (e) {
      A.startet = false; knoepfe();
      const texte = { gesperrt: MIKRO_FEHLER.SecurityError, abgelehnt: MIKRO_FEHLER.NotAllowedError, fehlt: MIKRO_FEHLER.NotFoundError, unterstuetzt: 'Dieser Browser kann nicht aufnehmen.' };
      const belegt = /NotReadable|TrackStart|AbortError/.test(e && e.message || '');
      M.aufnahme = { fehler: e && e.message || String(e), zeit: Date.now() };
      meldung('aufnahme-meldung', texte[e && e.art] || (belegt ? MIKRO_FEHLER.NotReadableError : 'Die Aufnahme lässt sich nicht starten.'), 'Technisch: ' + (e && e.message || e));
      ergebnisSchreiben(); return;
    }
    A.startet = false; knoepfe();
    $('aufnahme-zeile').hidden = false; $('aufnahme-bereich').hidden = true;
    A.takt = setInterval(() => {
      if (!A.lauf) return;
      const d = A.lauf.dauer();
      $('aufnahme-zeit').textContent = mmss(d) + ' von ' + mmss(AUFNAHME_S); $('aufnahme-pegel').style.width = Math.round(A.lauf.pegel() * 100) + '%';
      if (d >= AUFNAHME_S) aufnahmeStopp();
    }, 100);
  }
  async function aufnahmeStopp() {
    const a = A.lauf; if (!a) return; A.lauf = null; clearInterval(A.takt);
    $('aufnahme-zeile').hidden = true;
    try {
      const blob = await a.stop();
      const r = await KN_AUDIO.ausBlob(blob, 'Aufnahme');
      const x = r.audio, fs = KN_AUDIO.ZIEL, rahmen = Math.round(fs * 0.05), pegel = [];
      let sp = 0, voll = 0;
      for (let i = 0; i < x.length; i++) { const b = Math.abs(x[i]); if (b > sp) sp = b; if (b >= 0.99) voll++; }
      for (let o = 0; o + rahmen <= x.length; o += rahmen) { let q = 0; for (let i = o; i < o + rahmen; i++) q += x[i] * x[i]; pegel.push(Math.sqrt(q / rahmen)); }
      pegel.sort((p, q) => p - q);
      const leise = pegel.length ? pegel[Math.floor(pegel.length * 0.1)] : 0, laut = pegel.length ? pegel[Math.floor(pegel.length * 0.95)] : 0;
      M.aufnahme = { dauer: r.dauer, format: blob.type || 'unbekannt', bytes: blob.size, spitze: sp, vollAnteil: x.length ? voll / x.length : 0, leise, laut, zeit: Date.now() };
      S.audio = x; S.dauer = r.dauer;
      if (A.url) URL.revokeObjectURL(A.url);
      A.url = URL.createObjectURL(blob); $('aufnahme-ton').src = A.url; $('aufnahme-ton').hidden = false;
      aufnahmeZeigen();
      $('aufnahme-bereich').hidden = false;
    } catch (e) {
      M.aufnahme = { fehler: e && e.message || String(e), zeit: Date.now() };
      meldung('aufnahme-meldung', 'Die Aufnahme konnte nicht gelesen werden.', 'Technisch: ' + (e && e.message || e));
    }
    knoepfe(); mehrkernZeigen(); $('aufnahme-start').textContent = 'Noch einmal aufnehmen';
    ergebnisSchreiben();
  }
  function aufnahmeUrteil(a) {
    if (a.vollAnteil > 0.001) return ['übersteuert: Handy etwas weiter weg legen', 'achtung'];
    if (db(a.spitze) < -100) return ['Stille: das Mikrofon hat nichts aufgenommen', 'schlecht'];
    if (db(a.spitze) < -30) return ['sehr leise: Handy näher ans Klavier legen', 'achtung'];
    if (db(a.laut) - db(a.leise) < 12) return ['viel Nebengeräusch oder durchgehend gespielt', 'achtung'];
    return ['passt', 'gut'];
  }
  function aufnahmeZeigen() {
    const a = M.aufnahme; if (!a || a.fehler) return;
    const u = aufnahmeUrteil(a);
    werte('aufnahme-werte', [
      ['Länge', zahl(a.dauer, 1) + SCHMAL + 's'],
      ['Lautester Moment', dbText(db(a.spitze))],
      ['Laute Stellen', dbText(db(a.laut))],
      ['Leise Stellen', dbText(db(a.leise))],
      ['Pegel', u[0], u[1]],
      ['Format', a.format.replace(/;.*/, '') + ', ' + zahl(a.bytes / 1024, 0) + SCHMAL + 'kB'],
    ]);
  }
  $('aufnahme-start').addEventListener('click', aufnahmeStart);
  $('aufnahme-stopp').addEventListener('click', aufnahmeStopp);

  /* ---------- 4 Erkennung ---------- */
  function fortschritt(text, anteil, zeit, zusatz) {
    $('fortschritt').hidden = false; $('fortschritt-text').textContent = text + (zusatz ? ' ' + zusatz : ''); $('fortschritt-zeit').textContent = zeit || '';
    S.stand = text;
    const p = Math.round(Math.max(0, Math.min(1, anteil)) * 100); $('balken-fuellung').style.width = p + '%'; $('balken').setAttribute('aria-valuenow', String(p));
  }
  function zustand(an) { S.laeuft = an; knoepfe(); }
  async function wachBleiben() { try { if (navigator.wakeLock) S.sperre = await navigator.wakeLock.request('screen'); } catch (e) { S.sperre = null; } }
  function wachEnde() { try { S.sperre && S.sperre.release(); } catch (e) { /* egal */ } S.sperre = null; }
  function arbeiterEnde() { if (S.arbeiter) { try { S.arbeiter.terminate(); } catch (e) { /* egal */ } S.arbeiter = null; } }
  /* Zahl der Netz-Laeufe fuer eine Aufnahme, gerechnet wie im Kern: Abschnitte von 16 s im Abstand von rund 8 s (auf ganze Rahmen gerundet),
     davor und danach 8 s Auffuellung; Abschnitte, die nur Auffuellung enthalten, werden uebersprungen */
  function netzLaeufe(dauer, p) {
    const fs = p.fs, hop = p.hopSize, vor = Math.ceil((p.segmentSizeSeconds - p.segmentHopSeconds) * fs), laenge = Math.round(dauer * fs);
    const schritt = Math.ceil(p.segmentHopSeconds * fs / hop) * hop, seg = Math.ceil(p.segmentSizeSeconds * fs), n = Math.ceil((laenge + 2 * vor) / schritt);
    let k = 0; for (let i = 0; i < n; i++) { const a = i * schritt, b = a + seg; if (b > vor && a < vor + laenge) k++; }
    return Math.max(1, k);
  }
  /* Spur des laufenden Versuchs: bricht die Seite mitten im Rechnen ab (neu geladen oder vom Handy beendet), steht das beim naechsten Oeffnen im Ergebnis */
  const SPUR = 'klaviernoten-probe-lauf';
  function spurSetzen(mess, t0) { merke(SPUR, JSON.stringify({ quelle: mess.quelle, zeit: mess.zeit, threads: mess.threads, audioDauer: mess.audioDauer || null, start: t0, zuletzt: Date.now(), stand: S.stand || '' })); }

  /* Sperre fuer das Rechnen (Web Locks): Es rechnet immer nur ein Fenster dieser Seite. Endet ein Fenster, gibt der Browser seine Sperre frei.
     Ergebnis: eine Funktion zum Freigeben, oder null, wenn ein anderes Fenster gerade rechnet. Kennt der Browser keine Sperren, gilt sie als frei. */
  function sperreNehmen() {
    if (!(navigator.locks && navigator.locks.request)) return Promise.resolve(() => {});
    return new Promise(fertig => {
      navigator.locks.request(SPUR, { ifAvailable: true }, sperre => (sperre ? new Promise(frei => fertig(frei)) : fertig(null))).catch(() => fertig(() => {}));
    });
  }

  async function erkennen(quelle) {
    if (S.laeuft || S.prueft || S.ruhe) return;
    meldung('erkennung-meldung', ''); $('erkennung-status').textContent = '';
    zustand(true);
    const lauf = ++S.lauf, frei = await sperreNehmen();
    if (lauf !== S.lauf) { if (frei) frei(); return; }   // inzwischen abgebrochen
    if (!frei) { zustand(false); meldung('erkennung-meldung', 'In einem anderen Fenster dieser Seite läuft gerade eine Erkennung. Warte, bis sie fertig ist, oder schließe das andere Fenster.'); return; }
    S.sperreFrei = frei;
    $('erkennung-bereich').hidden = true;
    if (L.strom) mikroAus();
    const t0 = performance.now(), start = Date.now();
    wachBleiben().then(() => { if (lauf !== S.lauf || !S.laeuft) wachEnde(); });
    const zeit = () => mmss((performance.now() - t0) / 1000);
    const gueltig = () => { if (lauf !== S.lauf) throw new Error('abgebrochen'); };
    const mess = { quelle, zeit: new Date().toISOString(), threads: threads() };
    S.stand = ''; spurSetzen(mess, start);
    const uhrTakt = setInterval(() => { if (lauf !== S.lauf) { clearInterval(uhrTakt); return; } $('fortschritt-zeit').textContent = zeit(); spurSetzen(mess, start); }, 1000);
    try {
      let audio, dauer;
      if (quelle === 'beispiel') {
        fortschritt('Beispiel laden …', 0.01, zeit());
        const r = await fetch(BEISPIEL_PRUEFUNG.url); if (!r.ok) throw new Error('Beispiel nicht erreichbar (' + r.status + ')');
        const b = await KN_AUDIO.ausBlob(await r.blob(), 'Beispiel'); audio = b.audio; dauer = b.dauer;
      } else { audio = S.audio; dauer = S.dauer; }
      gueltig();
      mess.audioDauer = dauer;
      const tL = performance.now();
      fortschritt(S.modell ? 'Modell ist schon geladen …' : 'Modell laden …', 0.02, zeit());
      if (!S.modell) {
        // ein Laden zur Zeit: ein abgebrochener Versuch laesst das Laden weiterlaufen, der naechste wartet darauf statt doppelt zu laden
        if (!S.modellLaden) { const anzeige = { f: null }; S.modellAnzeige = anzeige; S.modellLaden = KN_ABLAGE.laden((text, anteil, cache) => { if (anzeige.f) anzeige.f(text, anteil, cache); }).then(mo => { S.modell = mo; return mo; }).finally(() => { S.modellLaden = null; }); }
        S.modellAnzeige.f = (text, anteil, cache) => { if (lauf === S.lauf) fortschritt(text, 0.02 + anteil * 0.28, zeit(), cache ? '' : '(' + mb(70035423) + ', nur beim ersten Mal)'); };
        try { await S.modellLaden; } catch (e) { throw Object.assign(new Error(e && e.message || String(e)), { art: 'modell' }); }
        mess.modellAusSpeicher = !!S.modell.ausCache; mess.ladenMs = Math.round(performance.now() - tL);
      } else { mess.modellAusSpeicher = true; mess.ladenMs = 0; mess.schonGeladen = true; }
      gueltig();
      const m = S.modell;
      mess.laeufe = netzLaeufe(dauer, m.paramsObjekt); mess.laeufe180 = netzLaeufe(180, m.paramsObjekt);
      const w = new Worker('js/kn-arbeiter.js'); S.arbeiter = w;
      fortschritt('Rechenkern vorbereiten …', 0.31, zeit());
      const antwort = await new Promise((ja, nein) => {
        S.abbruchRuf = () => nein(new Error('abgebrochen'));   // „Abbrechen“ beendet das Warten, damit der Lauf sauber zu Ende geht
        w.onmessage = e => {
          const d = e.data;
          if (d.typ === 'status') fortschritt(d.text, 0.33, zeit());
          else if (d.typ === 'fortschritt') fortschritt('Erkennen: Abschnitt ' + Math.min(d.i + 1, mess.laeufe) + ' von ' + mess.laeufe, 0.35 + 0.65 * Math.min(1, d.i / mess.laeufe), zeit());
          else if (d.typ === 'fertig') ja(d);
          else if (d.typ === 'fehler') nein(new Error(d.text));
        };
        w.onerror = e => nein(new Error(e.message || 'Fehler im Rechenkern'));
        const au = audio.slice(), kb = m.koepfe.slice(0), fb = m.f2m.slice(0), wb = m.fenster.slice(0), hb = m.haupt.slice(0), ow = m.ortwasm.slice(0);
        w.postMessage({ typ: 'start', ort: ORT_URLS, wasmBinary: ow, haupt: hb, koepfe: kb, f2m: fb, fenster: wb, params: m.paramsObjekt, audio: au, segment: null, optim: 'all', ports: [] }, [au.buffer, kb, fb, wb, hb, ow]);
      });
      gueltig();
      arbeiterEnde();
      const ms = antwort.ms, noten = antwort.ergebnis.noten.slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      mess.gesamtMs = Math.round(performance.now() - t0); mess.einrichtenMs = ms.gesamt - ms.erkennen; mess.erkennenMs = ms.erkennen; mess.stufen = ms.stufen;
      mess.stufen.netz = Math.max(0, ms.erkennen - ms.stufen.mel - ms.stufen.viterbi - ms.stufen.koepfe);   // der Rest der Erkennen-Zeit ist das Netz
      mess.noten = noten.length; mess.pedal = antwort.ergebnis.pedal.length;
      mess.jeAbschnittMs = Math.round(ms.erkennen / mess.laeufe);
      mess.ersteNoten = noten.slice(0, 40).map(n => tonName(n.pitch)).join(' ');
      mess.tiefste = noten.length ? Math.min(...noten.map(n => n.pitch)) : null; mess.hoechste = noten.length ? Math.max(...noten.map(n => n.pitch)) : null;
      M.erkennung.push(mess);
      S.walze = { noten, dauer };
      erkennungZeigen(mess);
      $('fortschritt').hidden = true;
      $('erkennung-status').textContent = 'Erkennung fertig: ' + (mess.noten === 1 ? '1' + SCHMAL + 'Note' : zahl(mess.noten) + SCHMAL + 'Noten') + ' in ' + mmss(mess.gesamtMs / 1000) + SCHMAL + 'min.';
    } catch (e) {
      const text = e && e.message || String(e);
      // ein abgebrochener Lauf fasst nichts mehr an: Rechenkern, Anzeige und Meldung gehoeren dann schon dem naechsten Lauf
      if (lauf === S.lauf) { arbeiterEnde(); $('fortschritt').hidden = true; }
      if (text !== 'abgebrochen' && lauf === S.lauf) {
        mess.fehler = text; mess.stand = S.stand || ''; mess.gesamtMs = Math.round(performance.now() - t0); M.erkennung.push(mess);
        const speicher = /memory|alloc|Aw, Snap|RangeError|out of/i.test(text);
        const laden = (e && e.art === 'modell') || /nicht erreichbar|Failed to fetch|NetworkError|Load failed/i.test(text);
        meldung('erkennung-meldung', speicher ? 'Dem Handy ist beim Rechnen der Arbeitsspeicher ausgegangen. Schließe andere Apps und Tabs und versuche es noch einmal. Kopiere auf jeden Fall das Ergebnis unten.'
          : laden ? 'Das Modell konnte nicht geladen werden. Prüfe die Verbindung und versuche es noch einmal. Kopiere bitte trotzdem das Ergebnis unten.'
          : 'Die Erkennung ist mit einem Fehler stehen geblieben. Kopiere bitte trotzdem das Ergebnis unten.', 'Technisch: ' + text);
      }
    }
    clearInterval(uhrTakt); frei();
    if (lauf === S.lauf) { S.sperreFrei = null; S.abbruchRuf = null; zustand(false); wachEnde(); vergiss(SPUR); }
    ergebnisSchreiben();
  }
  const RUHE_MS = 800;
  function abbrechen() {
    if (!S.laeuft) return;
    S.lauf++; arbeiterEnde(); $('fortschritt').hidden = true; wachEnde(); vergiss(SPUR);
    if (S.sperreFrei) { S.sperreFrei(); S.sperreFrei = null; }
    if (S.abbruchRuf) { const ruf = S.abbruchRuf; S.abbruchRuf = null; ruf(); }
    // kurze Ruhe: Ein zweiter Tipp auf dieselbe Stelle trifft sonst den Knopf, der nach dem Abbruch dort liegt
    S.ruhe = true; setTimeout(() => { S.ruhe = false; knoepfe(); }, RUHE_MS);
    zustand(false);
  }
  function hochrechnung(mess) { return (mess.laeufe180 || 24) * mess.jeAbschnittMs + mess.einrichtenMs; }
  function erkennungZeigen(mess) {
    $('erkennung-titel').textContent = mess.quelle === 'beispiel' ? 'Ergebnis für das Beispiel' : 'Ergebnis für deine Aufnahme';
    const hr = hochrechnung(mess);
    werte('erkennung-werte', [
      ['Erkannte Noten', zahl(mess.noten) + (mess.tiefste != null ? ' (von ' + tonName(mess.tiefste) + ' bis ' + tonName(mess.hoechste) + ')' : ''), mess.noten ? 'gut' : 'achtung'],
      ['Modell laden', mess.schonGeladen ? 'war schon geladen' : sek(mess.ladenMs) + (mess.modellAusSpeicher ? ' (aus dem Speicher des Handys)' : ' (aus dem Netz)')],
      ['Modell einrichten', sek(mess.einrichtenMs)],
      ['Erkennen', sek(mess.erkennenMs) + ' für ' + zahl(mess.audioDauer, 0) + SCHMAL + 's Musik, ' + (mess.threads > 1 ? mess.threads + ' Kerne' : 'ein Kern')],
      ['Je Abschnitt (8' + SCHMAL + 's Musik)', sek(mess.jeAbschnittMs), mess.jeAbschnittMs <= 8000 ? 'gut' : 'achtung'],
      ['Stück von 3' + SCHMAL + 'Minuten', 'etwa ' + mmss(hr / 1000) + SCHMAL + 'Minuten Rechenzeit (hochgerechnet)', hr <= 480000 ? 'gut' : 'achtung'],
    ]);
    $('erkennung-noten').textContent = mess.noten ? 'Die ersten Töne: ' + mess.ersteNoten : 'Es wurden keine Noten erkannt. War die Aufnahme sehr leise?';
    $('erkennung-bereich').hidden = false;
    walzeZeichnen();
  }
  /* kleine Klavierwalze: Zeit waagrecht, Tonhoehe senkrecht */
  function walzeZeichnen() {
    const cv = $('walze'), w = S.walze; if (!cv || !w || $('erkennung-bereich').hidden) return;
    const cs = getComputedStyle(document.documentElement), farbe = (n, f) => cs.getPropertyValue(n).trim() || f;
    const dpr = Math.min(2, window.devicePixelRatio || 1), B = cv.parentNode.clientWidth, H = 200;
    cv.style.width = B + 'px'; cv.style.height = H + 'px'; cv.width = Math.round(B * dpr); cv.height = Math.round(H * dpr);
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, B, H);
    let lo = 48, hi = 84; for (const n of w.noten) { if (n.pitch < lo) lo = n.pitch; if (n.pitch > hi) hi = n.pitch; }
    lo -= 2; hi += 2; const hz = (H - 16) / (hi - lo + 1), px = B / Math.max(1, w.dauer);
    c.strokeStyle = farbe('--line', '#8884'); c.fillStyle = farbe('--ink-3', '#888'); c.lineWidth = 1; c.font = '12px system-ui, sans-serif';
    for (let m = Math.ceil(lo / 12) * 12; m <= hi; m += 12) { const y = H - 16 - (m - lo) * hz; c.beginPath(); c.moveTo(0, y); c.lineTo(B, y); c.stroke(); c.fillText(tonName(m), 2, y - 2); }
    const schritt = w.dauer > 20 ? 5 : 2;
    for (let t = schritt; t < w.dauer; t += schritt) { const x = t * px; c.beginPath(); c.moveTo(x, H - 14); c.lineTo(x, H - 4); c.stroke(); c.fillText(t + SCHMAL + 's', x + 2, H - 4); }
    c.fillStyle = farbe('--s1', '#58f');
    for (const n of w.noten) c.fillRect(n.start * px, H - 16 - (n.pitch - lo + 1) * hz, Math.max(2, (n.end - n.start) * px), Math.max(2, hz - 1));
  }
  let groesseTakt = null;
  window.addEventListener('resize', () => { clearTimeout(groesseTakt); groesseTakt = setTimeout(walzeZeichnen, 150); });
  $('erkennen-aufnahme').addEventListener('click', () => erkennen('aufnahme'));
  $('erkennen-beispiel').addEventListener('click', () => erkennen('beispiel'));
  $('erkennen-abbruch').addEventListener('click', abbrechen);

  /* ---------- 5 Ergebnis als Text ---------- */
  function ergebnisText() {
    const g = M.geraet, z = [];
    const jetzt = new Date();
    z.push('Klaviernoten ' + VERSION + ', Text erstellt am ' + jetzt.toLocaleDateString('de-DE') + ' um ' + jetzt.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
    const wann = x => (x && x.zeit ? ' (gemessen ' + uhr(typeof x.zeit === 'number' ? x.zeit : Date.parse(x.zeit)) + ')' : '');
    const s1 = ms => zahl(ms / 1000, 1) + SCHMAL + 's';
    z.push('', 'GERÄT');
    z.push('Browser: ' + (g.browser || '?'));
    if (g.modell) z.push('Gerät: ' + g.modell);
    z.push('Kerne: ' + (g.kerne || '?') + ', Arbeitsspeicher: ' + (g.speicher ? g.speicher + SCHMAL + 'GB' : '?') + ', frei für Daten: ' + (g.platzFrei != null ? Math.round(g.platzFrei / 1048576) + SCHMAL + 'MB' : '?'));
    z.push('Sicher: ' + janein(g.sicher) + ', SIMD: ' + janein(g.simd) + ', mehrere Kerne: ' + (g.isoliert ? 'ja (' + threads() + ')' : 'nein') + (S.mehrkernHinweis ? ' (' + S.mehrkernHinweis + ')' : '') + ', als App: ' + janein(g.app) + ', Fenster: ' + (g.fenster || '?'));
    const m = M.mikro;
    z.push('', 'MIKROFON' + wann(m));
    if (!m) z.push('nicht getestet');
    else if (m.fehler) z.push('Fehler: ' + m.fehler);
    else {
      const ea = v => v === undefined ? '?' : (v ? 'an' : 'aus');
      z.push('Name: ' + (m.name || '?'));
      z.push('Echo: ' + ea(m.echo) + ', Rauschen: ' + ea(m.rausch) + ', Auto-Lautstärke: ' + ea(m.agc) + ', Rate: ' + (m.rate || '?') + SCHMAL + 'Hz (Kontext ' + m.kontextRate + SCHMAL + 'Hz), Kanäle: ' + (m.kanaele || '?'));
      z.push('Latenz laut Browser: ' + (m.latenz != null ? Math.round(m.latenz * 1000) + SCHMAL + 'ms' : '?') + ', Ausgabe: ' + (m.basisLatenz != null ? Math.round(m.basisLatenz * 1000) + SCHMAL + 'ms' : '?'));
      z.push('Lautester Moment: ' + (pegelGemessen(m) ? dbText(db(m.spitze), 1) : 'noch nicht gemessen') + ', Ruhe: ' + (m.grund != null ? dbText(db(m.grund), 1) : 'noch nicht gemessen'));
      const v = M.live.verzug;
      z.push('Ton erkannt nach: ' + (v.length ? 'Median ' + median(v) + SCHMAL + 'ms, kürzeste ' + Math.min(...v) + SCHMAL + 'ms, längste ' + Math.max(...v) + SCHMAL + 'ms (' + toene(v.length) + ')' : 'nicht gemessen'));
      z.push('Gehörte Töne (' + M.live.toene.length + '): ' + (M.live.toene.slice(-40).map(tonName).join(' ') || 'keine'));
    }
    const a = M.aufnahme;
    z.push('', 'AUFNAHME' + wann(a));
    if (!a) z.push('nicht getestet');
    else if (a.fehler) z.push('Fehler: ' + a.fehler);
    else {
      z.push('Länge: ' + s1(a.dauer * 1000) + ', Format: ' + a.format + ', ' + Math.round(a.bytes / 1024) + SCHMAL + 'kB');
      z.push('Lautester Moment: ' + dbText(db(a.spitze), 1) + ', laute Stellen: ' + dbText(db(a.laut), 1) + ', leise Stellen: ' + dbText(db(a.leise), 1) + ', übersteuert: ' + zahl(a.vollAnteil * 100, 2) + SCHMAL + '%');
      z.push('Urteil: ' + aufnahmeUrteil(a)[0]);
    }
    z.push('', 'ERKENNUNG');
    if (!M.erkennung.length) z.push('nicht getestet');
    M.erkennung.forEach((e, i) => {
      z.push((i + 1) + '. ' + (e.quelle === 'beispiel' ? 'Beispiel' : 'eigene Aufnahme') + (e.audioDauer ? ' (' + s1(e.audioDauer * 1000) + ')' : '') + ', ' + (e.threads > 1 ? e.threads + ' Kerne' : 'ein Kern') + wann(e));
      if (e.abbruch) { z.push('   UNTERBROCHEN nach ' + s1(e.nachMs) + ': Seite neu geladen oder vom Gerät beendet (oft zu wenig Arbeitsspeicher). Letzter Stand: ' + (e.stand || 'unbekannt')); return; }
      if (e.fehler) { z.push('   Fehler nach ' + s1(e.gesamtMs) + ': ' + e.fehler + (e.stand ? ' (Stand: ' + e.stand + ')' : '')); return; }
      z.push('   Noten: ' + e.noten + ', Pedal: ' + e.pedal + (e.tiefste != null ? ', Umfang: ' + tonName(e.tiefste) + ' bis ' + tonName(e.hoechste) : ''));
      z.push('   Laden: ' + (e.schonGeladen ? 'schon geladen' : s1(e.ladenMs) + (e.modellAusSpeicher ? ' (Speicher)' : ' (Netz)')) + ', Einrichten: ' + s1(e.einrichtenMs) + ', Erkennen: ' + s1(e.erkennenMs) + ', gesamt: ' + s1(e.gesamtMs));
      z.push('   Abschnitte: ' + e.laeufe + ', je Abschnitt: ' + s1(e.jeAbschnittMs) + ', Stufen (ms): Mel ' + e.stufen.mel + ', Netz ' + e.stufen.netz + ', Viterbi ' + e.stufen.viterbi + ', Köpfe ' + e.stufen.koepfe);
      z.push('   3-Minuten-Stück hochgerechnet: ' + mmss(hochrechnung(e) / 1000) + SCHMAL + 'min');
      z.push('   Erste Töne: ' + (e.ersteNoten || 'keine'));
    });
    return z.join('\n');
  }
  const MERK = 'klaviernoten-probe-messung', MERK_FASSUNG = 2, MERK_ALTER = 3 * 3600 * 1000, SPUR_LAENGE = 3600 * 1000;
  const zeitVon = x => (x && x.zeit ? (typeof x.zeit === 'number' ? x.zeit : Date.parse(x.zeit)) : 0);
  const frisch = x => { const z = zeitVon(x), alter = Date.now() - z; return z > 0 && alter <= MERK_ALTER && alter >= -60000; };   /* aelter als 3 Stunden oder aus der Zukunft: verworfen */
  const istZahl = v => typeof v === 'number' && isFinite(v);
  /* gemerkte Eintraege pruefen: Unbekanntes oder Unvollstaendiges (etwa aus einer anderen Fassung) wird verworfen */
  function erkennungGueltig(e) {
    if (!e || typeof e !== 'object' || !frisch(e) || (e.quelle !== 'beispiel' && e.quelle !== 'aufnahme')) return false;
    if (e.abbruch) return istZahl(e.nachMs) && e.nachMs >= 0 && e.nachMs <= SPUR_LAENGE;
    if (typeof e.fehler === 'string') return istZahl(e.gesamtMs);
    return istZahl(e.noten) && istZahl(e.pedal) && istZahl(e.laeufe) && istZahl(e.jeAbschnittMs) && istZahl(e.einrichtenMs) && istZahl(e.erkennenMs) && istZahl(e.gesamtMs) && istZahl(e.ladenMs)
      && e.stufen && ['mel', 'netz', 'viterbi', 'koepfe'].every(k => istZahl(e.stufen[k]));
  }
  function mikroGueltig(m) { return !!m && typeof m === 'object' && frisch(m) && (typeof m.fehler === 'string' || (istZahl(m.kontextRate) && istZahl(m.spitze))); }
  function aufnahmeGueltig(a) { return !!a && typeof a === 'object' && frisch(a) && (typeof a.fehler === 'string' || (istZahl(a.dauer) && istZahl(a.spitze) && istZahl(a.laut) && istZahl(a.leise) && istZahl(a.bytes) && istZahl(a.vollAnteil) && typeof a.format === 'string')); }
  function gemerktLesen() {
    try {
      const a = JSON.parse(lies(MERK) || 'null'); if (!a || a.v !== MERK_FASSUNG) return null;
      const live = a.live && Array.isArray(a.live.toene) && Array.isArray(a.live.verzug) && a.live.toene.every(istZahl) && a.live.verzug.every(istZahl) ? a.live : { toene: [], verzug: [] };
      return { mikro: mikroGueltig(a.mikro) ? a.mikro : null, live, aufnahme: aufnahmeGueltig(a.aufnahme) ? a.aufnahme : null, erkennung: Array.isArray(a.erkennung) ? a.erkennung.filter(erkennungGueltig) : [] };
    } catch (e) { return null; }
  }
  /* Erkennungen aus zwei Fenstern zusammenfuehren: je Messung (gleiche Zeit) ein Eintrag; ein fertiger oder fehlerhafter Eintrag geht vor einem Abbruch-Eintrag */
  function erkennungZusammen(eigen, fremd) {
    const je = new Map();
    for (const e of fremd.concat(eigen)) { const da = je.get(e.zeit); if (!da || da.abbruch || !e.abbruch) je.set(e.zeit, e); }
    return Array.from(je.values()).sort((x, y) => zeitVon(x) - zeitVon(y)).slice(-12);
  }
  function ergebnisSchreiben() {
    let alt = null; try { alt = gemerktLesen(); } catch (e) { alt = null; }
    if (alt) M.erkennung = erkennungZusammen(M.erkennung, alt.erkennung);
    try { $('ergebnis-text').value = ergebnisText(); } catch (e) { $('ergebnis-text').value = 'Das Ergebnis lässt sich gerade nicht zusammenstellen (' + (e && e.message || e) + ').'; }
    // Merken: je Messung ihre eigene Zeit. Hat ein zweites Fenster inzwischen Neueres gemerkt, bleibt das erhalten.
    try {
      if (!alt) alt = { mikro: null, live: { toene: [], verzug: [] }, aufnahme: null, erkennung: [] };
      const mikroNeuer = zeitVon(alt.mikro) > zeitVon(M.mikro);
      merke(MERK, JSON.stringify({
        v: MERK_FASSUNG, mikro: mikroNeuer ? alt.mikro : M.mikro, live: mikroNeuer ? alt.live : M.live,
        aufnahme: zeitVon(alt.aufnahme) > zeitVon(M.aufnahme) ? alt.aufnahme : M.aufnahme,
        erkennung: M.erkennung.slice(-12),
      }));
    } catch (e) { /* egal */ }
  }
  function messungHolen() {
    const a = gemerktLesen();
    if (a) { M.mikro = a.mikro; if (a.mikro) M.live = a.live; M.aufnahme = a.aufnahme; M.erkennung = a.erkennung; }
  }
  /* Spur eines Versuchs: nur mit gueltiger Zeit, Start vor dem letzten Lebenszeichen, nicht aus der Zukunft und hoechstens eine Stunde lang */
  function spurGueltig(s) {
    return !!s && typeof s === 'object' && (s.quelle === 'beispiel' || s.quelle === 'aufnahme') && typeof s.zeit === 'string' && frisch(s) && istZahl(s.start) && istZahl(s.zuletzt)
      && frisch({ zeit: s.zuletzt }) && s.start <= s.zuletzt && s.zuletzt - s.start <= SPUR_LAENGE;
  }
  function spurLesen() { try { const s = JSON.parse(lies(SPUR) || 'null'); return spurGueltig(s) ? s : null; } catch (e) { return null; } }
  const warte = ms => new Promise(f => setTimeout(f, ms));
  /* Rechnet der Versuch dieser Spur noch in einem anderen Fenster? Dann ist er nicht unterbrochen. */
  async function laeuftWoanders(s) {
    if (navigator.locks && navigator.locks.request) {
      const istFrei = async () => { const f = await sperreNehmen(); if (f) f(); return !!f; };
      if (await istFrei()) return false;
      await warte(1500);   // nach dem Neuladen gibt der Browser die Sperre der alten Seite manchmal erst einen Moment spaeter frei
      return !(await istFrei());
    }
    // ohne Sperren: Die Spur bekommt jede Sekunde ein Lebenszeichen. Ist sie alt, rechnet niemand mehr; sonst abwarten, ob sie sich aendert.
    if (Date.now() - s.zuletzt > 3000) return false;
    await warte(2500);
    const s2 = spurLesen();
    return !s2 || s2.zeit !== s.zeit || s2.zuletzt > s.zuletzt;
  }
  /* Unterbrochener Versuch vom letzten Mal (Seite neu geladen oder vom Handy beendet): kommt als Eintrag ins Ergebnis. Die Spur eines Fensters, das noch rechnet, bleibt unberuehrt. */
  async function spurPruefen() {
    if (lies(SPUR) == null) return;
    const s = spurLesen(); if (!s) { vergiss(SPUR); return; }
    S.prueft = true; knoepfe();
    let lebt = true; try { lebt = await laeuftWoanders(s); } catch (e) { lebt = true; }
    S.prueft = false; knoepfe();
    if (lebt) return;
    const s2 = spurLesen(); if (!s2 || s2.zeit !== s.zeit) return;   // inzwischen fertig geworden oder ersetzt
    vergiss(SPUR);
    if (!M.erkennung.some(e => e.zeit === s2.zeit)) M.erkennung.push({ quelle: s2.quelle, zeit: s2.zeit, threads: istZahl(s2.threads) ? s2.threads : 1, audioDauer: istZahl(s2.audioDauer) ? s2.audioDauer : null, abbruch: true, nachMs: s2.zuletzt - s2.start, stand: String(s2.stand || '').slice(0, 120) });
    ergebnisSchreiben();
    const e = M.erkennung.find(x => x.zeit === s2.zeit);
    if (e && e.abbruch && !S.laeuft) meldung('erkennung-meldung', 'Der letzte Versuch wurde nach ' + sek(e.nachMs) + ' unterbrochen: Die Seite wurde neu geladen oder vom Handy beendet. Das spricht oft für zu wenig Arbeitsspeicher. Es steht im Ergebnis unten; kopiere es bitte, bevor du es noch einmal versuchst.', 'Letzter Stand: ' + (e.stand || 'unbekannt'));
  }

  /* ---------- Mehrere Kerne (Versuch): ein kleiner Helfer (sw.js) schaltet den gemeinsamen Speicher frei, danach laedt die Seite neu ---------- */
  function mehrkernZeigen() {
    const geht = 'serviceWorker' in navigator;
    const kerne = navigator.hardwareConcurrency || 1;
    if (!geht || !window.isSecureContext || kerne < 2) { $('mehrkern-zeile').hidden = true; return; }
    $('mehrkern-zeile').hidden = false;
    const an = !!self.crossOriginIsolated, verlust = S.audio ? ' Deine Aufnahme musst du nach dem Umschalten noch einmal machen.' : '';
    $('mehrkern').textContent = an ? 'Wieder mit einem Kern rechnen' : 'Mit mehreren Kernen rechnen (Versuch)';
    $('mehrkern-info').textContent = an ? 'Jetzt rechnen ' + threads() + ' Kerne. Tippe noch einmal auf „Beispiel erkennen“, dann stehen beide Zeiten im Ergebnis.' + (S.audio ? ' Zurückschalten lädt die Seite neu.' + verlust : '')
      : (S.mehrkernHinweis ? 'Dieser Browser hat das Rechnen mit mehreren Kernen nicht freigegeben. Der Test läuft mit einem Kern weiter.' : 'Erst das Beispiel mit einem Kern erkennen, dann hier umschalten und das Beispiel noch einmal erkennen. Die Seite lädt dabei kurz neu, die Messwerte bleiben.' + verlust);
  }
  const KERN = 'klaviernoten-probe-mehrkern';
  /* nur den eigenen Helfer abmelden: unter derselben Herkunft koennen andere Seiten eigene Helfer haben */
  async function helferAbmelden() {
    const eigen = new URL('./', location.href).href, alle = await navigator.serviceWorker.getRegistrations();
    await Promise.all(alle.filter(r => r.scope === eigen).map(r => r.unregister()));
  }
  async function mehrkernSchalten() {
    if (S.laeuft || A.lauf || A.startet || S.schaltet || S.prueft || S.ruhe) return;
    S.schaltet = true; knoepfe();
    try {
      if (self.crossOriginIsolated) { vergiss(KERN); await helferAbmelden(); }
      else { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; merke(KERN, '1'); }
      ergebnisSchreiben(); location.reload();
    } catch (e) {
      S.schaltet = false; vergiss(KERN); S.mehrkernHinweis = 'Helfer nicht gestartet: ' + (e && e.message || e);
      knoepfe(); mehrkernZeigen(); ergebnisSchreiben();
    }
  }
  async function mehrkernStart() {
    const gewollt = lies(KERN) === '1';
    if (gewollt && !self.crossOriginIsolated) {
      // eingeschaltet, aber der Browser gibt es nicht frei: Helfer wieder entfernen, mit einem Kern weiter
      S.mehrkernHinweis = 'vom Browser nicht freigegeben'; vergiss(KERN);
      try { await helferAbmelden(); } catch (e) { /* egal */ }
    }
    mehrkernZeigen(); ergebnisSchreiben();
  }
  function kopiertMelden(ok) {
    $('kopieren-info').textContent = ok ? 'Kopiert. Jetzt dort einfügen, wo du nach dem Ergebnis gefragt wurdest.' : 'Der Text ist markiert. Bitte lange darauf tippen und „Kopieren“ wählen.';
  }
  function kopieren() {
    ergebnisSchreiben();
    const feld = $('ergebnis-text'), text = feld.value;
    const ersatz = () => { feld.focus(); feld.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } kopiertMelden(ok); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => kopiertMelden(true), ersatz);
      else ersatz();
    } catch (e) { ersatz(); }
  }
  $('kopieren').addEventListener('click', kopieren);
  if (navigator.share) {
    $('teilen').hidden = false;
    $('teilen').addEventListener('click', () => { ergebnisSchreiben(); navigator.share({ title: 'Klaviernoten Probe', text: $('ergebnis-text').value }).catch(() => { /* abgebrochen */ }); });
  }

  /* ---------- Start ---------- */
  messungHolen();
  lookZeigen();
  geraetLesen();
  if (M.aufnahme && !M.aufnahme.fehler) { aufnahmeZeigen(); $('aufnahme-bereich').hidden = false; $('aufnahme-ton').hidden = true; }
  knoepfe();
  if (M.mikro && !M.mikro.fehler) { $('mikro-bereich').hidden = false; mikroZeigen(); $('live-neben').textContent = 'Mikrofon ist aus'; for (const t of M.live.toene.slice(-12)) { const li = document.createElement('li'); li.textContent = tonName(t); $('live-verlauf').append(li); } }
  $('mehrkern').addEventListener('click', mehrkernSchalten);
  mehrkernStart();
  spurPruefen();
  window.addEventListener('pagehide', () => { try { L.strom && L.strom.getTracks().forEach(t => t.stop()); } catch (e) { /* egal */ } });
  window.KN_PROBE = { M, tonName, tonhoehe, netzLaeufe };
})();
