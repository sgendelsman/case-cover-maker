'use strict';
/* Case Cover Maker
 * All layout math is in millimetres. (0,0) is the top-left corner of the trimmed cover.
 * Bleed, when on, extends the printable area past the trim on every side (negative coords too).
 */

// ---------- Case sizes ----------
// Full-wrap sizes (width x height) for each case. Panel width = (width - spine) / 2.
const CASES = [
  { id: 'br12', group: 'Blu-ray / 4K', name: 'Blu-ray standard (12 mm spine)', w: 264, h: 148, spine: 12 },
  { id: 'br5',  group: 'Blu-ray / 4K', name: 'Blu-ray slim (5 mm spine)', w: 257, h: 148, spine: 5 },
  { id: 'br14', group: 'Blu-ray / 4K', name: 'Blu-ray 14 mm spine (multi-disc)', w: 266, h: 148, spine: 14 },
  { id: 'br15', group: 'Blu-ray / 4K', name: 'Blu-ray 15 mm spine (multi-disc)', w: 270, h: 148, spine: 15 },
  { id: 'br24', group: 'Blu-ray / 4K', name: 'Blu-ray 24 mm spine (box set)', w: 276, h: 148, spine: 24 },
  { id: 'dvd14', group: 'DVD', name: 'DVD standard (14 mm spine)', w: 273, h: 183, spine: 14 },
  { id: 'dvd7',  group: 'DVD', name: 'DVD slim (7 mm spine)', w: 266, h: 183, spine: 7 },
];
const BLEED_MM = 3;
const PAPERS = { // landscape width x height, mm
  letter: [279.4, 215.9], legal: [355.6, 215.9], tabloid: [431.8, 279.4], a4: [297, 210], a3: [420, 297],
};
const EXPORT_DPI = 300;
const PT_TO_MM = 25.4 / 72;
const BANNERS = {
  bluray: { fill: '#0a5bd6', color: '#ffffff', text: 'Blu-ray' },
  uhd:    { fill: '#111111', color: '#ffffff', text: '4K ULTRA HD' },
  dvd:    { fill: '#111111', color: '#ffffff', text: 'DVD' },
  white:  { fill: '#ffffff', color: '#111111', text: 'Blu-ray' },
  red:    { fill: '#c8102e', color: '#ffffff', text: 'Blu-ray' },
};
let lastBannerStyle = 'bluray';

// ---------- State ----------
let doc = newDoc();
let side = 'outside';
let selectedId = null;
const imgCache = new Map(); // imageId -> HTMLImageElement
let undoStack = [], redoStack = [];

function newDoc() {
  return { version: 1, caseId: 'br12', bleed: false, bg: '#ffffff', images: {}, sides: { outside: [], inside: [] } };
}
const caseDef = () => CASES.find(c => c.id === doc.caseId) || CASES[0];
const layers = () => doc.sides[side];
const selected = () => layers().find(l => l.id === selectedId) || null;
const uid = () => Math.random().toString(36).slice(2, 10);
const $ = id => document.getElementById(id);

function regions() {
  const c = caseDef();
  const p = (c.w - c.spine) / 2;
  const b = doc.bleed ? BLEED_MM : 0;
  return {
    trim: { x: 0, y: 0, w: c.w, h: c.h },
    all:  { x: -b, y: -b, w: c.w + 2 * b, h: c.h + 2 * b },
    back: { x: -b, y: -b, w: p + b, h: c.h + 2 * b },
    spine:{ x: p, y: -b, w: c.spine, h: c.h + 2 * b },
    front:{ x: p + c.spine, y: -b, w: p + b, h: c.h + 2 * b },
    panel: p, bleed: b,
  };
}

// ---------- Undo ----------
function snapshot() { return JSON.stringify({ caseId: doc.caseId, bleed: doc.bleed, bg: doc.bg, sides: doc.sides }); }
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 100) undoStack.shift(); redoStack = []; }
function restore(s) { Object.assign(doc, JSON.parse(s)); if (!selected()) selectedId = null; syncAll(); }
function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); }
function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); }

// ---------- Images ----------
function loadImage(id) {
  if (imgCache.has(id)) return imgCache.get(id);
  const img = new Image();
  img.onload = () => { draw(); renderLayers(); };
  img.src = doc.images[id];
  imgCache.set(id, img);
  return img;
}

