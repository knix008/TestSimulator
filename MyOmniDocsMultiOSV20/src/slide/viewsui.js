// The presentation's views and pages: notes pages and the masters of printed pages, sections, the list of a
// slide's objects, black-and-white views, ruler, grid and snapping, slides on the clipboard, print settings.
import { handoutGrid, PAGE_CSS, printPlan } from './pages.js';
import { lastSlides, setViewPrefs, viewPrefs } from './viewparts.js';
import { walk } from './slideeditor.js';
import { plainText } from './render.js';
import { actions, empty, section } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const TONES = [['color', 'slToneColor'], ['gray', 'slToneGray'], ['bw', 'slToneBw']];
const CM = 72 / 2.54;
const cm2 = (v) => Math.round((v / CM) * 100) / 100;

export const TYPE_ICONS = { text: 'slTextBox', shape: 'slShapes', image: 'picture', table: 'table', chart: 'chartIcon', line: 'slLine', group: 'group', media: 'slVideo', diagram: 'slDiagram', math: 'slEquation', zoom: 'slZoom', object: 'slObject', wordart: 'wordArt', ink: 'edit' };
/** What an object is called in lists: its name, else its text, else its kind. */
export const objectName = (el) => el.name || plainText(el.text).replace(/\s+/g, ' ').slice(0, 40) || t(`slide.kind.${el.type}`);

