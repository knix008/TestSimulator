// The data editor's remaining spreadsheet tools (src/sheet.js calls createSheetOffice with what it needs):
// Insert › diagram graphics, Icons, 3D Models, Screenshot, art text, Signature Line, Object (an embedded file);
// Draw › pens, highlighter, eraser; arranging objects (Selection Pane, align, distribute, group, rotate, flip);
// Page Layout › Themes, Background; Review › Thesaurus, Allow Edit Ranges; View › Hide / Unhide, View Side by Side,
// Switch Windows, Focus Cell; Quick Analysis; File › Properties, Inspect Document; the R1C1 reference style;
// Data › Edit Links; Formulas › AI Function Settings (COPILOT). The pure parts are in ./domain/data/office.js.
import {
  THEMES, THEME_NAMES, themeOf, accents, DIAGRAM_LAYOUTS, diagramSvg, diagramItems, ARTTEXT_STYLES, ARTTEXT_NAMES, artTextSvg, signatureSvg, INK_TOOLS, INK_COLORS, inkFromStrokes, inkSvg, strokeAt, strokePath,
  fileSvg, dataUrlBytes, parseModel, modelSvg, arrangeObjects, groupOf, turn, objectTransform, toR1C1, fromR1C1, r1c1Address, synonymsOf, synonymUrl, synonymsFromAnswer, PROP_KEYS, inspectDocument,
  linkedBooks, linkRows, relinkFormula,
} from './domain/data/office.js';
import { editRangeAt, unlockEditRange } from './domain/data/sheet-excel.js';
import { addObject, updateObject, removeObject } from './domain/data/sheet-whatif.js';
import { cellKey, cloneSheet, emptySheet, sheetCells } from './domain/data/sheet.js';
import { addressOf, rangeAddress, parseRange, isFormula } from './domain/data/formula.js';
import { columnLetter, cellText } from './domain/data/table.js';
import { importData } from './domain/data/importers.js';
import { ICON_NAMES, icon as iconSvg } from './icons.js';
import { aiSettings, setAiSettings, AI_DEFAULTS } from './python-ai.js';

const R1C1_KEY = 'mychartmaster.r1c1';

