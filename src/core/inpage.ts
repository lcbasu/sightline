// Scripts that run inside the headless browser. They are plain JavaScript in
// strings on purpose: bundlers rewrite functions (helpers such as __name) and
// a rewritten function breaks once it is serialised into the page.

/** Collects ElementFact[] from the rendered page. Argument: { max: number }. */
export const COLLECT_SRC = String.raw`(opts) => {
  const MAX = (opts && opts.max) || 160;
  const sx = window.scrollX, sy = window.scrollY;
  const CONTROL = 'button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=radio],[role=combobox],[role=slider]';
  const out = [];
  const seen = new Set();

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) return false;
    return true;
  }
  function atHiddenTree(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.getAttribute('aria-hidden') === 'true') return true;
    }
    return false;
  }
  function clean(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function textOf(node) {
    let s = '';
    for (const c of node.childNodes) {
      if (c.nodeType === 3) s += c.textContent;
      else if (c.nodeType === 1) {
        const e = c;
        if (e.getAttribute('aria-hidden') === 'true') continue;
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (e.tagName === 'IMG') { s += ' ' + (e.getAttribute('alt') || '') + ' '; continue; }
        if (e.tagName === 'svg' || e.tagName === 'SVG') {
          const t = e.querySelector('title');
          s += ' ' + (e.getAttribute('aria-label') || (t ? t.textContent : '') || '') + ' ';
          continue;
        }
        if (e.hasAttribute('aria-label')) { s += ' ' + e.getAttribute('aria-label') + ' '; continue; }
        s += ' ' + textOf(e) + ' ';
      }
    }
    return clean(s);
  }
  function byIds(ids) {
    return clean(ids.split(/\s+/).map(id => { const n = document.getElementById(id); return n ? textOf(n) || n.getAttribute('aria-label') || '' : ''; }).join(' '));
  }
  function accName(el) {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = byIds(lb); if (t) return t; }
    const al = clean(el.getAttribute('aria-label'));
    if (al) return al;
    const tag = el.tagName.toLowerCase();
    if (tag === 'img' || (tag === 'input' && el.type === 'image')) return clean(el.getAttribute('alt'));
    if (tag === 'svg') { const t = el.querySelector('title'); return clean(t ? t.textContent : ''); }
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) { const t = textOf(l); if (t) return t; } }
      const wrap = el.closest('label'); if (wrap) { const t = textOf(wrap); if (t) return t; }
      if (['submit', 'button', 'reset'].includes(el.type)) return clean(el.value) || (el.type === 'submit' ? 'Submit' : '');
      return clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'));
    }
    const t = textOf(el);
    return t || clean(el.getAttribute('title'));
  }
  function selectorOf(el) {
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== document.body && parts.length < 5) {
      let p = n.tagName.toLowerCase();
      if (n.id && document.querySelectorAll('#' + CSS.escape(n.id)).length === 1) { parts.unshift('#' + CSS.escape(n.id)); break; }
      const sib = n.parentElement ? Array.from(n.parentElement.children).filter(c => c.tagName === n.tagName) : [];
      if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
      parts.unshift(p);
      n = n.parentElement;
    }
    return parts.join(' > ');
  }
  function parse(c) {
    const m = (c || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  function fmt(c) { return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + (+c[3].toFixed(3)) + ')'; }
  // Resolve the background behind el: solid colour, image, or unknown.
  function background(el) {
    const layers = [];
    let kind = 'solid';
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') { kind = 'image'; break; }
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    // Anything painted under the element that is not an ancestor (positioned images, video, canvas).
    const r = el.getBoundingClientRect();
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.top + r.height / 2], [r.right - 4, r.top + r.height / 2]];
    for (const [x, y] of pts) {
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const stack = document.elementsFromPoint(x, y);
      const i = stack.indexOf(el);
      for (const s of stack.slice(i + 1)) {
        if (s.contains(el)) break;
        const t = s.tagName.toLowerCase();
        if (t === 'img' || t === 'video' || t === 'canvas' || t === 'svg' || t === 'picture') { kind = 'image'; break; }
        const cs = getComputedStyle(s);
        if (cs.backgroundImage !== 'none') { kind = 'image'; break; }
        const c = parse(cs.backgroundColor); if (c && c[3] >= 1) break;
      }
    }
    let base = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) {
      const f = layers[i];
      base = [f[0] * f[3] + base[0] * (1 - f[3]), f[1] * f[3] + base[1] * (1 - f[3]), f[2] * f[3] + base[2] * (1 - f[3]), 1];
    }
    return { kind, bg: fmt(base) };
  }
  // The element that actually paints the first visible text inside el (buttons often wrap text in spans).
  function textHost(el) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (!t.textContent.trim()) continue;
      const p = t.parentElement;
      if (!p) continue;
      const cs = getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      return p;
    }
    return el;
  }
  function directText(el) {
    let s = '';
    for (const c of el.childNodes) if (c.nodeType === 3) s += c.textContent;
    return clean(s);
  }
  // Tight box around the element's own text (block elements are wider than their words).
  function textRectOf(el) {
    if (!clean(el.textContent)) return undefined;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return undefined;
    return { x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) };
  }
  function kindOf(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (el.matches(CONTROL)) return 'control';
    if (el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1') return 'control';
    if (tag === 'img' || el.getAttribute('role') === 'img' || tag === 'video') return 'image';
    if (tag === 'svg' && !el.closest('a,button,[role=button]') && el.getBoundingClientRect().width >= 24) return 'image';
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.backgroundImage.includes('url(') && r.width >= 60 && r.height >= 40 && !directText(el)) return 'image';
    if (directText(el) && !el.closest('a[href],' + CONTROL)) return 'text';
    if (!el.closest('a[href],' + CONTROL) && r.width >= 6 && r.height >= 6 && r.width <= 32 && r.height <= 32 && !textOf(el)) {
      const c = parse(cs.backgroundColor);
      if (c && c[3] > 0.5 && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 40) return 'swatch';
    }
    return null;
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  const els = [];
  for (let n = walker.currentNode; n; n = walker.nextNode()) {
    if (n === document.body) continue;
    const tag = n.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'template', 'head', 'title', 'path', 'g', 'use', 'defs'].includes(tag)) continue;
    if (n.closest('svg') && tag !== 'svg') continue;
    const k = kindOf(n);
    if (!k || !visible(n)) continue;
    els.push([n, k]);
    if (els.length >= MAX) break;
  }

  // Tab sequence: positive tabindex ascending, then natural order.
  const focusables = els.filter(([n, k]) => (k === 'control' || k === 'link') && !n.disabled && n.getAttribute('tabindex') !== '-1');
  const pos = focusables.filter(([n]) => n.tabIndex > 0).sort((a, b) => a[0].tabIndex - b[0].tabIndex);
  const nat = focusables.filter(([n]) => !(n.tabIndex > 0));
  const order = new Map();
  [...pos, ...nat].forEach(([n], i) => order.set(n, i));

  let id = 0;
  for (const [n, k] of els) {
    const r = n.getBoundingClientRect();
    const host = textHost(n);
    const cs = getComputedStyle(n);
    const hcs = getComputedStyle(host);
    const tag = n.tagName.toLowerCase();
    const f = {
      id: ++id,
      kind: k,
      tag,
      role: n.getAttribute('role') || '',
      name: accName(n),
      text: (k === 'image' ? '' : clean(n.innerText || n.textContent)).slice(0, 160),
      rect: { x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) },
      textRect: textRectOf(host),
      html: n.outerHTML.replace(/\sdata-gt="[^"]*"/g, '').slice(0, 400),
      selector: selectorOf(n),
      tabIndexOrder: order.has(n) ? order.get(n) : -1,
      tabindexAttr: n.hasAttribute('tabindex') ? Number(n.getAttribute('tabindex')) : null,
      fontSizePx: parseFloat(hcs.fontSize),
      fontWeight: Number(hcs.fontWeight) || 400,
      fg: hcs.color,
      borderColor: cs.borderTopWidth !== '0px' && cs.borderTopStyle !== 'none' ? cs.borderTopColor : undefined,
    };
    if (k === 'link') {
      f.href = n.getAttribute('href');
      // Programmatic link context (WCAG 2.4.4): the enclosing sentence/paragraph/list item/cell, minus the link itself.
      const ctx = n.closest('p,li,td,th,dd') || n.parentElement;
      f.context = ctx ? clean((ctx.innerText || '').replace(n.innerText || '', ' ')).slice(0, 160) : '';
    }
    if (tag === 'img') f.alt = n.hasAttribute('alt') ? n.getAttribute('alt') : null;
    f.atHidden = atHiddenTree(n) || n.getAttribute('role') === 'presentation' || n.getAttribute('role') === 'none' || (tag === 'img' && n.getAttribute('alt') === '');
    if (k === 'text' || k === 'link' || k === 'control' || k === 'swatch') {
      const b = background(k === 'swatch' ? n : host);
      f.bg = b.bg; f.bgKind = b.kind;
      if (k === 'swatch') f.bg = cs.backgroundColor;
    }
    // CSS background images have no text alternative and are invisible to assistive tech.
    if (k === 'image' && !['img', 'svg', 'video'].includes(tag) && f.role !== 'img') { f.name = ''; f.atHidden = true; f.cssBackground = true; }
    if (n.dataset && n.dataset.gt) f.gt = n.dataset.gt;
    out.push(f);
  }
  return {
    title: document.title,
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    elements: out,
  };
}`;

