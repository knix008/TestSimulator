// The Sources dialog (References → Manage sources…): the books, articles and web pages the
// document cites. The list is on the left; the selected source's fields are on the right. A new
// source gets a tag (its name in citations) from its first author and year. In the browser it is
// an in-page dialog, on the desktop a window of its own (dialogwindow.js): it gets the sources and
// gives the new list back.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { openDialog } from './dialog.js';

export const SOURCE_KINDS = ['book', 'article', 'website', 'report', 'other'];
const FIELDS = ['author', 'title', 'year', 'publisher', 'city', 'journal', 'volume', 'issue', 'pages', 'url'];
/** The fields each kind asks for (the others stay hidden). */
const SHOWN = {
  book: ['author', 'title', 'year', 'publisher', 'city', 'url'],
  article: ['author', 'title', 'year', 'journal', 'volume', 'issue', 'pages', 'url'],
  website: ['author', 'title', 'year', 'journal', 'url'],
  report: ['author', 'title', 'year', 'publisher', 'city', 'url'],
  other: FIELDS,
};

const blank = () => ({ tag: '', kind: 'book', author: '', title: '', year: '', publisher: '', city: '', journal: '', volume: '', issue: '', pages: '', url: '' });

/** A tag for a new source: three letters of the first author's last name (or the title) and the year's last two digits, made unique (as the core's new_tag). */
export function newTag(sources, source) {
  const first = String(source.author ?? '').split(';')[0].trim();
  const last = first.includes(',') ? first.split(',')[0].trim() : first.split(/\s+/).pop() ?? '';
  const base0 = [...(last || source.title || '')].filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 3).join('') || 'Src';
  const year = String(source.year ?? '').replace(/\D/g, '');
  const base = `${base0}${year.slice(-2)}`;
  let tag = base;
  for (let n = 2; sources.some((s) => s.tag === tag); n += 1) tag = `${base}${n}`;
  return tag;
}

/** A line describing a source in lists: "Smith, 2020 — Writing Well". */
export function sourceLabel(source) {
  const who = String(source.author ?? '').split(';')[0].split(',')[0].trim() || t('sources.noAuthor');
  return `${who}${source.year ? `, ${source.year}` : ''} — ${source.title || t('sources.noTitle')}`;
}

/** → { sources } or null when cancelled. */
export async function renderSources({ sources = [] }) {
  let list = sources.map((s) => ({ ...blank(), ...s }));
  let current = list.length ? 0 : -1;
  const listHtml = () => list.length
    ? list.map((s, i) => `<button type="button" class="src-row ${i === current ? 'active' : ''}" data-src="${i}" title="${escapeHtml(sourceLabel(s))}">${icon(s.kind === 'website' ? 'globe' : s.kind === 'article' ? 'file' : 'docProps')}<span>${escapeHtml(sourceLabel(s))}</span><small>${escapeHtml(s.tag)}</small></button>`).join('')
    : `<p class="muted src-empty">${escapeHtml(t('sources.none'))}</p>`;
  const formHtml = () => {
    const s = list[current];
    if (!s) return `<p class="muted src-empty">${escapeHtml(t('sources.pick'))}</p>`;
    const shown = SHOWN[s.kind] ?? FIELDS;
    return `<div class="form-rows" style="--label-col: 110px">
      <div class="row"><span class="row-label">${icon('tag')}<span>${escapeHtml(t('sources.kind'))}</span></span><span class="row-control"><select data-src-field="kind">${SOURCE_KINDS.map((k) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${escapeHtml(t(`sources.kind.${k}`))}</option>`).join('')}</select></span></div>
      ${FIELDS.filter((f) => shown.includes(f)).map((f) => `<div class="row"><span class="row-label">${icon(f === 'url' ? 'link' : f === 'author' ? 'user' : f === 'year' ? 'calendar' : 'edit')}<span>${escapeHtml(t(`sources.${f}`))}</span></span><span class="row-control"><input type="text" data-src-field="${f}" value="${escapeHtml(s[f])}" placeholder="${escapeHtml(f === 'author' ? t('sources.authorHint') : '')}"/></span></div>`).join('')}
      <p class="muted src-tag">${escapeHtml(t('sources.tag', { tag: s.tag }))}</p>
    </div>`;
  };
  const read = (box) => {
    const s = list[current];
    if (!s) return;
    for (const el of box.querySelectorAll('[data-src-field]')) s[el.dataset.srcField] = el.value.trim();
  };
  const redraw = (box) => {
    box.querySelector('.src-list').innerHTML = listHtml();
    box.querySelector('.src-form').innerHTML = formHtml();
  };
  let result = null;
  const answer = await openDialog({
    id: 'sources', title: t('sources.dialog'), icon: 'sources', width: 760, height: 520,
    body: `<div class="src-dialog">
        <div class="src-side"><div class="src-list">${listHtml()}</div>
          <div class="src-actions"><button type="button" class="button" data-src-add>${icon('plus')}<span>${escapeHtml(t('sources.add'))}</span></button>
          <button type="button" class="button" data-src-delete>${icon('trash')}<span>${escapeHtml(t('sources.delete'))}</span></button></div></div>
        <div class="src-form">${formHtml()}</div>
      </div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      box.addEventListener('click', (event) => {
        const row = event.target.closest('[data-src]');
        if (row) { read(box); current = Number(row.dataset.src); redraw(box); return; }
        if (event.target.closest('[data-src-add]')) {
          read(box);
          list.push(blank());
          current = list.length - 1;
          redraw(box);
          box.querySelector('[data-src-field="author"]')?.focus();
          return;
        }
        if (event.target.closest('[data-src-delete]') && current >= 0) {
          list.splice(current, 1);
          current = Math.min(current, list.length - 1);
          redraw(box);
        }
      });
      box.addEventListener('change', (event) => {
        // Another kind asks for other fields.
        if (event.target.matches('[data-src-field="kind"]')) { read(box); redraw(box); }
      });
      box.addEventListener('input', (event) => {
        if (!event.target.matches('[data-src-field]')) return;
        read(box);
        const row = box.querySelector(`[data-src="${current}"] span`);
        if (row) row.textContent = sourceLabel(list[current]);
      });
    },
    onButton: (id, box) => {
      if (id !== 'ok') return true;
      read(box);
      const kept = list.filter((s) => s.title || s.author);
      // Tags: kept as they are; new ones made from the author and the year.
      const done = [];
      for (const s of kept) {
        if (!s.tag || done.some((d) => d.tag === s.tag)) s.tag = newTag(done, s);
        done.push(s);
      }
      result = { sources: done };
      return true;
    },
  });
  return answer === 'ok' ? result : null;
}