export function createSheetOffice(A) {
  const { S, t, icon, escapeHtml } = A;
  const el = () => A.el();
  const has = () => Boolean(S.docId);
  const field = A.field;
  const book = () => A.book?.() ?? null;
  const setBook = (b) => A.setBook(b);
  const theme = () => themeOf(book());
  const sel = () => A.sel();
  const box1 = (r, c) => ({ r0: r, c0: c, r1: r, c1: c });
  const objects = () => S.sheet?.objects ?? [];
  const current = () => (S.objSel ? A.objectAt(S.objSel) : null);
  /** The chosen objects: the selected one and those added with Shift / Ctrl, with their groups. */
  function chosen() {
    const ids = new Set([...(S.objMulti ?? []), ...(S.objSel ? [S.objSel] : [])]);
    const list = objects().filter((o) => ids.has(o.id));
    const out = new Map();
    for (const o of list) for (const g of groupOf(objects(), o)) out.set(g.id, g);
    return [...out.values()];
  }
  const refBox = (text) => { const b = parseRange(String(text ?? '').trim().replace(/\$/g, '')); return b && Number.isFinite(b.r1) && Number.isFinite(b.c1) ? { r0: b.r0, c0: b.c0, r1: b.r1, c1: b.c1 } : null; };
  const pickFile = (accept, as = 'dataUrl') => new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      const rd = new FileReader();
      rd.onload = () => resolve({ name: file.name, type: file.type, data: rd.result });
      rd.onerror = () => resolve(null);
      if (as === 'bytes') rd.readAsArrayBuffer(file); else rd.readAsDataURL(file);
    });
    input.click();
  });

  // ───────────────────────── how the newer objects are drawn

  function objectBody(o, w, h) {
    switch (o.kind) {
      case 'diagram': return diagramSvg(o, w, h, theme());
      case 'arttext': return artTextSvg(o, w, h, theme());
      case 'signature': return signatureSvg(o, w, h);
      case 'ink': return inkSvg({ ...o, w: o.vb?.[0] ?? o.w, h: o.vb?.[1] ?? o.h }, w, h);
      case 'file': return fileSvg(o, w, h);
      case 'model3d': return modelSvg(o, w, h);
      default: return null;
    }
  }
  /** Extra style of an object's box (rotation, flips) and whether it is drawn at all. */
  const objectStyle = (o) => { const tr = objectTransform(o); return tr ? `;transform:${tr}` : ''; };
  const objectShown = (o) => !o.hidden;
  const objectClass = (o) => `${(S.objMulti ?? []).includes(o.id) ? 'multi' : ''} ${o.grp ? 'grouped' : ''}`;

  /** Shift / Ctrl + click on an object: adds it to the chosen ones (or takes it out). */
  function toggleMulti(id) {
    const list = new Set(S.objMulti ?? []);
    if (S.objSel && S.objSel !== id) list.add(S.objSel);
    if (list.has(id)) list.delete(id); else list.add(id);
    S.objMulti = [...list];
    S.objSel = id;
    A.drawObjects();
    A.updateToolbarState();
  }
  const clearMulti = () => { S.objMulti = []; };
  /** A move of one object: the others of its group and the other chosen objects go the same way (zoomed pixels). */
  function moveWith(sheet, moved, dx, dy) {
    const ids = new Set([...groupOf(objects(), moved).map((o) => o.id), ...(S.objMulti ?? [])]);
    ids.delete(moved.id);
    let s = sheet;
    for (const id of ids) {
      const o = (s.objects ?? []).find((x) => x.id === id);
      if (!o) continue;
      const at = A.rectOf(box1(o.r, o.c));
      s = updateObject(s, id, A.anchorAt(Math.max(0, at.x + o.dx * S.zoom + dx), Math.max(0, at.y + o.dy * S.zoom + dy))) ?? s;
    }
    return s;
  }
  /** An object's top-left in unzoomed sheet pixels, and the anchor of such a point. */
  const posOf = (o) => { const at = A.rectOf(box1(o.r, o.c)); return { x: at.x / S.zoom + o.dx, y: at.y / S.zoom + o.dy }; };
  const placeAt = (x, y) => A.anchorAt(x * S.zoom, y * S.zoom);

  // ───────────────────────── Insert › diagram graphics

  function diagramDialog(o = null) {
    const layout0 = o?.layout ?? 'list';
    const text0 = o ? (o.items ?? []).join('\n') : t('sheet.o.diagramSample');
    const preview = (layout, text) => diagramSvg({ layout, items: text.split('\n') }, 220, 130, theme());
    A.dialog({
      title: t(o ? 'sheet.o.editDiagram' : 'sheet.cmd.insertDiagram'), glyph: 'oDiagram', kind: 'diagram', wide: true,
      body: `<div class="sx-office-gallery" data-sa-layouts>${DIAGRAM_LAYOUTS.map((k) => `<button type="button" class="sx-office-tile ${k === layout0 ? 'on' : ''}" data-sa-layout="${k}" title="${escapeHtml(t(`sheet.o.layout.${k}`))}">${diagramSvg({ layout: k, items: ['A', 'B', 'C', '  D'] }, 72, 48, theme())}<span>${escapeHtml(t(`sheet.o.layout.${k}`))}</span></button>`).join('')}</div>
        <div class="sx-office-split"><div class="sx-form">${field(t('sheet.o.textPane'), `<textarea data-sa-text rows="7" spellcheck="false" data-dialog-input>${escapeHtml(text0)}</textarea>`)}<p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.diagramHint'))}</span></p></div><div class="sx-office-preview" data-sa-preview>${preview(layout0, text0)}</div></div>`,
      ok: (dlg) => {
        const layout = dlg.querySelector('.sx-office-tile.on')?.dataset.saLayout ?? 'list';
        const items = dlg.querySelector('[data-sa-text]').value.split('\n').filter((l) => l.trim());
        if (!items.length) { A.toast(t('sheet.o.needText'), 'error'); return false; }
        if (o) A.changeSheet(updateObject(S.sheet, o.id, { layout, items }), 'object');
        else A.addObjectAt({ kind: 'diagram', layout, items, w: 360, h: 220 });
        return true;
      },
    });
    const dlg = el().modal;
    const redo = () => { dlg.querySelector('[data-sa-preview]').innerHTML = preview(dlg.querySelector('.sx-office-tile.on')?.dataset.saLayout ?? 'list', dlg.querySelector('[data-sa-text]').value); };
    dlg.querySelector('[data-sa-layouts]').addEventListener('click', (e) => { const b = e.target.closest('[data-sa-layout]'); if (!b) return; dlg.querySelectorAll('[data-sa-layout]').forEach((x) => x.classList.toggle('on', x === b)); redo(); });
    dlg.querySelector('[data-sa-text]').addEventListener('input', redo);
  }

  // ───────────────────────── Insert › Icons

  /** An icon of the program's set as an SVG picture in a colour. */
  function iconPicture(name, color) {
    const svg = iconSvg(name, 'x').replace('<svg class="x"', `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" style="color:${color}"`).replace(/currentColor/g, color);
    return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  }
  function iconsDialog() {
    const names = ICON_NAMES.filter((n) => !/^(anim|chart[A-Z]|net|proto|if)/.test(n));
    const grid = (q) => names.filter((n) => !q || n.toLowerCase().includes(q.toLowerCase())).slice(0, 240).map((n) => `<button type="button" class="sx-office-icon" data-ic="${escapeHtml(n)}" title="${escapeHtml(n)}">${iconSvg(n)}</button>`).join('');
    A.dialog({
      title: t('sheet.cmd.insertIcon'), glyph: 'oIcons', kind: 'insertIcon', wide: true,
      body: `<div class="sx-form-row">${field(t('sheet.o.search'), '<input type="search" data-ic-q data-dialog-input />')}${field(t('sheet.o.color'), `<input type="color" data-ic-color value="${accents(theme())[0]}" />`)}</div><div class="sx-office-icons" data-ic-grid>${grid('')}</div>`,
      ok: (dlg) => {
        const picked = [...dlg.querySelectorAll('.sx-office-icon.on')].map((b) => b.dataset.ic);
        if (!picked.length) { A.toast(t('sheet.o.pickIcon'), 'error'); return false; }
        const color = dlg.querySelector('[data-ic-color]').value;
        picked.forEach((n, i) => A.addObjectAt({ kind: 'image', src: iconPicture(n, color), alt: n, w: 64, h: 64, dx: 4 + i * 72 }));
        return true;
      },
    });
    const dlg = el().modal;
    dlg.querySelector('[data-ic-q]').addEventListener('input', (e) => { dlg.querySelector('[data-ic-grid]').innerHTML = grid(e.target.value); });
    dlg.querySelector('[data-ic-grid]').addEventListener('click', (e) => { e.target.closest('[data-ic]')?.classList.toggle('on'); });
  }

  // ───────────────────────── Insert › 3D Models

  function placeModel(bytes, name) {
    const mesh = parseModel(bytes, name);
    if (!mesh) { A.toast(t('sheet.o.badModel'), 'error'); return null; }
    return A.addObjectAt({ kind: 'model3d', mesh, alt: name, name, yaw: 30, pitch: 20, color: accents(theme())[0], w: 240, h: 200 });
  }
  async function modelCmd() {
    const f = await pickFile('.obj,.stl', 'bytes');
    if (f) placeModel(new Uint8Array(f.data), f.name);
  }
  function modelViewDialog() {
    const o = current();
    if (o?.kind !== 'model3d') return;
    const VIEWS = { front: [0, 0], back: [180, 0], left: [-90, 0], right: [90, 0], top: [0, 89], iso: [35, 25] };
    A.dialog({
      title: t('sheet.cmd.modelView'), glyph: 'oModelView', kind: 'modelView',
      body: `<div class="sx-office-split"><div class="sx-form">${field(t('sheet.o.yaw'), `<input type="range" min="-180" max="180" value="${o.yaw ?? 30}" data-mv="yaw" />`)}${field(t('sheet.o.pitch'), `<input type="range" min="-89" max="89" value="${o.pitch ?? 20}" data-mv="pitch" />`)}${field(t('sheet.o.color'), `<input type="color" value="${o.color ?? '#4472c4'}" data-mv="color" />`)}
        <div class="sx-office-views">${Object.keys(VIEWS).map((k) => `<button type="button" class="button" data-mv-view="${k}">${escapeHtml(t(`sheet.o.view.${k}`))}</button>`).join('')}</div></div><div class="sx-office-preview" data-mv-preview></div></div>`,
      ok: (dlg) => {
        const v = (k) => dlg.querySelector(`[data-mv="${k}"]`).value;
        A.changeSheet(updateObject(S.sheet, o.id, { yaw: Number(v('yaw')), pitch: Number(v('pitch')), color: v('color') }), 'object');
        return true;
      },
    });
    const dlg = el().modal;
    const redo = () => { const v = (k) => dlg.querySelector(`[data-mv="${k}"]`).value; dlg.querySelector('[data-mv-preview]').innerHTML = modelSvg({ ...o, yaw: Number(v('yaw')), pitch: Number(v('pitch')), color: v('color') }, 200, 170); };
    dlg.addEventListener('input', redo);
    dlg.querySelector('.sx-office-views').addEventListener('click', (e) => { const k = e.target.closest('[data-mv-view]')?.dataset.mvView; if (!k) return; dlg.querySelector('[data-mv="yaw"]').value = VIEWS[k][0]; dlg.querySelector('[data-mv="pitch"]').value = VIEWS[k][1]; redo(); });
    redo();
  }

  // ───────────────────────── Insert › Screenshot

  async function screenshotCmd() {
    if (!navigator.mediaDevices?.getDisplayMedia) { A.toast(t('sheet.o.noScreenshot'), 'error'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); } catch { return; }
    try {
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((r) => setTimeout(r, 250));
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      await A.placePicture(canvas.toDataURL('image/png'), t('sheet.cmd.insertScreenshot'));
    } finally { for (const tr of stream.getTracks()) tr.stop(); }
  }

  // ───────────────────────── Insert › art text

  function artTextDialog(o = null) {
    const style0 = o?.style ?? 'fill';
    A.dialog({
      title: t(o ? 'sheet.o.editArtText' : 'sheet.cmd.insertArtText'), glyph: 'oArtText', kind: 'artText', wide: true,
      body: `<div class="sx-office-gallery" data-at-styles>${ARTTEXT_NAMES.map((k) => `<button type="button" class="sx-office-tile ${k === style0 ? 'on' : ''}" data-at-style="${k}" title="${escapeHtml(t(`sheet.o.at.${k}`))}">${artTextSvg({ id: `p${k}`, style: k, text: 'Abc' }, 72, 40, theme())}<span>${escapeHtml(t(`sheet.o.at.${k}`))}</span></button>`).join('')}</div>
        <div class="sx-form">${field(t('sheet.o.text'), `<textarea data-at-text rows="2" data-dialog-input>${escapeHtml(o?.text ?? t('sheet.o.artTextSample'))}</textarea>`)}${field(t('sheet.o.font'), `<input type="text" data-at-font value="${escapeHtml(o?.font ?? '')}" placeholder="${escapeHtml(theme().major)}" />`)}</div>`,
      ok: (dlg) => {
        const text = dlg.querySelector('[data-at-text]').value.trim();
        if (!text) { A.toast(t('sheet.o.needText'), 'error'); return false; }
        const style = dlg.querySelector('.sx-office-tile.on')?.dataset.atStyle ?? 'fill';
        const font = dlg.querySelector('[data-at-font]').value.trim() || undefined;
        if (o) A.changeSheet(updateObject(S.sheet, o.id, { text, style, font }), 'object');
        else A.addObjectAt({ kind: 'arttext', text, style, font, w: Math.min(520, 40 + text.length * 22), h: 90 });
        return true;
      },
    });
    el().modal.querySelector('[data-at-styles]').addEventListener('click', (e) => { const b = e.target.closest('[data-at-style]'); if (b) el().modal.querySelectorAll('[data-at-style]').forEach((x) => x.classList.toggle('on', x === b)); });
  }

  // ───────────────────────── Insert › Signature Line, signing

  function signatureDialog() {
    A.dialog({
      title: t('sheet.cmd.insertSignature'), glyph: 'oSignature', kind: 'signatureSetup',
      body: `<div class="sx-form">${field(t('sheet.o.signer'), '<input type="text" data-sg="signer" data-dialog-input />')}${field(t('sheet.o.signTitle'), '<input type="text" data-sg="title" />')}</div>`,
      ok: (dlg) => {
        const signer = dlg.querySelector('[data-sg="signer"]').value.trim();
        A.addObjectAt({ kind: 'signature', signer: signer || undefined, signTitle: dlg.querySelector('[data-sg="title"]').value.trim() || undefined, w: 260, h: 110 });
        return true;
      },
    });
  }
  function signDialog() {
    const o = current();
    if (o?.kind !== 'signature') return;
    A.dialog({
      title: t('sheet.cmd.signLine'), glyph: 'oSign', kind: 'signLine',
      body: `<div class="sx-form">${field(t('sheet.o.typeName'), `<input type="text" data-sg="name" value="${escapeHtml(o.signed ?? o.signer ?? '')}" data-dialog-input />`)}${field(t('sheet.o.signImage'), `<button type="button" class="button" data-sg-img>${icon('insertPicture')}<span>${escapeHtml(t('sheet.o.chooseImage'))}</span></button><span data-sg-imgname></span>`)}</div>
        ${o.signed ? `<label class="sx-check"><input type="checkbox" data-sg="remove" /> ${escapeHtml(t('sheet.o.removeSignature'))}</label>` : ''}<p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.signHint'))}</span></p>`,
      ok: (dlg) => {
        if (dlg.querySelector('[data-sg="remove"]')?.checked) { A.changeSheet(updateObject(S.sheet, o.id, { signed: undefined, signedAt: undefined, sigImg: undefined }), 'object'); return true; }
        const name = dlg.querySelector('[data-sg="name"]').value.trim();
        if (!name && !dlg.querySelector('.sx-dialog').dataset.img) { A.toast(t('sheet.o.needText'), 'error'); return false; }
        A.changeSheet(updateObject(S.sheet, o.id, { signed: name || ' ', signedAt: new Date().toLocaleDateString(A.lang() === 'en' ? 'en-US' : 'ko-KR'), sigImg: dlg.querySelector('.sx-dialog').dataset.img || undefined }), 'object');
        return true;
      },
    });
    const dlg = el().modal;
    dlg.querySelector('[data-sg-img]').addEventListener('click', async () => { const f = await pickFile('image/*'); if (f) { dlg.querySelector('.sx-dialog').dataset.img = f.data; dlg.querySelector('[data-sg-imgname]').textContent = f.name; } });
  }

  // ───────────────────────── Insert › Object (an embedded file)

  function placeFile(dataUrl, name) {
    const m = /^data:([^;,]*)/.exec(dataUrl);
    return A.addObjectAt({ kind: 'file', data: dataUrl, fileName: name, mime: m?.[1] || 'application/octet-stream', alt: name, w: 120, h: 90 });
  }
  async function embedCmd() {
    const f = await pickFile('*/*');
    if (!f) return;
    if (f.data.length > 12 * 1024 * 1024) { A.toast(t('sheet.o.fileTooBig'), 'error'); return; }
    placeFile(f.data, f.name);
  }
  /** Opens the embedded file: shown in a new window when the browser can, else saved. */
  async function openEmbedded() {
    const o = current();
    if (o?.kind !== 'file' || !o.data) return;
    const got = dataUrlBytes(o.data);
    if (!got) return;
    if (A.desktop && A.native?.saveBinaryFile) {
      try { const path = await A.native.saveFileAs?.(o.fileName); if (path) { await A.native.writeBinaryFile(path, got.bytes); A.toast(t('sheet.o.saved', { name: o.fileName })); } return; } catch { /* the web way below */ }
    }
    const url = URL.createObjectURL(new Blob([got.bytes], { type: got.mime }));
    const a = document.createElement('a');
    a.href = url; a.download = o.fileName ?? 'file';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    (window.__downloads ??= []).push?.({ name: a.download, size: got.bytes.length });
  }

  /** The object's own editor (double-click, Edit Object). */
  function editObject() {
    const o = current();
    if (!o) return;
    if (o.kind === 'diagram') diagramDialog(o);
    else if (o.kind === 'arttext') artTextDialog(o);
    else if (o.kind === 'signature') signDialog();
    else if (o.kind === 'file') openEmbedded();
    else if (o.kind === 'model3d') modelViewDialog();
    else A.run('objectText');
  }

  // ───────────────────────── Draw: pens, highlighter, eraser

  const inkWidths = { thin: 0.5, medium: 1, thick: 2.5 };
  function setInk(mode) {
    S.ink = S.ink === mode || mode == null ? null : mode;
    renderInkLayer();
    A.updateToolbarState();
  }
  function renderInkLayer() {
    const wrap = el()?.sx.querySelector('.sx-gridwrap');
    if (!wrap) return;
    let layer = wrap.querySelector('.sx-inklayer');
    if (!S.ink) { layer?.remove(); return; }
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'sx-inklayer';
      layer.innerHTML = '<svg class="sx-inklive"></svg>';
      wrap.append(layer);
      layer.addEventListener('pointerdown', inkDown);
      layer.addEventListener('wheel', (e) => { e.preventDefault(); el().body.scrollBy(e.deltaX, e.deltaY); }, { passive: false });
    }
    layer.dataset.mode = S.ink;
  }
  /** A point of the sheet's content (zoomed pixels) under the pointer. */
  const contentPoint = (e) => { const r = el().objects.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function inkDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const layer = event.currentTarget;
    if (S.ink === 'eraser') { eraseAt(contentPoint(event)); const move = (e) => eraseAt(contentPoint(e)); const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); return; }
    const tool = INK_TOOLS[S.ink] ?? INK_TOOLS.pen;
    const width = tool.width * (inkWidths[S.inkWidth ?? 'medium'] ?? 1);
    const color = S.inkColor ?? (S.ink === 'highlighter' ? '#ffff00' : '#000000');
    const pts = [];
    const lr = layer.getBoundingClientRect();
    const live = layer.querySelector('.sx-inklive');
    const add = (e) => { const p = contentPoint(e); pts.push(p.x, p.y); live.innerHTML = `<path d="${strokePath(pts.map((v, i) => v - (i % 2 ? lr.top - el().objects.getBoundingClientRect().top : lr.left - el().objects.getBoundingClientRect().left)))}" fill="none" stroke="${color}" stroke-width="${width * S.zoom}" stroke-opacity="${tool.alpha}" stroke-linecap="round" stroke-linejoin="round"/>`; };
    add(event);
    const move = (e) => add(e);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      live.innerHTML = '';
      if (pts.length < 4) pts.push(pts[0] + 0.5, pts[1] + 0.5);
      addStroke({ color, width, alpha: tool.alpha, pts: pts.map((v) => v / S.zoom) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  /** A stroke (unzoomed sheet pixels) becomes ink; strokes drawn one after another join the same ink object. */
  function addStroke(stroke) {
    const last = S.inkLast && Date.now() - S.inkLast.at < 4000 ? A.objectAt(S.inkLast.id) : null;
    let strokes = [stroke];
    if (last?.kind === 'ink') {
      const p = posOf(last); const k = (last.vb?.[0] ?? last.w) / last.w;
      strokes = [...(last.strokes ?? []).map((s) => ({ ...s, pts: s.pts.map((v, i) => v / k + (i % 2 ? p.y : p.x)) })), stroke];
    }
    const ink = inkFromStrokes(strokes);
    if (!ink) return;
    const at = placeAt(Math.max(0, ink.x), Math.max(0, ink.y));
    const spec = { ...at, w: Math.round(ink.w), h: Math.round(ink.h), strokes: ink.strokes, vb: [Math.round(ink.w), Math.round(ink.h)] };
    if (last?.kind === 'ink') { A.changeSheet(updateObject(S.sheet, last.id, spec), 'ink'); S.inkLast = { id: last.id, at: Date.now() }; return; }
    const out = addObject(S.sheet, { kind: 'ink', ...spec, name: t('sheet.o.inkName') });
    if (!out) return;
    A.changeSheet(out.sheet, 'ink');
    S.inkLast = { id: out.id, at: Date.now() };
  }
  /** The eraser: the stroke under the point goes (the ink object when it was the last one). */
  function eraseAt(p) {
    const x = p.x / S.zoom; const y = p.y / S.zoom;
    for (const o of [...objects()].reverse()) {
      if (o.kind !== 'ink') continue;
      const at = posOf(o);
      if (x < at.x || y < at.y || x > at.x + o.w || y > at.y + o.h) continue;
      const k = (o.vb?.[0] ?? o.w) / o.w;
      const i = strokeAt(o, (x - at.x) * k, (y - at.y) * k, 6 * k);
      if (i < 0) continue;
      const strokes = o.strokes.filter((_, j) => j !== i);
      A.changeSheet(strokes.length ? updateObject(S.sheet, o.id, { strokes }) : removeObject(S.sheet, o.id), 'ink');
      return true;
    }
    return false;
  }

  // ───────────────────────── arranging objects

  function arrange(how) {
    const list = chosen();
    const moved = arrangeObjects(objects(), list.map((o) => o.id), how, posOf, placeAt);
    if (!Object.keys(moved).length) return;
    const s = cloneSheet(S.sheet);
    s.objects = s.objects.map((o) => moved[o.id] ?? o);
    A.changeSheet(s, 'object');
  }
  function patchChosen(fn, label = 'object') {
    const list = chosen();
    if (!list.length) return;
    const ids = new Set(list.map((o) => o.id));
    const s = cloneSheet(S.sheet);
    s.objects = s.objects.map((o) => (ids.has(o.id) ? { ...o, ...fn(o) } : o));
    A.changeSheet(s, label);
  }
  function groupCmd(on) {
    if (on) { const id = `g${Date.now().toString(36)}`; patchChosen(() => ({ grp: id })); }
    else patchChosen(() => ({ grp: undefined }));
  }
  function rotateDialog() {
    const o = current();
    if (!o) return;
    A.dialog({
      title: t('sheet.cmd.objRotate'), glyph: 'oRotate', kind: 'objRotate',
      body: `<div class="sx-form">${field(t('sheet.o.angle'), `<input type="number" min="-360" max="360" step="1" value="${o.rot ?? 0}" data-rot data-dialog-input />`)}${field(t('sheet.o.width'), `<input type="number" min="8" value="${o.w}" data-size="w" />`)}${field(t('sheet.o.height'), `<input type="number" min="8" value="${o.h}" data-size="h" />`)}${field(t('sheet.o.objName'), `<input type="text" value="${escapeHtml(o.name ?? '')}" data-oname />`)}${field(t('sheet.obj.alt'), `<input type="text" value="${escapeHtml(o.alt ?? '')}" data-oalt />`)}</div>`,
      ok: (dlg) => {
        const v = (q) => dlg.querySelector(q).value;
        A.changeSheet(updateObject(S.sheet, o.id, { rot: turn(Number(v('[data-rot]')) || 0, 0) || undefined, w: Number(v('[data-size="w"]')) || o.w, h: Number(v('[data-size="h"]')) || o.h, name: v('[data-oname]').trim() || undefined, alt: v('[data-oalt]').trim() || undefined }), 'object');
        return true;
      },
    });
  }

  // Selection Pane: every object by name, shown or hidden, in drawing order (top first).
  function renderSelectionPane() {
    const host = el()?.sx;
    if (!host) return;
    let pane = host.querySelector('.sx-selpane');
    if (!S.selPane) { pane?.remove(); return; }
    if (!pane) {
      pane = document.createElement('aside');
      pane.className = 'sx-selpane';
      host.append(pane);
      pane.addEventListener('click', (e) => {
        const act = e.target.closest('[data-sp]')?.dataset.sp;
        const id = e.target.closest('[data-sp-id]')?.dataset.spId;
        if (act === 'close') { S.selPane = false; renderSelectionPane(); A.updateToolbarState(); return; }
        if (act === 'showAll' || act === 'hideAll') { const s = cloneSheet(S.sheet); s.objects = (s.objects ?? []).map((o) => ({ ...o, hidden: act === 'hideAll' ? true : undefined })); A.changeSheet(s, 'object'); return; }
        if (!id) return;
        const o = A.objectAt(id);
        if (!o) return;
        if (act === 'eye') { A.changeSheet(updateObject(S.sheet, id, { hidden: o.hidden ? undefined : true }), 'object'); return; }
        if (act === 'up' || act === 'down') {
          const s = cloneSheet(S.sheet); const list = s.objects; const i = list.findIndex((x) => x.id === id); const j = act === 'up' ? i + 1 : i - 1;
          if (j < 0 || j >= list.length) return;
          [list[i], list[j]] = [list[j], list[i]];
          A.changeSheet(s, 'object');
          return;
        }
        if (e.shiftKey || e.ctrlKey) toggleMulti(id); else { clearMulti(); S.objSel = id; A.drawObjects(); A.updateToolbarState(); }
      });
      pane.addEventListener('dblclick', (e) => {
        const id = e.target.closest('[data-sp-id]')?.dataset.spId;
        const o = id && A.objectAt(id);
        if (!o) return;
        const input = document.createElement('input');
        input.value = o.name ?? '';
        input.className = 'sx-selpane-rename';
        const label = e.target.closest('[data-sp-id]').querySelector('.name');
        label.replaceChildren(input);
        input.focus();
        const done = () => { const name = input.value.trim(); A.changeSheet(updateObject(S.sheet, id, { name: name || undefined }), 'object'); };
        input.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); done(); } if (k.key === 'Escape') renderSelectionPane(); });
        input.addEventListener('blur', done, { once: true });
      });
    }
    const list = [...objects()].reverse();
    const multi = new Set(S.objMulti ?? []);
    pane.innerHTML = `<header><b>${icon('oSelectionPane')}${escapeHtml(t('sheet.cmd.selectionPane'))}</b><span class="grow"></span><button type="button" class="sx-tool small" data-sp="close" title="${escapeHtml(t('common.close'))}" aria-label="${escapeHtml(t('common.close'))}">${icon('close')}</button></header>
      <div class="sx-selpane-bar"><button type="button" class="button" data-sp="showAll">${escapeHtml(t('sheet.o.showAll'))}</button><button type="button" class="button" data-sp="hideAll">${escapeHtml(t('sheet.o.hideAll'))}</button></div>
      <ul>${list.map((o, k) => `<li data-sp-id="${escapeHtml(o.id)}" class="${o.id === S.objSel || multi.has(o.id) ? 'on' : ''} ${o.hidden ? 'off' : ''}"><span class="name">${escapeHtml(objectName(o, list.length - 1 - k))}</span>${o.grp ? `<i class="grp" title="${escapeHtml(t('sheet.cmd.objGroup'))}">${icon('oGroup')}</i>` : ''}<button type="button" class="sx-tool small" data-sp="up" title="${escapeHtml(t('sheet.o.bringForward'))}">${icon('chevronUp')}</button><button type="button" class="sx-tool small" data-sp="down" title="${escapeHtml(t('sheet.o.sendBackward'))}">${icon('chevronDown')}</button><button type="button" class="sx-tool small" data-sp="eye" title="${escapeHtml(t(o.hidden ? 'sheet.o.show' : 'sheet.o.hide'))}">${icon(o.hidden ? 'oEyeOff' : 'eye')}</button></li>`).join('') || `<li class="empty">${escapeHtml(t('sheet.o.noObjects'))}</li>`}</ul>`;
  }
  const objectName = (o, i) => o.name || `${t(`sheet.obj.kind.${o.kind}`)} ${i + 1}`;

  // ───────────────────────── Page Layout › Themes, Background

  function setTheme(name) {
    const b = book() ?? {};
    const next = { ...b };
    if (name === 'office') delete next.theme; else next.theme = { name, ...THEMES[name] };
    setBook(next);
    refresh();
    A.drawObjects();
  }
  function themeFontsDialog() {
    const th = theme();
    const FONTS = ['Calibri', 'Calibri Light', 'Arial', 'Cambria', 'Georgia', 'Segoe UI', 'Verdana', 'Trebuchet MS', 'Century Gothic', 'Times New Roman', 'Malgun Gothic', 'Nanum Gothic', 'Batang', 'Gulim'];
    const list = (v) => FONTS.map((f) => `<option ${f === v ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('');
    A.dialog({
      title: t('sheet.cmd.themeFonts'), glyph: 'oThemeFonts', kind: 'themeFonts',
      body: `<div class="sx-form">${field(t('sheet.o.headingFont'), `<select data-tf="major">${list(th.major)}</select>`)}${field(t('sheet.o.bodyFont'), `<select data-tf="minor">${list(th.minor)}</select>`)}</div>`,
      ok: (dlg) => { const b = book() ?? {}; setBook({ ...b, theme: { ...th, major: dlg.querySelector('[data-tf="major"]').value, minor: dlg.querySelector('[data-tf="minor"]').value } }); refresh(); return true; },
    });
  }
  async function backgroundCmd() {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml');
    if (f) setBackground(f.data);
  }
  function setBackground(dataUrl) {
    const s = cloneSheet(S.sheet) ?? emptySheet();
    if (dataUrl) s.background = dataUrl; else delete s.background;
    A.changeSheet(s, 'background');
    refresh();
  }

  /** Things drawn from the workbook and window state: theme font, background, hidden window, panes. */
  function refresh() {
    const sx = el()?.sx;
    if (!sx) return;
    const th = theme();
    sx.style.setProperty('--sx-theme-font', `'${th.minor}'`);
    sx.classList.toggle('themed', th.name !== 'office' || Boolean(book()?.theme));
    const body = el().body;
    const bg = S.sheet?.background ?? '';
    if (body && body.dataset.bg !== bg.slice(-40)) { body.style.backgroundImage = bg ? `url("${bg}")` : ''; body.dataset.bg = bg.slice(-40); sx.classList.toggle('has-bg', Boolean(bg)); }
    sx.classList.toggle('win-hidden', Boolean(S.winHidden));
    let veil = sx.querySelector('.sx-hiddenwin');
    if (S.winHidden && !veil) {
      veil = document.createElement('div');
      veil.className = 'sx-hiddenwin';
      veil.innerHTML = `<p>${icon('oHideWindow')}<span>${escapeHtml(t('sheet.o.windowHidden'))}</span></p><button type="button" class="button primary" data-unhide>${icon('oUnhideWindow')}<span>${escapeHtml(t('sheet.cmd.unhideWindow'))}</span></button>`;
      veil.querySelector('[data-unhide]').addEventListener('click', () => { S.winHidden = false; refresh(); });
      sx.querySelector('.sx-gridwrap')?.append(veil);
    } else if (!S.winHidden) veil?.remove();
    if (S.selPane) renderSelectionPane();
  }

  // ───────────────────────── Review › Thesaurus

  function thesaurusDialog(word0 = null) {
    const v = S.cells[S.active.r]?.[S.active.c];
    const word = word0 ?? String(typeof v === 'string' ? v : '').trim().split(/\s+/)[0] ?? '';
    const list = (words) => (words.length ? words.map((w) => `<button type="button" class="sx-chip" data-th-word="${escapeHtml(w)}">${escapeHtml(w)}</button>`).join('') : `<span class="sx-hint">${escapeHtml(t('sheet.o.noSynonyms'))}</span>`);
    A.dialog({
      title: t('sheet.cmd.thesaurus'), glyph: 'oThesaurus', kind: 'thesaurus', okLabel: t('sheet.o.insert'),
      body: `<div class="sx-form-row">${field(t('sheet.o.lookUp'), `<input type="search" data-th-q value="${escapeHtml(word)}" data-dialog-input />`)}<button type="button" class="button" data-th-go>${icon('search')}<span>${escapeHtml(t('sheet.o.search'))}</span></button></div>
        <div class="sx-chips" data-th-list>${list(synonymsOf(word))}</div><p class="sx-hint" data-th-state></p>`,
      ok: (dlg) => {
        const pick = dlg.querySelector('.sx-chip.on')?.dataset.thWord;
        if (!pick) { A.toast(t('sheet.o.pickWord'), 'error'); return false; }
        const { r, c } = S.active;
        if (A.lockedAt(r, c)) { A.toast(t('sheet.protected'), 'error'); return false; }
        const cur = String(S.cells[r]?.[c] ?? '');
        const from = dlg.querySelector('.sx-dialog').dataset.word ?? word;
        const next = cur && from && cur.toLowerCase().includes(from.toLowerCase()) ? cur.replace(new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), pick) : pick;
        A.apply(A.setInput(S.cells, S.sheet, r, c, next), 'edit');
        return true;
      },
    });
    const dlg = el().modal;
    const look = async () => {
      const q = dlg.querySelector('[data-th-q]').value.trim();
      dlg.querySelector('.sx-dialog').dataset.word = q;
      const local = synonymsOf(q);
      dlg.querySelector('[data-th-list]').innerHTML = list(local);
      const url = synonymUrl(q);
      if (!url) return;
      dlg.querySelector('[data-th-state]').textContent = t('sheet.o.lookingUp');
      try {
        const more = synonymsFromAnswer(await A.native.httpGet(url));
        const all = [...new Set([...local, ...more])];
        if (dlg.querySelector('[data-th-q]')?.value.trim() === q) dlg.querySelector('[data-th-list]').innerHTML = list(all);
        dlg.querySelector('[data-th-state]').textContent = '';
      } catch { const s = dlg.querySelector('[data-th-state]'); if (s) s.textContent = t('sheet.o.offlineWords'); }
    };
    dlg.querySelector('[data-th-go]').addEventListener('click', look);
    dlg.querySelector('[data-th-q]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); look(); } });
    dlg.querySelector('[data-th-list]').addEventListener('click', (e) => { const b = e.target.closest('[data-th-word]'); if (!b) return; if (b.classList.contains('on')) { dlg.querySelector('[data-th-q]').value = b.dataset.thWord; look(); return; } dlg.querySelectorAll('.sx-chip').forEach((x) => x.classList.toggle('on', x === b)); });
    if (word) look();
  }

  // ───────────────────────── Review › Allow Edit Ranges

  function editRangesDialog() {
    let list = (S.sheet?.editRanges ?? []).map((x) => ({ ...x }));
    const rows = () => list.map((x, i) => `<tr><td>${escapeHtml(x.title)}</td><td>${escapeHtml(rangeAddress(x.box))}</td><td>${x.password ? icon('lock') : ''}</td><td><button type="button" class="sx-tool small" data-er-del="${i}" title="${escapeHtml(t('sheet.o.delete'))}" aria-label="${escapeHtml(t('sheet.o.delete'))}">${icon('trash')}</button></td></tr>`).join('') || `<tr><td colspan="4" class="sx-hint">${escapeHtml(t('sheet.o.noRanges'))}</td></tr>`;
    A.dialog({
      title: t('sheet.cmd.allowEditRanges'), glyph: 'oEditRanges', kind: 'editRanges', wide: true,
      body: `<table class="sx-stats-table"><thead><tr><th>${escapeHtml(t('sheet.o.rangeTitle'))}</th><th>${escapeHtml(t('sheet.o.refersTo'))}</th><th>${escapeHtml(t('sheet.o.password'))}</th><th></th></tr></thead><tbody data-er-rows>${rows()}</tbody></table>
        <div class="sx-form-row">${field(t('sheet.o.rangeTitle'), `<input type="text" data-er="title" value="${escapeHtml(t('sheet.o.rangeN', { n: list.length + 1 }))}" />`)}${field(t('sheet.o.refersTo'), `<input type="text" data-er="ref" value="${escapeHtml(rangeAddress(sel()))}" spellcheck="false" />`)}${field(t('sheet.o.password'), '<input type="password" data-er="pw" autocomplete="new-password" />')}<button type="button" class="button" data-er-add>${icon('plus')}<span>${escapeHtml(t('sheet.o.add'))}</span></button></div>
        <p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.rangesHint'))}</span></p>`,
      ok: () => { const s = cloneSheet(S.sheet) ?? emptySheet(); if (list.length) s.editRanges = list; else delete s.editRanges; A.changeSheet(s, 'editRanges'); return true; },
    });
    const dlg = el().modal;
    const redraw = () => { dlg.querySelector('[data-er-rows]').innerHTML = rows(); };
    dlg.querySelector('[data-er-add]').addEventListener('click', () => {
      const v = (k) => dlg.querySelector(`[data-er="${k}"]`).value.trim();
      const b = refBox(v('ref'));
      if (!v('title') || !b) { A.toast(t('sheet.wi.badRef'), 'error'); return; }
      list = [...list.filter((x) => x.title !== v('title')), { title: v('title'), box: b, ...(v('pw') ? { password: v('pw') } : {}) }];
      dlg.querySelector('[data-er="title"]').value = t('sheet.o.rangeN', { n: list.length + 1 });
      dlg.querySelector('[data-er="pw"]').value = '';
      redraw();
    });
    dlg.querySelector('[data-er-rows]').addEventListener('click', (e) => { const i = e.target.closest('[data-er-del]')?.dataset.erDel; if (i == null) return; list.splice(Number(i), 1); redraw(); });
  }
  /** A locked cell in a range with a password: its password is asked (true when the question was shown). */
  function askRange(r, c) {
    const x = editRangeAt(S.sheet, r, c);
    if (!x?.password || !S.sheet?.protect?.on) return false;
    A.dialog({
      title: t('sheet.cmd.unlockEditRange'), glyph: 'oUnlockRange', kind: 'unlockRange',
      body: `<p class="sx-dialog-note">${escapeHtml(t('sheet.o.rangeAsks', { title: x.title }))}</p><div class="sx-form">${field(t('sheet.o.password'), '<input type="password" data-ur data-dialog-input />')}</div>`,
      ok: (dlg) => { if (!unlockEditRange(S.sheet, x.title, dlg.querySelector('[data-ur]').value)) { A.toast(t('sheet.o.badPassword'), 'error'); return false; } A.toast(t('sheet.o.rangeOpen', { title: x.title })); A.updateToolbarState(); return true; },
    });
    return true;
  }

  // ───────────────────────── View › Hide / Unhide, Side by Side, Switch Windows, Focus Cell

  function sideBySideCmd() {
    if (S.view2?.sheet) { S.view2 = null; A.ext().renderView2(); return; }
    const names = (S.sheets?.names ?? []).filter((_, i) => i !== (S.sheets?.active ?? 0));
    if (!names.length) { A.toast(t('sheet.o.oneSheet'), 'error'); return; }
    A.dialog({
      title: t('sheet.cmd.viewSideBySide'), glyph: 'oSideBySide', kind: 'sideBySide',
      body: `<div class="sx-form">${field(t('sheet.o.compareWith'), `<select data-sbs>${names.map((n) => `<option>${escapeHtml(n)}</option>`).join('')}</select>`)}</div>`,
      ok: (dlg) => { S.view2 = { r0: 0, c0: 0, arrange: 'vertical', sync: true, sheet: dlg.querySelector('[data-sbs]').value }; A.ext().renderView2(); return true; },
    });
  }
  function switchWindowsDialog() {
    const docs = S.docs ?? [];
    A.dialog({
      title: t('sheet.cmd.switchWindow'), glyph: 'oSwitchWindow', kind: 'switchWindow',
      body: `<ul class="sx-office-list">${docs.map((d, i) => `<li><button type="button" class="button ${d.id === S.docId ? 'primary' : ''}" data-sw="${escapeHtml(d.id)}">${i + 1}. ${escapeHtml(d.name)}${d.dirty ? ' •' : ''}</button></li>`).join('')}</ul>`,
      ok: () => true,
    });
    el().modal.querySelector('.sx-office-list').addEventListener('click', (e) => { const id = e.target.closest('[data-sw]')?.dataset.sw; if (!id) return; A.closeDialog(true); if (id !== S.docId) { if (S.editing) A.commitEdit(); A.send({ type: 'activate', id }); } });
  }
  function marksHtml() {
    if (!S.focusCell || !S.docId) return '';
    const { r, c } = S.active;
    const row = A.rectOf(box1(r, c));
    return `<div class="sx-focusband row" style="left:0;top:${row.y}px;width:${Math.max(4000, row.x + 4000)}px;height:${row.h}px"></div><div class="sx-focusband col" style="top:0;left:${row.x}px;width:${row.w}px;height:${Math.max(4000, row.y + 4000)}px"></div>`;
  }

  // ───────────────────────── Quick Analysis (Ctrl+Q)

  const QA = {
    formatting: ['condBar', 'condScale', 'condTraffic', 'condGreater', 'condTop', 'condClear'],
    charts: ['makeChart', 'insertSheetChart'],
    totals: ['qaSum', 'qaAverage', 'qaCount', 'qaPercent', 'qaRunning', 'qaSumRight'],
    tables: ['insertTable', 'pivotTable'],
    sparklines: ['sparkLine', 'sparkColumn', 'sparkWinLoss'],
  };
  function quickAnalysis(tab = 'formatting') {
    const b = sel();
    if (b.r0 === b.r1 && b.c0 === b.c1) { const region = A.currentRegionBox?.(); if (region) A.selectBox(region); }
    const tabs = Object.keys(QA);
    const body = (k) => QA[k].map((id) => { const cmd = A.commands()[id] ?? totals[id]; return `<button type="button" class="sx-qa-item" data-qa="${id}">${icon(cmd?.icon ?? 'dot')}<span>${escapeHtml(t(`sheet.cmd.${id}`))}</span></button>`; }).join('');
    A.dialog({
      title: t('sheet.cmd.quickAnalysis'), glyph: 'oQuickAnalysis', kind: 'quickAnalysis', wide: true, okLabel: t('common.close'),
      body: `<nav class="sx-qa-tabs">${tabs.map((k) => `<button type="button" class="${k === tab ? 'on' : ''}" data-qa-tab="${k}">${escapeHtml(t(`sheet.o.qa.${k}`))}</button>`).join('')}</nav><div class="sx-qa-items" data-qa-items>${body(tab)}</div><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.qaHint', { range: rangeAddress(sel()) }))}</span></p>`,
      ok: () => true,
    });
    const dlg = el().modal;
    dlg.querySelector('.sx-qa-tabs').addEventListener('click', (e) => { const k = e.target.closest('[data-qa-tab]')?.dataset.qaTab; if (!k) return; dlg.querySelectorAll('[data-qa-tab]').forEach((x) => x.classList.toggle('on', x.dataset.qaTab === k)); dlg.querySelector('[data-qa-items]').innerHTML = body(k); });
    dlg.querySelector('[data-qa-items]').addEventListener('click', (e) => { const id = e.target.closest('[data-qa]')?.dataset.qa; if (!id) return; A.closeDialog(true); if (totals[id]) totals[id].run(); else A.run(id); });
  }
  /** Quick Analysis › Totals: a row under the selection (or a column beside it) of formulas over it. */
  function totalsRow(kind) {
    const b = sel();
    if (b.r1 <= b.r0 && kind !== 'sumRight') { A.toast(t('sheet.o.qaNeedRows'), 'error'); return; }
    let state = { cells: S.cells, sheet: S.sheet };
    const first = Math.max(1, b.r0 === 0 ? 1 : b.r0);
    if (kind === 'sumRight') {
      const c = b.c1 + 1;
      for (let r = first; r <= b.r1; r++) state = A.setInput(state.cells, state.sheet, r, c, `=SUM(${addressOf(r, b.c0)}:${addressOf(r, b.c1)})`);
      if (b.r0 === 0) state = A.setInput(state.cells, state.sheet, 0, c, t('sheet.o.qaTotal'));
    } else {
      const r = b.r1 + 1;
      for (let c = b.c0; c <= b.c1; c++) {
        const col = `${addressOf(first, c)}:${addressOf(b.r1, c)}`;
        const abs = `$${columnLetter(c)}$${first + 1}:$${columnLetter(c)}$${b.r1 + 1}`;
        if (kind === 'running') { for (let k = first; k <= b.r1; k++) state = A.setInput(state.cells, state.sheet, k, b.c1 + 1 + (c - b.c0), `=SUM($${columnLetter(c)}$${first + 1}:${addressOf(k, c)})`); continue; }
        const f = { sum: `=SUM(${col})`, average: `=AVERAGE(${col})`, count: `=COUNT(${col})`, percent: `=SUM(${col})/SUM(${rangeAddress({ r0: first, c0: b.c0, r1: b.r1, c1: b.c1 }).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')})` }[kind];
        void abs;
        state = A.setInput(state.cells, state.sheet, r, c, f);
        if (kind === 'percent') { state.sheet = cloneSheet(state.sheet); state.sheet.formats = { ...(state.sheet.formats ?? {}), [cellKey(r, c)]: { ...(state.sheet.formats?.[cellKey(r, c)] ?? {}), fmt: 'percent' } }; }
      }
    }
    A.apply(state, 'edit');
    A.draw();
  }
  const totals = {
    qaSum: { icon: 'oQaSum', run: () => totalsRow('sum') },
    qaAverage: { icon: 'oQaAverage', run: () => totalsRow('average') },
    qaCount: { icon: 'oQaCount', run: () => totalsRow('count') },
    qaPercent: { icon: 'oQaPercent', run: () => totalsRow('percent') },
    qaRunning: { icon: 'oQaRunning', run: () => totalsRow('running') },
    qaSumRight: { icon: 'oQaSumRight', run: () => totalsRow('sumRight') },
  };

  // ───────────────────────── File › Properties, Inspect Document

  function propertiesDialog() {
    const p = book()?.props ?? {};
    const keys = PROP_KEYS.filter((k) => k !== 'lastModifiedBy');
    const used = A.usedSize();
    A.dialog({
      title: t('sheet.cmd.docProperties'), glyph: 'oProperties', kind: 'docProperties', wide: true,
      body: `<div class="sx-form">${keys.map((k, i) => field(t(`sheet.o.prop.${k}`), k === 'description' ? `<textarea rows="3" data-prop="${k}">${escapeHtml(p[k] ?? '')}</textarea>` : `<input type="text" data-prop="${k}" value="${escapeHtml(p[k] ?? (k === 'creator' && !p.creator ? A.settings()?.userName ?? '' : ''))}" ${i ? '' : 'data-dialog-input'} />`)).join('')}</div>
        <table class="sx-stats-table"><tbody><tr><td>${escapeHtml(t('sheet.o.prop.created'))}</td><td>${escapeHtml(p.created ? new Date(p.created).toLocaleString() : '—')}</td></tr><tr><td>${escapeHtml(t('sheet.o.prop.sheets'))}</td><td>${(S.sheets?.names ?? ['']).length}</td></tr><tr><td>${escapeHtml(t('sheet.o.prop.size'))}</td><td>${escapeHtml(t('sheet.size', { rows: Math.max(0, used.rows - 1), cols: used.cols }))}</td></tr></tbody></table>`,
      ok: (dlg) => {
        const next = { ...p };
        for (const k of keys) { const v = dlg.querySelector(`[data-prop="${k}"]`).value.trim(); if (v) next[k] = v; else delete next[k]; }
        next.created ??= new Date().toISOString();
        next.lastModifiedBy = A.settings()?.userName || undefined;
        if (!next.lastModifiedBy) delete next.lastModifiedBy;
        setBook({ ...(book() ?? {}), props: next });
        return true;
      },
    });
  }
  function inspectDialog() {
    const run = () => inspectDocument(book(), [{ name: '', sheet: S.sheet, hidden: false }, ...(S.sheets?.hidden ?? []).filter(Boolean).map(() => ({ hidden: true }))]);
    const rows = () => { const found = run(); return found.length ? found.map((f) => `<tr data-in="${f.kind}"><td>${icon('warning')}</td><td><b>${escapeHtml(t(`sheet.o.in.${f.kind}`))}</b><br><span class="sx-hint">${escapeHtml(t('sheet.o.inFound', { n: f.count }))}</span></td><td>${['comments', 'properties', 'hiddenRowsCols', 'hiddenObjects', 'links', 'changes'].includes(f.kind) ? `<button type="button" class="button" data-in-remove="${f.kind}">${escapeHtml(t('sheet.o.removeAll'))}</button>` : ''}</td></tr>`).join('') : `<tr><td>${icon('check')}</td><td colspan="2">${escapeHtml(t('sheet.o.inClean'))}</td></tr>`; };
    A.dialog({ title: t('sheet.cmd.inspectDocument'), glyph: 'oInspect', kind: 'inspectDocument', wide: true, okLabel: t('common.close'), body: `<table class="sx-stats-table sx-inspect"><tbody data-in-rows>${rows()}</tbody></table>`, ok: () => true });
    const dlg = el().modal;
    dlg.querySelector('[data-in-rows]').addEventListener('click', (e) => {
      const kind = e.target.closest('[data-in-remove]')?.dataset.inRemove;
      if (!kind) return;
      const s = cloneSheet(S.sheet) ?? emptySheet();
      if (kind === 'comments') { delete s.notes; delete s.threads; A.changeSheet(s, 'comment'); }
      if (kind === 'hiddenRowsCols') { delete s.hiddenRows; delete s.hiddenCols; A.changeSheet(s, 'unhide'); }
      if (kind === 'hiddenObjects') { s.objects = (s.objects ?? []).filter((o) => !o.hidden); A.changeSheet(s, 'object'); }
      if (kind === 'properties') { const b = { ...(book() ?? {}) }; delete b.props; setBook(b); }
      if (kind === 'changes') { const b = { ...(book() ?? {}) }; if (b.changes) b.changes = { ...b.changes, log: [] }; setBook(b); }
      if (kind === 'links') breakLinks(null);
      setTimeout(() => { const body = el().modal.querySelector('[data-in-rows]'); if (body) body.innerHTML = rows(); }, 30);
    });
  }

  // ───────────────────────── R1C1 reference style

  const r1c1 = () => { try { return localStorage.getItem(R1C1_KEY) === '1'; } catch { return false; } };
  function setR1C1(on) { try { localStorage.setItem(R1C1_KEY, on ? '1' : '0'); } catch { /* private mode */ } A.renderAll(); }
  /** What the formula bar and the cell editor show of a cell's input; and what is kept of what was typed. */
  const shown = (text, r, c) => (r1c1() && isFormula(text) ? toR1C1(text, r, c) : text);
  const typed = (text, r, c) => (r1c1() && isFormula(text) ? fromR1C1(text, r, c) : text);
  const colLabel = (c) => (r1c1() ? String(c + 1) : columnLetter(c));
  const address = (r, c) => (r1c1() ? r1c1Address(r, c) : addressOf(r, c));

  // ───────────────────────── Data › Edit Links

  const linkList = () => {
    const kept = book()?.links ?? [];
    const used = linkedBooks(S.sheet?.formulas);
    const files = new Map(kept.map((l) => [l.file.toLowerCase(), { file: l.file, kept: l, sheets: new Set(Object.keys(l.sheets ?? {})) }]));
    for (const [file, sheets] of used) { const k = file.toLowerCase(); if (files.has(k)) for (const s of sheets) files.get(k).sheets.add(s); else files.set(k, { file, kept: null, sheets }); }
    return [...files.values()];
  };
  /** Values for a linked workbook from a file's bytes: every sheet's cells. */
  async function linkValues(bytes, name) {
    const first = await importData(bytes, name, {});
    const names = first.sheets ?? ['Sheet1'];
    const sheets = {};
    for (let i = 0; i < names.length; i++) { const out = i === (first.sheet ?? 0) ? first : await importData(bytes, name, { sheet: i }); sheets[names[i]] = sheetCells(out.table); }
    return sheets;
  }
  function keepLink(file, sheets) {
    const b = book() ?? {};
    const links = [...(b.links ?? []).filter((l) => l.file.toLowerCase() !== file.toLowerCase()), { file, sheets, at: Date.now() }];
    setBook({ ...b, links });
    A.renderAll();
  }
  /** Formulas reading a linked workbook (all when file is null) become their values. */
  function breakLinks(file) {
    const s = cloneSheet(S.sheet) ?? emptySheet();
    const re = file ? new RegExp(`\\[${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`, 'i') : /\[[^\]@#]+\.[A-Za-z]{2,5}\]/;
    let n = 0;
    for (const [k, f] of Object.entries(s.formulas ?? {})) if (re.test(f)) { delete s.formulas[k]; n++; }
    if (n) A.apply({ cells: S.cells, sheet: s }, 'breakLinks');
    const b = book() ?? {};
    if (b.links) setBook({ ...b, links: file ? b.links.filter((l) => l.file.toLowerCase() !== file.toLowerCase()) : [] });
    return n;
  }
  function editLinksDialog() {
    const rows = () => { const list = linkList(); return list.length ? list.map((l) => `<tr data-ln="${escapeHtml(l.file)}"><td>${icon('oEditLinks')} <b>${escapeHtml(l.file)}</b><br><span class="sx-hint">${escapeHtml([...l.sheets].join(', '))}</span></td><td>${escapeHtml(l.kept ? t('sheet.o.linkKept', { at: new Date(l.kept.at ?? Date.now()).toLocaleString() }) : t('sheet.o.linkUnknown'))}</td><td><button type="button" class="button" data-ln-act="update">${escapeHtml(t('sheet.o.updateValues'))}</button><button type="button" class="button" data-ln-act="source">${escapeHtml(t('sheet.o.changeSource'))}</button><button type="button" class="button" data-ln-act="break">${escapeHtml(t('sheet.o.breakLink'))}</button></td></tr>`).join('') : `<tr><td colspan="3">${escapeHtml(t('sheet.o.noLinks'))}</td></tr>`; };
    A.dialog({ title: t('sheet.cmd.editLinks'), glyph: 'oEditLinks', kind: 'editLinks', wide: true, okLabel: t('common.close'), body: `<table class="sx-stats-table"><tbody data-ln-rows>${rows()}</tbody></table><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.linksHint'))}</span></p>`, ok: () => true });
    const dlg = el().modal;
    const redraw = () => { const b = dlg.querySelector('[data-ln-rows]'); if (b) b.innerHTML = rows(); };
    dlg.querySelector('[data-ln-rows]').addEventListener('click', async (e) => {
      const act = e.target.closest('[data-ln-act]')?.dataset.lnAct;
      const file = e.target.closest('[data-ln]')?.dataset.ln;
      if (!act || !file) return;
      if (act === 'break') { breakLinks(file); redraw(); return; }
      const f = await A.readChosenFile();
      if (!f) return;
      try {
        const sheets = await linkValues(f.bytes, f.name);
        if (act === 'source' && f.name.toLowerCase() !== file.toLowerCase()) {
          const s = cloneSheet(S.sheet) ?? emptySheet();
          for (const [k, x] of Object.entries(s.formulas ?? {})) s.formulas[k] = relinkFormula(x, file, f.name);
          A.apply({ cells: S.cells, sheet: s }, 'changeSource');
          const b = book() ?? {};
          if (b.links) setBook({ ...b, links: b.links.filter((l) => l.file.toLowerCase() !== file.toLowerCase()) });
        }
        keepLink(act === 'source' ? f.name : file, sheets);
        A.toast(t('sheet.o.linkUpdated', { name: f.name }));
      } catch { A.toast(t('sheet.o.linkFailed'), 'error'); }
      redraw();
    });
  }
  /** Linked workbooks' kept values as the formula engine reads them. */
  const formulaLinks = () => linkRows(book()?.links);

  // ───────────────────────── Formulas › AI Function Settings (COPILOT)

  function aiDialog() {
    const s = aiSettings();
    A.dialog({
      title: t('sheet.cmd.aiSettings'), glyph: 'oAiSettings', kind: 'aiSettings', wide: true,
      body: `<div class="sx-form">${field(t('sheet.o.aiEndpoint'), `<input type="url" data-ai="endpoint" value="${escapeHtml(s.endpoint)}" placeholder="${escapeHtml(AI_DEFAULTS.endpoint)}" spellcheck="false" data-dialog-input />`)}${field(t('sheet.o.aiModel'), `<input type="text" data-ai="model" value="${escapeHtml(s.model)}" spellcheck="false" />`)}${field(t('sheet.o.aiSystem'), `<textarea rows="3" data-ai="system">${escapeHtml(s.system ?? '')}</textarea>`)}</div><p class="sx-hint">${icon('info')}<span>${escapeHtml(t('sheet.o.aiHint'))}</span></p>`,
      ok: (dlg) => { const v = (k) => dlg.querySelector(`[data-ai="${k}"]`).value.trim(); setAiSettings({ endpoint: v('endpoint') || AI_DEFAULTS.endpoint, model: v('model') || AI_DEFAULTS.model, system: v('system') }); return true; },
    });
  }

  // ───────────────────────── the commands

  const objectIs = (kind) => () => current()?.kind === kind;
  const anyObject = () => has() && Boolean(current());
  const several = (n = 2) => () => has() && chosen().length >= n;
  const commands = {
    // Insert
    insertDiagram: { icon: 'oDiagram', enabled: has, run: () => diagramDialog() },
    insertIcon: { icon: 'oIcons', enabled: has, run: () => iconsDialog() },
    insertModel3d: { icon: 'oModel3d', enabled: has, run: () => modelCmd() },
    insertScreenshot: { icon: 'oScreenshot', enabled: has, run: () => screenshotCmd() },
    insertArtText: { icon: 'oArtText', enabled: has, run: () => artTextDialog() },
    insertSignature: { icon: 'oSignature', enabled: has, run: () => signatureDialog() },
    insertObjectFile: { icon: 'oEmbed', enabled: has, run: () => embedCmd() },
    objectEdit: { icon: 'oEditObject', enabled: anyObject, run: () => editObject() },
    signLine: { icon: 'oSign', enabled: objectIs('signature'), run: () => signDialog() },
    openEmbedded: { icon: 'oOpenEmbed', enabled: objectIs('file'), run: () => openEmbedded() },
    modelView: { icon: 'oModelView', enabled: objectIs('model3d'), run: () => modelViewDialog() },
    // Draw
    drawSelect: { icon: 'oDrawSelect', enabled: has, checked: () => !S.ink, run: () => setInk(null) },
    drawPen: { icon: 'oPen', enabled: has, checked: () => S.ink === 'pen', run: () => setInk('pen') },
    drawPencil: { icon: 'oPencil', enabled: has, checked: () => S.ink === 'pencil', run: () => setInk('pencil') },
    drawHighlighter: { icon: 'oHighlighter', enabled: has, checked: () => S.ink === 'highlighter', run: () => setInk('highlighter') },
    drawEraser: { icon: 'oEraser', enabled: has, checked: () => S.ink === 'eraser', run: () => setInk('eraser') },
    inkColor: { icon: 'oInkColor', enabled: has, run: () => A.openToolMenu('inkColor', INK_COLORS.map((_, i) => `inkColor:${i}`)) },
    ...Object.fromEntries(INK_COLORS.map((c, i) => [`inkColor:${i}`, { icon: 'oInkSwatch', enabled: has, checked: () => (S.inkColor ?? '#000000') === c, run: () => { S.inkColor = c; if (!S.ink || S.ink === 'eraser') setInk('pen'); } }])),
    inkWidth: { icon: 'oInkWidth', enabled: has, run: () => A.openToolMenu('inkWidth', Object.keys(inkWidths).map((k) => `inkWidth:${k}`)) },
    ...Object.fromEntries(Object.keys(inkWidths).map((k) => [`inkWidth:${k}`, { icon: 'oInkWidth', enabled: has, checked: () => (S.inkWidth ?? 'medium') === k, run: () => { S.inkWidth = k; } }])),
    // Arrange
    selectionPane: { icon: 'oSelectionPane', key: 'Alt+F10', enabled: has, checked: () => Boolean(S.selPane), run: () => { S.selPane = !S.selPane; renderSelectionPane(); } },
    arrangeMenu: { icon: 'oArrange', enabled: anyObject, run: () => A.openToolMenu('arrangeMenu', ARRANGE_ITEMS) },
    'objAlign:left': { icon: 'oAlignLeft', enabled: several(), run: () => arrange('left') },
    'objAlign:center': { icon: 'oAlignCenter', enabled: several(), run: () => arrange('center') },
    'objAlign:right': { icon: 'oAlignRight', enabled: several(), run: () => arrange('right') },
    'objAlign:top': { icon: 'oAlignTop', enabled: several(), run: () => arrange('top') },
    'objAlign:middle': { icon: 'oAlignMiddle', enabled: several(), run: () => arrange('middle') },
    'objAlign:bottom': { icon: 'oAlignBottom', enabled: several(), run: () => arrange('bottom') },
    objDistributeH: { icon: 'oDistH', enabled: several(3), run: () => arrange('distributeH') },
    objDistributeV: { icon: 'oDistV', enabled: several(3), run: () => arrange('distributeV') },
    objGroup: { icon: 'oGroup', enabled: several(), run: () => groupCmd(true) },
    objUngroup: { icon: 'oUngroup', enabled: () => has() && Boolean(current()?.grp), run: () => groupCmd(false) },
    objRotateRight: { icon: 'oRotR', enabled: anyObject, run: () => patchChosen((o) => ({ rot: turn(o.rot, 90) || undefined })) },
    objRotateLeft: { icon: 'oRotL', enabled: anyObject, run: () => patchChosen((o) => ({ rot: turn(o.rot, -90) || undefined })) },
    objFlipH: { icon: 'oFlipH', enabled: anyObject, checked: () => Boolean(current()?.flipH), run: () => patchChosen((o) => ({ flipH: o.flipH ? undefined : true })) },
    objFlipV: { icon: 'oFlipV', enabled: anyObject, checked: () => Boolean(current()?.flipV), run: () => patchChosen((o) => ({ flipV: o.flipV ? undefined : true })) },
    objRotate: { icon: 'oRotate', enabled: anyObject, run: () => rotateDialog() },
    // Page Layout
    themes: { icon: 'oThemes', enabled: has, run: () => A.openToolMenu('themes', THEME_NAMES.map((k) => `theme:${k}`)) },
    ...Object.fromEntries(THEME_NAMES.map((k) => [`theme:${k}`, { icon: 'oTheme', enabled: has, checked: () => theme().name === k, run: () => setTheme(k) }])),
    themeFonts: { icon: 'oThemeFonts', enabled: has, run: () => themeFontsDialog() },
    sheetBackground: { icon: 'oBackground', enabled: has, run: () => backgroundCmd() },
    deleteBackground: { icon: 'oNoBackground', enabled: () => has() && Boolean(S.sheet?.background), run: () => setBackground(null) },
    // Review
    thesaurus: { icon: 'oThesaurus', key: 'Shift+F7', enabled: has, run: () => thesaurusDialog() },
    allowEditRanges: { icon: 'oEditRanges', enabled: has, run: () => editRangesDialog() },
    unlockEditRange: { icon: 'oUnlockRange', enabled: () => has() && Boolean(editRangeAt(S.sheet, S.active.r, S.active.c)?.password) && Boolean(S.sheet?.protect?.on), run: () => askRange(S.active.r, S.active.c) },
    // View
    hideWindow: { icon: 'oHideWindow', enabled: () => has() && !S.winHidden, run: () => { S.winHidden = true; refresh(); } },
    unhideWindow: { icon: 'oUnhideWindow', enabled: () => has() && Boolean(S.winHidden), run: () => { S.winHidden = false; refresh(); } },
    viewSideBySide: { icon: 'oSideBySide', enabled: has, checked: () => Boolean(S.view2?.sheet), run: () => sideBySideCmd() },
    switchWindow: { icon: 'oSwitchWindow', enabled: () => (S.docs ?? []).length > 0, run: () => switchWindowsDialog() },
    focusCell: { icon: 'oFocusCell', enabled: has, checked: () => Boolean(S.focusCell), run: () => { S.focusCell = !S.focusCell; A.drawOverlay(); } },
    // Quick Analysis and its totals
    quickAnalysis: { icon: 'oQuickAnalysis', key: 'Ctrl+Shift+Q', enabled: has, run: () => quickAnalysis() },
    ...Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, { ...v, enabled: has }])),
    // File
    docProperties: { icon: 'oProperties', enabled: has, run: () => propertiesDialog() },
    inspectDocument: { icon: 'oInspect', enabled: has, run: () => inspectDialog() },
    // Formulas, Data
    referenceStyle: { icon: 'oR1C1', enabled: has, checked: r1c1, run: () => setR1C1(!r1c1()) },
    editLinks: { icon: 'oEditLinks', enabled: has, run: () => editLinksDialog() },
    aiSettings: { icon: 'oAiSettings', enabled: () => true, run: () => aiDialog() },
  };
  const ARRANGE_ITEMS = ['objAlign:left', 'objAlign:center', 'objAlign:right', 'objAlign:top', 'objAlign:middle', 'objAlign:bottom', '-', 'objDistributeH', 'objDistributeV', '-', 'objGroup', 'objUngroup', '-', 'objRotateRight', 'objRotateLeft', 'objFlipH', 'objFlipV', 'objRotate', '-', 'selectionPane'];
  const menus = {
    file: ['-', 'docProperties', 'inspectDocument'],
    view: ['-', 'hideWindow', 'unhideWindow', 'viewSideBySide', 'switchWindow', 'focusCell'],
    insert: ['-', 'insertDiagram', 'insertIcon', 'insertModel3d', 'insertScreenshot', 'insertArtText', 'insertSignature', 'insertObjectFile'],
    draw: ['drawSelect', 'drawPen', 'drawPencil', 'drawHighlighter', 'drawEraser', '-', 'inkColor', 'inkWidth'],
    pageLayout: ['-', 'themes', 'themeFonts', 'sheetBackground', 'deleteBackground', '-', 'arrangeMenu', 'selectionPane'],
    format: ['-', 'arrangeMenu', 'objRotate'],
    formulas: ['-', 'referenceStyle', 'aiSettings'],
    data: ['-', 'editLinks', 'quickAnalysis'],
    review: ['-', 'thesaurus', 'allowEditRanges', 'unlockEditRange'],
  };
  const drops = { inkColor: INK_COLORS.map((_, i) => `inkColor:${i}`), inkWidth: Object.keys(inkWidths).map((k) => `inkWidth:${k}`), themes: THEME_NAMES.map((k) => `theme:${k}`), arrangeMenu: ARRANGE_ITEMS };
  const objectItems = ['objectEdit', 'signLine', 'openEmbedded', 'modelView', '-', 'arrangeMenu', 'objRotate', 'selectionPane'];

  return {
    commands, menus, drops, objectItems, objectBody, objectStyle, objectShown, objectClass, toggleMulti, clearMulti, moveWith, marksHtml, refresh, renderSelectionPane, renderInkLayer,
    askRange, shown, typed, colLabel, address, r1c1, formulaLinks, placeModel, placeFile, setBackground, addStroke, eraseAt, setTheme, totalsRow, keepLink, linkValues, breakLinks, editObject,
  };
}
