// The side panels, measured: pictures, names and controls stand in columns; what is in one row stands at one height.
const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, w: r.width }; };
const textOf = (el) => { const g = document.createRange(); g.selectNodeContents(el); return box(g); };
const seen = (el) => el && el.getBoundingClientRect().width > 0;
/** Everything that does not stand where the others do, in words. */
const crooked = (panel, where) => {
  const bad = []; const columns = {};
  const put = (name, v, who) => { const k = (columns[name] ??= { v, who }); if (Math.abs(k.v - v) > 0.6) bad.push(`${where}: ${name} of “${who}” at ${v.toFixed(1)}, of “${k.who}” at ${k.v.toFixed(1)}`); };
  const rows = all(`${panel} .scroll :is(h3, .item, .field, .check, .fold, .empty, .more, .stack)`).filter((r) => seen(r) && !r.matches('.tree h3 > .fold') && !(r.matches('.check') && r.closest('.item')));
  must(rows.length > 5, `${where}: only ${rows.length} rows`);
  for (const r of rows) {
    const who = r.textContent.trim().slice(0, 18); const y = box(r).y; const deep = r.closest('.twig')?.getAttribute('aria-level') ?? ''; // in a tree every level has columns of its own
    const glyph = r.querySelector('.icon'); const name = r.matches('.empty, .more') ? r : r.querySelector(':scope > span, :scope > b, :scope > .fold > b, :scope > button > span, :scope > label > span');
    if (!r.matches('.stack, .empty, .more')) put(`pictures ${deep}`, box(glyph).x, who);
    if (name && !r.matches('.stack')) put(`${r.matches('.empty') ? 'remarks' : 'names'} ${deep}`, textOf(name).l, who);
    const level = (el, what) => { const d = box(el).y - y; if (Math.abs(d) > 1) bad.push(`${where}: ${what} of “${who}” ${d.toFixed(1)} px off the middle`); };
    if (!r.matches('.stack, .empty, .more')) { level(glyph, 'picture'); if (name) { const d = textOf(name).y - y; if (Math.abs(d) > 1.2) bad.push(`${where}: name of “${who}” ${d.toFixed(1)} px off the middle`); } }
    // What stands at the end of a row.
    if (panel === '#left') {
      const ends = [...r.querySelectorAll('.btn, input[type=checkbox]')].filter(seen); const end = ends.at(-1) ?? r.querySelector('.tree small:not(.more)');
      if (end && end !== glyph) { put('ends', box(end).x, who); ends.forEach((e) => level(e, 'button')); }
      if (r.matches('.item, .fold, .check, .tree h3, .empty')) put('heights', box(r).h, who);
    } else {
      const c = r.querySelector(':scope > :is(input, select, .num, b, .colors, .swatches)') ?? [...r.children].slice(2).at(-1);
      if (r.matches('.field, .check') && c) { put('right edges', c.matches('b') ? textOf(c).r : box(c).r, who); level(c, 'control'); if (c.matches('.num, select, input:not([type=checkbox])')) put('left edges', box(c).l, who); }
      if (r.matches('.field, .check') && !(r.matches('.fact') && box(r).h > 36)) put('heights', box(r).h, who);
      if (r.matches('.stack')) { put('right edges', box(r.lastElementChild).r, who); }
      if (r.matches('h3') && r.querySelector('.btn')) put('title buttons', box(r.querySelector('.btn')).x, who);
    }
  }
  return bad;
};
const straight = (...a) => { const b = crooked(...a); must(!b.length, `${b.length} crooked | ${b.slice(0, 16).join(' | ')}`); };
const both = async (f) => { for (const language of ['ko', 'en']) { app.keep({ language }); app.build?.(); await wait(80); await f(language); } app.keep({ language: 'ko' }); app.build?.(); await wait(80); };
const checks = {
  'the maps on the left stand in columns': async () => {
    await land(); app.left = 'maps'; app.far = { map: true, height: true }; app.leftPanel(); await wait(60);
    for (const b of all('#left .item')) must(b.querySelectorAll('.icon').length <= 2, 'too much in a row');
    straight('#left', 'maps');
  },
  'places and own things on the left stand in columns': async () => {
    app.change((d) => { d.marks.push({ id: 'm1', lon: 127.5, lat: 37.5, name: '표식 1', color: '#e0362c' }); d.views.push({ id: 'v1', name: '장면', camera: {} }); });
    app.addShape('line', [[127.49, 37.49], [127.51, 37.51]]); app.addShape('area', [[127.49, 37.49], [127.51, 37.49], [127.5, 37.51]]); await wait(300);
    app.found = [{ name: '설악산', more: '속초시, 강원특별자치도', lon: 128.4, lat: 38.1, size: 9000 }]; app.left = 'places'; app.leftPanel(); await wait(60);
    straight('#left', 'places'); close(q('#left .search input').getBoundingClientRect().right, q('#left .item').getBoundingClientRect().right, 1, 'the end of the search field');
    app.found = null; app.shut = {}; app.keep({ favourites: [{ name: '집', lon: 127, lat: 37.5, w: 5000, h: 5000 }] }); app.leftPanel(); await wait(60); must(all('#left .item').length === 41, `${all('#left .item').length} places`); straight('#left', 'all places'); app.keep({ favourites: [] }); app.shut = undefined; app.left = 'mine'; app.leftPanel(); await wait(60); straight('#left', 'mine');
  },
  'the left panel is a tree': async () => {
    await land(); app.limbs = {}; app.far = { map: true, height: true }; app.shut = {}; app.found = null;
    const arrow = (t) => t.querySelector(':scope > .fold, :scope > h3 > .fold');
    for (const tab of ['places', 'maps', 'mine']) {
      app.left = tab; app.leftPanel(); await wait(40); const twigs = all('#left .tree[role=tree] .twig'); must(twigs.length >= 8, `${tab}: ${twigs.length} rows in the tree`);
      for (const t of twigs) {
        const up = t.parentElement.closest('.twig'); const who = t.textContent.trim().slice(0, 18); const n = Number(t.getAttribute('aria-level'));
        must(n === (up ? Number(up.getAttribute('aria-level')) + 1 : 1), `${tab}: level ${n} of “${who}”`);
        must(Boolean(arrow(t)) === t.hasAttribute('aria-expanded'), `${tab}: arrow of “${who}”`);
        if (!up) continue;
        const glyph = (x) => x.querySelector('.icon, .empty'); if (t.querySelector('.icon')) must(box(glyph(t)).x - box(up.querySelector('.icon')).x >= 14, `${tab}: “${who}” is not moved in`);
        // The line comes down from the middle of the parent's arrow and turns to the row.
        const [down, side] = ['::before', '::after'].map((p) => getComputedStyle(t, p)); const x = t.getBoundingClientRect().left + parseFloat(down.left); close(x, arrow(up).getBoundingClientRect().left + 7, 0.6, `${tab}: the line to “${who}”`);
        must(parseFloat(down.borderLeftWidth) >= 0.5 && parseFloat(side.borderTopWidth) >= 0.5, `${tab}: no line to “${who}”`);
        const end = x + parseFloat(side.width); const from = arrow(t) ? t.getBoundingClientRect().left : box(t.querySelector('.icon') ?? t.querySelector('.empty')).l; must(end <= from + 0.6 && end > from - 8, `${tab}: the line ends ${(from - end).toFixed(1)} px before “${who}”`);
      }
      const last = twigs.filter((t) => t.matches('.kids > :last-child')); for (const t of last) must(parseFloat(getComputedStyle(t, '::before').height) < 24, 'the line runs on below the last row');
    }
  },
  'sections, groups and arrow keys open and close the tree': async () => {
    app.limbs = {}; app.far = {}; app.left = 'maps'; app.leftPanel(); const n = all('#left .item').length;
    press('[data-act=limb-map]'); await wait(40); must(all('#left .item').length < n && !q('#left [data-act^="map-"]') && q('[data-act=limb-map]').closest('.twig').getAttribute('aria-expanded') === 'false', 'the section does not close'); straight('#left', 'closed section');
    press('[data-act=limb-map]'); await wait(40); must(all('#left .item').length === n, 'the section does not open');
    const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); const at = () => document.activeElement.dataset.act;
    q('[data-act=limb-map]').focus(); key('ArrowLeft'); await wait(30); must(at() === 'limb-map' && !q('#left [data-act^="map-"]'), `left: ${at()}`);
    key('ArrowRight'); await wait(30); must(q('#left [data-act^="map-"]') && at() === 'limb-map', `right: ${at()}`); key('ArrowRight'); must(at()?.startsWith('map-'), `into: ${at()}`);
    const first = at(); key('ArrowDown'); must(at() !== first, 'down'); key('ArrowUp'); must(at() === first, 'up'); key('ArrowLeft'); must(at() === 'limb-map', `out: ${at()}`);
    key('End'); must(at() === 'limb-files' || at()?.startsWith('goown'), `end: ${at()}`); key('Home'); must(at() === 'limb-map', 'home');
  },
  'the properties on the right stand in columns': async () => {
    app.change((d) => { Object.assign(d.look, { contours: true, water: true }); }); app.rightPanel(); await wait(100); straight('#right', 'area');
    for (const s of app.doc.shapes) { app.sel = { kind: 'shape', id: s.id }; app.rightPanel(); await wait(60); straight('#right', s.kind); }
    app.sel = { kind: 'mark', id: 'm1' }; app.rightPanel(); await wait(60); straight('#right', 'mark');
    app.sel = null; app.rightPanel(); app.run('tool-select'); await tap([127.522, 37.482]); await wait(150); must(app.spot, 'no point'); must(q('#right').textContent.includes('대한민국') && !q('[data-act=nation]'), 'no country'); straight('#right', 'point'); app.show('map'); app.rightPanel(); await wait(60); must(q('[data-act=nation]'), 'no card of the country'); straight('#right', 'country'); app.show('split'); await wait(60);
  },
  'narrow and wide panels stay straight': async () => {
    for (const [leftWide, rightWide] of [[250, 270], [420, 440]]) { app.keep({ leftWide, rightWide }); app.arrange(); await wait(80); app.left = 'maps'; app.leftPanel(); for (const language of ['en', 'ko']) { app.keep({ language }); app.leftPanel(); const t = q('#left > .tabs'); must(box(t.querySelector('.fold-button')).r <= box(t).r - 3, `the fold button is cut off at ${leftWide} (${language})`); must([...t.querySelectorAll('button > span')].every((x) => x.scrollWidth <= x.clientWidth + 1), `a tab is cut short at ${leftWide} (${language})`); } straight('#left', `maps ${leftWide}`); straight('#right', `right ${rightWide}`); }
    app.keep({ leftWide: 300, rightWide: 316 }); app.arrange();
  },
};
