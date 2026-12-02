// Package extras — File › Export: Create Handouts in Microsoft Word (.docx, five layouts, paste or
// paste link) and Package Presentation (PowerPoint "Package for CD" / Keynote "Package"): a folder or
// .zip with the presentation (.spch, optionally .pptx), every linked file, the font files the deck
// uses (when their embedding permission allows; desktop) and a README, with a progress popup.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { openDialog, progressBox, toast, alertBox } from '../editor/dialogs.js';
import { h, check } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as P from '../io/platform.js';
import { zipStore } from '../io/zip.js';
import { buildHandoutDocx, HANDOUT_LAYOUTS } from './handoutsDocx.js';
import { slideOutline, usedFontFamilies, linkedFiles, relinkDoc, packageReadme } from './packageModel.js';
export { slideOutline, usedFontFamilies, linkedFiles, relinkDoc, packageReadme };

const getMedia = (id) => store.media.get(id);
const safe = (s) => String(s || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'presentation';
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const stop = (e) => e.stopPropagation();
const form = (...rows) => h('div', { class: 'dlg-form' }, ...rows);
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));

// ───────────── Create Handouts ─────────────

const LAYOUT_ICONS = { notesNext: 'hoNotesNext', blankNext: 'hoBlankNext', notesBelow: 'hoNotesBelow', blankBelow: 'hoBlankBelow', outline: 'hoOutline' };

/** File › Export › Create Handouts (Microsoft Word). */
export function handoutsDialog() {
  const st = { layout: 'notesNext', link: false, hidden: false };
  const cards = h('div', { class: 'xho-layouts', role: 'radiogroup', 'data-testid': 'xho-layouts' });
  for (const id of HANDOUT_LAYOUTS) {
    const b = h('button', { type: 'button', class: `xho-card${id === st.layout ? ' active' : ''}`, 'data-layout': id, html: `${icon(LAYOUT_ICONS[id])}<span>${t(`xho.${id}`)}</span>` });
    b.addEventListener('click', () => { st.layout = id; cards.querySelectorAll('.xho-card').forEach((c) => c.classList.toggle('active', c === b)); });
    cards.appendChild(b);
  }
  const radio = (value, label) => {
    const inp = h('input', { type: 'radio', name: 'xho-paste', value, 'data-testid': `xho-${value}` });
    inp.checked = (value === 'link') === st.link;
    inp.addEventListener('change', () => { if (inp.checked) st.link = value === 'link'; });
    return h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;cursor:pointer' }, inp, label);
  };
  const body = form(
    h('div', { class: 'dlg-hint', text: t('xho.intro'), style: 'margin-bottom:6px' }),
    h('div', { class: 'dlg-label', text: t('xho.pageLayout'), style: 'margin-bottom:4px' }), cards,
    frow(t('xho.addSlides'), h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, radio('paste', t('xho.paste')), radio('link', t('xho.pasteLink')))),
    frow('', check(t('dlg.includeHidden'), false, (v) => { st.hidden = v; })),
    h('div', { class: 'dlg-hint', text: t('xho.linkNote') }),
  );
  return openDialog({ id: 'handouts', title: t('cmd.exportHandouts'), icon: 'wordDoc', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.export'), primary: true, icon: 'wordDoc', id: 'xho-ok', action: () => { setTimeout(() => exportHandouts({ ...st }), 30); return { ...st }; } },
  ] });
}

