// Package textmore — Sections: Rename, Remove Section, Remove Section & Slides, Remove All Sections,
// Move Section Up / Down (with its slides), Collapse All / Expand All, Section Colour, dragging a
// section header (real pointer) in the slide list, and section colours / headers in the slide sorter.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { confirmBox, toast } from '../editor/dialogs.js';
import { makeSlide } from '../core/model.js';
import * as S from './tmModel.js';

const sp = () => import('../editor/slidesPanel.js');
const rerender = () => sp().then((m) => { m.renderSlidesList(); if (!document.getElementById('sorter-view')?.hidden) m.renderSorter(); });

/** The section of the current slide (else the first one). */
export function currentSection() {
  const d = store.doc;
  if (!d?.sections?.length) return null;
  const idx = d.slides.findIndex((s) => s.id === store.slideId);
  let best = null;
  for (const sec of S.orderedSections(d)) if (d.slides.findIndex((s) => s.id === sec.start) <= idx) best = sec;
  return best || S.orderedSections(d)[0];
}

export function removeSection(sec = currentSection()) {
  if (!sec) return;
  store.change(t('cmd.removeSection'), (d) => { d.sections = d.sections.filter((x) => x.id !== sec.id); });
}
export async function removeSectionAndSlides(sec = currentSection(), { ask = true } = {}) {
  if (!sec) return;
  const r = S.sectionRange(store.doc, sec.id);
  const n = r ? r[1] - r[0] : 0;
  if (ask && n) {
    const ok = await confirmBox(t('sec.removeAsk', { name: sec.name, n }), { title: t('cmd.removeSectionSlides'), kind: 'warn', buttons: [{ label: t('btn.cancel'), value: false }, { label: t('btn.delete'), danger: true, value: true, icon: 'trash' }] });
    if (!ok) return;
  }
  store.change(t('cmd.removeSectionSlides'), (d) => {
    S.removeSectionAndSlides(d, sec.id);
    if (!d.slides.length) d.slides.push(makeSlide(d, 'title'));
  });
  if (!store.doc.slides.some((s) => s.id === store.slideId)) store.goto(store.doc.slides[Math.min(r?.[0] || 0, store.doc.slides.length - 1)].id);
  else store.emit('slide');
}
export async function removeAllSections() {
  if (!store.doc?.sections?.length) return;
  store.change(t('cmd.removeAllSections'), (d) => S.removeAllSections(d));
}
export function moveSection(dir, sec = currentSection()) {
  if (!sec) return false;
  let ok = false;
  store.change(dir < 0 ? t('cmd.moveSectionUp') : t('cmd.moveSectionDown'), (d) => { ok = S.moveSection(d, sec.id, dir, t('sec.default')); });
  if (!ok) toast(t('sec.cannotMove'));
  store.emit('slide');
  return ok;
}
export function collapseAll(on) {
  sp().then((m) => {
    m.sectionsCollapsed.clear();
    if (on) for (const s of store.doc.sections) m.sectionsCollapsed.add(s.id);
    m.renderSlidesList();
  });
}
export function setSectionColor(sec, color) {
  store.change(t('sec.color'), (d) => { const x = d.sections.find((y) => y.id === sec.id); if (x) x.color = color; });
  rerender();
}