function readFileAsImage(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = reject;
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Not an image this browser can read'));
      img.onload = () => {
        // Keep originals up to 6000 px on the long side; that is ~500 DPI across a whole wrap.
        const max = 6000;
        const long = Math.max(img.naturalWidth, img.naturalHeight);
        if (long <= max) return resolve({ src: fr.result, w: img.naturalWidth, h: img.naturalHeight });
        const k = max / long;
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve({ src: cv.toDataURL(type, 0.95), w: cv.width, h: cv.height });
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

async function addImageFiles(files, fit) {
  const list = [...files].filter(f => f.type.startsWith('image/'));
  if (!list.length) return;
  pushUndo();
  for (const f of list) {
    try {
      const r = await readFileAsImage(f);
      const imageId = uid();
      doc.images[imageId] = r.src;
      const layer = { id: uid(), type: 'image', name: f.name || 'Pasted picture', imageId,
        aspect: r.w / r.h, x: 0, y: 0, w: 50, h: 50 / (r.w / r.h), rot: 0, opacity: 1, flip: false, hidden: false };
      fitLayer(layer, fit || guessFit(r.w / r.h));
      layers().push(layer);
      selectedId = layer.id;
    } catch (e) { status('Could not read ' + f.name + ': ' + e.message); }
  }
  syncAll();
}

// A wide picture is probably a whole wrap; a tall one a front cover.
function guessFit(aspect) {
  const R = regions();
  const wrapAspect = R.all.w / R.all.h;
  if (aspect > 1.4) return 'all';
  if (aspect < 0.2) return 'spine';
  return Math.abs(aspect - wrapAspect) < 0.4 ? 'all' : 'front';
}

function fitLayer(l, where) {
  const R = regions();
  const r = R[where] || R.all;
  l.x = r.x + r.w / 2; l.y = r.y + r.h / 2;
  if (l.type !== 'image') return;
  // A landscape picture going onto the spine is almost always a spine scan lying on its side.
  const turn = where === 'spine' && l.aspect > 1;
  l.rot = turn ? 90 : 0;
  const tw = turn ? r.h : r.w, th = turn ? r.w : r.h; // target box in the layer's own axes
  if (tw / th > l.aspect) { l.w = tw; l.h = tw / l.aspect; } else { l.h = th; l.w = th * l.aspect; }
}

// ---------- Text and banners ----------
const measureCtx = document.createElement('canvas').getContext('2d');
function textFont(l, pxPerMm) {
  return `${l.italic ? 'italic ' : ''}${l.bold ? 'bold ' : ''}${l.size * PT_TO_MM * pxPerMm}px ${l.font}`;
}
function measureText(l) {
  // Measure at 10 px/mm, convert back to mm.
  measureCtx.font = textFont(l, 10);
  const lines = String(l.text || ' ').split('\n');
  const lh = l.size * PT_TO_MM * 1.15;
  const w = Math.max(...lines.map(s => measureCtx.measureText(s || ' ').width)) / 10;
  l.w = Math.max(w, 2); l.h = Math.max(lines.length * lh, 2);
}

function addText(where) {
  const R = regions(), c = caseDef();
  const presets = {
    front: { text: 'MOVIE TITLE', size: 40, rot: 0, at: R.front, yk: 0.2 },
    spine: { text: 'MOVIE TITLE', size: Math.min(24, Math.max(8, c.spine * 1.6)), rot: 90, at: R.spine, yk: 0.5 },
    back:  { text: 'A short summary of the film goes here.\nSecond line.', size: 11, rot: 0, at: R.back, yk: 0.3, font: 'Arial, Helvetica, sans-serif', bold: false },
    free:  { text: 'Text', size: 24, rot: 0, at: R.trim, yk: 0.5 },
  }[where];
  pushUndo();
  const l = { id: uid(), type: 'text', name: 'Text', text: presets.text, font: presets.font || 'Impact, Haettenschweiler, \'Arial Narrow Bold\', sans-serif',
    size: presets.size, color: '#ffffff', align: 'center', bold: presets.bold ?? false, italic: false, shadow: true,
    x: presets.at.x + presets.at.w / 2, y: presets.at.y + presets.at.h * presets.yk, rot: presets.rot, opacity: 1, flip: false, hidden: false };
  measureText(l);
  layers().push(l); selectedId = l.id; syncAll();
}

function addBanner(where) {
  const R = regions(), c = caseDef();
  const st = BANNERS[lastBannerStyle];
  pushUndo();
  let l;
  if (where === 'front') {
    const h = Math.round(c.h * 0.085);
    l = { x: R.front.x + R.front.w / 2, y: R.all.y + (h + R.bleed) / 2, w: R.front.w, h: h + R.bleed };
  } else {
    const h = Math.max(18, c.spine * 2.2);
    l = { x: R.spine.x + c.spine / 2, y: R.all.y + (h + R.bleed) / 2, w: c.spine, h: h + R.bleed };
  }
  Object.assign(l, { id: uid(), type: 'banner', name: 'Banner', text: st.text, fill: st.fill, color: st.color,
    rot: 0, opacity: 1, flip: false, hidden: false, textPad: R.bleed });
  layers().push(l); selectedId = l.id; syncAll();
}

// ---------- Drawing ----------
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
let view = { s: 1, ox: 0, oy: 0 }; // screen px per mm, and the screen position of mm (0,0)
let snapLines = [];

function layoutView() {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
  const R = regions();
  // Leave room at the bottom for the floating toolbar.
  const padX = 64, padTop = 56, padBottom = 128;
  const s = Math.min((rect.width - 2 * padX) / R.all.w, (rect.height - padTop - padBottom) / R.all.h);
  view.s = Math.max(s, 0.5);
  view.ox = (rect.width - R.all.w * view.s) / 2 - R.all.x * view.s;
  view.oy = padTop + (rect.height - padTop - padBottom - R.all.h * view.s) / 2 - R.all.y * view.s;
  view.dpr = dpr;
}

function drawLayer(c, l, k) { // k = px per mm in c's current transform
  if (l.hidden) return;
  c.save();
  c.translate(l.x * k, l.y * k);
  c.rotate(l.rot * Math.PI / 180);
  if (l.flip) c.scale(-1, 1);
  c.globalAlpha = l.opacity;
  const w = l.w * k, h = l.h * k;
  if (l.type === 'image') {
    const img = loadImage(l.imageId);
    if (img.complete && img.naturalWidth) c.drawImage(img, -w / 2, -h / 2, w, h);
  } else if (l.type === 'text') {
    c.font = textFont(l, k);
    c.fillStyle = l.color; c.textBaseline = 'middle'; c.textAlign = l.align;
    if (l.shadow) { c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 0.8 * k; c.shadowOffsetX = 0.35 * k; c.shadowOffsetY = 0.35 * k; }
    const lines = String(l.text).split('\n');
    const lh = l.size * PT_TO_MM * 1.15 * k;
    const ax = l.align === 'left' ? -w / 2 : l.align === 'right' ? w / 2 : 0;
    lines.forEach((s, i) => c.fillText(s, ax, -h / 2 + lh * (i + 0.5)));
  } else if (l.type === 'banner') {
    c.fillStyle = l.fill; c.fillRect(-w / 2, -h / 2, w, h);
    // Label sits in the part of the strip that survives trimming.
    const pad = (l.textPad || 0) * k;
    const bw = w, bh = h - pad;
    const vertical = bh > bw * 1.3;
    c.translate(0, pad / 2);
    if (vertical) c.rotate(Math.PI / 2);
    const boxW = vertical ? bh : bw, boxH = vertical ? bw : bh;
    let fs = boxH * 0.62;
    c.font = `italic bold ${fs}px Arial, Helvetica, sans-serif`;
    const tw = c.measureText(l.text).width;
    if (tw > boxW * 0.86) { fs *= boxW * 0.86 / tw; c.font = `italic bold ${fs}px Arial, Helvetica, sans-serif`; }
    c.fillStyle = l.color; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(l.text, 0, 0);
  }
  c.restore();
}

function paintCover(c, k, opts = {}) {
  const R = regions();
  c.save();
  c.beginPath(); c.rect(R.all.x * k, R.all.y * k, R.all.w * k, R.all.h * k); c.clip();
  c.fillStyle = doc.bg; c.fillRect(R.all.x * k, R.all.y * k, R.all.w * k, R.all.h * k);
  for (const l of (opts.layers || layers())) drawLayer(c, l, k);
  c.restore();
}

function draw() {
  const { s, ox, oy, dpr } = view;
  const rect = canvas.getBoundingClientRect();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  const R = regions(), c = caseDef();

  ctx.save();
  ctx.translate(ox, oy);
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 18;
  ctx.fillStyle = doc.bg; ctx.fillRect(R.all.x * s, R.all.y * s, R.all.w * s, R.all.h * s);
  ctx.shadowColor = 'transparent';
  paintCover(ctx, s);

  // Guides
  const ga = Number($('guideOpacity').value) / 100;
  if (ga > 0) {
    ctx.save();
    ctx.globalAlpha = ga;
    ctx.lineWidth = 1;
    // Bleed area tint
    if (R.bleed) {
      ctx.fillStyle = 'rgba(255,40,40,.18)';
      ctx.beginPath();
      ctx.rect(R.all.x * s, R.all.y * s, R.all.w * s, R.all.h * s);
      ctx.rect(0, 0, c.w * s, c.h * s);
      ctx.fill('evenodd');
    }
    // Spine tint
    ctx.fillStyle = 'rgba(47,124,246,.12)';
    ctx.fillRect(R.spine.x * s, 0, c.spine * s, c.h * s);
    // Trim line
    ctx.strokeStyle = '#ff2d55'; ctx.setLineDash([]);
    ctx.strokeRect(0.5, 0.5, c.w * s - 1, c.h * s - 1);
    // Folds
    ctx.strokeStyle = '#00c2ff'; ctx.setLineDash([6, 4]);
    for (const fx of [R.panel, R.panel + c.spine]) {
      ctx.beginPath(); ctx.moveTo(fx * s, R.all.y * s); ctx.lineTo(fx * s, (R.all.y + R.all.h) * s); ctx.stroke();
    }
    // Safe zone (4 mm inside trim and folds)
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.setLineDash([2, 4]);
    const safe = 4;
    ctx.strokeRect(safe * s, safe * s, (R.panel - 2 * safe) * s, (c.h - 2 * safe) * s);
    ctx.strokeRect((R.panel + c.spine + safe) * s, safe * s, (R.panel - 2 * safe) * s, (c.h - 2 * safe) * s);
    ctx.setLineDash([]);
    if ($('showLabels').checked) {
      const names = side === 'outside' ? ['BACK', 'SPINE', 'FRONT'] : ['INSIDE LEFT', 'SPINE', 'INSIDE RIGHT'];
      ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.font = `600 ${Math.max(12, 7 * s)}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lab = (t, x, y, rot) => { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.strokeText(t, 0, 0); ctx.fillText(t, 0, 0); ctx.restore(); };
      lab(names[0], R.panel / 2 * s, c.h / 2 * s, 0);
      lab(names[2], (R.panel + c.spine + R.panel / 2) * s, c.h / 2 * s, 0);
      ctx.font = `600 ${Math.max(9, Math.min(c.spine * 0.5, 5) * s)}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
      lab(names[1], (R.panel + c.spine / 2) * s, c.h / 2 * s, Math.PI / 2);
    }
    ctx.restore();
  }

  if ($('showRulers').checked) drawRulers();

  // Snap lines
  if (snapLines.length) {
    ctx.strokeStyle = '#ff00d4'; ctx.lineWidth = 1; ctx.setLineDash([]);
    for (const sl of snapLines) {
      ctx.beginPath();
      if (sl.axis === 'x') { ctx.moveTo(sl.v * s, R.all.y * s - 10); ctx.lineTo(sl.v * s, (R.all.y + R.all.h) * s + 10); }
      else { ctx.moveTo(R.all.x * s - 10, sl.v * s); ctx.lineTo((R.all.x + R.all.w) * s + 10, sl.v * s); }
      ctx.stroke();
    }
  }

  // Selection
  const l = selected();
  if (l && !l.hidden) {
    ctx.save();
    ctx.translate(l.x * s, l.y * s); ctx.rotate(l.rot * Math.PI / 180);
    const w = l.w * s, h = l.h * s;
    ctx.strokeStyle = '#2f7cf6'; ctx.lineWidth = 1.5; ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2f7cf6';
    for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath(); ctx.rect(hx * w / 2 - 5, hy * h / 2 - 5, 10, 10); ctx.fill(); ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, -h / 2); ctx.lineTo(0, -h / 2 - 24); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -h / 2 - 28, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// ---------- Rulers ----------
// Rulers sit just outside the cover on all four sides. 0,0 is the top-left corner of the cover
// (the trim corner, so bleed reads as negative numbers).
function drawRulers() {
  const s = view.s, R = regions(), c = caseDef();
  const T = 22, gap = 6;
  const x0 = R.all.x * s, x1 = (R.all.x + R.all.w) * s, y0 = R.all.y * s, y1 = (R.all.y + R.all.h) * s;
  const labelStep = s * 10 >= 24 ? 1 : s * 10 >= 12 ? 2 : 5; // label every N cm, so numbers never collide
  const sel = selected();
  const selB = sel && !sel.hidden ? (() => { const b = boundsOf(sel); return { x0: sel.x - b.hw, x1: sel.x + b.hw, y0: sel.y - b.hh, y1: sel.y + b.hh }; })() : null;

  const band = (x, y, w, h) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.08)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
    ctx.fillStyle = 'rgba(255,255,255,.94)';
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 6); ctx.fill();
    ctx.restore();
  };
  // axis: which coordinate the ruler measures. edge: the cover edge it sits beside. dir: -1 above/left of the cover, +1 below/right.
  const ruler = (axis, edge, dir) => {
    const from = axis === 'x' ? R.all.x : R.all.y, to = from + (axis === 'x' ? R.all.w : R.all.h);
    const bandRect = axis === 'x'
      ? [x0, dir < 0 ? edge - gap - T : edge + gap, x1 - x0, T]
      : [dir < 0 ? edge - gap - T : edge + gap, y0, T, y1 - y0];
    band(...bandRect);
    const inner = dir < 0 ? edge - gap : edge + gap; // ruler side facing the cover
    ctx.save();
    ctx.beginPath(); ctx.rect(...bandRect); ctx.clip();
    // Selection extent
    if (selB) {
      const a = (axis === 'x' ? selB.x0 : selB.y0) * s, b = (axis === 'x' ? selB.x1 : selB.y1) * s;
      ctx.fillStyle = 'rgba(0,113,227,.14)';
      if (axis === 'x') ctx.fillRect(a, bandRect[1], b - a, T); else ctx.fillRect(bandRect[0], a, T, b - a);
    }
    ctx.strokeStyle = 'rgba(60,60,67,.55)'; ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(60,60,67,.85)';
    ctx.font = '500 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.beginPath();
    for (let mm = Math.ceil(from); mm <= Math.floor(to); mm++) {
      const m10 = ((mm % 10) + 10) % 10;
      const isCm = m10 === 0, isHalf = m10 === 5;
      if (!isCm && !isHalf && s < 3) continue;   // mm ticks only when they're at least 3 px apart
      if (isHalf && s * 5 < 4) continue;
      const len = isCm ? 10 : isHalf ? 6.5 : 3.5;
      const p = Math.round(mm * s) + 0.5;
      if (axis === 'x') { ctx.moveTo(p, inner); ctx.lineTo(p, inner + (dir < 0 ? -len : len)); }
      else { ctx.moveTo(inner, p); ctx.lineTo(inner + (dir < 0 ? -len : len), p); }
    }
    ctx.stroke();
    // Labels in cm
    ctx.textBaseline = 'middle';
    for (let cm = Math.ceil(from / 10); cm * 10 <= to; cm++) {
      if (cm % labelStep) continue;
      const p = cm * 10 * s, t = String(cm);
      const outer = dir < 0 ? inner - T : inner + T;
      const mid = (inner + outer) / 2 + (dir < 0 ? -3 : 3);
      if (axis === 'x') { ctx.textAlign = 'left'; ctx.fillText(t, p + 2.5, mid); }
      else { ctx.save(); ctx.translate(mid, p + 2.5); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'right'; ctx.fillText(t, 0, 0); ctx.restore(); }
    }
    // Fold marks on the horizontal rulers
    if (axis === 'x') {
      ctx.fillStyle = '#00a3d9';
      for (const fx of [R.panel, R.panel + c.spine]) {
        const p = fx * s;
        ctx.beginPath(); ctx.moveTo(p - 4, inner); ctx.lineTo(p + 4, inner); ctx.lineTo(p, inner + (dir < 0 ? -5 : 5)); ctx.closePath(); ctx.fill();
      }
    }
    ctx.restore();
  };
  ruler('x', y0, -1); ruler('x', y1, 1);
  ruler('y', x0, -1); ruler('y', x1, 1);

  // Unit badge in the top-left corner where the rulers meet
  ctx.save();
  const bx = x0 - gap - T, by = y0 - gap - T;
  band(bx, by, T, T);
  ctx.fillStyle = 'rgba(60,60,67,.7)'; ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('cm', bx + T / 2, by + T / 2);
  ctx.restore();
}

