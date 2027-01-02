// The right button on the globe of the start page and in the panels at the left.
const { names: glyphs } = await import('/src/icons.js');
const begin = async () => { app.saved = true; app.opened1 = false; app.aim = null; app.found = null; app.limbs = {}; app.shut = undefined; app.keep({ homeView: 'earth', earthSpin: false, earthNames: true, earthNight: false, favourites: [], still: true, left: true }); app.home(); await wait(150); app.backdrop.show(100, 25, 1.3e7, { at: true }); return app.backdrop; };
const menu = () => q('.menu.strip');
/** The names of what is offered; the menu is whole, in the window, and no picture comes twice. */
const offered = (where) => {
  const m = menu(); must(m, `${where}: no menu`); const b = [...m.querySelectorAll('button')]; const r = m.getBoundingClientRect(); must(b.length && b.every((x) => x.title && x.querySelector('svg')?.innerHTML), `${where}: a button without name or picture`);
  must(r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && m.scrollWidth <= m.clientWidth + 1, `${where}: the menu is cut off`); const g = b.map((x) => x.querySelector('svg').innerHTML); must(new Set(g).size === g.length, `${where}: one picture twice: ${b.map((x) => x.title)}`); must(m.querySelector('b').textContent, `${where}: no title`);
  const gone = [...m.children].filter((x, i, l) => x.tagName === 'HR' && (!l[i + 1] || l[i + 1].tagName === 'HR' || l[i - 1].tagName === 'B')); must(!gone.length, `${where}: an empty row`); return b.map((x) => x.title);
};
const choose = async (title) => { const b = [...menu().querySelectorAll('button')].find((x) => x.title === title); must(b, `no “${title}”`); b.click(); await wait(40); };
const right = (s, where = s) => { const e = typeof s === 'string' ? q(s) : s; must(e, `no ${s}`); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 12, clientY: r.top + 6 }); e.dispatchEvent(ev); must(ev.defaultPrevented, `${where}: the menu of the browser`); return offered(where); };
const on = (b, lon, lat, up = 0) => { const r = b.canvas.getBoundingClientRect(); const [x, y] = b.toScreen(lon, lat); return { clientX: r.left + x, clientY: r.top + y - up }; };
const rightAt = (b, at, where) => { for (const k of ['pointerdown', 'pointerup']) send(b.canvas, k, at, { button: 2 }); return offered(where); };
const has = (l, ...names) => { for (const n of names) must(l.includes(n), `no “${n}” in ${l}`); };
const hasNot = (l, ...names) => { for (const n of names) must(!l.includes(n), `“${n}” in ${l}`); };
const checks = {
  'the globe of the start page offers what fits the place': async () => {
    const b = await begin(); let l = rightAt(b, on(b, 78, 23), 'India'); has(l, '3D로 보기', '지도로 열기', '즐겨찾기에 넣기', '좌표 복사', '인도 전체', '지구 전체 보기'); must(app.aim?.point, 'the place is not chosen');
    await choose('즐겨찾기에 넣기'); must(app.s.favourites.length === 1, 'no favourite'); hasNot(rightAt(b, on(b, b.camera.lon, 0), 'the sea'), '인도 전체');
    rightAt(b, on(b, 78, 23), 'India'); await choose('인도 전체'); must(app.aim.whole && app.aim.name === '인도' && b.country !== null, 'the country is not chosen');
    const { PLACES } = await import('/src/places.js'); const e = PLACES.find((x) => x.id === 'halla'); b.show(127, 34, 6e5, { at: true }); rightAt(b, on(b, e.lon, e.lat, 12), 'a pin'); must(app.aim.id === 'halla', 'the pin is not chosen');
    await choose('이름 숨기기'); must(!app.s.earthNames, 'names'); b.show(100, 25, 1.3e7, { at: true }); const r = b.canvas.getBoundingClientRect(); l = rightAt(b, { clientX: r.right - 3, clientY: r.top + r.height / 2 }, 'beside the earth'); has(l, '이름 보이기', '저절로 돌기'); hasNot(l, '3D로 보기', '좌표 복사');
    key('Escape'); menu()?.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); must(!menu(), 'Esc leaves it open');
  },
  'its commands open the place': async () => {
    let b = await begin(); rightAt(b, on(b, 78, 23), 'India'); await choose('3D로 보기'); await until(() => app.view !== 'start', 'not opened'); await made(); close(app.doc.region.lon, 78, 0.5, 'longitude');
    b = await begin(); rightAt(b, on(b, 78, 23), 'India'); await choose('지도로 열기'); await until(() => app.view === 'map', 'no map');
    b = await begin(); rightAt(b, on(b, 78, 23), 'India'); await choose('지구본에서 열기'); await until(() => app.view === 'globe', 'no globe'); close(app.globe.camera.lon, 78, 0.5, 'longitude');
  },
  'the tree of the start page': async () => {
    await begin(); has(right('[data-act=earth-ready-seorak]'), '3D로 보기', '지도로 열기', '그곳으로 날아가기', '좌표 복사'); await choose('즐겨찾기에 넣기'); hasNot(right('[data-act=earth-ready-seorak]'), '즐겨찾기에 넣기'); await choose('그곳으로 날아가기'); must(app.aim.id === 'seorak', 'not flown there');
    press('[data-act=earth-kept-0]'); has(right('[data-act=earth-kept-0]'), '이름 바꾸기'); await choose('이름 바꾸기'); type('[data-dialog=rename] [data-k=name]', '내 산'); await ok('rename'); must(app.s.favourites[0].name === '내 산' && q('[data-act=earth-kept-0]').textContent === '내 산' && q('.aim h2').textContent === '내 산', 'not renamed');
    right('[data-act=earth-kept-0]'); await choose('즐겨찾기에서 빼기'); must(!app.s.favourites.length && !app.aim && q('.aim').hidden, 'it stays');
    await app.search('브라질'); has(right('[data-act=earth-found-0]'), '지구본에서 열기'); right('.dock [data-act=limb-found]'); await choose('지우기'); must(!app.found, 'not cleared');
    right('.dock [data-act=limb-ready]'); await choose('모두 접기'); must(!q('.dock .twig[aria-expanded=true]'), 'some are open'); hasNot(right('.dock header', 'the head'), '모두 접기'); await choose('모두 펼치기'); must(!q('.dock .twig[aria-expanded=false]') && q('[data-act=earth-ready-sydney]'), 'some are closed');
    right('.dock [data-act^=kinds-]', 'a group'); await choose('접기'); must(all('.dock .twig[aria-expanded=false]').length === 1, 'the group stays open'); has(right('.dock .empty', 'an empty section'), '접기');
    app.recents = [{ name: 'a.myworld', text: '' }]; (await import('/src/earth.js')).dock(app); has(right('[data-act=recent-0]'), '열기', '목록에서 빼기'); hasNot(offered('a file'), '파일 경로 복사');
    const s = q('.dock input[type=search]'); const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); s.dispatchEvent(ev); must(!ev.defaultPrevented, 'the search has lost the menu for its text');
  },
  'the left panel: places, maps and what is mine': async () => {
    await begin(); await land(); app.run('tab-places'); has(right('#left [data-act=visit-seorak]'), '3D로 보기', '3D 없이 그곳만 보기'); right('#left [data-act=limb-kept]'); await choose('지금 영역을 즐겨찾기에'); must(app.s.favourites.length === 1, 'the area is no favourite'); right('#left [data-act=favourite-0]'); await choose('즐겨찾기에서 빼기'); must(!app.s.favourites.length, 'it stays');
    app.run('tab-maps'); hasNot(right('#left [data-act=map-osm]'), '이 지도로 바꾸기'); right('#left [data-act=map-esri-imagery]'); await choose('이 지도로 바꾸기'); must(app.doc.map === 'esri-imagery', 'another map');
    const o = q('#left [data-overlay]').dataset.overlay; right(`#left label[for="over-${o}"]`); await choose('겹쳐 보기'); must(app.doc.overlays.includes(o), 'no overlay'); right(`#left label[for="over-${o}"]`); await choose('숨기기'); must(!app.doc.overlays.length, 'it stays');
    for (const e of all('#left .twig :is(.item > button[data-act], .item > label)')) right(e, e.textContent);
    app.change((d) => { d.marks.push({ id: 'm1', name: 'one', lon: 127.5, lat: 37.5, color: '#e0362c' }); d.shapes.push({ id: 's1', kind: 'line', name: 'two', points: [[127.49, 37.5], [127.51, 37.5]], color: '#e8820c' }); }); app.run('tab-mine'); app.run('keepview');
    has(right('#left [data-act=pick-mark-m1]'), '여기서 보이는 범위', '좌표 복사', '이름 바꾸기'); must(app.sel.id === 'm1', 'not chosen'); await choose('이름 바꾸기'); type('[data-dialog=rename] [data-k=name]', 'peak'); await ok('rename'); must(app.doc.marks[0].name === 'peak', 'not renamed');
    has(right('#left [data-act=pick-shape-s1]'), '단면 보기'); await choose('지우기'); must(!app.doc.shapes.length, 'it stays'); has(right('#left [data-act^=goview-]'), '이 장면 보기'); await choose('지우기'); must(!app.doc.views.length, 'the view stays');
    has(right('#left header', 'the head'), '장소', '지도', '왼쪽 패널 접기'); await choose('왼쪽 패널 접기'); must(!app.s.left, 'not folded'); has(right('#left .strip', 'the folded panel'), '왼쪽 패널 펴기'); await choose('왼쪽 패널 펴기'); must(app.s.left, 'not unfolded'); app.saved = true;
  },
  'every picture of the menus is there': async () => { const code = await (await fetch('/src/context.js')).text(); const list = Array.isArray(glyphs) ? glyphs : glyphs(); for (const [, g] of code.matchAll(/\bt\('([a-z0-9]+)'/g)) must(list.includes(g), `no picture ${g}`); },
};
