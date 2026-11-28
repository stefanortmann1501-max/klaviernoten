/* kn-audio: Datei oder Mikrofon -> Mono, 44,1 kHz (Float32Array). Dekodieren mit decodeAudioData, Umrechnen mit OfflineAudioContext. Alles lokal. */
const KN_AUDIO = (function () {
  'use strict';
  const ZIEL = 44100;

  async function dekodieren(arrayBuffer) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Dieser Browser kann keine Audiodateien dekodieren.');
    const ctx = new AC();
    let buf;
    try {
      buf = await new Promise((ja, nein) => { const p = ctx.decodeAudioData(arrayBuffer, ja, nein); if (p && p.catch) p.catch(nein); });
    } catch (e) {
      throw new Error('Die Datei konnte nicht gelesen werden. Bitte MP3, WAV oder M4A verwenden.');
    } finally { try { ctx.close(); } catch (e) { /* egal */ } }
    return buf;
  }

  /* AudioBuffer -> Mono 44,1 kHz. Die Mischung auf Mono uebernimmt der Offline-Kontext mit einem Kanal. */
  async function zuMono44k(buf) {
    if (buf.sampleRate === ZIEL && buf.numberOfChannels === 1) return buf.getChannelData(0).slice();
    const n = Math.max(1, Math.ceil(buf.duration * ZIEL));
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oc = new OAC(1, n, ZIEL);
    const q = oc.createBufferSource(); q.buffer = buf; q.connect(oc.destination); q.start(0);
    const r = await oc.startRendering();
    return r.getChannelData(0).slice();
  }

  async function ausDatei(datei) {
    const ab = await datei.arrayBuffer();
    const buf = await dekodieren(ab);
    const mono = await zuMono44k(buf);
    return { audio: mono, dauer: mono.length / ZIEL, name: datei.name };
  }
  async function ausBlob(blob, name) {
    const buf = await dekodieren(await blob.arrayBuffer());
    const mono = await zuMono44k(buf);
    return { audio: mono, dauer: mono.length / ZIEL, name: name || 'Aufnahme' };
  }

  /* Mikrofonaufnahme: start() -> Steuerobjekt { stop() -> Promise<Blob>, pegel() -> 0..1, dauer() }. Ohne Echo- und Rauschunterdrueckung (Klavier!). */
  async function aufnahmeStarten() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw Object.assign(new Error('Aufnehmen wird in diesem Browser nicht unterstützt.'), { art: 'unterstuetzt' });
    let strom; const t0g = Date.now();
    try {
      strom = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      // Art des Fehlers: gesperrt (Einbettung verbietet das Mikrofon: SecurityError, oder ein NotAllowedError ohne Rueckfrage in einer eingebetteten Seite), abgelehnt (Nutzer/Browser), fehlt (kein Geraet)
      const n = e && e.name, schnell = Date.now() - t0g < 400, eingebettet = (() => { try { return window.self !== window.top; } catch (x) { return true; } })();
      const art = n === 'SecurityError' || ((n === 'NotAllowedError' || n === 'PermissionDeniedError') && eingebettet && schnell) ? 'gesperrt' : (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') ? 'fehlt' : (n === 'NotAllowedError' || n === 'PermissionDeniedError') ? 'abgelehnt' : 'sonst';
      throw Object.assign(new Error('Mikrofon: ' + (n || 'Fehler')), { art });
    }
    const arten = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'];
    const art = arten.find(a => { try { return MediaRecorder.isTypeSupported(a); } catch (e) { return false; } });
    const rec = art ? new MediaRecorder(strom, { mimeType: art }) : new MediaRecorder(strom);
    const teile = []; rec.ondataavailable = e => { if (e.data && e.data.size) teile.push(e.data); };
    let analyser = null, daten = null, ac = null;
    try { const AC = window.AudioContext || window.webkitAudioContext; ac = new AC(); const q = ac.createMediaStreamSource(strom); analyser = ac.createAnalyser(); analyser.fftSize = 1024; q.connect(analyser); daten = new Float32Array(analyser.fftSize); } catch (e) { analyser = null; }
    const t0 = Date.now(); rec.start(500);
    return {
      pegel() { if (!analyser) return 0; analyser.getFloatTimeDomainData(daten); let m = 0; for (let i = 0; i < daten.length; i++) m = Math.max(m, Math.abs(daten[i])); return Math.min(1, m * 1.5); },
      dauer() { return (Date.now() - t0) / 1000; },
      stop() {
        return new Promise((ja) => {
          rec.onstop = () => { try { strom.getTracks().forEach(t => t.stop()); } catch (e) { /* egal */ } try { ac && ac.close(); } catch (e) { /* egal */ } ja(new Blob(teile, { type: rec.mimeType || art || 'audio/webm' })); };
          try { rec.stop(); } catch (e) { ja(new Blob(teile)); }
        });
      },
    };
  }
  return { ausDatei, ausBlob, aufnahmeStarten, ZIEL };
})();