// ---------- Pointer interaction ----------
function toMm(ev) {
  const r = canvas.getBoundingClientRect();
  return { x: (ev.clientX - r.left - view.ox) / view.s, y: (ev.clientY - r.top - view.oy) / view.s };
}
function toLocal(l, p) {
  const a = -l.rot * Math.PI / 180, dx = p.x - l.x, dy = p.y - l.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}
function hitLayer(p) {
  const ls = layers();
  for (let i = ls.length - 1; i >= 0; i--) {
    const l = ls[i]; if (l.hidden) continue;
    const q = toLocal(l, p);
    if (Math.abs(q.x) <= l.w / 2 && Math.abs(q.y) <= l.h / 2) return l;
  }
  return null;
}
function hitHandle(l, p) {
  const q = toLocal(l, p), tol = 8 / view.s;
  if (Math.abs(q.x) < tol && Math.abs(q.y - (-l.h / 2 - 28 / view.s)) < tol) return 'rotate';
  for (const [hx, hy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
    if (Math.abs(q.x - hx * l.w / 2) < tol && Math.abs(q.y - hy * l.h / 2) < tol) return 'scale';
  return null;
}

function snapTargets() {
  const R = regions(), c = caseDef();
  const xs = [R.all.x, 0, R.panel, R.panel + c.spine, c.w, R.all.x + R.all.w, R.panel / 2, R.panel + c.spine / 2, R.panel + c.spine + R.panel / 2, c.w / 2];
  const ys = [R.all.y, 0, c.h, R.all.y + R.all.h, c.h / 2];
  return { xs, ys };
}
function boundsOf(l) { // axis-aligned bounds of a rotated box
  const a = l.rot * Math.PI / 180, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
  const hw = (l.w * cs + l.h * sn) / 2, hh = (l.w * sn + l.h * cs) / 2;
  return { hw, hh };
}
function applySnap(l) {
  snapLines = [];
  const tol = 6 / view.s;
  const { xs, ys } = snapTargets();
  const { hw, hh } = boundsOf(l);
  const tryAxis = (pos, half, targets, axis) => {
    let best = null;
    for (const t of targets) for (const off of [-half, 0, half]) {
      const d = t - (pos + off);
      if (Math.abs(d) < tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, v: t };
    }
    if (best) { snapLines.push({ axis, v: best.v }); return pos + best.d; }
    return pos;
  };
  l.x = tryAxis(l.x, hw, xs, 'x');
  l.y = tryAxis(l.y, hh, ys, 'y');
}

let drag = null;
canvas.addEventListener('pointerdown', ev => {
  const p = toMm(ev);
  const cur = selected();
  const handle = cur && !cur.hidden ? hitHandle(cur, p) : null;
  let target = cur;
  if (!handle) { target = hitLayer(p); selectedId = target ? target.id : null; }
  if (!target) { syncAll(); return; }
  canvas.setPointerCapture(ev.pointerId);
  pushUndo();
  const q = toLocal(target, p);
  drag = { mode: handle || 'move', start: p, x: target.x, y: target.y, w: target.w, h: target.h, size: target.size,
    rot: target.rot, dist0: Math.hypot(q.x, q.y) || 1, ang0: Math.atan2(p.y - target.y, p.x - target.x), moved: false };
  syncAll();
});
canvas.addEventListener('pointermove', ev => {
  const p = toMm(ev);
  if (!drag) {
    const cur = selected();
    const h = cur && !cur.hidden ? hitHandle(cur, p) : null;
    canvas.style.cursor = h === 'rotate' ? 'grab' : h === 'scale' ? 'nwse-resize' : hitLayer(p) ? 'move' : 'default';
    return;
  }
  const l = selected(); if (!l) return;
  drag.moved = true;
  if (drag.mode === 'move') {
    l.x = drag.x + p.x - drag.start.x; l.y = drag.y + p.y - drag.start.y;
    if (!ev.altKey) applySnap(l); else snapLines = [];
  } else if (drag.mode === 'scale') {
    const q = toLocal(l, p);
    if (l.type === 'image' && !$('pLock').checked || l.type === 'banner') {
      l.w = Math.max(1, Math.abs(q.x) * 2); l.h = Math.max(1, Math.abs(q.y) * 2);
    } else {
      const k = Math.max(0.02, Math.hypot(q.x, q.y) / drag.dist0);
      if (l.type === 'text') { l.size = Math.max(2, drag.size * k); measureText(l); }
      else { l.w = drag.w * k; l.h = drag.h * k; }
    }
  } else if (drag.mode === 'rotate') {
    const ang = Math.atan2(p.y - l.y, p.x - l.x);
    let r = drag.rot + (ang - drag.ang0) * 180 / Math.PI;
    r = ((r + 540) % 360) - 180;
    if (!ev.shiftKey) for (const t of [-180, -90, 0, 90, 180]) if (Math.abs(r - t) < 4) r = t;
    l.rot = Math.round(r * 10) / 10;
  }
  draw(); syncProps();
});
const endDrag = () => {
  if (drag && !drag.moved) undoStack.pop();
  drag = null; snapLines = []; draw(); save();
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', ev => {
  const l = selected(); if (!l) return;
  ev.preventDefault();
  const k = ev.deltaY < 0 ? 1.03 : 1 / 1.03;
  if (l.type === 'text') { l.size *= k; measureText(l); } else { l.w *= k; l.h *= k; }
  draw(); syncProps(); saveSoon();
}, { passive: false });

// ---------- Drag and drop, paste ----------
const stage = $('stage');
['dragenter', 'dragover'].forEach(t => stage.addEventListener(t, e => { e.preventDefault(); stage.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(t => stage.addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || e.target === stage) stage.classList.remove('dragging'); }));
stage.addEventListener('drop', e => {
  stage.classList.remove('dragging');
  const p = toMm(e), R = regions();
  // Dropping onto the spine strip fills the spine; anywhere else the picture's shape decides.
  const onSpine = p.x >= R.spine.x && p.x <= R.spine.x + R.spine.w && p.y >= R.all.y && p.y <= R.all.y + R.all.h;
  addImageFiles(e.dataTransfer.files, onSpine ? 'spine' : null);
});
window.addEventListener('paste', e => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const files = [...e.clipboardData.items].filter(i => i.kind === 'file').map(i => i.getAsFile());
  if (files.length) addImageFiles(files, null);
});