/**
 * Runs in a blank page. Decodes the PNG screenshot on a canvas, measures text
 * contrast against the real pixels behind it, and draws the numbered marks.
 * Argument: { png, dpr, elements: [{id, rect, fg, kind}], measure: number[] }.
 */
export const ANALYZE_SRC = String.raw`async (arg) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + arg.png;
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight, dpr = arg.dpr || 1;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  function lin(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function lum(r, gg, b) { return 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b); }
  function parse(s) { const m = (s || '').match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return p; }

  const pixel = [];
  const measure = new Set(arg.measure || []);
  for (const e of arg.elements) {
    if (!measure.has(e.id)) continue;
    const fg = parse(e.fg); if (!fg) continue;
    const R = e.textRect || e.rect;
    const x0 = Math.max(0, Math.floor(R.x * dpr)), y0 = Math.max(0, Math.floor(R.y * dpr));
    const w = Math.min(W - x0, Math.ceil(R.w * dpr)), h = Math.min(H - y0, Math.ceil(R.h * dpr));
    if (w < 2 || h < 2) continue;
    const d = g.getImageData(x0, y0, w, h).data;
    // Text pixels are those near the text colour; dilate by 1px to drop anti-aliased edges.
    const isText = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const dr = d[i * 4] - fg[0], dg = d[i * 4 + 1] - fg[1], db = d[i * 4 + 2] - fg[2];
      if (dr * dr + dg * dg + db * db < 70 * 70) isText[i] = 1;
    }
    const lf = lum(fg[0], fg[1], fg[2]);
    const ratios = [];
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 6000)));
    for (let y = 1; y < h - 1; y += step) for (let x = 1; x < w - 1; x += step) {
      const i = y * w + x;
      if (isText[i] || isText[i - 1] || isText[i + 1] || isText[i - w] || isText[i + w]) continue;
      const lb = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
      const hi = Math.max(lf, lb), lo = Math.min(lf, lb);
      ratios.push((hi + 0.05) / (lo + 0.05));
    }
    if (ratios.length < 12) continue;
    ratios.sort((a, b) => a - b);
    pixel.push({ id: e.id, p10: +ratios[Math.floor(ratios.length * 0.1)].toFixed(2), median: +ratios[Math.floor(ratios.length / 2)].toFixed(2), samples: ratios.length });
  }

  const clean = c.toDataURL('image/jpeg', 0.82);
  // Marks: thin outline plus a numbered tag at the top-left corner.
  g.lineWidth = Math.max(1, dpr);
  g.font = 'bold ' + Math.round(11 * dpr) + 'px sans-serif';
  g.textBaseline = 'top';
  for (const e of arg.elements) {
    const x = e.rect.x * dpr, y = e.rect.y * dpr, w = e.rect.w * dpr, h = e.rect.h * dpr;
    if (y > H) continue;
    g.strokeStyle = 'rgba(255,0,170,0.9)';
    g.strokeRect(x, y, w, h);
    const label = String(e.id);
    const tw = g.measureText(label).width + 6 * dpr, th = 14 * dpr;
    const ty = y - th >= 0 ? y - th : y;
    g.fillStyle = 'rgb(255,0,170)';
    g.fillRect(x, ty, tw, th);
    g.fillStyle = '#fff';
    g.fillText(label, x + 3 * dpr, ty + 1.5 * dpr);
  }
  const marked = c.toDataURL('image/jpeg', 0.72);
  return { clean, marked, pixel, width: W, height: H };
}`;
