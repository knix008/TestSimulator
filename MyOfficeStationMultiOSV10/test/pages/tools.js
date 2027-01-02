// The size of the cameras, the menus of the right button, doors kept open, people for a new terminal.
const label = (b) => b.getAttribute('aria-label') || b.title || b.textContent.trim();
/** The right button on something: the names in the menu, [] when none opens. */
const right = async (el) => { $('.menu')?.remove(); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + Math.min(r.width / 2, 200), clientY: r.top + Math.min(r.height / 2, 20) }); el.dispatchEvent(e); await sleep(30); return $$('.menu button'); };
const named = async (el, name) => { const b = (await right(el)).find((x) => name.test(label(x))); ok(b, `no ${name} in: ${$$('.menu button').map(label).join(', ')}`); return b; };
const shutMenu = () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); $('.menu')?.remove(); };
/** A strip of icons: inside the window, none twice, none off, each with a name, the rows straight. */
const good = (list, where) => {
  ok(list.length, `${where}: no menu`); const m = $('.menu').getBoundingClientRect(); ok(m.left >= 0 && m.top >= 0 && m.right <= innerWidth && m.bottom <= innerHeight, `${where}: sticks out`);
  const icons = list.map((b) => b.querySelector('svg')?.innerHTML); const twice = list.filter((b, i) => icons.indexOf(icons[i]) !== i).map(label); eq(twice, [], `${where}: an icon twice`); eq(list.filter((b) => b.disabled || !label(b)).length, 0, `${where}: off or without a name`);
  const tops = [...new Set(list.map((b) => Math.round(b.getBoundingClientRect().top)))]; ok(tops.length <= (list.length <= 10 ? 1 : 5), `${where}: not in rows`);
};
checks['the cameras get smaller and larger'] = async () => {
  await setUp(); korean(); for (const name of ['로비', '복도', '뒷문']) await api('POST', 'cameras', { name, address: CAMERA, login: 'admin', password: 'camera' });
  await view('cameras'); await wait('cameras', () => $$('.cam').length === 3); const wide = () => $('.cam').getBoundingClientRect().width; eq(text('[data-act=usual]'), '100%', 'at first'); const usual = wide();
  const s = $('.scale').getBoundingClientRect(); const n = $('[data-act=usual]').getBoundingClientRect(); ok(Math.abs(n.left + n.width / 2 - s.left - s.width / 2) < 1, 'the number is not in the middle'); const [a, b] = ['smaller', 'larger'].map((x) => $(`[data-act=${x}]`).getBoundingClientRect()); ok(a.right <= s.left && b.left >= s.right && Math.abs(s.left - a.right - (b.left - s.right)) < 1, 'buttons not at both sides');
  act('larger'); eq(text('[data-act=usual]'), '110%', 'one step'); for (let i = 0; i < 4; i++) act('larger'); ok(wide() > usual * 1.2, `not larger: ${usual} ${wide()}`);
  const r = $('[data-size]'); set(r, r.min); eq(text('[data-act=usual]'), '50%', 'least'); ok(wide() < usual * 0.75, 'not smaller'); ok($('[data-act=smaller]').disabled, 'still smaller'); eq(layout(), [], 'small'); set(r, r.max); eq(text('[data-act=usual]'), '300%', 'most'); ok($('[data-act=larger]').disabled, 'still larger'); eq(layout(), [], 'large'); ok($('#view').scrollWidth <= $('#view').clientWidth + 1, 'too wide');
  act('smaller'); eq(text('[data-act=usual]'), '290%', 'a step down'); act('usual'); eq(text('[data-act=usual]'), '100%', 'back'); eq(r.value, '0', 'the slider in the middle'); eq(Math.round(wide()), Math.round(usual), 'width');
  act('smaller'); await view('people'); await view('cameras'); await wait('kept', () => text('[data-act=usual]') === '90%'); act('usual');
};
const PLACES = { monitor: ['.door', '.tile, .tiles > *', '.log [data-row]'], people: ['#rows [data-row]', '.branch'], access: ['.item'], devices: ['.device'], cameras: ['.cam'], events: ['#rows [data-row]'], visitors: ['[data-row]'], zones: ['.zone'], attendance: ['#rows [data-row]'] };
checks['every panel and item has a menu of the right button'] = async () => {
  const [d] = await api('GET', 'devices'); await api('POST', 'tap', { sn: d.sn, pin: '1001', door: 1 }); await sleep(600); const missing = [];
  for (const lang of ['ko', 'en']) {
    if (document.documentElement.lang !== lang) { act('language'); await sleep(200); }
    for (const [v, places] of Object.entries(PLACES)) { await view(v); await wait(`${v}: something there`, () => $(`#view.${v} ${places[0]}`)); for (const p of places) { const el = $(`#view ${p}`); if (!el) { missing.push(`${v} ${p}`); continue; } good(await right(el), `${lang} ${v} ${p}`); } const h = $('#view h1'); good(await right(h), `${lang} ${v} head`); shutMenu(); }
    for (const s of ['#nav [data-view=people]', '#bar .btn', '#title', '#status']) good(await right($(s)), `${lang} ${s}`);
  }
  shutMenu(); eq(missing, [], 'nothing of it'); korean();
};
checks['fields keep the menu that can paste'] = async () => { await view('people'); const i = $('[data-f=text]'); eq((await right(i)).length, 0, 'a menu of ours'); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); i.dispatchEvent(e); ok(!e.defaultPrevented, 'taken away'); };
checks['the menu does what it says'] = async () => {
  await wait('rows', () => $('#rows [data-row]')); const name = $('#rows [data-row]').cells[1].textContent.trim(); (await named($('#rows [data-row]'), /기록/)).click(); await wait('events', () => $('#view.events')); ok(name, 'no name');
  await view('cameras'); await wait('a camera', () => $('.cam')); (await named($('.cam'), /바꾸기/)).click(); await dialog('camera-edit'); good(await right($('[data-dialog=camera-edit] h2, [data-dialog=camera-edit] header')), 'window'); shutMenu(); await wait('open still', () => $('[data-dialog=camera-edit]')); press('camera-edit', 'cancel'); await gone('camera-edit');
  // By the keyboard: the arrows go along, the name is below.
  const list = await right($('.cam')); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })); await wait('the second', () => document.activeElement === list[1]); eq(text('.menu p'), label(list[1]), 'its name'); shutMenu();
};
checks['a door is kept open by hand and let go'] = async () => {
  await view('monitor'); await wait('online', async () => (await api('GET', 'doors')).every((d) => d.online)); eq(label((await right($('.door')))[0]), '열기', 'the first in the menu'); (await named($('.door'), /강제 개방/)).click(); let d = await dialog('hold'); eq($$('[data-door]:checked', d).length, 1, 'chosen'); eq(layout(d), [], 'window'); set($('[data-k=span]', d), '30'); press('hold', 'ok'); await gone('hold');
  await wait('open', () => /강제 개방/.test(text('.door')) && $('.door [data-act=release]')); await wait('the mark below', () => /강제 개방 1/.test(text('#status'))); eq(layout(), [], 'layout'); act('release', $('.door')); await wait('over', () => !$('.door [data-act=release]'));
  act('bar-hold'); (await wait('menu', () => $$('.menu button')[0])).click(); d = await dialog('hold'); press('hold', 'ok'); await wait('a door is asked for', () => /하나 이상/.test(text('[data-dialog=hold] .error'))); set($('[data-every]', d), true); set($('[data-k=span]', d), 'at'); ok($$('[data-of=at]', d).every((x) => x.offsetParent), 'no times'); eq(layout(d), [], 'with times');
  set($('[data-k=until]', d), $('[data-k=from]', d).value); press('hold', 'ok'); await dialog('confirm'); press('confirm', 'yes'); await wait('refused', () => text('[data-dialog=hold] .error').length > 3); set($('[data-k=span]', d), '0');
  // Two doors of the example must not be open together: that is said; without one of them it works.
  press('hold', 'ok'); await dialog('confirm'); press('confirm', 'yes'); await wait('tied doors', () => /하나만/.test(text('[data-dialog=hold] .error'))); const tied = (await api('GET', 'zones')).find((z) => z.kind === 'interlock').config.doors; set($(`[data-door="${tied[0]}"]`, d), false); press('hold', 'ok'); await dialog('confirm'); press('confirm', 'yes'); await gone('hold');
  await wait('three', async () => (await api('GET', 'doors')).filter((x) => x.mode === 'force').length === 3); await api('POST', 'doors/hold', { on: false, doors: [] }); await wait('none', async () => (await api('GET', 'doors')).every((x) => x.mode !== 'force'));
};
checks['doors by the clock'] = async () => {
  const day = [['00:00', '23:59']]; await api('POST', 'schedules', { name: '늘', days: Array(7).fill(day) }); await view('access'); $('[data-tab=doors]').click(); await wait('doors', () => $$('#rows [data-row]').length === 4); eq(layout(), [], 'layout');
  const s = () => $('#rows [data-row] [data-rule=open]'); const o = $$('option', s()).find((x) => x.textContent === '늘'); ok(o, 'not offered'); set(s(), o.value); await wait('open', () => /개방|열/.test($('#rows [data-row]').cells[1].textContent)); await wait('today', () => $('#rows .opens')); eq((await api('GET', 'doors'))[0].rule.open, Number(o.value), 'kept');
  good(await right($('#rows [data-row] td')), 'a door'); shutMenu(); set(s(), '0'); await wait('no longer', () => !$('#rows .opens'));
  act('hold', $('#rows')); await dialog('hold'); press('hold', 'ok'); await gone('hold'); await wait('held', () => $('#rows [data-act=release]')); eq(layout(), [], 'held'); act('release', $('.head')); await wait('over', () => !$('#rows [data-act=release]'));
};
checks['a new terminal gets the people who are registered'] = async () => {
  await api('POST', 'people', { name: '새얼굴', pin: '3001', department: '', active: true, groups: [] }).catch((e) => { throw new Error(`person: ${e.message ?? e}`); }); await view('devices'); act('virtual'); const v = await dialog('virtual'); set($('[data-k=name]', v), '새 단말기'); press('virtual', 'ok'); await gone('virtual');
  const card = () => $$('.device').find((x) => /새 단말기/.test(x.textContent)); await wait('there', card); await wait('online', () => !/끊김/.test(card().textContent)); await named(card(), /사용자 내려보내기/).then((b) => b.click()); const d = await dialog('give'); eq(layout(d), [], 'window'); press('give', 'ok'); await wait('a choice is asked for', () => text('[data-dialog=give] .error')).catch(() => {});
  if ($('[data-dialog=give]')) { const r = $('[value=groups]', d); r.click(); ok(!$('.whom', d).hidden, 'no groups'); $('[value=all]', d).click(); press('give', 'ok'); await gone('give'); }
  const dev = (await api('GET', 'devices')).find((x) => x.name === '새 단말기'); await wait('he comes in', async () => { await api('POST', 'tap', { sn: dev.sn, pin: '3001', door: 1 }); await sleep(400); return (await api('GET', 'events?limit=5')).rows?.some?.((e) => e.pin === '3001' && e.class === 'granted') ?? false; });
};