// ---------- Keyboard ----------
window.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); return; }
  const l = selected(); if (!l) return;
  const step = e.shiftKey ? 5 : 0.5;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (moves[e.key]) { e.preventDefault(); pushUndo(); l.x += moves[e.key][0]; l.y += moves[e.key][1]; syncAll(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
  else if (e.key === 'Escape') { selectedId = null; syncAll(); }
});

// ---------- Layer list ----------
function layerLabel(l) {
  if (l.type === 'text') return (l.text || 'Text').split('\n')[0];
  if (l.type === 'banner') return 'Banner: ' + l.text;
  return l.name || 'Picture';
}
function renderLayers() {
  const ol = $('layers');
  ol.innerHTML = '';
  const ls = layers();
  if (!ls.length) { ol.innerHTML = '<li class="empty">Nothing yet. Add a picture or some text.</li>'; return; }
  [...ls].reverse().forEach(l => {
    const li = document.createElement('li');
    if (l.id === selectedId) li.classList.add('sel');
    const th = document.createElement('span'); th.className = 'thumb';
    if (l.type === 'image') th.style.backgroundImage = `url(${doc.images[l.imageId]})`;
    else if (l.type === 'banner') { th.style.background = l.fill; th.style.color = l.color; th.textContent = 'Aa'; }
    else { th.textContent = 'T'; th.style.color = l.color; }
    const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = layerLabel(l);
    if (l.hidden) li.classList.add('off');
    const eye = document.createElement('button'); eye.className = 'eye'; eye.title = l.hidden ? 'Show' : 'Hide';
    eye.innerHTML = l.hidden
      ? '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-2.6 3.2M6.6 6.6C4.2 8.2 3 12 3 12s4 6 9 6a9 9 0 0 0 4.4-1.2"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/></svg>';
    eye.onclick = e => { e.stopPropagation(); pushUndo(); l.hidden = !l.hidden; syncAll(); };
    li.append(th, nm, eye);
    li.onclick = () => { selectedId = l.id; syncAll(); };
    ol.append(li);
  });
}