const COLOR_ICON = (c) => `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4" fill="${c}" stroke="#0003"/></svg>`;
export function sectionMenu(sec, rename) {
  const d = store.doc;
  const list = S.orderedSections(d);
  const i = list.findIndex((x) => x.id === sec.id);
  const { item } = window.__msmCommands || {};
  const row = (label, ic, action, disabled = false) => ({ label, icon: icon(ic), action, disabled });
  return [
    row(t('cmd.renameSection'), 'secRename', rename),
    row(t('cmd.removeSection'), 'secRemove', () => removeSection(sec)),
    row(t('cmd.removeSectionSlides'), 'secRemoveSlides', () => removeSectionAndSlides(sec)),
    row(t('cmd.removeAllSections'), 'secRemoveAll', () => removeAllSections()),
    { separator: true },
    row(t('cmd.moveSectionUp'), 'secUp', () => moveSection(-1, sec), i <= 0 && d.slides[0]?.id === sec.start),
    row(t('cmd.moveSectionDown'), 'secDown', () => moveSection(1, sec), i >= list.length - 1),
    { separator: true },
    row(t('cmd.collapseAllSections'), 'secCollapse', () => collapseAll(true)),
    row(t('cmd.expandAllSections'), 'secExpand', () => collapseAll(false)),
    { separator: true },
    { label: t('sec.color'), icon: COLOR_ICON(S.sectionColor(d, sec)), submenu: S.SECTION_COLORS.map((c, k) => ({ label: t(`sec.c${k}`), icon: COLOR_ICON(c), checked: S.sectionColor(d, sec) === c, action: () => setSectionColor(sec, c) })) },
  ].filter(Boolean);
}

/** Colour mark and real-pointer drag on a section header of the slide list. */
export function decorateSectionRow(row, sec) {
  row.dataset.sec = sec.id;
  row.style.setProperty('--sec-color', S.sectionColor(store.doc, sec));
  row.classList.add('tm-sec');
  // the section menu is this row's own (the slide list's menu must not replace it)
  row.addEventListener('contextmenu', (e) => e.stopPropagation());
  row.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let active = false, target = null;
    const box = row.parentElement;
    const line = document.createElement('div');
    line.className = 'tm-sec-drop';
    const move = (ev) => {
      if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (!active) { active = true; row.classList.add('dragging'); box.appendChild(line); }
      const heads = [...box.querySelectorAll('.section-row[data-sec]')];
      target = null;
      for (const h of heads) { const b = h.getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { target = h; break; } }
      const lb = box.getBoundingClientRect();
      const y = target ? target.getBoundingClientRect().top : box.lastElementChild?.getBoundingClientRect().bottom || lb.bottom;
      line.style.top = `${y - lb.top + box.scrollTop - 1}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      line.remove(); row.classList.remove('dragging');
      if (!active) return;
      row.dataset.justDragged = '1';
      setTimeout(() => { delete row.dataset.justDragged; }, 50);
      const before = target?.dataset.sec || null;
      if (before === sec.id) return;
      let ok = false;
      store.change(t('sec.move'), (d) => { ok = S.moveSectionBefore(d, sec.id, before, t('sec.default')); });
      if (ok) store.emit('slide');
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  });
  // a drag is not a click (the click folds the section)
  row.addEventListener('click', (e) => { if (row.dataset.justDragged) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}

/** Slide sorter: a header (colour, name, number of slides) before the first slide of a section. */
export function sorterSectionHead(sec) {
  const r = S.sectionRange(store.doc, sec.id);
  const el = document.createElement('div');
  el.className = 'tm-sorter-sec';
  el.dataset.sec = sec.id;
  el.style.setProperty('--sec-color', S.sectionColor(store.doc, sec));
  el.innerHTML = `<span class="tm-sec-sw"></span><b>${escapeHtml(sec.name)}</b><span class="count">${t('sec.slidesN', { n: r ? r[1] - r[0] : 0 })}</span>`;
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); window.ContextMenu?.show(e.clientX, e.clientY, sectionMenu(sec, () => renameSection(sec))); });
  return el;
}
sorterSectionHead.colorFor = (slideId) => {
  const d = store.doc;
  const idx = d.slides.findIndex((s) => s.id === slideId);
  let sec = null;
  for (const x of S.orderedSections(d)) if (d.slides.findIndex((s) => s.id === x.start) <= idx) sec = x;
  return sec ? S.sectionColor(d, sec) : 'transparent';
};
export async function renameSection(sec = currentSection()) {
  if (!sec) return;
  const { promptBox } = await import('../editor/dialogs.js');
  const n = await promptBox(t('msg.sectionName'), sec.name, { title: t('cmd.renameSection') });
  if (n) store.change(t('cmd.renameSection'), (d) => { d.sections.find((x) => x.id === sec.id).name = n; });
}
