// Accessibility UI: the checker in the bottom "Check" tab (Errors / Warnings / Tips with Fix
// buttons), the Reading Order pane and the Alt Text pane of the Review tab.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { makeElement, textBody, paragraph, walkElements, plainText } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { h, check } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import { toast, promptBox } from '../editor/dialogs.js';
import * as P from '../io/platform.js';
import { checkAccessibility, applyFix, readingOrderOf, visualOrder, autoDescription, slideTitle } from './a11yCore.js';
import { pbtn, btnGrid, note } from './proofUi.js';

const SEV_ICON = { error: 'error', warning: 'warning', tip: 'lightbulb' };
const FIX = {
  autoDescribe: ['proofAlt', 'a11y.fix.autoDescribe'], describe: ['proofAlt', 'a11y.fix.describe'], decorative: ['proofDecor', 'a11y.fix.decorative'],
  addTitle: ['proofTitle', 'a11y.fix.addTitle'], hiddenTitle: ['hide', 'a11y.fix.hiddenTitle'], renameTitle: ['proofTitle', 'a11y.fix.renameTitle'],
  fixContrast: ['proofContrast', 'a11y.fix.contrast'], autoOrder: ['proofOrder', 'a11y.fix.autoOrder'], openOrder: ['proofOrder', 'a11y.fix.openOrder'],
  addHeader: ['table', 'a11y.fix.addHeader'], unmerge: ['table', 'a11y.fix.unmerge'], enlargeFont: ['zoomIn', 'a11y.fix.enlarge'],
  addCaptions: ['proofCaptions', 'a11y.fix.addCaptions'], burnedIn: ['proofCaptions', 'a11y.fix.burnedIn'], bringIn: ['fit', 'a11y.fix.bringIn'],
};

export function issueText(it) {
  const n = it.slideIndex + 1;
  const d = it.data || {};
  return t(`a11y.${it.kind}`, { n, ...d, type: d.type ? t(`a11y.type.${d.type}`) : '' });
}

/** Run the checker into the bottom pane. */
export function renderChecker(pane) {
  if (!pane || !store.doc) return;
  const issues = checkAccessibility(store.doc);
  pane.innerHTML = '';
  pane.classList.add('a11y-pane');
  const head = h('div', { class: 'a11y-head' });
  const counts = { error: 0, warning: 0, tip: 0 };
  for (const it of issues) counts[it.sev]++;
  head.innerHTML = `<span class="a11y-title">${icon('proofA11y')}${escapeHtml(t('cmd.accessibility'))}</span>`
    + ['error', 'warning', 'tip'].map((k) => `<span class="a11y-count ${k}">${icon(SEV_ICON[k])}${escapeHtml(t(`a11y.sev.${k}`))} ${counts[k]}</span>`).join('');
  const recheck = h('button', { type: 'button', class: 'ibtn', html: `${icon('refresh')}<span>${escapeHtml(t('proof.recheck'))}</span>` });
  recheck.addEventListener('click', () => renderChecker(pane));
  const order = h('button', { type: 'button', class: 'ibtn', html: `${icon('proofOrder')}<span>${escapeHtml(t('cmd.readingOrder'))}</span>` });
  order.addEventListener('click', () => import('./reviewPane.js').then((m) => m.showReviewPane('readingOrder')));
  head.append(recheck, order);
  pane.appendChild(head);
  if (!issues.length) { pane.appendChild(h('div', { class: 'chk-item', html: `<span class="sev">${icon('check')}</span>${escapeHtml(t('a11y.ok'))}` })); return; }
  for (const it of issues) {
    const row = h('div', { class: `chk-item a11y-item ${it.sev}`, 'data-kind': it.kind });
    row.innerHTML = `<span class="sev">${icon(SEV_ICON[it.sev])}</span><span class="a11y-msg">${escapeHtml(issueText(it))}</span>`;
    const fixes = h('span', { class: 'a11y-fixes' });
    for (const f of it.fixes) {
      const [ic, key] = FIX[f] || ['magic', 'a11y.fix'];
      const b = h('button', { type: 'button', class: 'ibtn a11y-fix', 'data-fix': f, title: t(key), html: `${icon(ic)}<span>${escapeHtml(t(key))}</span>` });
      b.addEventListener('click', (e) => { e.stopPropagation(); runFix(it, f).then(() => renderChecker(pane)); });
      fixes.appendChild(b);
    }
    row.appendChild(fixes);
    row.addEventListener('click', () => { store.goto(it.slideId); if (it.elId) store.select([it.elId]); });
    pane.appendChild(row);
  }
}