// ---------- Properties panel ----------
const num = v => Math.round(v * 10) / 10;
function syncProps() {
  const l = selected();
  $('props').classList.toggle('open', !!l);
  $('emptyState').classList.toggle('hidden', layers().length > 0);
  if (!l) return;
  $('inspTitle').textContent = { image: 'Picture', text: 'Text', banner: 'Banner' }[l.type];
  $('propsImage').style.display = l.type === 'image' ? '' : 'none';
  $('propsText').style.display = l.type === 'text' ? '' : 'none';
  $('propsBanner').style.display = l.type === 'banner' ? '' : 'none';
  const set = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  set('pX', num(l.x)); set('pY', num(l.y)); set('pW', num(l.w)); set('pH', num(l.h));
  $('pW').disabled = $('pH').disabled = l.type === 'text';
  set('pRot', l.rot); $('pRotVal').textContent = num(l.rot) + '°';
  set('pOp', Math.round(l.opacity * 100)); $('pOpVal').textContent = Math.round(l.opacity * 100) + '%';
  if (l.type === 'text') {
    set('pText', l.text); set('pFont', l.font); set('pSize', num(l.size)); set('pColor', l.color);
    $('pBold').classList.toggle('active', !!l.bold); $('pItalic').classList.toggle('active', !!l.italic); $('pShadow').classList.toggle('active', !!l.shadow);
    document.querySelectorAll('#pAlign button').forEach(b => b.classList.toggle('active', b.dataset.align === l.align));
  }
  if (l.type === 'banner') { set('bText', l.text); set('bFill', l.fill); set('bColor', l.color); }
}

