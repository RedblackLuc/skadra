/* SKADRA: odczyt screenów z aplikacji Zepp w telefonie.
   Rozpoznawanie tekstu: Tesseract.js (licencja Apache 2.0, pliki w tym folderze).
   Nic nie wychodzi z telefonu: obraz i odczyt zostają w przeglądarce. */
(function () {
  'use strict';
  const BASE = new URL('./', document.currentScript ? document.currentScript.src : location.href + 'ocr/').href;
  const WIDTH = 540; // przy tej szerokości duże cyfry z okręgów czytają się poprawnie (sprawdzone na screenach Zepp)
  const LOW_CONF = 70; // poniżej: wartość do sprawdzenia
  let tess = null, onLog = null;

  const loadScript = (src) => new Promise((ok, bad) => {
    if (window.Tesseract) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok;
    s.onerror = () => bad(new Error('Nie udało się wczytać programu do odczytu. Sprawdź internet i spróbuj jeszcze raz.'));
    document.head.appendChild(s);
  });
  const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; } };
  function worker() {
    if (!tess) {
      tess = (async () => {
        await loadScript(BASE + 'tesseract.min.js');
        const w = await window.Tesseract.createWorker('pol', 1, {
          workerPath: BASE + 'worker.min.js', langPath: BASE, gzip: true, workerBlobURL: false,
          corePath: BASE + (simd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
          logger: (m) => { if (onLog) onLog(m); }
        });
        await w.setParameters({ tessedit_pageseg_mode: '11' }); // tekst rozproszony: etykiety i liczby w różnych miejscach ekranu
        return w;
      })().catch((e) => { tess = null; throw e; });
    }
    return tess;
  }

  // obraz: skala do 540 px, szarość, odwrócenie przy ciemnym motywie (Tesseract czyta ciemny tekst na jasnym tle)
  function gray(src, cw, ch) {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, cw, ch);
    const d = x.getImageData(0, 0, cw, ch), p = d.data;
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) { const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = g; sum += g; }
    const dark = sum / (p.length / 4) < 128;
    for (let i = 0; i < p.length; i += 4) { const g = dark ? 255 - p[i] : p[i]; p[i] = p[i + 1] = p[i + 2] = g; }
    x.putImageData(d, 0, 0);
    return c;
  }
  async function toCanvas(file, width) {
    const bmp = await createImageBitmap(file);
    const sc = Math.min(1, (width || WIDTH) / bmp.width);
    const small = gray(bmp, Math.round(bmp.width * sc), Math.round(bmp.height * sc)), full = gray(bmp, bmp.width, bmp.height);
    if (bmp.close) bmp.close();
    small.full = full; small.sc = sc;
    return small;
  }
  // duża liczba jeszcze raz: wycinek z pełnej rozdzielczości, cyfry ok. 40 px, tryb jednego słowa, tylko cyfry
  // (sprawdzone na screenach Zepp: HybridCharge 43 x3, wynik snu 67 x2; odczyt całego ekranu dawał 45)
  async function refine(w, c, word) {
    const s = c.sc, f = c.full, pad = word.h * 0.3;
    const x0 = Math.max(0, (word.x0 - pad) / s), y0 = Math.max(0, (word.y0 - pad) / s), x1 = Math.min(f.width, (word.x1 + pad) / s), y1 = Math.min(f.height, (word.y1 + pad) / s);
    const k = 40 / (word.h / s), m = 20;
    const cw = Math.round((x1 - x0) * k) + 2 * m, ch = Math.round((y1 - y0) * k) + 2 * m;
    const o = document.createElement('canvas'); o.width = cw; o.height = ch;
    const x = o.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(f, x0, y0, x1 - x0, y1 - y0, m, m, cw - 2 * m, ch - 2 * m);
    await w.setParameters({ tessedit_pageseg_mode: '8', tessedit_char_whitelist: '0123456789' });
    const { data } = await w.recognize(o, {}, { text: true });
    await w.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
    return { t: (data.text || '').trim(), c: data.confidence };
  }
  const norm = (s) => String(s).toUpperCase().replace(/Ł/g, 'L').normalize('NFD').replace(/[̀-ͯ]/g, '');
  function lines(data) {
    const out = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
      const ws = (l.words || []).map((w) => ({ t: w.text.trim(), n: norm(w.text.trim()), c: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }))
        .filter((w) => w.t).map((w) => Object.assign(w, { h: w.y1 - w.y0, yc: (w.y0 + w.y1) / 2 }));
      if (ws.length) out.push({ ws, n: ws.map((w) => w.n).join(' ') });
    }
    return out;
  }
  const digits = (t) => t.replace(/^[^\d]+|[^\d]+$/g, '');
  const asInt = (w) => { const s = digits(w.t); return /^\d{1,3}$/.test(s) ? +s : null; };
  const asTime = (w) => { const m = digits(w.t).match(/^(\d{1,2})[:;.](\d{2})$/); return m && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
  const box = (ws) => ({ x0: Math.min(...ws.map((w) => w.x0)), y0: Math.min(...ws.map((w) => w.y0)), x1: Math.max(...ws.map((w) => w.x1)), y1: Math.max(...ws.map((w) => w.y1)), h: Math.max(...ws.map((w) => w.h)) });
  // etykieta: linia zawierająca wzorzec; ramka tylko ze słów etykiety
  function label(L, re, tok) {
    for (const l of L) if (re.test(l.n)) { const ws = l.ws.filter((w) => tok.test(w.n)); if (ws.length) return box(ws); }
    return null;
  }
  // wartość po prawej od etykiety, na jej wysokości (down: etykieta w dwóch liniach)
  function valueRight(all, lb, parse, lo, hi, down) {
    if (!lb) return null;
    const top = lb.y0 - lb.h * 0.8, bottom = lb.y1 + lb.h * (down ? 2.2 : 0.8);
    const c = all.filter((w) => w.x0 > lb.x1 && w.yc >= top && w.yc <= bottom).map((w) => ({ w, v: parse(w) })).filter((x) => x.v !== null && x.v >= lo && x.v <= hi);
    c.sort((a, b) => Math.abs(a.w.yc - (lb.y0 + lb.y1) / 2) - Math.abs(b.w.yc - (lb.y0 + lb.y1) / 2));
    return c.length ? { v: c[0].v, c: c[0].w.c } : null;
  }
  // największa liczba na ekranie (cyfry w okręgu)
  function biggest(all, parse, lo, hi) {
    const c = all.map((w) => ({ w, v: parse(w) })).filter((x) => x.v !== null && x.v >= lo && x.v <= hi).sort((a, b) => b.w.h - a.w.h);
    if (!c.length) return null;
    const hs = all.filter((w) => w !== c[0].w).map((w) => w.h).sort((a, b) => a - b), med = hs.length ? hs[Math.floor(hs.length / 2)] : 0;
    return c[0].w.h > med * 1.8 ? { v: c[0].v, c: c[0].w.c, w: c[0].w } : null;
  }
  const SLEEP_Q = [[/DOSKONA/, 5], [/BARDZO DOBR/, 5], [/DOBR/, 4], [/DOSTATECZ/, 3], [/SLAB|ZLY|NISK/, 2]];

  function parse(data, H) {
    const L = lines(data), all = [].concat(...L.map((l) => l.ws)), text = L.map((l) => l.n).join(' ');
    const date = /DZISIAJ/.test(text) ? 'dziś' : /WCZORAJ/.test(text) ? 'wczoraj' : /PRZEGLAD|HYBRIDCHARGE.*WYSILEK/.test(text) ? 'inny dzień' : null;
    const out = { type: null, date, v: {}, big: {} };
    const put = (k, r) => { if (r && r.v !== null && r.v !== undefined) out.v[k] = { v: r.v, c: r.c == null ? 100 : r.c }; };
    if (/PRZED TRENINGIEM|JAK SIE DZIS CZUJESZ|SKADRA/.test(text)) {
      out.type = null; // screen z SKADRA, nie z Zepp
    } else if (/TETNO SPOCZYNKOWE|ZMIENNOSC TETNA|SEN REM|GLEBOKI SEN|OBUDZONY/.test(text)) {
      out.type = 'metryki';
      put('rhr', valueRight(all, label(L, /TETNO SPOCZYNKOWE/, /TETNO|SPOCZYNK/), asInt, 25, 120));
      put('hrv', valueRight(all, label(L, /ZMIENNOSC TETNA/, /ZMIENNO|TETNA/), asInt, 5, 250));
      put('sleepMinM', valueRight(all, label(L, /CZAS SNU/, /CZAS|SNU/), asTime, 60, 900));
      put('remMin', valueRight(all, label(L, /SEN REM/, /SEN|REM/), asTime, 0, 400));
      put('deepMin', valueRight(all, label(L, /GLEBOKI/, /GLEBOK|SEN/), asTime, 0, 400));
      put('sleepReg', valueRight(all, label(L, /REGULARN/, /REGULARN/), asInt, 0, 100, true));
      put('awakeMin', valueRight(all, label(L, /OBUDZONY/, /OBUDZ/), asTime, 0, 300));
      put('vo2max', valueRight(all, label(L, /VO.{0,3}MAX|\bMAX\b/, /VO|MAX/), asInt, 15, 95));
    } else if (/ZAKTUALIZOWANO|LIFELOAD|WGLAD HYBRIDCHARGE|PORANNA HYBRIDCHARGE/.test(text)) {
      out.type = 'HybridCharge';
      const hb = biggest(all, asInt, 0, 100); put('hybrid', hb); if (hb) out.big.hybrid = hb.w;
      const lb = label(L, /ZAKTUALIZOWANO/, /ZAKTUALIZ/);
      if (lb) {
        const t = all.filter((w) => w.yc > lb.y0 - lb.h && w.yc < lb.y1 + lb.h * 3 && asTime(w) !== null).sort((a, b) => a.y0 - b.y0)[0];
        if (t) put('hybridAt', { v: asTime(t), c: t.c });
      }
    } else if (/WGLAD W SEN|CZAS SNU|DOSTATECZ|DOSKONA/.test(text)) {
      out.type = 'Sen';
      const sc = biggest(all, asInt, 0, 100);
      put('sleepScore', sc); if (sc) out.big.sleepScore = sc.w;
      if (sc) {
        const below = all.filter((w) => w.y0 >= sc.w.y1 - 2 && w.y0 < sc.w.y1 + sc.w.h * 1.5 && Math.abs((w.x0 + w.x1) / 2 - (sc.w.x0 + sc.w.x1) / 2) < sc.w.h * 4);
        const t = below.map((w) => w.n).join(' '), q = SLEEP_Q.find(([re]) => re.test(t));
        if (q) { out.v.sleepLabel = { v: below.map((w) => w.t).join(' ').replace(/[^A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż ]/g, '').trim(), c: 100 }; out.v.sleepQ = { v: q[1], c: 100 }; }
      }
      const lb = label(L, /CZAS SNU/, /CZAS|SNU/), from = lb ? lb.y1 : H * 0.4;
      const times = all.filter((w) => w.y0 >= from && asTime(w) !== null);
      const big = times.slice().sort((a, b) => b.h - a.h)[0];
      if (big) {
        put('sleepMin', { v: asTime(big), c: big.c }); out.big.sleepMin = big;
        const small = times.filter((w) => w !== big && w.y0 > big.y1).sort((a, b) => a.x0 - b.x0);
        if (small.length >= 2) { put('bed', { v: asTime(small[0]), c: small[0].c }); put('wake', { v: asTime(small[small.length - 1]), c: small[small.length - 1].c }); }
      }
    }
    return out;
  }

  const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  // files: lista obrazów; progress(tekst) do paska stanu
  async function read(files, progress, opt) {
    const say = (t) => { if (progress) progress(t); };
    onLog = (m) => { if (m.status && /load|init/i.test(m.status)) say('Przygotowuję odczyt (pierwszy raz pobieram ok. 6 MB)…'); };
    say('Przygotowuję odczyt…');
    const w = await worker();
    onLog = null;
    const screens = [], v = {}, notes = [];
    for (let i = 0; i < files.length; i++) {
      say(`Odczytuję screen ${i + 1} z ${files.length}…`);
      let c;
      try { c = await toCanvas(files[i], opt && opt.width); } catch (e) { screens.push({ name: files[i].name, type: null, error: 'to nie jest obraz' }); continue; }
      const { data } = await w.recognize(c, {}, { blocks: true, text: false });
      const r = parse(data, c.height);
      // liczby z okręgów: drugi odczyt z wycinka (pierwszy potrafi pomylić 3 z 5)
      for (const k of ['hybrid', 'sleepScore']) {
        if (!r.big[k]) continue;
        const f = await refine(w, c, r.big[k]), n = /^\d{1,3}$/.test(f.t) ? +f.t : null;
        if (n !== null && n <= 100) r.v[k] = { v: n, c: f.c }; else r.v[k].c = 0;
      }
      screens.push({ name: files[i].name, type: r.type, date: r.date });
      if (!r.type) notes.push(`Nie rozpoznałem screena ${i + 1} (${files[i].name}). Wczytuj ekrany Zepp: HybridCharge, Sen albo listę metryk.`);
      else if (r.date && r.date !== 'dziś') notes.push(`Screen ${r.type} pokazuje ${r.date === 'wczoraj' ? 'wczorajszy dzień' : 'inny dzień niż dziś'}. Sprawdź datę w Zepp.`);
      for (const k in r.v) if (!v[k]) v[k] = Object.assign({ from: r.type }, r.v[k]);
    }
    // czas snu: ekran Sen ma pierwszeństwo przed listą metryk
    if (v.sleepMinM) {
      if (!v.sleepMin) v.sleepMin = v.sleepMinM;
      else if (Math.abs(v.sleepMin.v - v.sleepMinM.v) > 10) notes.push(`Czas snu: na ekranie Sen ${hm(v.sleepMin.v)}, na liście metryk ${hm(v.sleepMinM.v)}. Wziąłem ${hm(v.sleepMin.v)} z ekranu Sen, sprawdź.`);
      delete v.sleepMinM;
    }
    const values = {}, unsure = [];
    for (const k in v) { values[k] = v[k].v; if (v[k].c < LOW_CONF) unsure.push(k); }
    return { values, unsure, notes, screens };
  }

  window.ZeppOCR = { read, parse, hm };
})();
