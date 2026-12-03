/* Question bank builder: reads test PDFs in the browser (pdf.js), finds each numbered question, its a/b/c/d options and the
   answer (the option that is highlighted yellow in the answer-key PDFs). Nothing is uploaded anywhere. */
(function () {
  const V = '/vendor/', SC = 0.8;
  let pdfjs = null;
  async function lib() {
    if (!pdfjs) { pdfjs = await import(V + 'pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.mjs'; }
    return pdfjs;
  }
  const docs = new Map();
  async function openDoc(url) {
    if (docs.has(url)) { const d = docs.get(url); docs.delete(url); docs.set(url, d); return d; }
    const L = await lib(), p = L.getDocument({ url, rangeChunkSize: 1 << 18 }).promise;
    docs.set(url, p);
    if (docs.size > 3) { const k = docs.keys().next().value, o = docs.get(k); docs.delete(k); o.then(d => d.destroy()).catch(() => {}); }
    return p;
  }
  const isYel = (r, g, b) => r > 200 && g > 200 && b < 140 && r - b > 80;
  const TAMILFONT = /bamini|tab[-_ ]|shree|vanavil|lt-?tm|tscii|kavi|tace|amudham|inaimathi|tamil|akshar|mylai|sun-?tam|vijaya|latha|nirmala/i;
  const HDR = /ACADEMY|COACHING FOR|Jumancentre|Contact\s*-|Promenade|Promonade|Cantonment/i;
  const TAM_U = /[஀-௿]/;
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 160);

  async function pageLines(page, wantCanvas) {
    const vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: SC });
    const tc = await page.getTextContent();
    let cv = null, ctx = null;
    if (wantCanvas) {
      cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      ctx = cv.getContext('2d', { willReadFrequently: true });
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    const fn = {};
    for (const it of tc.items) if (it.fontName && !(it.fontName in fn)) {
      let nm = '';
      try { nm = (page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName).name : '') || ''; } catch (e) {}
      fn[it.fontName] = nm;
    }
    const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: vp1.height - i.transform[5], w: i.width, h: Math.abs(i.height) || Math.abs(i.transform[3]) || 10, f: fn[i.fontName] || '' }));
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) {
      const L = lines[lines.length - 1];
      if (L && Math.abs(L.y - it.y) < 3.5) L.it.push(it); else lines.push({ y: it.y, it: [it] });
    }
    for (const L of lines) {
      L.it.sort((a, b) => a.x - b.x);
      let t = '', ox = [];
      L.it.forEach((it, i) => { if (i) { const p = L.it[i - 1]; if (it.x - (p.x + p.w) > 1.5) t += ' '; } ox.push([t.length, it]); t += it.s; });
      L.t = t; L.ox = ox; L.x0 = L.it[0].x; L.h = Math.max(...L.it.map(i => i.h));
      L.ta = L.it.some(i => TAMILFONT.test(i.f) || TAM_U.test(i.s));
    }
    return { lines, cv, ctx, vp1, vp };
  }
  function xAt(L, ci) {
    let best = L.ox[0];
    for (const o of L.ox) if (o[0] <= ci) best = o;
    const it = best[1], len = Math.max(1, it.s.length);
    return it.x + (Math.max(0, ci - best[0]) / len) * it.w;
  }
  function markers(L) {
    const out = [], re = /(^|\s)\(?([a-d])[.)]\s/g; let m;
    while ((m = re.exec(L.t))) out.push({ k: m[2], ci: m.index + m[1].length + (m[0].includes('(') ? 1 : 0) });
    return out;
  }
  function yellowAt(ctx, x, yTop, yBot, wpt) {
    const x0 = Math.max(0, Math.floor(x * SC)), x1 = Math.floor((x + wpt) * SC), y0 = Math.max(0, Math.floor(yTop * SC)), y1 = Math.floor(yBot * SC);
    if (x1 <= x0 || y1 <= y0) return 0;
    const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data; let n = 0, tot = d.length / 4;
    for (let i = 0; i < d.length; i += 4) if (isYel(d[i], d[i + 1], d[i + 2])) n++;
    return n / tot;
  }
  // Does the first page contain a yellow highlight at all?  (answer-key files do; plain question files do not)
  async function hasKey(url) {
    const doc = await openDoc(url), n = Math.min(doc.numPages, 3);
    for (let p = 1; p <= n; p++) {
      const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 0.5 }), cv = document.createElement('canvas');
      cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data; let c = 0;
      for (let i = 0; i < d.length; i += 4) if (isYel(d[i], d[i + 1], d[i + 2])) c++;
      pg.cleanup();
      if (c > 120) return true;
    }
    return false;
  }
  async function extract(url, fid, onPage, stop) {
    const doc = await openDoc(url), qs = []; let cur = null, last = 0;
    const close = () => { if (cur) { if (cur.mk.length >= 4) qs.push(cur); cur = null; } };
    for (let p = 1; p <= doc.numPages; p++) {
      if (stop && stop()) break;
      const pg = await doc.getPage(p), P = await pageLines(pg, true);
      let minX = Math.min(...P.lines.map(l => l.x0), 999);
      for (const L of P.lines) {
        if (HDR.test(L.t) && !/^\s*\d{1,3}\s*\./.test(L.t)) continue;
        const sm = /^\s*(\d{1,3})\s*\.\s*\S/.exec(L.t), n = sm ? +sm[1] : 0;
        if (sm && L.x0 < minX + 30 && (n === last + 1 || (last === 0 && n <= 2))) {
          const pv = cur, tp = Math.max(0, L.y - L.h * 1.05);
          if (pv) { const sg0 = pv.s[pv.s.length - 1]; if (sg0 && sg0[0] === p && sg0[2] > tp - 1 && tp - 1 > sg0[1]) sg0[2] = tp - 1; }
          close(); last = n; cur = { f: fid, n, s: [], mk: [], en: [], ans: '' };
        }
        if (!cur) continue;
        const top = Math.max(0, L.y - L.h * 1.05), bot = L.y + L.h * 0.45;
        let sg = cur.s[cur.s.length - 1];
        if (!sg || sg[0] !== p) { sg = [p, top, bot]; cur.s.push(sg); } else { sg[1] = Math.min(sg[1], top); sg[2] = Math.max(sg[2], bot); }
        if (!L.ta) cur.en.push(L.t.replace(/^\s*\d{1,3}\s*\.\s*/, ''));
        for (const m of markers(L)) {
          if (cur.mk.length < 4 && m.k === 'abcd'[cur.mk.length]) {
            const x = xAt(L, m.ci), yl = yellowAt(P.ctx, x - 1, L.y - L.h * 0.85, L.y + L.h * 0.15, 12);
            cur.mk.push(m.k); if (yl > 0.22) cur.ans += m.k;
          }
        }
      }
      pg.cleanup();
      if (onPage) onPage(p, doc.numPages);
    }
    close();
    return qs.map(q => {
      const text = q.en.filter(l => !/^[a-d][.)]\s/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
      return { id: fid + ':' + q.n, f: fid, n: q.n, s: q.s.map(x => [x[0], Math.round(x[1] * 10) / 10, Math.round(x[2] * 10) / 10]), a: q.ans.length === 1 ? q.ans : '', q: text.slice(0, 400), k: hash(norm(text) || (fid + q.n)) };
    });
  }
  // Draw a question (cropped from its page) with the yellow highlight painted out, so the answer is not given away.
  const imgCache = new Map();
  async function crop(url, q, scale) {
    const key = q.id + '@' + (scale || 1.5);
    if (imgCache.has(key)) return imgCache.get(key);
    const doc = await openDoc(url), parts = [];
    for (const [p, y0, y1] of q.s) {
      const pg = await doc.getPage(p), vp = pg.getViewport({ scale: scale || 1.5 }), cv = document.createElement('canvas');
      cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      const s = scale || 1.5, sy = Math.max(0, Math.floor((y0 - 2) * s)), sh = Math.min(cv.height - sy, Math.ceil((y1 - y0 + 6) * s));
      if (sh > 0) parts.push(ctx.getImageData(0, sy, cv.width, sh));
      pg.cleanup();
    }
    const W = Math.max(...parts.map(i => i.width), 1), H = parts.reduce((a, i) => a + i.height, 0) || 1;
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const oc = out.getContext('2d'); oc.fillStyle = '#fff'; oc.fillRect(0, 0, W, H);
    let y = 0;
    for (const im of parts) {
      const d = im.data;
      for (let i = 0; i < d.length; i += 4) if ((d[i] + d[i + 1]) / 2 - d[i + 2] > 28 && Math.abs(d[i] - d[i + 1]) < 40) { const m = Math.max(d[i], d[i + 1]); d[i] = d[i + 1] = d[i + 2] = m; }
      oc.putImageData(im, 0, y); y += im.height;
    }
    const url2 = out.toDataURL('image/jpeg', 0.82);
    imgCache.set(key, url2); if (imgCache.size > 60) imgCache.delete(imgCache.keys().next().value);
    return url2;
  }
  window.QBank = { extract, hasKey, crop, hash, norm };
})();