function bindProp(id, apply, evt = 'input') {
  $(id).addEventListener('focus', () => pushUndo());
  $(id).addEventListener(evt, () => { const l = selected(); if (!l) return; apply(l, $(id)); if (l.type === 'text') measureText(l); draw(); renderLayers(); syncProps(); saveSoon(); });
}
const nv = el => parseFloat(el.value);
bindProp('pX', (l, el) => { if (!isNaN(nv(el))) l.x = nv(el); });
bindProp('pY', (l, el) => { if (!isNaN(nv(el))) l.y = nv(el); });
bindProp('pW', (l, el) => { const v = nv(el); if (!(v > 0)) return; if ($('pLock').checked && l.type !== 'banner') l.h = l.h * v / l.w; l.w = v; });
bindProp('pH', (l, el) => { const v = nv(el); if (!(v > 0)) return; if ($('pLock').checked && l.type !== 'banner') l.w = l.w * v / l.h; l.h = v; });
bindProp('pRot', (l, el) => { l.rot = nv(el); });
bindProp('pOp', (l, el) => { l.opacity = nv(el) / 100; });
bindProp('pText', (l, el) => { l.text = el.value; });
bindProp('pFont', (l, el) => { l.font = el.value; }, 'change');
bindProp('pSize', (l, el) => { if (nv(el) > 0) l.size = nv(el); });
bindProp('pColor', (l, el) => { l.color = el.value; });
function editText(fn) { const l = selected(); if (!l || l.type !== 'text') return; pushUndo(); fn(l); measureText(l); syncAll(); }
$('pBold').onclick = () => editText(l => { l.bold = !l.bold; });
$('pItalic').onclick = () => editText(l => { l.italic = !l.italic; });
$('pShadow').onclick = () => editText(l => { l.shadow = !l.shadow; });
document.querySelectorAll('#pAlign button').forEach(b => b.onclick = () => editText(l => { l.align = b.dataset.align; }));
document.querySelectorAll('#bannerStyles button').forEach(b => b.onclick = () => {
  const l = selected(); if (!l || l.type !== 'banner') return;
  pushUndo(); lastBannerStyle = b.dataset.style;
  const st = BANNERS[b.dataset.style]; l.fill = st.fill; l.color = st.color; syncAll();
});
$('btnDeselect').onclick = () => { selectedId = null; syncAll(); };
bindProp('bText', (l, el) => { l.text = el.value; });
bindProp('bFill', (l, el) => { l.fill = el.value; });
bindProp('bColor', (l, el) => { l.color = el.value; });

document.querySelectorAll('[data-fitsel]').forEach(b => b.onclick = () => {
  const l = selected(); if (!l) return; pushUndo(); fitLayer(l, b.dataset.fitsel); syncAll();
});
function moveLayer(dir) {
  const ls = layers(), i = ls.findIndex(l => l.id === selectedId), j = i + dir;
  if (i < 0 || j < 0 || j >= ls.length) return;
  pushUndo(); [ls[i], ls[j]] = [ls[j], ls[i]]; syncAll();
}
function duplicate() {
  const l = selected(); if (!l) return;
  pushUndo();
  const c = JSON.parse(JSON.stringify(l)); c.id = uid(); c.x += 3; c.y += 3;
  layers().splice(layers().indexOf(l) + 1, 0, c); selectedId = c.id; syncAll();
}
function removeSelected() {
  const ls = layers(), i = ls.findIndex(l => l.id === selectedId); if (i < 0) return;
  pushUndo(); ls.splice(i, 1); selectedId = null; gcImages(); syncAll();
}
function gcImages() {
  const used = new Set([...doc.sides.outside, ...doc.sides.inside].filter(l => l.type === 'image').map(l => l.imageId));
  // Keep images referenced by undo history too, so undo can bring a deleted picture back.
  for (const s of undoStack) for (const m of s.matchAll(/"imageId":"(\w+)"/g)) used.add(m[1]);
  for (const id of Object.keys(doc.images)) if (!used.has(id)) { delete doc.images[id]; imgCache.delete(id); }
}
$('btnUp').onclick = () => moveLayer(1);
$('btnDown').onclick = () => moveLayer(-1);
$('btnDup').onclick = duplicate;
$('btnDelete').onclick = removeSelected;
$('btnFlip').onclick = () => { const l = selected(); if (!l) return; pushUndo(); l.flip = !l.flip; syncAll(); };
$('btnCenter').onclick = () => { const l = selected(); if (!l) return; pushUndo(); const c = caseDef(); l.x = c.w / 2; l.y = c.h / 2; syncAll(); };

