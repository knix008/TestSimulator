const rows = () => $$('#rows [data-row]').length;
const way = (p) => $(`[data-way="${p}"]`);
const page = async (p) => { location.hash = `#settings?page=${p}`; return wait(`page ${p}`, () => $(`.page[data-of=${p}] h2`) && $(`.page[data-of=${p}]`)); };
const root = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
const kept = () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /look/.test(k))));
checks['departments are a tree'] = async () => {
  await setUp(); korean(); await view('people'); await wait('rows', () => rows() === 8);
  ok(way('본사/기술본부/개발팀'), 'no third level'); way('본사/기술본부').click(); await wait('with those below', () => rows() === 4); way('본사/기술본부/개발팀').click(); await wait('one team', () => rows() === 2);
  act('dep-new', $('.tree')); let d = await dialog('department'); eq($('[data-k=parent] option:checked', d).textContent.trim(), '개발팀', 'below the chosen'); set($('[data-k=name]', d), '가/나'); press('department', 'ok'); await wait('the reason', () => /부서/.test(text('[data-dialog=department] .error')));
  set($('[data-k=name]', d), '1파트'); set($('[data-k=kind]', d), '파트'); eq(layout(d), [], 'window'); press('department', 'ok'); await gone('department'); await wait('it is there', () => way('본사/기술본부/개발팀/1파트'));
  way('본사/기술본부/개발팀').click(); await wait('chosen', () => rows() === 2 && way('본사/기술본부/개발팀').matches('.on')); act('dep-edit', $('.tree')); d = await dialog('department'); set($('[data-k=name]', d), '제품개발팀'); press('department', 'ok'); await gone('department'); await wait('people went along', () => way('본사/기술본부/제품개발팀/1파트') && rows() === 2 && /제품개발팀/.test(text('#rows')));
  way('본사/기술본부/제품개발팀/1파트').click(); await wait('nobody', () => rows() === 0); act('dep-del', $('.tree')); await dialog('confirm'); press('confirm', 'yes'); await wait('gone', () => way('본사') && !way('본사/기술본부/제품개발팀/1파트'));
  const fold = $('.fold', way('본사').parentNode); fold.click(); await wait('folded', () => !way('본사/기술본부')); $('.fold', way('본사').parentNode).click(); await wait('open', () => way('본사/기술본부')); eq(layout(), [], 'layout');
};
checks['people move to another department'] = async () => {
  way('').click(); await wait('all', () => rows() === 8); ok($('.head [data-act=move]').disabled, 'moves nobody'); $('[data-mark]', $$('#rows [data-row]').find((r) => /1008/.test(r.textContent))).click(); await wait('marked', () => /1명 고름/.test(text('.filters output'))); act('move'); const d = await dialog('move'); set($('[data-k=department]', d), '본사/영업본부'); $('.primary', d).click(); await gone('move');
  await wait('moved', async () => (await api('GET', 'people')).find((p) => p.pin === '1008').department === '본사/영업본부');
};
checks['many people come from a file'] = async () => {
  const { importPeople } = await import('./src/bulk.js'); let done = false;
  importPeople('번호,이름,부서1,부서2,직위,카드\r\n3001,가가가,지사,부산팀,사원,810001\r\n3002,나나나,지사,부산팀,사원,810002\r\n1001,김하늘,본사,기술본부,수석,\r\nx,틀림,,,,\r\n').then((v) => { done = v; });
  const d = await dialog('import'); await wait('what it would do', () => $('.sums', d)); eq($$('.sums dd', d).map((x) => x.textContent), ['4', '2', '1', '0', '0', '0', '1'], 'counted'); ok(/번호/.test(text('[data-dialog=import] .report table')), 'no reason'); eq(layout(d), [], 'window'); eq((await api('GET', 'people')).length, 8, 'changed by looking');
  press('import', 'go'); await gone('import'); await wait('told', () => done); const all = await api('GET', 'people'); eq(all.length, 10, 'people'); eq(all.find((p) => p.pin === '3001').department, '지사/부산팀', 'levels'); eq(all.find((p) => p.pin === '1001').title, '수석', 'changed');
  ok((await api('GET', 'departments')).some((x) => x.path === '지사/부산팀'), 'no department made');
};
checks['people go into a file, and the server knows it'] = async () => {
  act('bar-export'); let d = await dialog('export'); ok($('.faces-too', d).hidden, 'faces in CSV'); set($('[data-k=format]', d), 'json'); ok(!$('.faces-too', d).hidden, 'no faces in JSON'); set($('[data-k=faces]', d), true); ok(!$('.warn', d).hidden, 'no warning'); eq(layout(d), [], 'window'); press('export', 'cancel'); await sleep(150); $('[data-dialog=unsaved] [data-b=drop]')?.click(); await gone('export');
  const f = await api('POST', 'people/export', { format: 'csv', faces: false, ids: [] }); ok(/3001/.test(f.text) && f.count === 10, 'the file'); const again = await api('POST', 'people/bulk', { text: f.text, dry: true }); eq([again.same, again.refused.length], [10, 0], 'both ways');
};
checks['faces are registered at the server'] = async () => {
  const pictures = await Promise.all(['a1', 'b1', 'nobody'].map(async (n) => { const c = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }); const g = c.getContext('2d'); g.fillStyle = n === 'a1' ? '#a86' : '#68a'; g.fillRect(0, 0, 200, 200); return new Promise((r) => { c.toBlob(r, 'image/jpeg'); }); }));
  const { facesFromFiles } = await import('./src/bulk.js'); facesFromFiles([new File([pictures[0]], '3001.jpg'), new File([pictures[1]], '9999_none.jpg'), new File([pictures[2]], 'noname.jpg')]);
  const d = await dialog('faces'); ok($('[data-b=go]', d).disabled, 'without consent'); set($('[data-k=consent]', d), true); press('faces', 'go'); await wait('the report', () => $('.sums', d), 30000); eq($$('.sums dd', d).map((x) => x.textContent), ['3', '0', '1', '0', '1', '0', '1'], 'counted'); eq(layout(d), [], 'window'); press('faces', 'cancel'); await gone('faces'); ok((await api('GET', 'people')).find((p) => p.pin === '3001').photo, 'no photo');
};
checks['everybody goes to the terminals at once'] = async () => { act('bar-send'); const d = await dialog('send'); eq($$('[data-sn]', d).length, 1, 'terminals'); eq(layout(d), [], 'window'); press('send', 'ok'); await gone('send'); await wait('said', () => /1대/.test(text('#notice'))); };
checks['a theme shows at once, and Cancel brings the old one back'] = async () => {
  const at = await page('look'); eq($$('.swatches', at).map((s) => s.children.length), [20, 20], 'themes'); const old = [kept().theme, root('--bg')];
  const pick = $$('.swatches [data-theme-id]', at)[27]; pick.click(); ok(root('--bg') !== old[1] && document.documentElement.dataset.mode === 'dark', 'not at once'); eq(kept().theme, pick.dataset.themeId, 'not kept');
  act('language'); await wait('English', () => document.documentElement.lang === 'en' && $('.page[data-of=look] .looks')); act('look-cancel'); await wait('back', () => document.documentElement.lang === 'ko' && $('.page[data-of=look] .looks')); eq([kept().theme, root('--bg')], old, 'as before');
};
checks['language, settings and About in the toolbar'] = async () => {
  eq($$('#bar .group:last-child [data-act]').map((b) => b.dataset.act), ['theme', 'themes', 'language', 'settings', 'about', 'me'], 'order'); const now = text('.theme-now b'); act('theme'); ok(text('.theme-now b') !== now, 'the palette changes nothing'); await view('people'); act('settings'); await page('look'); act('look-reset');
  act('about'); const d = await dialog('about'); { const c = $('.about img', d); await wait('the icon', () => c.naturalWidth); } ok(/MyOfficeStation \d+\.\d+\.\d+/.test(d.textContent), 'no version'); eq(layout(d), [], 'window'); press('about', 'ok'); await gone('about');
};
checks['an own theme'] = async () => {
  const at = $('.page[data-of=look]'); $('[data-theme-id=custom]', at).click(); ok(!$('.own', at).hidden, 'no colours'); eq($$('[data-colour]', at).length, 12, 'colours'); set($('[data-colour=bg]', at), '#123456'); eq(root('--bg').toLowerCase(), '#123456', 'not at once'); set($('[data-colour=text]', at), '#123455'); ok(!$('.own .warn', at).hidden, 'unreadable without a word'); eq(layout(at), [], 'layout');
  act('look-reset'); eq([kept().theme, kept().custom], ['system', null], 'default'); ok(root('--bg').toLowerCase() !== '#123456', 'colour stayed');
};
checks['the window of themes from the toolbar'] = async () => { const old = root('--bg'); act('themes'); await wait('the menu', () => $$('.menu.two .swatch').length === 42); ok($$('.menu .swatch').every((s) => s.offsetWidth >= 14 && s.offsetHeight >= 14), 'a colour cannot be seen');  const cut = $('.menu').scrollHeight > $('.menu').clientHeight + 1; ok(!cut, 'the menu has to be scrolled'); $$('.menu button').at(-1).click(); const d = await dialog('themes'); $$('.swatches [data-theme-id]', d)[33].click(); ok(root('--bg') !== old, 'not at once'); eq(layout(d), [], 'window'); press('themes', 'cancel'); await sleep(100); await gone('themes'); eq(root('--bg'), old, 'not back'); };
checks['the master and the other administrators'] = async () => {
  const at = await page('accounts'); await wait('the master', () => $('.badge.master', at)); await api('POST', 'operators', { name: 'second', password: 'second second', role: 'admin', rights: {} }); location.hash = '#settings?page=keep'; await page('accounts'); await wait('two', () => $$('.page [data-act=master]').length === 1); eq(layout(), [], 'layout');
  act('master', $('.page')); await dialog('confirm'); press('confirm', 'yes'); await wait('handed over', async () => (await api('GET', 'operators')).find((o) => o.name === 'second').master); await wait('may not touch the other', () => !$('.page [data-act=drop]') && $$('.page [data-act=change]').length === 1);
  const id = (await api('GET', 'operators')).find((o) => o.name === 'second').id; eq(await api('DELETE', `operators/${id}`).then(() => 'done', (e) => e.message), 'master-only', 'deleted the master');
};
checks['the audit log is searched and exported'] = async () => {
  act('bar-audit'); const at = await wait('the log', () => $('.page[data-of=audit] .logs [data-row]') && $('.page[data-of=audit]')); ok(/마스터 관리자 바꿈/.test(at.textContent), 'the last thing is missing'); eq(layout(), [], 'layout'); const none = $$('.logs td', at).filter((c) => /^[a-z]+(-[a-z]+)+$/.test(c.textContent)).map((c) => c.textContent); eq([...new Set(none)].filter((x) => x !== 'second'), [], 'actions without a name');
  set($('[data-f=what]', at), 'people-imported'); await wait('only those', () => { const all = $$('.logs [data-row]', at); return all.length && all.every((r) => /대량/.test(r.textContent)); }); const out = await api('POST', 'audit/export', { what: 'people-imported' }); ok(out.length && out.every((r) => r.action === 'people-imported'), 'exported'); act('kind-logs', at); await wait('terminals', () => $('.page[data-of=audit] [data-act=kind-logs].on'));
};
checks['logs go to files at the interval chosen'] = async () => {
  act('bar-files'); const at = await wait('the page', () => $('.page[data-of=logfiles] [data-k=minutes]') && $('.page[data-of=logfiles]')); set($('[data-k=on]', at), true); set($('[data-k=minutes]', at), '10'); set($('[data-k=megabytes]', at), '5'); eq(layout(), [], 'layout'); act('save', at); await wait('kept', async () => { const v = await api('GET', 'logfiles'); return v.on && v.minutes === 10 && v.megabytes === 5; });
  act('now', $('.page')); await wait('files', () => $$('.page .list [data-row]').length >= 2); ok(/audit/.test(text('.page .list')), 'no audit file');
};
checks['all of it in English'] = async () => { act('language'); await wait('English', () => document.documentElement.lang === 'en'); for (const p of ['look', 'accounts', 'audit', 'logfiles', 'keep']) { const at = await page(p); await sleep(150); eq($$('h2, h3, .hint, .btn, label > span', at).filter((e) => /[가-힣]/.test(e.textContent) && !e.dataset.lang).map((e) => e.textContent.slice(0, 40)), [], p); eq(layout(), [], p); } await view('people'); eq(layout(), [], 'people'); eq($$('.head .btn, .tree header, #bar .btn').filter((e) => /[가-힣]/.test(e.title + e.textContent) && !/language/.test(e.dataset.act)).map((e) => e.title), [], 'Korean left'); };