/** Apply a fix (asks for text where needed). */
export async function runFix(it, fix) {
  if (canvas.editing) canvas.endEdit();
  if (fix === 'openOrder') { store.goto(it.slideId); return (await import('./reviewPane.js')).showReviewPane('readingOrder'); }
  if (fix === 'addCaptions') return addCaptions(it);
  let value = '';
  if (fix === 'describe') {
    const el = findEl(it);
    value = await promptBox(t('a11y.altPrompt'), el?.alt?.text || autoDescription(el || {}, getLang()) || '', { title: t('cmd.altText'), multiline: true, icon: 'proofAlt', hint: t('a11y.altHint') });
    if (value == null) return;
  }
  if (fix === 'addTitle' || fix === 'hiddenTitle' || fix === 'renameTitle') {
    value = await promptBox(t('a11y.titlePrompt'), fix === 'renameTitle' ? `${it.data?.title || ''} (${it.slideIndex + 1})` : '', { title: t(FIX[fix][1]), icon: 'proofTitle' });
    if (!value) return;
  }
  let res = false;
  store.change(t(FIX[fix]?.[1] || 'a11y.fix'), (d) => {
    res = applyFix(d, it, fix, value, { lang: getLang() });
    if (res && res.create) {
      // no title placeholder: add a title text box at the top of the slide
      const s = d.slides.find((x) => x.id === it.slideId);
      const k = d.size.h / 720;
      const box = makeElement('text', { placeholder: 'title', name: 'Title', x: Math.round(d.size.w * 0.06), y: Math.round(d.size.h * 0.04), w: Math.round(d.size.w * 0.88), h: Math.round(90 * k), hidden: res.hidden,
        text: textBody([paragraph(res.text, { align: 'left' }, { size: Math.round(36 * k), b: true, font: 'theme:heading', color: 'theme:title' })], { vAlign: 'middle', autofit: 'shrink' }) });
      s.elements.push(box);
      s.readingOrder = [box.id, ...readingOrderOf(s).filter((id) => id !== box.id)];
      res = true;
    }
  });
  toast(res ? t('a11y.fixed') : t('a11y.notFixed'), { kind: res ? 'ok' : 'info' });
}

function findEl(it) {
  const s = store.doc.slides.find((x) => x.id === it.slideId);
  let el = null;
  if (s && it.elId) walkElements(s.elements, (e) => { if (e.id === it.elId) el = e; });
  return el;
}

/** SubRip (.srt) → WebVTT. */
export function srtToVtt(text) {
  const body = String(text).replace(/\r/g, '').replace(/^\uFEFF/, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
  return /^WEBVTT/.test(body) ? body : `WEBVTT\n\n${body.replace(/^\d+\n(?=\d\d:)/gm, '')}`;
}

async function addCaptions(it) {
  const [f] = await P.pickFiles({ filters: [{ name: 'Captions', extensions: ['vtt', 'srt'] }] });
  if (!f) return;
  const vtt = srtToVtt(new TextDecoder().decode(f.bytes));
  const id = store.addMedia(new TextEncoder().encode(vtt), 'text/vtt', f.name.replace(/\.srt$/i, '.vtt'));
  store.change(t('a11y.fix.addCaptions'), (d) => {
    const s = d.slides.find((x) => x.id === it.slideId);
    walkElements(s.elements, (e) => { if (e.id === it.elId) e.captions = id; });   // a WebVTT media id (package media's field)
  });
  toast(t('a11y.fixed'), { kind: 'ok' });
}

// ── Reading Order pane ──

const typeIcon = (e) => ({ text: 'text', shape: 'shape', image: 'image', table: 'table', chart: 'chart', media: e.kind === 'audio' ? 'audio' : 'video', icon: 'icons', group: 'group', line: 'line', freeform: 'pen', equation: 'equation' }[e.type] || 'shape');
function label(e) {
  const txt = e.text ? plainText(e.text).replace(/\s+/g, ' ').trim() : '';
  return e.alt?.text || txt || e.name || t(`a11y.type.${e.type}`) || e.type;
}

export function renderReadingOrder(el) {
  const s = store.slide;
  if (!s) { el.replaceChildren(); return; }
  const ids = readingOrderOf(s);
  const byId = new Map(s.elements.map((e) => [e.id, e]));
  const list = h('div', { class: 'ro-list' });
  const commit = (next) => store.change(t('cmd.readingOrder'), (d) => { const sl = d.slides.find((x) => x.id === s.id) || s; sl.readingOrder = next; });
  ids.forEach((id, i) => {
    const e = byId.get(id);
    if (!e) return;
    const row = h('div', { class: `ro-row${store.selection.includes(id) ? ' active' : ''}${e.alt?.decorative ? ' decorative' : ''}`, 'data-id': id, draggable: 'false' });
    row.innerHTML = `<span class="ro-n">${i + 1}</span><span class="ro-ico">${icon(typeIcon(e))}</span><span class="ro-label">${escapeHtml(label(e).slice(0, 80))}</span>`;
    const up = h('button', { type: 'button', class: 'ibtn ro-up', title: t('cmd.moveUp'), html: icon('upload') });
    const dn = h('button', { type: 'button', class: 'ibtn ro-down', title: t('cmd.moveDown'), html: icon('download') });
    up.disabled = i === 0; dn.disabled = i === ids.length - 1;
    up.addEventListener('click', (ev) => { ev.stopPropagation(); const n = [...ids]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; commit(n); });
    dn.addEventListener('click', (ev) => { ev.stopPropagation(); const n = [...ids]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; commit(n); });
    row.append(up, dn);
    row.addEventListener('click', () => store.select([id]));
    // drag to reorder (pointer events)
    row.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target.closest('button')) return;
      const startY = ev.clientY;
      let moved = false;
      const rows = [...list.children];
      const move = (m) => {
        if (!moved && Math.abs(m.clientY - startY) < 4) return;
        moved = true;
        row.classList.add('dragging');
        row.style.transform = `translateY(${m.clientY - startY}px)`;
      };
      const up2 = (u) => {
        row.removeEventListener('pointermove', move); row.removeEventListener('pointerup', up2);
        row.style.transform = ''; row.classList.remove('dragging');
        if (!moved) return;
        let to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return u.clientY < b.top + b.height / 2; });
        if (to < 0) to = rows.length;
        const n = ids.filter((x) => x !== id);
        n.splice(to > i ? to - 1 : to, 0, id);
        if (n.join() !== ids.join()) commit(n);
      };
      row.setPointerCapture(ev.pointerId);
      row.addEventListener('pointermove', move); row.addEventListener('pointerup', up2);
    });
    list.appendChild(row);
  });
  const custom = !!(s.readingOrder && s.readingOrder.length);
  el.replaceChildren(
    note(t('a11y.orderHint')),
    h('div', { class: 'proof-sub', text: `${t('cmd.readingOrder')} — ${t('a11y.slideN', { n: store.slideIndex + 1 })}${slideTitle(s) ? `: ${slideTitle(s)}` : ''}` }),
    list,
    btnGrid(2,
      pbtn('proofOrder', t('a11y.fix.autoOrder'), () => commit(visualOrder(s))),
      pbtn('refresh', t('a11y.useZOrder'), () => store.change(t('cmd.readingOrder'), () => { delete s.readingOrder; })),
    ),
    h('div', { class: 'dlg-hint', text: custom ? t('a11y.orderCustom') : t('a11y.orderZ') }),
  );
}