// ---------- Left panel ----------
function fillCaseSelect() {
  const sel = $('caseType');
  let group = null, og = null;
  for (const c of CASES) {
    if (c.group !== group) { og = document.createElement('optgroup'); og.label = group = c.group; sel.append(og); }
    const o = document.createElement('option'); o.value = c.id; o.textContent = c.name; og.append(o);
  }
}
function describeCase() {
  const c = caseDef(), R = regions();
  const inch = mm => (mm / 25.4).toFixed(2);
  $('dims').innerHTML = `Full wrap: ${c.w} × ${c.h} mm (${inch(c.w)} × ${inch(c.h)} in)<br>` +
    `Front and back: ${R.panel} mm wide each. Spine: ${c.spine} mm.` +
    (doc.bleed ? `<br>With bleed: ${c.w + 2 * BLEED_MM} × ${c.h + 2 * BLEED_MM} mm` : '');
}

// Changing case size keeps every layer in the same spot relative to its panel.
$('caseType').addEventListener('change', e => {
  const before = regions(), oldC = caseDef();
  pushUndo();
  doc.caseId = e.target.value;
  const after = regions(), c = caseDef();
  const mapX = x => {
    if (x < before.panel) return x * after.panel / before.panel;
    if (x < before.panel + oldC.spine) return after.panel + (x - before.panel) * c.spine / oldC.spine;
    return after.panel + c.spine + (x - before.panel - oldC.spine) * after.panel / before.panel;
  };
  for (const s of ['outside', 'inside']) for (const l of doc.sides[s]) { l.x = mapX(l.x); l.y = l.y * c.h / oldC.h; }
  syncAll();
});
$('bleed').addEventListener('change', e => { pushUndo(); doc.bleed = e.target.checked; syncAll(); });
$('bgColor').addEventListener('focus', () => pushUndo());
$('bgColor').addEventListener('input', e => { doc.bg = e.target.value; draw(); saveSoon(); });
$('guideOpacity').addEventListener('input', draw);
$('showLabels').addEventListener('change', draw);
$('showRulers').addEventListener('change', () => { localStorage.setItem('ccm-rulers', $('showRulers').checked ? '1' : '0'); draw(); });
$('showRulers').checked = localStorage.getItem('ccm-rulers') !== '0';
$('addPicture').addEventListener('change', e => { addImageFiles(e.target.files, null); e.target.value = ''; });
$('addTextFront').onclick = () => addText('front');
$('addTextSpine').onclick = () => addText('spine');
$('addTextBack').onclick = () => addText('back');
$('addTextFree').onclick = () => addText('free');
$('bannerFront').onclick = () => addBanner('front');
$('bannerSpine').onclick = () => addBanner('spine');
document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  side = t.dataset.side; selectedId = null;
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  syncAll();
});

// ---------- Export ----------
function renderSide(which, dpi = EXPORT_DPI) {
  const R = regions(), k = dpi / 25.4;
  const cv = document.createElement('canvas');
  cv.width = Math.round(R.all.w * k); cv.height = Math.round(R.all.h * k);
  const c = cv.getContext('2d');
  c.translate(-R.all.x * k, -R.all.y * k);
  paintCover(c, k, { layers: doc.sides[which] });
  return cv;
}
function imagesReady() {
  const pending = [...imgCache.values()].filter(i => !i.complete);
  return Promise.all(pending.map(i => new Promise(r => { i.onload = i.onerror = r; })));
}
function fileBase() {
  const t = doc.sides.outside.find(l => l.type === 'text');
  const name = (t ? t.text.split('\n')[0] : 'cover').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'cover';
  return `${name}-${caseDef().id}-${side}`;
}
$('btnPng').onclick = async () => {
  for (const l of [...doc.sides.outside, ...doc.sides.inside]) if (l.type === 'image') loadImage(l.imageId);
  await imagesReady();
  const cv = renderSide(side);
  cv.toBlob(b => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = fileBase() + '-300dpi.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    status(`Saved a ${EXPORT_DPI} DPI PNG. Print it at 100% scale for the real case size.`);
  }, 'image/png');
};

function printFit() {
  const [pw, ph] = PAPERS[$('paper').value];
  const R = regions();
  const minMargin = 3.2; // most printers can't print the outer ~3 mm unless borderless
  const fitsAtAll = R.all.w <= pw && R.all.h <= ph;
  const fitsPrintable = R.all.w <= pw - 2 * minMargin && R.all.h <= ph - 2 * minMargin;
  const room = Math.min((pw - R.all.w) / 2, (ph - R.all.h) / 2);
  return { pw, ph, fitsAtAll, fitsPrintable, room };
}
function describePrint() {
  const f = printFit();
  let msg;
  if (!f.fitsAtAll) msg = `⚠ This cover is bigger than the paper. Pick a larger paper.`;
  else if (!f.fitsPrintable) msg = `⚠ Fits only if your printer can print borderless (${f.room.toFixed(1)} mm spare per side). Otherwise pick Legal or Tabloid.`;
  else msg = `Fits with ${f.room.toFixed(1)} mm to spare on each side.`;
  $('printFit').textContent = msg;
  $('printFit').classList.toggle('warn', msg.startsWith('⚠'));
}

