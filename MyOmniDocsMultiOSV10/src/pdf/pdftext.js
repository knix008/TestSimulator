// The page's own text, tables and pictures: paragraphs set anew as one types (with their letters'
// looks), new text, addresses made into links, tables copied as tables, pictures and parts of a page
// copied or saved.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';

const hexOf = (css) => { const m = /rgba?\((\d+), (\d+), (\d+)/.exec(css); return m ? `#${[1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('')}` : '#000000'; };
const light = (hex) => { const n = parseInt(hex.slice(1), 16); return (((n >> 16) & 255) * 3 + ((n >> 8) & 255) * 6 + (n & 255)) / 10 > 200; };

// Whether what stands below goes along when a paragraph gets taller or shorter; kept for the next time.
const FLOW = 'omnidocs-pdf-flow';
const flowing = () => { try { return localStorage.getItem(FLOW) === '1'; } catch { return false; } };

export function textPart(app, { ed, C, has, docName }) {
  let open = null; // the text box being typed in

  /** What stands in the box as runs: text with font, size and look. */
  function runsOf(box, scale, fonts) {
    const runs = [];
    const add = (text, at) => {
      const c = getComputedStyle(at);
      let under = false;
      for (let n = at; n && n !== box.parentNode; n = n.parentElement) if (/underline/.test(getComputedStyle(n).textDecorationLine)) under = true;
      const family = c.fontFamily.split(',')[0].replace(/^["']|["']$/g, '');
      const look = { font: fonts.get(family) ?? family, size: Math.round((parseFloat(c.fontSize) / scale) * 2) / 2, bold: Number(c.fontWeight) >= 600, italic: c.fontStyle !== 'normal', underline: under, color: hexOf(c.color), spacing: Math.round(((parseFloat(c.letterSpacing) || 0) / scale) * 100) / 100 };
      const last = runs[runs.length - 1];
      if (last && ['font', 'size', 'bold', 'italic', 'underline', 'color', 'spacing'].every((k) => last[k] === look[k])) last.text += text; else runs.push({ text, ...look });
    };
    const walk = (node) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) add(n.data.replace(/\u00a0/g, ' ').replace(/\u200b/g, ''), n.parentElement);
        else if (n.nodeName === 'BR') add('\n', n.parentElement);
        else if (n.nodeType === 1) { if (/^(DIV|P)$/.test(n.nodeName) && runs.length && !runs[runs.length - 1].text.endsWith('\n')) add('\n', n); walk(n); }
      }
    };
    walk(box);
    while (runs.length && /\n$/.test(runs[runs.length - 1].text)) { runs[runs.length - 1].text = runs[runs.length - 1].text.slice(0, -1); if (!runs[runs.length - 1].text) runs.pop(); }
    return runs;
  }

  /** A box to type in over the page: an existing paragraph, or new text at `rect`. */
  function edit(e, page, para, fresh) {
    open?.finish(true);
    const layer = e.pagesEl.children[page]?.querySelector('.pdf-form');
    if (!layer) return;
    const s = e.scale;
    const fonts = new Map();
    const css = (r) => { const family = (r.font || 'sans-serif').replace(/["'\\;{}<>]/g, ''); fonts.set(family, r.font ?? ''); return `font-family:${family === 'sans-serif' ? family : `'${family}', sans-serif`};font-size:${r.size * s}px;${r.bold ? 'font-weight:700;' : ''}${r.italic ? 'font-style:italic;' : ''}${r.underline ? 'text-decoration:underline;' : ''}letter-spacing:${(Number(r.spacing) || 0) * s}px;color:${/^#[0-9a-f]{6}$/i.test(r.color ?? '') ? r.color : '#000000'}`; };
    const base = para.runs[0] ?? { font: '', size: 12, color: '#000000' };
    const wrap = document.createElement('div');
    wrap.className = 'pdf-text-box';
    wrap.style.cssText = `left:${para.rect[0] * s - 3}px;top:${para.rect[1] * s - 3}px;`;
    const sizes = [6, 7, 8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
    const tool = (act, glyph, label) => `<button type="button" class="icon-button" data-text="${act}" title="${escapeHtml(t(label))}" aria-label="${escapeHtml(t(label))}">${icon(glyph)}</button>`;
    wrap.innerHTML = `<div class="pdf-text-bar"><select data-text-font title="${escapeHtml(t('pdf.text.font'))}" aria-label="${escapeHtml(t('pdf.text.font'))}"></select><input type="number" data-text-size min="1" max="400" step="0.5" list="pdf-text-sizes" title="${escapeHtml(t('sheet.fmt.size'))}" aria-label="${escapeHtml(t('sheet.fmt.size'))}"/><datalist id="pdf-text-sizes">${sizes.map((n) => `<option value="${n}"></option>`).join('')}</datalist><input type="color" data-text-color title="${escapeHtml(t('slide.color'))}" aria-label="${escapeHtml(t('slide.color'))}"/>${tool('bold', 'bold', 'cmd.bold')}${tool('italic', 'italic', 'cmd.italic')}${tool('underline', 'underline', 'cmd.underline')}<span class="tool-sep" aria-hidden="true"></span>${[['left', 'alignLeft'], ['center', 'alignCenter'], ['right', 'alignRight'], ['justify', 'alignJustify']].map(([k, g]) => tool(`align-${k}`, g, `cmd.${g}`)).join('')}<select data-text-lead title="${escapeHtml(t('cmd.lineSpacing'))}" aria-label="${escapeHtml(t('cmd.lineSpacing'))}"><option value="">↕ –</option>${[1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3].map((n) => `<option value="${n}">↕ ${n}</option>`).join('')}</select><label class="pdf-text-gap" title="${escapeHtml(t('slide.letterSpacing'))}">${icon('pdfLetterGap')}<input type="number" data-text-gap min="-20" max="100" step="0.1" aria-label="${escapeHtml(t('slide.letterSpacing'))}"/></label>${fresh || para.cell ? '' : tool('flow', 'pdfFlowBelow', 'pdf.text.flow')}<span class="tool-sep" aria-hidden="true"></span>${tool('ok', 'check', 'action.ok')}${tool('cancel', 'close', 'action.cancel')}</div><div class="pdf-text-body" contenteditable="true" spellcheck="false" role="textbox" aria-multiline="true" aria-label="${escapeHtml(t('pdf.tool.editText'))}"></div>`;
    const body = wrap.querySelector('.pdf-text-body');
    const bar = wrap.querySelector('.pdf-text-bar');
    let align = para.align || 'left';
    let chosen = !fresh; // how a new text stands: by its own letters until it is said
    const leftward = (text) => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(text);
    let lead = 0; // chosen line spacing (times the largest letters), 0: as it was
    let flow = !fresh && !para.cell && flowing();
    const largest = () => Math.max(0, ...runsOf(body, s, fonts).map((r) => r.size)) || base.size;
    const width = Math.max(para.rect[2], base.size * 2);
    // One line (a heading) grows with what is typed, up to the margin of the page; more lines keep their width.
    const room = e.doc.pages[page].width - para.rect[0] - Math.min(para.rect[0], 72);
    const grows = !fresh && (para.lines ?? []).length === 1 && align === 'left' && room > width;
    const first = body.style;
    first.cssText = `${css(base)};min-width:${base.size * 2 * s}px;${grows ? `width:max-content;max-width:${room * s}px` : `width:${width * s}px`};min-height:${Math.max(para.rect[3], base.size * 1.2) * s}px;line-height:${(para.pitch || base.size * 1.3) * s}px;text-align:${align};text-indent:${(para.indent || 0) * s}px;background:${para.runs.length && para.runs.every((r) => light(r.color ?? '#000000')) ? '#3a3f47' : '#ffffff'}`;
    body.innerHTML = para.runs.map((r) => `<span style="${escapeHtml(css(r))}">${escapeHtml(r.text).replace(/\n/g, '<br>')}</span>`).join('');
    layer.append(wrap);
    const before = JSON.stringify(runsOf(body, s, fonts));
    const fontBox = wrap.querySelector('[data-text-font]');
    const names = [...new Set([...para.runs.map((r) => r.font).filter(Boolean), ...(app.fonts?.() ?? [])])];
    fontBox.innerHTML = `<option value="">${escapeHtml(t('pdf.text.anyFont'))}</option>${names.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}`;
    const state = () => {
      const sel = getSelection();
      const at = sel.rangeCount && body.contains(sel.anchorNode) ? (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode) : body;
      const c = getComputedStyle(at);
      const family = c.fontFamily.split(',')[0].replace(/^["']|["']$/g, '');
      fontBox.value = names.includes(fonts.get(family) ?? family) ? fonts.get(family) ?? family : '';
      if (document.activeElement !== wrap.querySelector('[data-text-size]')) wrap.querySelector('[data-text-size]').value = String(Math.round((parseFloat(c.fontSize) / s) * 2) / 2);
      wrap.querySelector('[data-text-color]').value = hexOf(c.color);
      for (const [k, on] of [['bold', Number(c.fontWeight) >= 600], ['italic', c.fontStyle !== 'normal'], ['underline', /underline/.test(c.textDecorationLine)], [`align-${align}`, true]]) wrap.querySelector(`[data-text="${k}"]`)?.classList.toggle('active', on);
      const gap = wrap.querySelector('[data-text-gap]');
      if (document.activeElement !== gap) gap.value = String(Math.round(((parseFloat(c.letterSpacing) || 0) / s) * 100) / 100);
      const below = wrap.querySelector('[data-text="flow"]');
      below?.classList.toggle('active', flow); below?.setAttribute('aria-pressed', String(flow));
      for (const k of ['left', 'center', 'right', 'justify']) wrap.querySelector(`[data-text="align-${k}"]`).classList.toggle('active', align === k);
    };
    let kept = null; // the selection, while the size or colour field has the focus
    const keep = () => { const sel = getSelection(); if (sel.rangeCount && body.contains(sel.anchorNode)) kept = sel.getRangeAt(0).cloneRange(); };
    const back = () => {
      body.focus({ preventScroll: true });
      const sel = getSelection();
      if (kept) { sel.removeAllRanges(); sel.addRange(kept); }
      if (sel.isCollapsed) { const r = document.createRange(); r.selectNodeContents(body); sel.removeAllRanges(); sel.addRange(r); }
      document.execCommand('styleWithCSS', false, true);
    };
    const style = (cmd, value) => { back(); document.execCommand(cmd, false, value); keep(); state(); };
    const resize = (size) => {
      if (!(size > 0)) return;
      back();
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
      for (const f of body.querySelectorAll('font[size="7"]')) { f.removeAttribute('size'); f.style.fontSize = `${size * s}px`; for (const inner of f.querySelectorAll('[style*="font-size"]')) inner.style.fontSize = ''; }
      if (body.textContent.trim() === getSelection().toString().trim()) body.style.lineHeight = `${size * (lead || 1.3) * s}px`;
      keep(); state();
    };
    /** Space between the letters of the selection, in points. */
    const spread = (gap) => {
      if (!Number.isFinite(gap)) return;
      back();
      const range = getSelection().getRangeAt(0);
      const span = document.createElement('span');
      span.style.letterSpacing = `${Math.min(100, Math.max(-20, gap)) * s}px`;
      // The spans the text had stay inside, so that a part keeps its other looks.
      const from = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : null;
      const looks = from && from !== body && range.startContainer === range.endContainer ? from.style.cssText : '';
      span.append(range.extractContents());
      for (const inner of span.querySelectorAll('[style*="letter-spacing"]')) inner.style.letterSpacing = '';
      if (looks) { const g = span.style.letterSpacing; span.style.cssText = looks; span.style.letterSpacing = g; }
      range.insertNode(span);
      range.selectNodeContents(span);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      keep(); state();
    };
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true; open = null;
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('selectionchange', changed);
      const runs = runsOf(body, s, fonts);
      const now = JSON.stringify(runs);
      const w = (body.offsetWidth - 2) / s;
      const grown = grows && body.style.width === 'max-content';
      const wider = !grown && Math.abs(w - width) > 2;
      wrap.remove();
      e.focus();
      if (!save || (now === before && align === (para.align || 'left') && !wider && !lead)) return;
      if (fresh && !runs.some((r) => r.text.trim())) return;
      const big = Math.max(0, ...runs.map((r) => r.size));
      const same = Math.abs(big - Math.max(0, ...para.runs.map((r) => r.size))) < 0.3;
      const last = (para.baseline ?? 0) + (para.pitch ?? 0) * ((para.lines ?? []).length - 1);
      // One line at the right grows to the left.
      const leftEnd = !fresh && para.dir === 'rtl' && align === 'right' && (para.lines ?? []).length === 1 && !para.cell;
      const written = await e.edit(fresh ? 'addText' : 'editText', [{ op: 'setText', page, rect: [leftEnd ? Math.max(0, para.rect[0] + para.rect[2] - room) : para.rect[0], para.rect[1], leftEnd ? Math.min(room, para.rect[0] + para.rect[2]) : grown ? Math.min(Math.max(w * 1.05 + 4, width), room) : Math.max(w, 10)], runs, align, indent: align === 'center' ? 0 : para.indent ?? 0, ...(same && para.baseline ? { baseline: para.baseline } : {}), ...(lead ? { pitch: lead * big } : same && para.pitch && !fresh ? { pitch: para.pitch } : {}), ...(fresh ? {} : { erase: para.lines }), ...(flow && para.baseline ? { flow: { last, col: para.col } } : {}) }]);
      const over = written && e.doc.notes?.find((x) => x.op === 'flow')?.over;
      if (over > 1) app.notify('warning', t('pdf.text.flow.over', { n: Math.ceil(over) }));
    };
    const outside = (event) => { if (!wrap.contains(event.target) && !event.target.closest?.('.popup-menu, .dialog-overlay')) finish(true); };
    const changed = () => { if (document.activeElement === body) { keep(); state(); } };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('selectionchange', changed);
    bar.addEventListener('pointerdown', (event) => { event.stopPropagation(); if (event.target.closest('button')) event.preventDefault(); });
    body.addEventListener('pointerdown', (event) => event.stopPropagation());
    bar.addEventListener('click', (event) => {
      const act = event.target.closest('[data-text]')?.dataset.text;
      if (!act) return;
      if (act === 'ok' || act === 'cancel') { finish(act === 'ok'); return; }
      if (act === 'flow') { flow = !flow; try { localStorage.setItem(FLOW, flow ? '1' : '0'); } catch { /* for this time only */ } state(); return; }
      if (act.startsWith('align-')) { align = act.slice(6); chosen = true; body.style.textAlign = align; if (align === 'center') body.style.textIndent = '0'; state(); return; }
      style(act);
    });
    fontBox.addEventListener('change', () => { if (fontBox.value) { fonts.set(fontBox.value, fontBox.value); style('fontName', `"${fontBox.value.replace(/["\\]/g, '')}"`); } });
    wrap.querySelector('[data-text-size]').addEventListener('change', (event) => resize(Number(event.target.value)));
    wrap.querySelector('[data-text-gap]').addEventListener('change', (event) => { if (event.target.value !== '') spread(Number(event.target.value)); });
    wrap.querySelector('[data-text-lead]').addEventListener('change', (event) => { lead = Number(event.target.value); body.style.lineHeight = `${(lead ? lead * largest() : para.pitch || base.size * 1.3) * s}px`; back(); });
    wrap.querySelector('[data-text-color]').addEventListener('change', (event) => style('foreColor', event.target.value));
    wrap.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); finish(false); return; }
      if (event.key === 'Enter' && event.target === body && !event.isComposing) { event.preventDefault(); if (event.ctrlKey) finish(true); else document.execCommand('insertLineBreak'); }
      const look = { b: 'bold', i: 'italic', u: 'underline' }[event.key.toLowerCase()];
      if (look && (event.ctrlKey || event.metaKey)) { event.preventDefault(); style(look); }
    });
    body.addEventListener('input', () => {
      if (chosen || align === (leftward(body.textContent) ? 'right' : 'left')) return;
      align = align === 'left' ? 'right' : 'left'; body.style.textAlign = align; state();
    });
    body.addEventListener('paste', (event) => { event.preventDefault(); event.stopPropagation(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); });
    body.addEventListener('copy', (event) => event.stopPropagation());
    open = { finish, wrap, body, page };
    body.focus({ preventScroll: true });
    const sel = getSelection(); const r = document.createRange();
    r.selectNodeContents(body); if (!fresh) r.collapse(false);
    sel.removeAllRanges(); sel.addRange(r);
    keep(); state();
    // The bar goes under the text when there is no room above it.
    if (wrap.getBoundingClientRect().top - bar.offsetHeight < e.scroll.getBoundingClientRect().top) wrap.classList.add('below');
    // It stays inside the view, in two rows when the view is narrow; its boxes get their buttons a little later.
    const fit = () => {
      const view = e.scroll.getBoundingClientRect();
      bar.style.maxWidth = `${e.scroll.clientWidth - 16}px`;
      const over = wrap.getBoundingClientRect().left + bar.offsetWidth - view.left - e.scroll.clientWidth + 8;
      bar.style.marginLeft = `${-Math.max(0, over)}px`;
    };
    fit();
    new ResizeObserver(fit).observe(bar);
  }

  async function editParagraph(e, at, k) {
    const list = await app.core('pdf.paragraphs', { id: e.doc.id, page: at.page }).catch(() => []);
    const dist = (r) => Math.max(r[0] - at.x, at.x - r[0] - r[2], 0) + Math.max(r[1] - at.y, at.y - r[1] - r[3], 0);
    const near = list.map((p) => [Math.min(...p.lines.map(dist)), p]).sort((a, b) => a[0] - b[0])[0];
    // Text no paragraph was made of (turned letters): the one run as it is.
    if (!near || near[0] > 3) { e.startTextEdit(at.page, k); return; }
    edit(e, at.page, near[1], false);
  }
  function newText(e, page, rect) {
    e.ctx.setTool(e, 'select');
    edit(e, page, { rect, align: 'left', indent: 0, pitch: 0, runs: [{ text: '\u200b', font: '', size: 12, color: '#000000' }] }, true);
  }

  async function autoLinks() {
    const e = ed();
    await e.loadAllAnnots();
    const count = () => e.allAnnots().filter((a) => a.type === 'link').length;
    const before = count();
    if (!(await e.edit('autoLinks', [{ op: 'autoLinks' }]))) return;
    e.annotsLoaded = -1;
    await e.loadAllAnnots();
    const n = count() - before;
    app.notify(n ? 'success' : 'info', t(n ? 'pdf.autoLinks.done' : 'pdf.autoLinks.none', { n }));
  }

  // ── tables and pictures

  const tableText = (tb) => {
    const grid = Array.from({ length: tb.rows }, () => Array(tb.widths.length).fill(''));
    for (const c of tb.cells) if (grid[c.r]) grid[c.r][c.c] = [...c.paras.map((p) => p.runs.map((r) => r.text).join('')), ...(c.tables ?? []).map(tableText)].join(' ').trim();
    return grid.map((r) => r.map((x) => x.replace(/[\t\n]+/g, ' ')).join('\t')).join('\n');
  };
  const tableHtml = (tb) => {
    const rows = Array.from({ length: tb.rows }, () => []);
    for (const c of tb.cells) {
      const parts = c.paras.map((p) => p.runs.map((r) => { let x = escapeHtml(r.text).replace(/\n/g, '<br>'); if (r.bold) x = `<b>${x}</b>`; if (r.italic) x = `<i>${x}</i>`; return r.color && r.color !== '#000000' ? `<span style="color:${escapeHtml(r.color)}">${x}</span>` : x; }).join(''));
      // Tables inside the cell stand where they stand on the page.
      for (const q of [...(c.tables ?? [])].reverse()) parts.splice(q.above ?? parts.length, 0, tableHtml(q));
      const inner = parts.map((x, i) => (i && !x.startsWith('<table') && !parts[i - 1].startsWith('<table') ? `<br>${x}` : x)).join('');
      rows[c.r]?.push(`<td${c.w > 1 ? ` colspan="${c.w}"` : ''}${c.h > 1 ? ` rowspan="${c.h}"` : ''} style="border:1px solid #808080;padding:2px 4px;${c.fill ? `background:${escapeHtml(c.fill)};` : ''}text-align:${escapeHtml(c.paras[0]?.align ?? 'left')}">${inner}</td>`);
    }
    return `<table style="border-collapse:collapse">${rows.map((r) => `<tr>${r.join('')}</tr>`).join('')}</table>`;
  };
  /** The tables of a page, or the one at a point. */
  async function tablesOf(e, page, at = null) {
    const [p] = await app.core('pdf.pieces', { id: e.doc.id, pages: [page], pictures: false, nested: true });
    const list = (p?.blocks ?? []).filter((b) => b.type === 'table');
    return at ? list.filter((b) => at.x >= b.rect[0] - 2 && at.x <= b.rect[0] + b.rect[2] + 2 && at.y >= b.rect[1] - 2 && at.y <= b.rect[1] + b.rect[3] + 2) : list;
  }
  async function putTable(tb) { await app.writeClipboard(tableText(tb), tableHtml(tb)); app.notify('success', t('pdf.copyTable.done', { rows: tb.rows, cols: tb.widths.length })); }
  async function copyTable() {
    const e = ed();
    const at = e.lastPoint?.page === e.page ? e.lastPoint : null;
    let list = at ? await tablesOf(e, e.page, at) : [];
    if (!list.length) list = await tablesOf(e, e.page);
    if (!list.length) { app.notify('info', t('pdf.copyTable.none')); return; }
    if (list.length === 1) { await putTable(list[0]); return; }
    showMenu(list.map((tb, i) => ({ label: t('pdf.copyTable.n', { n: i + 1, text: tableText(tb).replace(/\s+/g, ' ').slice(0, 40) }), icon: 'pdfCopyTable', run: () => putTable(tb) })), app.anchor('pdf.copyTable'));
  }

  const imageFile = async (e) => { const im = e.selectedImage; return im ? app.core('pdf.picture', { id: e.doc.id, page: im.page, name: im.name }) : null; };
  const onImage = { enabled: () => has() && Boolean(ed().selectedImage) };
  const MIME = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', jp2: 'image/jp2' };
  async function savePicture() {
    const e = ed();
    const f = await imageFile(e);
    const ext = f.kind === 'jpeg' ? 'jpg' : f.kind;
    await app.saveBytesAs(`${docName()}-${e.selectedImage.page + 1}-${e.selectedImage.name.replace(/\W+/g, '')}.${ext}`, f.data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
  }
  async function copyPicture() {
    const f = await imageFile(ed());
    await app.copyImage(`data:${MIME[f.kind] ?? 'image/png'};base64,${f.data}`);
    app.notify('success', t('pdf.copyPicture.done'));
  }
  /** Every picture in the file, each saved as it is kept there. */
  async function allPictures() {
    const e = ed();
    const list = await app.core('pdf.pictures', { id: e.doc.id });
    if (!list.length) { app.notify('info', t('pdf.allPictures.none')); return; }
    const files = [];
    for (const [i, im] of list.entries()) {
      const f = await app.core('pdf.picture', { id: e.doc.id, page: im.page, name: im.name }).catch(() => null);
      if (f) files.push({ name: `${docName()}-${String(i + 1).padStart(String(list.length).length, '0')}.${f.kind === 'jpeg' ? 'jpg' : f.kind}`, data: f.data });
    }
    if (await app.pdfToFolder(files)) app.notify('success', t('pdf.allPictures.done', { n: files.length }));
  }
  /** Part of a page as a picture on the clipboard. */
  async function copyArea(e, page, rect) {
    const scale = Math.min(4, Math.sqrt(16e6 / (e.doc.pages[page].width * e.doc.pages[page].height)));
    const img = new Image();
    img.src = `data:image/png;base64,${await e.pagePng(page, scale)}`;
    await img.decode();
    const k = img.naturalWidth / e.doc.pages[page].width;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(rect[2] * k)); c.height = Math.max(1, Math.round(rect[3] * k));
    c.getContext('2d').drawImage(img, -rect[0] * k, -rect[1] * k);
    await app.copyImage(c.toDataURL('image/png'));
    app.notify('success', t('pdf.copyArea.done', { w: c.width, h: c.height }));
  }

  return {
    commands: {
      'pdf.autoLinks': C('pdf.autoLinks', 'pdfAutoLinks', autoLinks),
      'pdf.copyTable': C('pdf.copyTable', 'pdfCopyTable', copyTable),
      'pdf.savePicture': C('pdf.savePicture', 'pdfSavePicture', savePicture, onImage),
      'pdf.copyPicture': C('pdf.copyPicture', 'pdfCopyPicture', copyPicture, onImage),
      'pdf.allPictures': C('pdf.allPictures', 'pdfAllPictures', allPictures),
    },
    hooks: { editParagraph, newText, copyArea },
    tablesOf, putTable,
    closeText: (save = true) => open?.finish(save),
    get editing() { return open; },
  };
}
