/* Zoro Academy - PDF viewer and editor.
   Uses pdf.js to show pages and pdf-lib to write real PDF annotations. Everything is bundled locally (works offline). */
(function () {
  'use strict';
  const V = '/vendor/', NS = 'http://www.w3.org/2000/svg';
  let libs = null;
  const CSS = `
.pe{display:flex;flex-direction:column;height:calc(100vh - 230px);min-height:480px;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--pan2)}
.pe-bar{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;padding:8px 10px;background:var(--pan);border-bottom:1px solid var(--line)}
.pe-bar .g{display:flex;gap:4px;align-items:center;padding-right:10px;border-right:1px solid var(--line)}
.pe-bar button,.pe-bar select{border:1px solid var(--line);background:var(--pan2);color:var(--ink);border-radius:8px;padding:5px 9px;cursor:pointer;font:inherit;font-size:13px;min-height:30px}
.pe-bar button:hover{border-color:var(--acc)}.pe-bar button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
.pe-bar button:disabled{opacity:.4;cursor:default}.pe-bar button.pe-save{background:var(--acc);color:#fff;border-color:var(--acc);font-weight:650}
.pe-bar .pg{width:56px;text-align:center;padding:5px;border:1px solid var(--line);border-radius:8px;background:var(--pan2);color:var(--ink);font:inherit;font-size:13px}
.pe-bar .z{min-width:46px;text-align:center;font-size:13px;color:var(--mute)}
.pe-bar .sw{width:22px;height:22px;border-radius:50%;border:2px solid transparent;padding:0;min-height:0;min-width:0}.pe-bar .sw.on{border-color:var(--ink);background:none}.pe-bar .sw.on::after{content:"";}
.pe-bar input[type=color]{width:28px;height:26px;padding:1px;border:1px solid var(--line);border-radius:6px;background:none;cursor:pointer}
.pe-bar .st{font-size:12.5px;color:var(--mute);margin-left:auto}.pe-bar .st.err{color:#dc2626}.pe-bar label{font-size:12.5px;color:var(--mute);display:flex;gap:4px;align-items:center}
.pe-bar .opt{display:none}.pe.t-pen .opt-pen,.pe.t-text .opt-text{display:flex}
.pe-scroll{flex:1;overflow:auto;position:relative;padding:14px 10px}
.pe-msg{padding:40px;text-align:center;color:var(--mute)}
.pe-page{position:relative;margin:0 auto 14px;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.28);--user-unit:1}
.pe-page canvas{position:absolute;left:0;top:0;width:100%;height:100%;z-index:0}
.pe-page svg.pe-ann{position:absolute;left:0;top:0;z-index:1;pointer-events:none;overflow:visible}
.pe-page .textLayer{z-index:2}
.pe-page .pe-text{position:absolute;z-index:3;white-space:pre;line-height:1.25;padding:2px 4px;font-family:"Segoe UI","Nirmala UI",system-ui,sans-serif;pointer-events:none;border-radius:3px}
.pe-page .pe-text.editing{pointer-events:auto;outline:2px dashed var(--acc);background:rgba(255,255,255,.85);min-width:40px;cursor:text}
.pe.t-pen svg.pe-ann,.pe.t-text svg.pe-ann{pointer-events:auto;cursor:crosshair;touch-action:none}
.pe.t-pen .textLayer,.pe.t-text .textLayer,.pe.t-erase .textLayer{pointer-events:none}
.pe.t-erase .pe-hit,.pe.t-erase .pe-text{pointer-events:auto;cursor:not-allowed}
.pe.t-erase .pe-hit:hover{opacity:.5}.pe.t-erase .pe-text:hover{outline:2px solid #dc2626}
.pe.t-hl .textLayer ::selection,.pe.t-ul .textLayer ::selection,.pe.t-st .textLayer ::selection{background:rgba(255,235,59,.55)}
`;
  const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
  const sv = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const rgb = h => { h = String(h || '#000').replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); const n = parseInt(h, 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const hex = a => '#' + [0, 1, 2].map(i => Math.round(Math.max(0, Math.min(255, a[i] || 0))).toString(16).padStart(2, '0')).join('');
  const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(s); });
  const FONT = '"Noto Sans Tamil","Nirmala UI","Segoe UI",Arial,sans-serif';

  async function loadLibs(needLib) {
    if (!libs) {
      const pdfjs = await import(V + 'pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = V + 'pdf.worker.min.mjs';
      libs = { pdfjs };
      const l = el('link'); l.rel = 'stylesheet'; l.href = V + 'textlayer.css'; document.head.appendChild(l);
      const st = el('style'); st.textContent = CSS; document.head.appendChild(st);
    }
    if (needLib && !window.PDFLib) await loadScript(V + 'pdf-lib.min.js');
    return libs;
  }

  async function mount(host, opts) {
    await loadLibs(false);
    const pdfjs = libs.pdfjs;
    const S = { tool: 'hl', color: '#ffeb3b', pw: 2, fs: 14, scale: 1, A: [], undo: [], redo: [], dirty: false, pdf: null, pages: [], cur: 1,
      auto: opts.autosave !== false && !!opts.saveUrl, saving: false, again: false, bytes: null, uid: 0, timer: null, dead: false };
    const root = el('div', 'pe t-hl');
    const bar = el('div', 'pe-bar'), sc = el('div', 'pe-scroll');
    root.append(bar, sc); host.replaceChildren(root);
    const COL = ['#ffeb3b', '#8bc34a', '#4fc3f7', '#f48fb1', '#ff9800', '#e53935', '#1e88e5', '#212121'];
    bar.innerHTML = `
<div class="g"><button data-a="prev" title="Previous page">◀</button><input class="pg" type="number" min="1" value="1"><span class="z" data-r="of">/ 0</span><button data-a="next" title="Next page">▶</button></div>
<div class="g"><button data-a="zout" title="Zoom out">−</button><span class="z" data-r="zoom">100%</span><button data-a="zin" title="Zoom in">+</button><button data-a="fit" title="Fit to width">Fit</button></div>
<div class="g" data-r="tools"><button data-t="sel" title="Select / copy text">🖱 Select</button><button data-t="hl" title="Highlight selected text">🖍 Highlight</button><button data-t="ul" title="Underline selected text">U Underline</button><button data-t="st" title="Strike through selected text">S Strike</button><button data-t="pen" title="Draw freehand">✏️ Pen</button><button data-t="text" title="Click on the page and type">T Text</button><button data-t="erase" title="Click a mark to remove it">🧽 Erase</button></div>
<div class="g" data-r="cols">${COL.map(c => `<button class="sw" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')}<input type="color" data-r="cc" value="#ffeb3b" title="Any colour"></div>
<div class="g opt opt-pen"><label>Width <select data-r="pw"><option value="1">Thin</option><option value="2" selected>Normal</option><option value="4">Thick</option><option value="7">Marker</option></select></label></div>
<div class="g opt opt-text"><label>Size <select data-r="fs"><option>10</option><option>12</option><option selected>14</option><option>18</option><option>24</option><option>32</option></select></label></div>
<div class="g"><button data-a="undo" title="Undo (Ctrl+Z)">↶</button><button data-a="redo" title="Redo (Ctrl+Y)">↷</button></div>
<span class="st" data-r="st"></span>
<label title="Save automatically a few seconds after each change"><input type="checkbox" data-r="auto" ${S.auto ? 'checked' : ''} ${opts.saveUrl ? '' : 'disabled'}> Auto-save</label>
<button class="pe-save" data-a="save" title="Save into the PDF file (Ctrl+S)">💾 Save</button>`;
    const $q = s => bar.querySelector(s), st = $q('[data-r=st]');
    const say = (t, err) => { st.textContent = t; st.classList.toggle('err', !!err); };
    sc.innerHTML = '<div class="pe-msg">Loading PDF…</div>';

    /* ---------- tools ---------- */
    const TC = { hl: '#ffeb3b', ul: '#e53935', st: '#e53935', pen: '#1e88e5', text: '#212121' };
    function setTool(t) { S.tool = t; root.className = 'pe t-' + t; if (TC[t]) setColor(TC[t]); bar.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t)); getSelection().removeAllRanges(); }
    function setColor(c) { S.color = c; if (TC[S.tool]) TC[S.tool] = c; bar.querySelectorAll('.sw').forEach(b => b.classList.toggle('on', b.dataset.c === c)); $q('[data-r=cc]').value = c; }
    setTool('hl');
    const dirtyUI = () => { $q('[data-a=undo]').disabled = !S.undo.length; $q('[data-a=redo]').disabled = !S.redo.length; $q('[data-a=save]').disabled = !S.dirty && !!opts.saveUrl; };

    /* ---------- annotations model (PDF coordinates) ---------- */
    const live = () => S.A.filter(a => !a.gone);
    function changed(pageN) { S.dirty = true; dirtyUI(); const pg = S.pages[pageN - 1]; if (pg && pg.done) draw(pg); say(S.auto && opts.saveUrl ? 'Unsaved changes…' : 'Unsaved changes'); schedule(); }
    function add(a) { a.uid = ++S.uid; a.src = 'new'; S.A.push(a); S.undo.push({ t: 'add', a }); S.redo = []; changed(a.page); }
    function del(a) { a.gone = true; S.undo.push({ t: 'del', a }); S.redo = []; changed(a.page); }
    function undo() { const o = S.undo.pop(); if (!o) return; o.a.gone = o.t === 'add'; S.redo.push(o); changed(o.a.page); }
    function redo() { const o = S.redo.pop(); if (!o) return; o.a.gone = o.t === 'del'; S.undo.push(o); changed(o.a.page); }

    function fromFile(a, n) {
      const sub = a.subtype; let r = null;
      const colour = d => a.color && a.color.length >= 3 ? hex(a.color) : d;
      if (/^(Highlight|Underline|StrikeOut|Squiggly)$/.test(sub)) {
        const rects = []; let q = a.quadPoints || [];
        if (q.length && typeof q[0] === 'number') { const c = []; for (let i = 0; i + 7 < q.length; i += 8) c.push(q.slice(i, i + 8)); q = c.map(v => [{ x: v[0], y: v[1] }, { x: v[2], y: v[3] }, { x: v[4], y: v[5] }, { x: v[6], y: v[7] }]); }
        q.forEach(p => { const pts = Array.isArray(p) ? p : []; if (pts.length >= 4) { const xs = pts.map(o => o.x), ys = pts.map(o => o.y); rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); } });
        if (!rects.length && a.rect) rects.push(a.rect.slice());
        r = { type: sub === 'Highlight' ? 'hl' : sub === 'StrikeOut' ? 'st' : 'ul', rects, color: colour(sub === 'Highlight' ? '#ffeb3b' : '#e53935') };
      } else if (sub === 'Ink' && a.inkLists) {
        const pts = l => { if (l.length && typeof l[0] === 'number') { const o = []; for (let i = 0; i + 1 < l.length; i += 2) o.push([l[i], l[i + 1]]); return o; } return Array.from(l, p => Array.isArray(p) ? [p[0], p[1]] : [p.x, p.y]); };
        r = { type: 'ink', paths: Array.from(a.inkLists, pts).filter(l => l.length), width: (a.borderStyle && a.borderStyle.width) || 1.5, color: colour('#e53935') };
      } else if (sub === 'FreeText') {
        const t = (a.contentsObj && a.contentsObj.str) || a.contents || ''; const da = a.defaultAppearanceData || {};
        r = { type: 'text', text: t, box: a.rect.slice(), fs: da.fontSize || 12, color: da.fontColor ? hex(da.fontColor) : '#111111' };
      }
      if (!r) return null;
      r.page = n; r.src = 'file'; r.objNum = parseInt(a.id, 10); r.uid = ++S.uid; return r;
    }

    /* ---------- drawing the overlay of one page ---------- */
    function draw(pg) {
      const vp = pg.vp; if (!vp) return;
      pg.svg.replaceChildren(); pg.div.querySelectorAll('.pe-text:not(.editing)').forEach(e => e.remove());
      pg.svg.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`); pg.svg.setAttribute('width', vp.width); pg.svg.setAttribute('height', vp.height);
      const box = r => { const a = vp.convertToViewportPoint(r[0], r[1]), b = vp.convertToViewportPoint(r[2], r[3]); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]; };
      live().filter(a => a.page === pg.n).forEach(a => {
        if (a.type === 'hl') a.rects.forEach(r => { const [x, y, w, h] = box(r); pg.svg.append(sv('rect', { x, y, width: w, height: h, fill: a.color, 'fill-opacity': .42, style: 'mix-blend-mode:multiply', class: 'pe-hit', 'data-u': a.uid })); });
        else if (a.type === 'ul' || a.type === 'st') a.rects.forEach(r => { const [x, y, w, h] = box(r), yy = a.type === 'ul' ? y + h - 1 : y + h * .55; pg.svg.append(sv('line', { x1: x, x2: x + w, y1: yy, y2: yy, stroke: a.color, 'stroke-width': Math.max(1.3, h * .075), class: 'pe-hit', 'data-u': a.uid })); });
        else if (a.type === 'ink') a.paths.forEach(p => {
          const d = p.map((q, i) => { const v = vp.convertToViewportPoint(q[0], q[1]); return (i ? 'L' : 'M') + v[0].toFixed(1) + ' ' + v[1].toFixed(1); }).join('');
          pg.svg.append(sv('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(12, a.width * S.scale), class: 'pe-hit', 'data-u': a.uid }));
          pg.svg.append(sv('path', { d, fill: 'none', stroke: a.color, 'stroke-width': a.width * S.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', style: 'pointer-events:none' }));
        });
        else if (a.type === 'text') {
          const [x, y] = box(a.box), d = el('div', 'pe-text'); d.textContent = a.text; d.dataset.u = a.uid;
          Object.assign(d.style, { left: x + 'px', top: y + 'px', fontSize: a.fs * S.scale + 'px', color: a.color }); pg.div.append(d);
        }
      });
    }

    /* ---------- pages ---------- */
    const size = pg => { const w = (pg.base ? pg.base[0] : S.defW) * S.scale, h = (pg.base ? pg.base[1] : S.defH) * S.scale; pg.div.style.width = w + 'px'; pg.div.style.height = h + 'px'; };
    const visible = (pg, m) => { const t = pg.div.offsetTop - sc.scrollTop; return t + pg.div.offsetHeight > -m && t < sc.clientHeight + m; };
    async function renderPage(pg) {
      if (S.dead || pg.busy || pg.done === S.scale) return; pg.busy = true;
      try {
        const page = pg.page || (pg.page = await S.pdf.getPage(pg.n)), scale = S.scale;
        const vp = page.getViewport({ scale }); pg.vp = vp; pg.base = pg.base || (() => { const b = page.getViewport({ scale: 1 }); return [b.width, b.height]; })(); size(pg);
        const dpr = Math.min(window.devicePixelRatio || 1, 2), vr = page.getViewport({ scale: scale * dpr }), cv = pg.cv;
        cv.width = Math.floor(vr.width); cv.height = Math.floor(vr.height);
        pg.div.style.setProperty('--scale-factor', scale); pg.div.style.setProperty('--total-scale-factor', scale);
        const task = page.render({ canvas: cv, viewport: vr, annotationMode: 0 }); pg.task = task; await task.promise;
        pg.tl.replaceChildren();
        const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: pg.tl, viewport: vp }); await tl.render();
        pg.done = scale; draw(pg);
      } catch (e) { if (!(e && e.name === 'RenderingCancelledException')) console.warn('page render', pg.n, e); }
      finally { pg.busy = false; if (!S.dead && pg.done !== S.scale && visible(pg, 800)) renderPage(pg); }
    }
    function refresh() {
      let best = 1, bd = 1e9;
      for (const pg of S.pages) {
        if (visible(pg, 700)) renderPage(pg);
        else if (pg.done && !visible(pg, 3000)) { pg.cv.width = pg.cv.height = 0; pg.tl.replaceChildren(); pg.done = null; }
        const d = Math.abs(pg.div.offsetTop - sc.scrollTop - 12); if (d < bd) { bd = d; best = pg.n; }
      }
      const mid = sc.scrollTop + sc.clientHeight * .35; for (const pg of S.pages) if (pg.div.offsetTop + pg.div.offsetHeight > mid) { best = pg.n; break; }
      if (best !== S.cur) { S.cur = best; $q('.pg').value = best; opts.onPage && opts.onPage(best); }
    }
    let raf = 0; sc.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(refresh); });
    function goPage(n, keep) { n = Math.max(1, Math.min(S.pages.length, n | 0)); const pg = S.pages[n - 1]; if (pg) { sc.scrollTop = pg.div.offsetTop - 10; S.cur = n; $q('.pg').value = n; refresh(); } }
    function setScale(s, keepPage) {
      s = Math.max(.4, Math.min(4, s)); if (Math.abs(s - S.scale) < .001) return;
      const pg = S.pages[S.cur - 1], ratio = pg ? (sc.scrollTop - pg.div.offsetTop) / Math.max(1, pg.div.offsetHeight) : 0;
      S.scale = s; $q('[data-r=zoom]').textContent = Math.round(s * 100) + '%';
      S.pages.forEach(p => { size(p); p.done = null; if (p.task) try { p.task.cancel(); } catch (e) {} });
      if (pg) sc.scrollTop = pg.div.offsetTop + ratio * pg.div.offsetHeight; refresh();
    }
    const fitScale = () => Math.max(.4, Math.min(3, (sc.clientWidth - 30) / (S.defW || 600)));

    async function openDoc(bytes, page) {
      if (S.pdf) { try { S.pdf.destroy(); } catch (e) {} }
      S.bytes = bytes; S.pdf = await pdfjs.getDocument({ data: bytes.slice(0) }).promise;
      const n = S.pdf.numPages, first = await S.pdf.getPage(1), b = first.getViewport({ scale: 1 });
      S.defW = b.width; S.defH = b.height; S.pages = []; S.A = [];
      sc.replaceChildren(); $q('[data-r=of]').textContent = '/ ' + n; $q('.pg').max = n;
      if (!S.fitted) { S.scale = fitScale(); S.fitted = true; $q('[data-r=zoom]').textContent = Math.round(S.scale * 100) + '%'; }
      for (let i = 1; i <= n; i++) {
        const div = el('div', 'pe-page'), cv = el('canvas'), svg = sv('svg', { class: 'pe-ann' }), tl = el('div', 'textLayer');
        div.append(cv, svg, tl); sc.append(div); const pg = { n: i, div, cv, svg, tl, base: i === 1 ? [b.width, b.height] : null, page: i === 1 ? first : null };
        S.pages.push(pg); size(pg); div.addEventListener('click', e => { if (S.tool !== 'erase') return; const t = e.target.closest('[data-u]'); if (!t) return; const a = S.A.find(x => x.uid == t.dataset.u && !x.gone); if (a) del(a); });
        svg.addEventListener('pointerdown', e => penDown(pg, e));
      }
      goPage(page || 1); refresh();
      (async () => { for (let i = 1; i <= n && !S.dead && S.pdf && S.pages.length === n; i++) {   // page sizes + marks already stored in the file
        const pg = S.pages[i - 1]; try { const p = pg.page || (pg.page = await S.pdf.getPage(i)); const v = p.getViewport({ scale: 1 }); pg.base = [v.width, v.height]; size(pg);
          const an = await p.getAnnotations(); an.forEach(x => { const r = fromFile(x, i); if (r) S.A.push(r); }); if (pg.done) draw(pg); } catch (e) {}
        if (i % 20 === 0) { await new Promise(r => setTimeout(r, 0)); refresh(); } } refresh(); })();
    }

    /* ---------- creating marks ---------- */
    function markSelection() {
      if (!['hl', 'ul', 'st'].includes(S.tool)) return;
      const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return; const range = s.getRangeAt(0); let made = 0;
      for (const pg of S.pages) {
        if (!pg.done || !range.intersectsNode(pg.tl)) continue;
        const pr = pg.div.getBoundingClientRect(), rs = [];
        pg.tl.querySelectorAll('span').forEach(sp => {
          const tn = sp.firstChild; if (!tn || tn.nodeType !== 3 || !range.intersectsNode(sp)) return;
          const r2 = document.createRange(); r2.selectNodeContents(tn);
          if (range.compareBoundaryPoints(Range.START_TO_START, r2) > 0) r2.setStart(range.startContainer, range.startOffset);
          if (range.compareBoundaryPoints(Range.END_TO_END, r2) < 0) r2.setEnd(range.endContainer, range.endOffset);
          const c = r2.getBoundingClientRect(); if (c.width > 1 && c.height > 1) rs.push([c.left - pr.left, c.top - pr.top, c.right - pr.left, c.bottom - pr.top]);
        });
        if (!rs.length) continue; rs.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
        const lines = []; rs.forEach(r => { const l = lines[lines.length - 1], h = r[3] - r[1]; if (l && Math.abs(l[1] - r[1]) < h * .6 && r[0] - l[2] < h * 1.5) { l[0] = Math.min(l[0], r[0]); l[2] = Math.max(l[2], r[2]); l[1] = Math.min(l[1], r[1]); l[3] = Math.max(l[3], r[3]); } else lines.push(r.slice()); });
        const rects = lines.map(l => { const a = pg.vp.convertToPdfPoint(l[0], l[1]), b = pg.vp.convertToPdfPoint(l[2], l[3]); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; });
        add({ type: S.tool, page: pg.n, rects, color: S.color }); made++;
      }
      if (made) s.removeAllRanges();
    }
    sc.addEventListener('mouseup', () => setTimeout(markSelection, 0));

    let pen = null;
    function penDown(pg, e) {
      if (e.button !== 0) return;
      if (S.tool === 'text') { e.preventDefault(); return textAt(pg, e); }
      if (S.tool !== 'pen') return; e.preventDefault();
      const r = pg.svg.getBoundingClientRect(), P = ev => [ev.clientX - r.left, ev.clientY - r.top];
      const path = sv('path', { fill: 'none', stroke: S.color, 'stroke-width': S.pw * S.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      pg.svg.append(path); pen = { pts: [P(e)] }; pg.svg.setPointerCapture(e.pointerId);
      const mv = ev => { const p = P(ev), l = pen.pts[pen.pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 1.2) return; pen.pts.push(p); path.setAttribute('d', pen.pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('')); };
      const up = () => { pg.svg.removeEventListener('pointermove', mv); pg.svg.removeEventListener('pointerup', up); pg.svg.removeEventListener('pointercancel', up); path.remove();
        const pts = pen.pts; pen = null; if (pts.length < 2) pts.push([pts[0][0] + .1, pts[0][1] + .1]);
        add({ type: 'ink', page: pg.n, paths: [pts.map(q => pg.vp.convertToPdfPoint(q[0], q[1]))], width: S.pw, color: S.color }); };
      pg.svg.addEventListener('pointermove', mv); pg.svg.addEventListener('pointerup', up); pg.svg.addEventListener('pointercancel', up);
    }
    const mctx = document.createElement('canvas').getContext('2d');
    function measure(text, fs) { mctx.font = fs + 'px ' + FONT; const L = text.split('\n'); return [Math.ceil(Math.max(...L.map(l => mctx.measureText(l).width))) + 8, Math.ceil(L.length * fs * 1.25) + 4]; }
    function textAt(pg, e) {
      if (pg.div.querySelector('.pe-text.editing')) return;
      const r = pg.svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, d = el('div', 'pe-text editing');
      d.contentEditable = 'true'; d.style.cssText += `left:${x}px;top:${y}px;font-size:${S.fs * S.scale}px;color:${S.color}`; pg.div.append(d); d.focus();
      let done = false; const fin = ok => { if (done) return; done = true; const t = d.innerText.replace(/\s+$/, ''); d.remove();
        if (ok && t.trim()) { const [w, h] = measure(t, S.fs), a = pg.vp.convertToPdfPoint(x, y), b = pg.vp.convertToPdfPoint(x + w * S.scale, y + h * S.scale);
          add({ type: 'text', page: pg.n, text: t, fs: S.fs, color: S.color, box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] }); } };
      d.addEventListener('blur', () => fin(true));
      d.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.preventDefault(); fin(false); } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); fin(true); } ev.stopPropagation(); });
    }

    /* ---------- saving into the PDF file ---------- */
    async function build() {
      await loadLibs(true); const L = window.PDFLib, { PDFDocument, PDFName, PDFArray, PDFHexString, PDFString } = L;
      const doc = await PDFDocument.load(S.bytes, { updateMetadata: false }), ctx = doc.context;
      const form = (bbox, content, res) => ctx.register(ctx.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: bbox, Resources: res || {} }));
      const f = v => (+v).toFixed(3), mk = (a, extra) => ctx.obj(Object.assign({ Type: 'Annot', F: 4, T: PDFHexString.fromText('Zoro Academy'), NM: PDFString.of('zoro-' + Date.now().toString(36) + a.uid) }, extra));
      let changes = 0;
      for (const pg of S.pages) {
        const list = S.A.filter(a => a.page === pg.n && ((a.src === 'new' && !a.gone) || (a.src === 'file' && a.gone)));
        if (!list.length) continue; const page = doc.getPage(pg.n - 1);
        let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray); if (!annots) { annots = ctx.obj([]); page.node.set(PDFName.of('Annots'), annots); }
        for (const a of list) {
          if (a.src === 'file') { for (let i = annots.size() - 1; i >= 0; i--) { const it = annots.get(i); if (it && it.objectNumber === a.objNum) annots.remove(i); } changes++; continue; }
          const [r, g, b] = rgb(a.color); let ref;
          if (a.type === 'hl' || a.type === 'ul' || a.type === 'st') {
            const bb = [Math.min(...a.rects.map(q => q[0])), Math.min(...a.rects.map(q => q[1])), Math.max(...a.rects.map(q => q[2])), Math.max(...a.rects.map(q => q[3]))];
            const qp = a.rects.flatMap(q => [q[0], q[3], q[2], q[3], q[0], q[1], q[2], q[1]]);
            let c;
            if (a.type === 'hl') c = `/GS gs ${f(r)} ${f(g)} ${f(b)} rg ` + a.rects.map(q => `${f(q[0])} ${f(q[1])} m ${f(q[2])} ${f(q[1])} l ${f(q[2])} ${f(q[3])} l ${f(q[0])} ${f(q[3])} l h f`).join(' ');
            else c = `${f(r)} ${f(g)} ${f(b)} RG ` + a.rects.map(q => { const h = q[3] - q[1], y = a.type === 'ul' ? q[1] + h * .08 : q[1] + h * .42; return `${f(Math.max(.6, h * .06))} w ${f(q[0])} ${f(y)} m ${f(q[2])} ${f(y)} l S`; }).join(' ');
            const ap = form(bb, c, a.type === 'hl' ? { ExtGState: { GS: { Type: 'ExtGState', BM: 'Multiply', ca: .42, CA: .42 } } } : {});
            ref = ctx.register(mk(a, { Subtype: a.type === 'hl' ? 'Highlight' : a.type === 'ul' ? 'Underline' : 'StrikeOut', Rect: bb, QuadPoints: qp, C: [r, g, b], CA: a.type === 'hl' ? .42 : 1, AP: { N: ap } }));
          } else if (a.type === 'ink') {
            const pad = a.width + 1, all = a.paths.flat(), bb = [Math.min(...all.map(p => p[0])) - pad, Math.min(...all.map(p => p[1])) - pad, Math.max(...all.map(p => p[0])) + pad, Math.max(...all.map(p => p[1])) + pad];
            const c = `${f(r)} ${f(g)} ${f(b)} RG ${f(a.width)} w 1 J 1 j ` + a.paths.map(p => p.map((q, i) => `${f(q[0])} ${f(q[1])} ${i ? 'l' : 'm'}`).join(' ') + ' S').join(' ');
            ref = ctx.register(mk(a, { Subtype: 'Ink', Rect: bb, InkList: a.paths.map(p => p.flat()), C: [r, g, b], BS: { W: a.width }, AP: { N: form(bb, c) } }));
          } else if (a.type === 'text') {
            const w = a.box[2] - a.box[0], h = a.box[3] - a.box[1], k = 3, cv = document.createElement('canvas'); cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k);
            const c2 = cv.getContext('2d'); c2.scale(k, k); c2.fillStyle = a.color; c2.font = a.fs + 'px ' + FONT; c2.textBaseline = 'top'; a.text.split('\n').forEach((ln, i) => c2.fillText(ln, 4, 2 + i * a.fs * 1.25));
            const png = Uint8Array.from(atob(cv.toDataURL('image/png').split(',')[1]), ch => ch.charCodeAt(0)), img = await doc.embedPng(png);
            const ap = form([0, 0, w, h], `q ${f(w)} 0 0 ${f(h)} 0 0 cm /Im0 Do Q`, { XObject: { Im0: img.ref } });
            ref = ctx.register(mk(a, { Subtype: 'FreeText', Rect: a.box, Contents: PDFHexString.fromText(a.text), DA: PDFString.of(`/Helv ${a.fs} Tf ${f(r)} ${f(g)} ${f(b)} rg`), AP: { N: ap } }));
          }
          if (ref) { annots.push(ref); changes++; }
        }
      }
      return { out: changes ? await doc.save() : null, changes };
    }
    async function save(final) {
      if (!opts.saveUrl) { if (!opts.ensureLocal) return; const ok = await opts.ensureLocal(); if (!ok) return; opts.saveUrl = ok.saveUrl; $q('[data-r=auto]').disabled = false; S.auto = true; $q('[data-r=auto]').checked = true; }
      if (S.saving) { S.again = true; return; } if (!S.dirty) return;
      S.saving = true; clearTimeout(S.timer); say('Saving…');
      try {
        const { out, changes } = await build();
        if (out) {
          const r = await fetch(opts.saveUrl, { method: 'POST', body: out }), j = await r.json().catch(() => ({}));
          if (!r.ok || !j.ok) throw new Error(j.error || 'The file could not be written');
          S.dirty = false; S.undo = []; S.redo = []; dirtyUI(); say('Saved ✓ ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          if (!final && !S.dead) { const page = S.cur; S.A = []; await openDocKeep(out, page); }
          opts.onSaved && opts.onSaved();
        } else { S.dirty = false; dirtyUI(); say('Nothing to save'); }
      } catch (e) { console.warn(e); say('Save failed: ' + (e.message || e), true); }
      finally { S.saving = false; if (S.again) { S.again = false; if (S.dirty) save(); } }
    }
    async function openDocKeep(bytes, page) { const top = sc.scrollTop; await openDoc(bytes, page); sc.scrollTop = top; refresh(); }
    function schedule() { clearTimeout(S.timer); if (S.auto && opts.saveUrl) S.timer = setTimeout(() => save(), 2500); }

    /* ---------- toolbar + keyboard ---------- */
    bar.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) return setTool(b.dataset.t);
      if (b.dataset.c) return setColor(b.dataset.c);
      const acts = { prev: () => goPage(S.cur - 1), next: () => goPage(S.cur + 1), zin: () => setScale(S.scale * 1.2), zout: () => setScale(S.scale / 1.2), fit: () => setScale(fitScale()), undo, redo, save: () => save() };
      if (acts[b.dataset.a]) acts[b.dataset.a]();
    });
    $q('.pg').addEventListener('change', e => goPage(+e.target.value));
    $q('[data-r=cc]').addEventListener('input', e => setColor(e.target.value));
    $q('[data-r=pw]').addEventListener('change', e => S.pw = +e.target.value);
    $q('[data-r=fs]').addEventListener('change', e => S.fs = +e.target.value);
    $q('[data-r=auto]').addEventListener('change', e => { S.auto = e.target.checked; if (S.auto && S.dirty) schedule(); });
    sc.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); setScale(S.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
    const key = e => {
      const t = e.target; if (t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (e.key === 'Escape') setTool('sel');
    };
    document.addEventListener('keydown', key);
    const guard = e => { if (S.dirty && (!S.auto || !opts.saveUrl)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    window.addEventListener('pagehide', () => { if (S.dirty && S.auto && opts.saveUrl) save(true); });
    new ResizeObserver(() => { if (!S.dead) refresh(); }).observe(sc);

    dirtyUI(); say(opts.saveUrl ? 'No changes yet' : 'Opens read-only until you save a copy');
    const r = await fetch(opts.url, { cache: 'no-store' }); if (!r.ok) throw new Error('Could not open the PDF (' + r.status + ')');
    await openDoc(new Uint8Array(await r.arrayBuffer()), opts.startPage || 1);
    return {
      save: () => save(), isDirty: () => S.dirty,
      destroy() { S.dead = true; clearTimeout(S.timer); document.removeEventListener('keydown', key); window.removeEventListener('beforeunload', guard); if (S.dirty && opts.saveUrl && S.bytes) { S.dead = false; save(true).finally(() => { S.dead = true; }); } try { S.pdf && S.pdf.destroy(); } catch (e) {} }
    };
  }
  window.PDFEdit = { mount };
})();