/** Write the handout .docx. Returns the target (path or download name). */
export async function exportHandouts({ layout = 'notesNext', link = false, hidden = false, target = null, slides: only = null } = {}) {
  const d = store.doc;
  const slides = only || d.slides.filter((s) => hidden || !s.hidden);   // only: package exportdoc (any page range)
  if (!slides.length) { toast(t('xho.noSlides'), { kind: 'warn' }); return null; }
  const name = `${safe(d.title || baseName(store.filePath).replace(/\.\w+$/, ''))}.docx`;
  target ||= await P.pickSavePath(name, [{ name: 'Word', extensions: ['docx'] }]);
  if (!target) return null;
  const pg = progressBox(t('xho.making'));
  try {
    const items = [];
    for (let i = 0; i < slides.length; i++) {
      if (pg.signal.aborted) return null;
      const s = slides[i];
      pg.set(i / (slides.length + 1), t('dlg.rendering', { n: i + 1, total: slides.length }));
      const o = slideOutline(s);
      const image = layout === 'outline' ? null : await (await import('../io/rasterize.js')).slideToPng(s, d, getMedia, 960, 'image/png');
      items.push({ number: d.slides.indexOf(s) + 1, title: o.title, notes: s.notes || '', image, mime: 'image/png', outline: o.outline });
    }
    pg.set(slides.length / (slides.length + 1), t('xho.writing'));
    const path = store.filePath || `${safe(d.title)}.spch`;
    const bytes = buildHandoutDocx({ title: d.title || t('untitled'), author: d.author || '', layout, link: link ? { path } : null, slideSize: d.size, lang: getLang(), labels: { slide: t('xho.slide'), linked: t('xho.linkedTo') }, slides: items });
    const written = await P.writeFile(target, bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    pg.set(1, '');
    toast(t('dlg.exported', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
    return written;
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}

// ───────────── Package Presentation ─────────────

/** File › Export › Package Presentation… */
export function packageDialog() {
  const st = { name: safe(store.doc.title || baseName(store.filePath).replace(/\.\w+$/, '')), mode: P.isDesktop ? 'folder' : 'zip', pptx: true, links: true, fonts: true };
  const name = h('input', { type: 'text', value: st.name, 'data-testid': 'xpk-name', onkeydown: stop, oninput: (e) => { st.name = e.target.value; } });
  const modeRadio = (value, label, disabled = false) => {
    const inp = h('input', { type: 'radio', name: 'xpk-mode', value, 'data-testid': `xpk-${value}`, disabled: disabled || undefined });
    inp.checked = st.mode === value;
    inp.addEventListener('change', () => { if (inp.checked) st.mode = value; });
    return h('label', { class: 'dlg-check', style: `display:flex;gap:6px;align-items:center;cursor:pointer;${disabled ? 'opacity:.55' : ''}` }, inp, label);
  };
  const links = linkedFiles(store.doc), fonts = usedFontFamilies(store.doc);
  const summary = h('div', { class: 'dlg-hint', 'data-testid': 'xpk-summary', text: t('xpk.summary', { links: links.length, fonts: fonts.length }) });
  const body = form(
    h('div', { class: 'dlg-hint', text: t('xpk.intro'), style: 'margin-bottom:6px' }),
    frow(t('xpk.name'), name),
    frow(t('xpk.output'), h('div', { style: 'display:flex;flex-direction:column;gap:4px' }, modeRadio('folder', t('xpk.folder'), !P.isDesktop), modeRadio('zip', t('xpk.zip')))),
    frow(t('xpk.include'), h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
      check(t('xpk.incPptx'), st.pptx, (v) => { st.pptx = v; }),
      check(t('xpk.incLinks'), st.links, (v) => { st.links = v; }),
      check(t('xpk.incFonts'), st.fonts, (v) => { st.fonts = v; }))),
    summary,
    P.isDesktop ? null : h('div', { class: 'dlg-hint', text: t('xpk.webNote') }),
  );
  return openDialog({ id: 'package', title: t('cmd.packagePresentation'), icon: 'packageCd', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('xpk.make'), primary: true, icon: 'packageCd', id: 'xpk-ok', action: () => { setTimeout(() => packagePresentation({ ...st }), 30); return { ...st }; } },
  ] });
}

/**
 * Make the package. opts = { name, mode: 'folder'|'zip', pptx, links, fonts, target? }.
 * Returns { target, files: [names], links: [...], fonts: [...] } or null.
 */
export async function packagePresentation(opts = {}) {
  const d = store.doc;
  const name = safe(opts.name || d.title);
  let target = opts.target || null;
  if (!target) {
    if (opts.mode === 'folder' && P.isDesktop) { const dir = await P.pickFolder(); if (!dir) return null; target = P.joinPath(dir, name); }
    else { target = await P.pickSavePath(`${name}.zip`, P.FILTERS.zip); if (!target) return null; }
  }
  const folder = opts.mode === 'folder' && P.isDesktop && typeof target === 'string';
  const pg = progressBox(t('xpk.making'));
  const out = [];   // { name, data } (zip) — folder mode writes at once
  const written = [];
  const put = async (rel, data) => {
    if (folder) await P.writeFile(P.joinPath(target, rel.replace(/\//g, target.includes('\\') ? '\\' : '/')), data);
    else out.push({ name: `${name}/${rel}`, data });
    written.push(rel);
  };
  try {
    const steps = 5;
    const step = (i, msg) => { if (pg.signal.aborted) throw new Error(t('xpk.cancelled')); pg.set(i / steps, msg); };
    const { docToBundle } = await import('../io/document.js');
    // 1. linked files
    step(0, t('xpk.stepLinks'));
    const linkRows = [];
    const map = new Map();
    if (opts.links !== false) {
      const used = new Set();
      for (const l of linkedFiles(d)) {
        let fname = baseName(l.path) || 'file';
        for (let k = 2; used.has(fname.toLowerCase()); k++) fname = fname.replace(/(\.\w+)?$/, (m) => ` (${k})${m}`);
        const rel = `Links/${fname}`;
        let ok = false;
        if (P.isDesktop && !/^https?:/i.test(l.path)) {
          try {
            if (folder) await P.invoke('extras_copy_file', { from: l.path, to: P.joinPath(target, `Links${target.includes('\\') ? '\\' : '/'}${fname}`) });
            else out.push({ name: `${name}/${rel}`, data: await P.readFile(l.path) });
            written.push(rel);
            ok = true;
            used.add(fname.toLowerCase());
          } catch { ok = false; }
        }
        if (ok) map.set(l.path, folder ? P.joinPath(target, `Links${target.includes('\\') ? '\\' : '/'}${fname}`) : rel);
        linkRows.push({ ...l, ok, to: rel });
      }
    }
    // 2. the presentation (.spch), links pointing into the package
    step(1, t('xpk.stepDoc'));
    const docCopy = map.size ? relinkDoc(d, map) : d;
    const spch = await P.packBundle(docToBundle(docCopy, store.media), 'myspeech');
    await put(`${name}.spch`, spch);
    // 3. PowerPoint copy
    if (opts.pptx !== false) {
      step(2, t('xpk.stepPptx'));
      const F = await import('../io/formats.js');
      const pptx = await P.packBundle(docToBundle(await F.forExport(docCopy), store.media), 'pptx');
      await put(`${name}.pptx`, pptx);
    }
    // 4. fonts
    step(3, t('xpk.stepFonts'));
    const fontRows = [];
    if (opts.fonts !== false) {
      const fams = usedFontFamilies(d);
      if (P.isDesktop) {
        let files = [];
        try { files = await P.invoke('extras_font_files', { families: fams }); } catch { files = []; }
        for (const fam of fams) {
          const mine = files.filter((f) => f.family.toLowerCase() === fam.toLowerCase());
          if (!mine.length) { fontRows.push({ family: fam, found: false }); continue; }
          for (const f of mine) {
            let copied = false;
            if (f.embeddable) {
              try {
                if (folder) await P.invoke('extras_copy_file', { from: f.path, to: P.joinPath(target, `Fonts${target.includes('\\') ? '\\' : '/'}${f.fileName}`) });
                else out.push({ name: `${name}/Fonts/${f.fileName}`, data: await P.readFile(f.path) });
                written.push(`Fonts/${f.fileName}`);
                copied = true;
              } catch { copied = false; }
            }
            fontRows.push({ ...f, copied, found: true });
          }
        }
      } else for (const fam of fams) fontRows.push({ family: fam, found: null });
    }
    // 5. README
    step(4, t('xpk.stepReadme'));
    const readmeName = getLang() === 'ko' ? '읽어보기.txt' : 'README.txt';
    const readme = packageReadme({ name, files: [...written, readmeName], links: linkRows, fonts: fontRows, lang: getLang() });
    await put(readmeName, new TextEncoder().encode(`﻿${readme}`));
    if (!folder) await P.writeFile(target, zipStore(out), 'application/zip');
    pg.set(1, '');
    toast(t('xpk.done', { path: typeof target === 'string' ? target : target.download }), { kind: 'ok' });
    return { target, files: written, links: linkRows, fonts: fontRows };
  } catch (e) { alertBox(String(e.message || e), { kind: 'error' }); return null; } finally { pg.close(); }
}