$('btnPrint').onclick = () => { closeMenus(); describePrint(); $('printSheet').classList.add('open'); };
$('btnPrintCancel').onclick = () => $('printSheet').classList.remove('open');
$('btnPrintGo').onclick = async () => {
  $('printSheet').classList.remove('open');
  for (const l of doc.sides[side]) if (l.type === 'image') loadImage(l.imageId);
  await imagesReady();
  const f = printFit();
  if (!f.fitsAtAll) { status('The cover is bigger than the chosen paper. Pick a larger paper under Print.'); return; }
  const R = regions(), c = caseDef();
  const url = renderSide(side).toDataURL('image/png');
  const marks = $('cropMarks').checked && f.room >= 4;
  const ml = (f.pw - R.all.w) / 2, mt = (f.ph - R.all.h) / 2; // cover position on the sheet
  const tx = ml - R.all.x, ty = mt - R.all.y; // trim origin on the sheet
  let markHtml = '';
  if (marks) {
    const len = Math.min(8, f.room - 1), gap = 1 + (doc.bleed ? BLEED_MM : 0);
    const xs = [tx, tx + R.panel, tx + R.panel + c.spine, tx + c.w], ys = [ty, ty + c.h];
    const line = (x, y, w, h) => `<div class="m" style="left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm"></div>`;
    for (const x of xs) { markHtml += line(x - 0.05, ty - gap - len, 0.1, len) + line(x - 0.05, ty + c.h + gap, 0.1, len); }
    for (const y of ys) { markHtml += line(tx - gap - len, y - 0.05, len, 0.1) + line(tx + c.w + gap, y - 0.05, len, 0.1); }
  }
  const html = `<!DOCTYPE html><html><head><title>${fileBase()}</title><style>
    @page { size: ${f.pw}mm ${f.ph}mm; margin: 0; }
    html,body { margin:0; padding:0; }
    .sheet { position:relative; width:${f.pw}mm; height:${f.ph}mm; overflow:hidden; }
    img { position:absolute; left:${ml}mm; top:${mt}mm; width:${R.all.w}mm; height:${R.all.h}mm; }
    .m { position:absolute; background:#000; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  </style></head><body><div class="sheet"><img src="${url}">${markHtml}</div></body></html>`;
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(fr);
  fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
  const img = fr.contentDocument.querySelector('img');
  const go = () => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 60000); };
  if (img.complete) go(); else img.onload = go;
  if (!marks && $('cropMarks').checked) status('No room for crop marks on this paper, so they were left off.');
};

// ---------- Save / open ----------
$('btnSave').onclick = () => {
  gcImages();
  const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fileBase().replace(/-(outside|inside)$/, '') + '.cover.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('fileProject').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d.sides || !d.images) throw new Error('not a cover project');
    pushUndo();
    doc = Object.assign(newDoc(), d); imgCache.clear(); selectedId = null;
    syncAll(); status('Opened ' + f.name);
  } catch (err) { status('Could not open that file: ' + err.message); }
});

// Autosave to IndexedDB (localStorage is too small for full-size scans).
const DB = {
  open() { return new Promise((res, rej) => { const r = indexedDB.open('case-cover-maker', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async get(k) { const db = await this.open(); return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); },
  async set(k, v) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
};
let saveTimer = null;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
async function save() {
  try { await DB.set('doc', JSON.stringify(doc)); }
  catch (e) { status('Autosave failed (' + e.message + '). Use Save project to keep your work.'); }
}

// ---------- Misc ----------
let statusTimer;
function status(msg) {
  const t = $('status');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => t.classList.remove('show'), 4500);
}

// ---------- Menus, popovers and sheets ----------
let openMenu = null;
function closeMenus() {
  document.querySelectorAll('.popover.open').forEach(p => p.classList.remove('open'));
  document.querySelectorAll('[data-menu].open').forEach(b => b.classList.remove('open'));
  openMenu = null;
}
function toggleMenu(btn) {
  const pop = $(btn.dataset.menu);
  if (openMenu === pop) { closeMenus(); return; }
  closeMenus();
  const r = btn.getBoundingClientRect();
  const up = btn.hasAttribute('data-up');
  pop.classList.toggle('up', up);
  pop.style.visibility = 'hidden'; pop.classList.add('open');
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  pop.style.left = left + 'px';
  pop.style.top = (up ? r.top - ph - 8 : r.bottom + 6) + 'px';
  pop.style.visibility = '';
  btn.classList.add('open'); openMenu = pop;
}
document.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleMenu(b); }));
document.addEventListener('pointerdown', e => {
  if (openMenu && !openMenu.contains(e.target) && !e.target.closest('[data-menu]')) closeMenus();
});
// Picking an item in a plain menu closes it; settings popovers stay open while you adjust them.
document.querySelectorAll('.popover .menu-item').forEach(m => m.addEventListener('click', () => setTimeout(closeMenus, 0)));
$('fileProject').addEventListener('change', closeMenus);
$('btnShortcuts').onclick = () => $('keysSheet').classList.add('open');
document.querySelectorAll('.sheet-backdrop').forEach(sb => sb.addEventListener('click', e => {
  if (e.target === sb || e.target.hasAttribute('data-close')) sb.classList.remove('open');
}));
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (openMenu) { closeMenus(); e.stopImmediatePropagation(); return; }
  const sheet = [...document.querySelectorAll('.sheet-backdrop.open')].pop(); // topmost first
  if (sheet) { sheet.classList.remove('open'); e.stopImmediatePropagation(); }
}, true);
function syncAll() {
  $('caseType').value = doc.caseId;
  $('bleed').checked = doc.bleed;
  $('bgColor').value = doc.bg;
  describeCase(); describePrint();
  layoutView(); draw(); renderLayers(); syncProps(); saveSoon();
}

// Print-fit line lives under the paper picker.
$('paper').addEventListener('change', () => { describePrint(); localStorage.setItem('ccm-paper', $('paper').value); });
$('paper').value = localStorage.getItem('ccm-paper') || 'letter';

window.addEventListener('resize', () => { layoutView(); draw(); });
new ResizeObserver(() => { layoutView(); draw(); }).observe(stage);

// Hooks for the 3D preview module.
window.CCM = {
  renderSide, regions, caseDef, status, getDoc: () => doc,
  prepareImages: async () => { for (const l of [...doc.sides.outside, ...doc.sides.inside]) if (l.type === 'image') loadImage(l.imageId); await imagesReady(); },
};

fillCaseSelect();
(async () => {
  try {
    const saved = await DB.get('doc');
    if (saved) doc = Object.assign(newDoc(), JSON.parse(saved));
  } catch { /* first visit or private mode */ }
  syncAll();

})();
