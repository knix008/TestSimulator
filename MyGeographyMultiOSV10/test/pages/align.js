// The side panels, measured: pictures, names and controls stand in columns; what is in one row stands at one height.
const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, w: r.width }; };
const textOf = (el) => { const g = document.createRange(); g.selectNodeContents(el); return box(g); };
const seen = (el) => el && el.getBoundingClientRect().width > 0;
/** Everything that does not stand where the others do, in words. */
const crooked = (panel, where) => {
  const bad = []; const columns = {};
  const put = (name, v, who) => { const k = (columns[name] ??= { v, who }); if (Math.abs(k.v - v) > 0.6) bad.push(`${where}: ${name} of “${who}” at ${v.toFixed(1)}, of “${k.who}” at ${k.v.toFixed(1)}`); };
  const rows = all(`${panel} .scroll :is(h3, .item, .field, .check, .fold, .empty, .more, .stack)`).filter((r) => seen(r) && !(r.matches('.check') && r.closest('.item')));
  must(rows.length > 5, `${where}: only ${rows.length} rows`);
  for (const r of rows) {
    const who = r.textContent.trim().slice(0, 18); const y = box(r).y;
    const glyph = r.querySelector('.icon'); const name = r.matches('.empty, .more') ? r : r.querySelector(':scope > span, :scope > b, :scope > button > span, :scope > label > span');
    if (!r.matches('.stack, .empty, .more')) put('pictures', box(glyph).x, who);
    if (name && !r.matches('.stack')) put('names', textOf(name).l, who);
    const level = (el, what) => { const d = box(el).y - y; if (Math.abs(d) > 1) bad.push(`${where}: ${what} of “${who}” ${d.toFixed(1)} px off the middle`); };
    if (!r.matches('.stack, .empty, .more')) { level(glyph, 'picture'); if (name) { const d = textOf(name).y - y; if (Math.abs(d) > 1.2) bad.push(`${where}: name of “${who}” ${d.toFixed(1)} px off the middle`); } }
    // What stands at the end of a row.
    if (panel === '#left') {
      const ends = [...r.querySelectorAll('.btn, input[type=checkbox]')].filter(seen); const end = ends.at(-1) ?? (r.matches('.fold') ? [...r.querySelectorAll('.icon')].at(-1) : null);
      if (end && end !== glyph) { put('ends', box(end).x, who); ends.forEach((e) => level(e, 'button')); }
      if (r.matches('.item, .fold, .check')) put('heights', box(r).h, who);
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
  'the places on the left stand in columns': async () => {
    app.change((d) => { d.marks.push({ id: 'm1', lon: 127.5, lat: 37.5, name: '표식 1', color: '#e0362c' }); d.views.push({ id: 'v1', name: '장면', camera: {} }); });
    app.addShape('line', [[127.49, 37.49], [127.51, 37.51]]); app.addShape('area', [[127.49, 37.49], [127.51, 37.49], [127.5, 37.51]]); await wait(300);
    app.found = [{ name: '설악산', more: '속초시, 강원특별자치도', lon: 128.4, lat: 38.1, size: 9000 }]; app.left = 'places'; app.leftPanel(); await wait(60);
    straight('#left', 'places'); close(q('#left .search input').getBoundingClientRect().right, q('#left .item').getBoundingClientRect().right, 1, 'the end of the search field');
    app.found = null; app.leftPanel();
  },
  'the properties on the right stand in columns': async () => {
    app.change((d) => { Object.assign(d.look, { contours: true, water: true }); }); app.rightPanel(); await wait(100); straight('#right', 'area');
    for (const s of app.doc.shapes) { app.sel = { kind: 'shape', id: s.id }; app.rightPanel(); await wait(60); straight('#right', s.kind); }
    app.sel = { kind: 'mark', id: 'm1' }; app.rightPanel(); await wait(60); straight('#right', 'mark');
    app.sel = null; app.rightPanel(); app.run('tool-select'); await tap([127.522, 37.482]); await wait(150); must(app.spot, 'no point'); straight('#right', 'point');
  },
  'narrow and wide panels stay straight': async () => {
    for (const [leftWide, rightWide] of [[250, 270], [420, 440]]) { app.keep({ leftWide, rightWide }); app.arrange(); await wait(80); app.left = 'maps'; app.leftPanel(); straight('#left', `maps ${leftWide}`); straight('#right', `right ${rightWide}`); }
    app.keep({ leftWide: 300, rightWide: 316 }); app.arrange();
  },
};
