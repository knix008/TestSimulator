// The library of parts in the left panel: thousands of parts in kinds that unfold when pressed. The
// engine draws the picture of a part the moment it comes in sight.
import { ask, text } from './engine.js';
import { L, lang, nameOf } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, thumb } from './ui.js';

const FIELDS = { machine: ['기계 요소', 'Machine parts'], piping: ['배관과 유공압', 'Piping and fluid power'], electric: ['전기, 전자, 안전', 'Electrical and safety'], building: ['건축, 가구, 조경', 'Building and furniture'], drawing: ['도면 표시', 'Drawing marks'] };
const MOST = 200;
const RECENT = 12;
const same = (t) => t.toLowerCase().replace(/[×✕]/g, 'x').replace(/(\d)\s*x\s*(\d)/g, '$1x$2');

/** The kinds as the engine tells them, and every part by its id. */
export class Library {
  constructor() {
    this.groups = ask('parts');
    this.of = new Map();
    this.pictures = new Map();
    for (const g of this.groups) {
      for (const s of g.sets) {
        s.items = s.items.map(([id, ko, en]) => ({ id, ko, en, words: same(`${ko} ${en} ${s.ko} ${s.en} ${g.ko} ${g.en}`) }));
        for (const p of s.items) this.of.set(p.id, p);
      }
      g.count = g.sets.reduce((n, s) => n + s.items.length, 0);
    }
    this.count = this.of.size;
  }
  /** Every word has to be there, in a name or in the title above it. */
  find(words) {
    const all = same(words).split(/\s+/).filter(Boolean);
    return [...this.of.values()].filter((p) => all.every((w) => p.words.includes(w)));
  }
  picture(id) {
    if (!this.pictures.has(id)) this.pictures.set(id, thumb(text('part_thumb', { id })));
    return this.pictures.get(id);
  }
}

const card = (p) => `<button type="button" class="part" data-act="part-${esc(p.id)}" title="${esc(nameOf(p))}"><img ${p.thumb ? `src="${p.thumb}"` : `data-draw="${esc(p.id)}"`} alt="" draggable="false"><span>${esc(nameOf(p))}</span></button>`;
const cards = (l) => `<div class="parts">${l.map(card).join('')}</div>`;
const plain = (g, name, count, inside) => `<section class="part-group"><h3>${icon(g)}<span>${esc(name)}</span><small>${count}</small></h3>${inside}</section>`;
const mine = (app) => app.mine.map((m) => ({ id: m.id, ko: m.name, en: m.name, thumb: m.thumb, words: same(m.name) }));

function kinds(app) {
  const { library, s } = app;
  const kind = (g) => {
    const open = s.openParts.includes(g.id);
    const inside = !open ? '' : g.sets.map((k) => `<h4>${esc(nameOf(k))}</h4>${cards(k.items)}`).join('');
    return `<section class="toolset" data-kind="${g.id}"><h3><button type="button" data-act="kind-${g.id}" aria-expanded="${open}" title="${esc(`${nameOf(g)} — ${open ? L('접기', 'Fold') : L('펴기', 'Unfold')}`)}">${icon(`kind_${g.id}`)}<span>${esc(nameOf(g))}</span><small>${g.count}</small>${icon('down')}</button></h3>${inside}</section>`;
  };
  const own = mine(app);
  const last = s.recentParts.map((id) => library.of.get(id)).filter(Boolean);
  return `${own.length ? plain('drawers', L('내 부품', 'My parts'), own.length, cards(own)) : ''}${last.length ? plain('recent', L('최근에 쓴 부품', 'Used last'), last.length, cards(last)) : ''}${Object.entries(FIELDS).map(([id, name]) => `<h2 class="part-field">${L(...name)}</h2>${library.groups.filter((g) => g.field === id).map(kind).join('')}`).join('')}`;
}
function hits(app, words) {
  const all = same(words).split(/\s+/).filter(Boolean);
  const l = [...mine(app).filter((p) => all.every((w) => p.words.includes(w))), ...app.library.find(words)];
  if (!l.length) return `<p class="empty">${L('맞는 부품이 없습니다.', 'No part fits.')}</p>`;
  const more = l.length > MOST ? `<p class="empty">${L(`${l.length}개 가운데 ${MOST}개입니다. 낱말을 더 적어 보세요.`, `${MOST} of ${l.length}. Add another word.`)}</p>` : '';
  return plain('search', L('찾은 부품', 'Found'), l.length, cards(l.slice(0, MOST))) + more;
}
/** What is under the search field: the kinds, or the parts that were found. */
export const list = (app) => { const w = (app.filter.library ?? '').trim(); return w ? hits(app, w) : kinds(app); };
/** The parts used last join the list when it is made anew: nothing moves while one is being placed. */
export const key = (app) => JSON.stringify([lang(), app.s.openParts, app.mine.map((m) => m.id + m.name), app.filter.library ?? '']);

let watch = null;
/** Draws the parts in sight, and the others when they come in sight. */
export function draw(app) {
  watch?.disconnect();
  const box = $('#left [data-list=library]');
  if (!box) return;
  watch = new IntersectionObserver((seen) => {
    for (const { target: i, isIntersecting } of seen) {
      if (!isIntersecting) continue;
      watch.unobserve(i);
      i.src = app.library.picture(i.dataset.draw);
      delete i.dataset.draw;
    }
  }, { root: box, rootMargin: '300px' });
  for (const i of box.querySelectorAll('[data-draw]')) watch.observe(i);
}
/** Other words in the search field: only the list below it changes. */
export function sift(app, words) {
  app.filter.library = words;
  const box = $('#left [data-list=library]');
  box.innerHTML = list(app);
  box.scrollTop = 0;
  $('#left').dataset.key = key(app);
  draw(app);
}
/** A title was pressed: its parts go or come. */
export function toggle(app, id) {
  const l = app.s.openParts;
  app.keep({ openParts: l.includes(id) ? l.filter((k) => k !== id) : [...l, id] });
}
/** The parts used last stand on top. */
export const used = (app, id) => app.keep({ recentParts: [id, ...app.s.recentParts.filter((k) => k !== id)].slice(0, RECENT) });