// ── Alt Text pane ──

export function renderAltText(el) {
  const e = store.selected()[0];
  if (!e) { el.replaceChildren(note(t('a11y.altSelect'))); return; }
  const ta = h('textarea', { class: 'dlg-text proof-alt', rows: 5 });
  ta.value = e.alt?.text || '';
  ta.addEventListener('keydown', (ev) => ev.stopPropagation());
  const save = () => store.change(t('cmd.altText'), () => { const f = store.selected()[0]; if (f) f.alt = { ...(f.alt || {}), text: ta.value, decorative: !!f.alt?.decorative }; }, { mergeKey: `alt-${e.id}` });
  ta.addEventListener('change', save);
  const auto = autoDescription(e, getLang());
  el.replaceChildren(
    h('div', { class: 'proof-sub', text: `${t(`a11y.type.${e.type}`)}${e.name ? ` — ${e.name}` : ''}` }),
    h('div', { class: 'dlg-hint', text: t('a11y.altHint') }),
    ta,
    check(t('a11y.fix.decorative'), !!e.alt?.decorative, (v) => store.change(t('cmd.altText'), () => { const f = store.selected()[0]; if (f) f.alt = { ...(f.alt || {}), text: f.alt?.text || '', decorative: v }; })),
    btnGrid(2,
      pbtn('check', t('btn.ok'), save, { primary: true }),
      auto ? pbtn('magic', t('a11y.fix.autoDescribe'), () => { ta.value = auto; save(); }) : null,
      pbtn('ai', t('a11y.aiDescribe'), () => aiDescribe(e, ta, save)),
    ),
  );
}

async function aiDescribe(e, ta, save) {
  const { chat } = await import('../ai/ai.js');
  const ctx = store.slide.elements.filter((x) => x.text).map((x) => plainText(x.text)).join('\n').slice(0, 800);
  const what = e.type === 'image' ? `a picture named "${e.name || store.media.get(e.media)?.name || 'image'}"` : `${e.type} ${autoDescription(e) || e.name || ''}`;
  try {
    ta.value = '…';
    const out = await chat([{ role: 'user', content: `Write alt text (one or two sentences, in ${getLang() === 'ko' ? 'Korean' : 'English'}) for ${what} on a slide with this text:\n${ctx}\nReturn only the alt text.` }]);
    ta.value = out.trim();
    save();
  } catch (err) {
    const { aiErrorText } = await import('./proofAi.js');
    ta.value = e.alt?.text || '';
    toast(aiErrorText(err), { kind: 'error', ms: 5000 });
  }
}