export function viewsPart(app, { ed, has, C, panelState }) {
  document.head.insertAdjacentHTML('beforeend', `<style data-slide-pages>${PAGE_CSS}</style>`);
  const normal = () => has() && !ed().masterMode;

  // ───────────────────────── sections

  const sections = (e) => [...(e.pres.sections ?? [])].sort((a, b) => a.start - b.start);
  const here = (e) => { const list = sections(e); let k = -1; list.forEach((s, i) => { if (s.start <= e.index) k = i; }); return k; };
  const hasSection = () => normal() && here(ed()) >= 0;
  const anySection = () => normal() && Boolean(ed().pres.sections?.length);
  const done = (label, fn) => { const e = ed(); e.change(label, fn); app.refresh(); app.renderPanels('left'); };
  const span = (e, k) => { const list = sections(e); return [list[k].start, list[k + 1]?.start ?? e.pres.slides.length]; };
  function dropSectionSlides() {
    const e = ed(); const k = here(e);
    const [a, b] = span(e, k);
    if (b - a >= e.pres.slides.length) { app.notify('warning', t('slide.lastSlide')); return; }
    done('section', () => {
      const list = sections(e); const name = list[k].name;
      e.pres.slides.splice(a, b - a);
      e.pres.sections = list.filter((_, i) => i !== k).map((s) => ({ ...s, start: s.start > a ? s.start - (b - a) : s.start }));
      e.closedSections.delete(name);
      e.index = Math.min(a, e.pres.slides.length - 1); e.picks = [e.index];
    });
  }
  function moveSection(dir) {
    const e = ed(); const list = sections(e); const k = here(e);
    const other = k + dir;
    if (other < 0 || other >= list.length) return;
    const lo = Math.min(k, other);
    const [a, b] = span(e, lo); const [, c] = span(e, lo + 1);
    const shown = e.pres.slides[e.index];
    done('section', () => {
      const s = e.pres.slides;
      e.pres.slides = [...s.slice(0, a), ...s.slice(b, c), ...s.slice(a, b), ...s.slice(c)];
      e.pres.sections = list.map((x, i) => (i === lo ? { ...list[lo + 1], start: a } : i === lo + 1 ? { ...list[lo], start: a + (c - b) } : x));
      e.index = e.pres.slides.indexOf(shown); e.picks = [e.index];
    });
  }
  function foldAll(closed) {
    const e = ed();
    e.closedSections = new Set(closed ? sections(e).map((s) => s.name) : []);
    if (e.view === 'sorter') e.renderView();
    app.renderPanels('left');
  }

  // ───────────────────────── the objects of a slide

  let dragged = '';
  function objectsTab(e) {
    const rows = [];
    const add = (list, depth) => [...list].reverse().forEach((el) => {
      const eye = escapeHtml(t(el.invisible ? 'slide.showObject' : 'slide.hideObject'));
      rows.push(`<div class="obj-row ${e.selection.includes(el.id) ? 'active' : ''} ${el.invisible ? 'off' : ''}" data-obj="${escapeHtml(el.id)}" ${depth ? '' : 'draggable="true"'} style="--depth:${depth}"><button type="button" class="icon-button" data-obj-eye title="${eye}" aria-label="${eye}" aria-pressed="${!el.invisible}">${icon(el.invisible ? 'slHide' : 'eye')}</button><button type="button" class="obj-name" data-obj-pick title="${escapeHtml(t('slide.objectTip'))}">${icon(TYPE_ICONS[el.type] ?? 'slShapes')}<span>${escapeHtml(objectName(el))}</span></button></div>`);
      if (el.children && el.type === 'group') add(el.children, depth + 1);
    });
    add(e.slide?.elements ?? [], 0);
    return [
      section('slObjects', t('slide.objects'), rows.length ? `<div class="obj-list" data-objects>${rows.join('')}</div>` : empty('slObjects', t('slide.noObjects'))),
      `<div class="insp-section">${actions([['objUp', 'bringForward', t('slide.bringForward')], ['objDown', 'sendBackward', t('slide.sendBackward')], ['objShowAll', 'eye', t('slide.showAllObjects')], ['objHideAll', 'slHide', t('slide.hideAllObjects')]])}</div>`,
    ].join('');
  }
  function wireObjects(host) {
    const list = host.querySelector('[data-objects]');
    if (!list || list.dataset.wired) return;
    list.dataset.wired = '1';
    const idOf = (event) => event.target.closest('[data-obj]')?.dataset.obj;
    list.addEventListener('click', (event) => {
      const e = ed(); const id = idOf(event);
      if (!id || event.target.closest('.obj-edit')) return;
      if (event.target.closest('[data-obj-eye]')) { e.change('hideObject', () => { const el = e.find(id); if (el.invisible) delete el.invisible; else el.invisible = true; }); app.renderPanels('right'); return; }
      e.select(id, { add: event.ctrlKey || event.shiftKey || event.metaKey });
    });
    list.addEventListener('dblclick', (event) => {
      const line = event.target.closest('[data-obj]');
      if (line && !event.target.closest('[data-obj-eye]')) renameObject(line);
    });
    list.addEventListener('keydown', (event) => { if (event.key === 'F2') { event.preventDefault(); renameObject(event.target.closest('[data-obj]')); } });
    list.addEventListener('dragstart', (event) => { dragged = idOf(event) ?? ''; if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragover', (event) => { if (!dragged) return; event.preventDefault(); list.querySelectorAll('.drop-before').forEach((n) => n.classList.remove('drop-before')); event.target.closest('[data-obj]')?.classList.add('drop-before'); });
    list.addEventListener('drop', (event) => { event.preventDefault(); const from = dragged; dragged = ''; placeObject(from, idOf(event)); });
    list.addEventListener('dragend', () => { dragged = ''; });
  }
  function renameObject(line) {
    const e = ed(); const name = line?.querySelector('.obj-name'); const el = e.find(line?.dataset.obj);
    if (!name || !el) return;
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'obj-edit'; input.value = objectName(el);
    name.replaceWith(input); input.focus(); input.select();
    let over = false;
    const keep = (ok) => { if (over) return; over = true; input.remove(); if (ok && input.value.trim()) e.change('name', () => { e.find(el.id).name = input.value.trim(); }); app.renderPanels('right'); };
    input.addEventListener('keydown', (k) => { k.stopPropagation(); if (k.key === 'Enter') keep(true); else if (k.key === 'Escape') keep(false); });
    input.addEventListener('blur', () => keep(true));
  }
  /** Dropped above `to` in the list (the front object stands first): it goes in front of that one. */
  function placeObject(from, to) {
    const e = ed();
    if (from && to && to !== from) {
      e.change('arrange.front', () => {
        const els = e.slide.elements; const [x] = els.splice(els.findIndex((q) => q.id === from), 1);
        const at = els.findIndex((q) => { let hit = false; walk([q], (k) => { if (k.id === to) hit = true; }); return hit; });
        els.splice(at + 1, 0, x);
      });
    }
    app.renderPanels('right');
  }

  // ───────────────────────── views

  function applyTone(e) { for (const [id] of TONES) e.el.classList.toggle(`tone-${id}`, id === viewPrefs.tone && id !== 'color'); }
  function setTone(tone) { setViewPrefs({ tone }); applyTone(ed()); app.refresh(); }
  function redraw() { ed().drawSelection(); app.refresh(); }

  async function gridOptions(arg) {
    const e = ed();
    const v = given(arg) ?? await formDialog({ title: t('slide.gridOptions'), icon: 'slGridOptions', width: 460, fields: [
      { id: 'spacing', label: t('slide.gridSpacing'), icon: 'slGrid', type: 'number', value: cm2(viewPrefs.spacing), min: 0.1, max: 10, step: 0.05, unit: 'cm' },
      { id: 'showGrid', label: t('slide.grid'), icon: 'slGrid', type: 'checkbox', value: e.showGrid },
      { id: 'showGuides', label: t('slide.guides'), icon: 'slGuides', type: 'checkbox', value: e.showGuides },
      { id: 'snapGrid', label: t('slide.snapGrid'), icon: 'slSnap', type: 'checkbox', value: viewPrefs.snapGrid },
      { id: 'snapObjects', label: t('slide.snapObjects'), icon: 'slAlignCenter', type: 'checkbox', value: viewPrefs.snapObjects },
      { id: 'smart', label: t('slide.smartGuides'), icon: 'slSmartGuides', type: 'checkbox', value: viewPrefs.smart },
    ] });
    if (!v) return;
    const { showGrid = e.showGrid, showGuides = e.showGuides, spacing, ...rest } = v;
    e.showGrid = Boolean(showGrid); e.showGuides = Boolean(showGuides);
    setViewPrefs({ ...rest, ...(spacing > 0 ? { spacing: Number(spacing) * CM } : {}) });
    redraw();
  }

  // ───────────────────────── the masters of notes pages and handouts

  async function pageMaster(kind, arg) {
    const e = ed();
    const key = kind === 'notes' ? 'notesMaster' : 'handoutMaster';
    const now = { number: true, per: 6, ...(e.pres[key] ?? {}) };
    const sw = (id, on) => `<label class="switch-wrap"><input type="checkbox" data-p="${id}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
    const textRow = (id, glyph, label, value, hint = '') => formRow(glyph, label, `<input type="text" data-p="${id}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(hint)}"/>`);
    const read = (box) => {
      const q = (k) => box.querySelector(`[data-p="${k}"]`);
      return { header: q('header').value, footer: q('footer').value, date: q('date').checked, dateText: q('dateText').value, number: q('number').checked, landscape: q('landscape').value === 'true', ...(q('per') ? { per: Number(q('per').value) } : {}), color: q('useColor').checked ? q('color').value : '' };
    };
    const turned = String(Boolean(now.landscape));
    const v = given(arg) ?? await bodyDialog({
      title: t(kind === 'notes' ? 'slide.notesMaster' : 'slide.handoutMaster'), glyph: kind === 'notes' ? 'slNotesMaster' : 'slHandoutMaster', width: 660,
      body: `<div class="page-master"><div class="page-master-view" data-view></div>${formRows([
        formRow('rotateRight', t('slide.pageDirection'), `<select data-p="landscape">${opt('false', t('slide.portrait'), turned)}${opt('true', t('slide.landscape'), turned)}</select>`),
        ...(kind === 'handout' ? [formRow('slHandouts', t('slide.perPage'), `<select data-p="per">${[1, 2, 3, 4, 6, 9].map((n) => opt(n, n, now.per)).join('')}</select>`)] : []),
        textRow('header', 'slHeaderFooter', t('slide.pageHeader'), now.header),
        textRow('footer', 'textTool', t('slide.hfFooter'), now.footer),
        formRow('calendar', t('slide.hfDate'), sw('date', now.date)),
        textRow('dateText', 'calendar', t('slide.hfFixedDate'), now.dateText, t('slide.today')),
        formRow('slNumber', t('slide.pageNumber'), sw('number', now.number)),
        formRow('fillColor', t('slide.background'), `${sw('useColor', now.background?.color)}<input type="color" data-p="color" value="${escapeHtml(now.background?.color ?? '#ffffff')}"/>`),
      ], 130)}</div>`,
      onMount: (box) => {
        const draw = () => { box.querySelector('[data-view]').innerHTML = sketch(kind, read(box), e.pres.width / e.pres.height); };
        box.addEventListener('input', draw); box.addEventListener('change', draw); draw();
      },
      read,
    });
    if (!v) return;
    const { color, ...rest } = v;
    e.change(key, () => { e.pres[key] = { ...now, ...rest, background: color === undefined ? now.background : color ? { type: 'solid', color } : undefined }; }, { render: e.view === 'notes' });
  }
  /** A small drawing of the page: where the slides, the notes and the lines go. */
  function sketch(kind, m, ratio) {
    const w = m.landscape ? 210 : 148; const h = m.landscape ? 148 : 210;
    const box = (x, y, bw, bh, label = '') => `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" class="pm-slide"/><text x="${x + bw / 2}" y="${y + bh / 2 + 3}" text-anchor="middle">${label}</text>`;
    let inner;
    if (kind === 'notes') {
      const sw = Math.min(w * 0.76, h * 0.4 * ratio); const sh = sw / ratio;
      inner = box((w - sw) / 2, 16, sw, sh) + Array.from({ length: Math.floor((h - sh - 46) / 9) }, (_, i) => `<path class="pm-text" d="M${w * 0.12} ${sh + 28 + i * 9}H${w * (i % 4 === 3 ? 0.6 : 0.88)}"/>`).join('');
    } else {
      const [c, r] = handoutGrid(m.per, m.landscape); const lines = m.per === 3 && !m.landscape;
      const cw = (w - 20 - 8 * ((lines ? 2 : c) - 1)) / (lines ? 2 : c); const ch = (h - 40 - 8 * (r - 1)) / r;
      const sw = Math.min(cw, ch * ratio); const sh = sw / ratio;
      inner = Array.from({ length: m.per }, (_, i) => {
        const x = 10 + (lines ? 0 : i % c) * (cw + 8) + (cw - sw) / 2; const y = 20 + (lines ? i : Math.floor(i / c)) * (ch + 8) + (ch - sh) / 2;
        return box(x, y, sw, sh, i + 1) + (lines ? [0.2, 0.45, 0.7, 0.95].map((k) => `<path class="pm-text" d="M${18 + cw} ${y + sh * k}H${w - 10}"/>`).join('') : '');
      }).join('');
    }
    const say = (x, y, value, end = false) => (value ? `<text class="pm-line" x="${x}" y="${y}" ${end ? 'text-anchor="end"' : ''}>${escapeHtml(String(value).slice(0, 18))}</text>` : '');
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" class="pm-page" ${m.color ? `style="fill:${m.color}"` : ''}/>${inner}${say(8, 11, m.header)}${say(w - 8, 11, m.date ? m.dateText || t('slide.today') : '', true)}${say(8, h - 5, m.footer)}${say(w - 8, h - 5, m.number ? '#' : '', true)}</svg>`;
  }

  // ───────────────────────── printing

  const name = () => (app.activeName?.() || '').replace(/\.[^.]+$/, '');
  const plan = (e, opts) => { if (e.editing) e.finishEditing(); return printPlan(e.pres, opts, e.pres.meta?.title || name()); };
  async function printOptions(arg) {
    const e = ed();
    const v = given(arg) ?? await formDialog({ title: t('slide.printOptions'), icon: 'slPrintOptions', width: 540, labelWidth: 170, fields: [
      { id: 'what', label: t('slide.printWhat'), icon: 'print', type: 'select', value: e.printWhat?.what ?? 'slides', options: ['slides', 'notes', 'handouts', 'outline'].map((k) => [k, t(`slide.print.${k}`)]) },
      { id: 'range', label: t('slide.printRange'), icon: 'pagesPanel', value: '', placeholder: t('slide.printRangeHint') },
      { id: 'per', label: t('slide.perPage'), icon: 'slHandouts', type: 'select', value: String(e.pres.handoutMaster?.per || 6), options: ['1', '2', '3', '4', '6', '9'].map((n) => [n, n]) },
      { id: 'order', label: t('slide.printOrder'), icon: 'sort', type: 'select', value: 'across', options: [['across', t('slide.printAcross')], ['down', t('slide.printDown')]] },
      { id: 'lines', label: t('slide.noteLines'), icon: 'slNotes', type: 'checkbox', value: true },
      { id: 'tone', label: t('slide.printTone'), icon: 'slToneGray', type: 'select', value: viewPrefs.tone, options: TONES.map(([k]) => [k, t(`slide.tone.${k}`)]) },
      { id: 'frame', label: t('slide.printFrame'), icon: 'slNormalView', type: 'checkbox', value: false },
      { id: 'hidden', label: t('slide.printHidden'), icon: 'slHide', type: 'checkbox', value: false },
    ] });
    if (!v) return null;
    const opts = { ...v, frame: v.what === 'handouts' ? true : Boolean(v.frame) };
    if (arg?.keep) return plan(e, opts);
    e.printWhat = opts;
    return app.print?.(opts);
  }

  async function deleteSection(arg) {
    const e = ed(); const [a, b] = span(e, here(e));
    const yes = given(arg) || await confirmDialog({ title: t('slide.deleteSectionSlides'), message: t('slide.deleteSectionAsk', { n: b - a }), yes: t('action.delete'), icon: 'slSectionDelete' }) === 'yes';
    if (yes) dropSectionSlides();
  }

  const commands = {
    'sl.notesView': C('slide.notesView', 'slNotesView', () => { const e = ed(); e.setMasterMode(false); e.setView(e.view === 'notes' ? 'normal' : 'notes'); }, { checked: () => has() && ed().view === 'notes' }),
    'sl.notesMaster': C('slide.notesMaster', 'slNotesMaster', (arg) => pageMaster('notes', arg)),
    'sl.handoutMaster': C('slide.handoutMaster', 'slHandoutMaster', (arg) => pageMaster('handout', arg)),
    'sl.printOptions': C('slide.printOptions', 'slPrintOptions', (arg) => printOptions(arg), { enabled: normal }),
    'sl.copySlides': C('slide.copySlides', 'slCopySlides', () => { ed().copySlides(); }, { enabled: normal }),
    'sl.pasteSlides': C('slide.pasteSlides', 'slPasteSlides', () => { const own = lastSlides(); return own ? ed().pasteSlides(own) : app.run('paste'); }, { enabled: normal }),
    'sl.pickAllSlides': C('slide.pickAllSlides', 'slPickAll', () => { const e = ed(); e.picks = e.pres.slides.map((_, i) => i); if (e.view === 'sorter') e.renderView(); app.renderPanels('left'); }, { enabled: normal }),
    'sl.dropSections': C('slide.dropSections', 'slSectionClear', () => done('section', () => { ed().pres.sections = []; ed().closedSections.clear(); }), { enabled: anySection }),
    'sl.deleteSectionSlides': C('slide.deleteSectionSlides', 'slSectionDelete', (arg) => deleteSection(arg), { enabled: hasSection }),
    'sl.sectionUp': C('slide.sectionUp', 'slSectionUp', () => moveSection(-1), { enabled: () => hasSection() && here(ed()) > 0 }),
    'sl.sectionDown': C('slide.sectionDown', 'slSectionDown', () => moveSection(1), { enabled: () => hasSection() && here(ed()) < ed().pres.sections.length - 1 }),
    'sl.foldSections': C('slide.foldSections', 'slSectionFold', () => foldAll(true), { enabled: anySection }),
    'sl.unfoldSections': C('slide.unfoldSections', 'slSectionUnfold', () => foldAll(false), { enabled: anySection }),
    'sl.objects': C('slide.objects', 'slObjects', () => { panelState.right = 'objects'; app.showPanel('right'); app.renderPanels('right'); }, { key: 'Alt+F10' }),
    'sl.ruler': C('slide.ruler', 'slRuler', () => { setViewPrefs({ ruler: !viewPrefs.ruler }); redraw(); }, { checked: () => has() && viewPrefs.ruler }),
    'sl.smartGuides': C('slide.smartGuides', 'slSmartGuides', () => { setViewPrefs({ smart: !viewPrefs.smart }); app.refresh(); }, { checked: () => has() && viewPrefs.smart }),
    'sl.gridOptions': C('slide.gridOptions', 'slGridOptions', (arg) => gridOptions(arg)),
    'sl.toneColor': C('slide.tone.color', 'slToneColor', () => setTone('color'), { checked: () => has() && viewPrefs.tone === 'color' }),
    'sl.toneGray': C('slide.tone.gray', 'slToneGray', () => setTone('gray'), { checked: () => has() && viewPrefs.tone === 'gray' }),
    'sl.toneBw': C('slide.tone.bw', 'slToneBw', () => setTone('bw'), { checked: () => has() && viewPrefs.tone === 'bw' }),
  };

  function onAct(kind, arg, e) {
    const all = (off) => { e.change('hideObject', () => walk(e.slide.elements, (el) => { if (off) el.invisible = true; else delete el.invisible; })); app.renderPanels('right'); };
    switch (kind) {
      case 'objUp': e.arrange('forward'); app.renderPanels('right'); return true;
      case 'objDown': e.arrange('backward'); app.renderPanels('right'); return true;
      case 'objShowAll': all(false); return true;
      case 'objHideAll': all(true); return true;
      case 'fold': e.foldSection(arg); app.renderPanels('left'); return true;
      default: return false;
    }
  }

  return { commands, objectsTab, wireObjects, placeObject, onAct, plan, applyTone };
}
