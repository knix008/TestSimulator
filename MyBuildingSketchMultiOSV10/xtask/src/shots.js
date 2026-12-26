// The pictures of doc/ (cargo xtask shots): each scene starts from an empty page, brings the real
// program into a state by its own buttons, and may name the window to cut the picture to.
const ko = document.documentElement.lang === 'ko';
const T = (k, e) => (ko ? k : e);
const menu = (i) => { const l = [...document.querySelectorAll('.menu button')]; must(l.length, 'no menu'); l.at(i).click(); };
const three = async (id, view = '3d', ms = 1200) => { await sample(id); app.show(view); await wait(ms); };
const plan = async (id, level = 0) => { await sample(id); app.show('plan'); if (level) app.run(`level-${app.state.levels.filter((l) => l.z >= 0)[level - 1].id}`); await wait(200); app.plan.fit(); await wait(200); };
/** The plan nearer: `k` times larger around a point of the building. */
const near = (p, scale) => { app.plan.origin = p; app.plan.scale = scale; app.plan.draw(); };
const tool = (t, tabId) => { tab(tabId); press(`[data-act=tool-${t}]`); };
const area = (t, on, pts) => { tool(t, on); for (const p of pts) click(p); key('Enter'); key('Escape'); };
const low = (h) => { app.keep({ bottom: true, tall: h }); app.lower(); app.arrange(); };
/** Every check is through. */
const checked = () => until(() => !app.review.busy && Object.keys(app.review.parts).length, 'no review');
const four = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const lesson = async (n) => {
  await blank(); app.run('tutorial'); await wait(150);
  for (let i = 0; i < n; i++) { press('[data-t=make]'); await wait(60); if (i < n - 1) press('[data-t=next]'); await wait(60); }
  app.plan.origin = [4500, 2080]; app.plan.scale = 0.052; app.plan.draw(); await wait(app.view === 'plan' ? 150 : 1200);
};
/** The same for the window that offers the tutorial: only the drawing, 640 × 384 like its frame there. */
const step = async (n) => {
  await lesson(n); app.tutorial.stop(); app.keep({ rulers: false, scaleBar: false }); app.applied(false);
  // The roof does not show in the plan; the step after it turns the house round.
  if (n === 8) app.show('3d');
  if (n === 10) low(Math.round(q('#center').getBoundingClientRect().height - 176));
  await wait(200);
  const flat = app.view === 'plan';
  if (flat) { app.plan.origin = [4500, 3500]; app.plan.scale = 0.044; app.plan.draw(); } else app.v3.look();
  if (n === 5) choose(first('floor').id);
  if (n === 9) { const [c, m] = [app.v3.camera, app.v3.controls.target]; const [x, y] = [c.position.x - m.x, c.position.y - m.y]; c.position.x = m.x - y; c.position.y = m.y + x; c.lookAt(m); app.v3.controls.update?.(); }
  await wait(900);
  const v = q(flat ? '#plan' : '#three').getBoundingClientRect();
  const [w, h] = [620, 364];
  const o = document.createElement('div'); o.id = 'cut'; o.style.cssText = `position:fixed;pointer-events:none;left:${v.left + (v.width - w) / 2}px;top:${n === 10 ? v.top + 10 : v.top + (v.height - h) / 2 + (flat ? 0 : 34)}px;width:${w}px;height:${h}px`; document.body.append(o);
  return '#cut';
};
const house = async () => { // the small house of the tutorial, finished
  await blank(); app.run('tutorial'); await wait(100);
  for (let i = 0; i < 8; i++) { press('[data-t=make]'); await wait(40); press('[data-t=next]'); await wait(40); }
  app.tutorial.stop(); app.show('plan'); app.keep({ bottom: false }); app.lower(); app.arrange(); await wait(60); app.plan.origin = [4500, 3400]; app.plan.scale = 0.055; app.plan.draw();
};
/** A window of its own, shown over the whole page. */
const windowed = async (src) => { const f = document.createElement('iframe'); f.dataset.dialog = 'window'; f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;border:0'; f.src = src; document.body.append(f); await new Promise((r) => { f.onload = r; }); for (let i = 0; i < 200 && !f.contentWindow.__ready; i++) await wait(50); await wait(300); return f; };
const scenes = {
  start: async () => { app.saved = true; app.home(); await wait(5200); },
  examples: async () => { app.saved = true; app.home(); q('[data-card=examples]').scrollIntoView(); await wait(900); },
  window: async () => { await three('02', 'split'); app.keep({ bottom: true }); app.run('schedule'); await checked(); app.v3.look(); app.plan.fit(); await wait(700); },
  modes: async () => { await sample('02'); app.show('split'); await app.run('style-shaded'); await wait(800); press('[data-act=modes]'); await wait(300); },
  backdrop: async () => { app.saved = true; app.home(); app.keep({ siteKind: 'castle', cardClear: 25 }); app.applied(false); q('[data-card=site]').scrollIntoView({ block: 'end' }); await wait(2500); app.keep({ siteKind: 'tower', cardClear: 12 }); },
  startsettings: async () => { app.saved = true; app.home(); app.run('settings-home'); await wait(150); document.activeElement.blur(); return '[data-dialog=settings]'; },
  welcome: async () => { app.saved = true; app.keep({ tutorial: true, lessons: [] }); app.home(); app.welcome(); await wait(900); },
  step1: () => step(1), step2: () => step(2), step3: () => step(3), step4: () => step(4), step5: () => step(5),
  step6: () => step(6), step7: () => step(7), step8: () => step(8), step9: () => step(9), step10: () => step(10),
  lesson1: () => lesson(1), lesson2: () => lesson(2), lesson3: () => lesson(3), lesson4: () => lesson(4), lesson5: () => lesson(5),
  lesson6: () => lesson(6), lesson7: () => lesson(7), lesson8: () => lesson(8), lesson9: () => lesson(9), lesson10: () => lesson(10),
  properties: async () => { await house(); choose(first('window').id); app.show('split'); await wait(900); },
  library: async () => { await house(); app.show('split'); app.run('tab-library'); await wait(900); },
  curved: async () => {
    await box(); tool('arcwall', 'arch'); click([0, 9000]); click([9000, 9000]); click([4500, 12000]); tool('window', 'arch'); click([4500, 12000]); key('Escape'); tool('stair', 'arch'); click([3000, 2500]); click([6000, 2500]); key('Escape'); key('Escape');
    choose(first('stair').id); type('#right [data-key=shape]', 'spiral'); app.show('split'); await wait(900);
  },
  panels: async () => { await blank(); tool('curtain', 'arch'); click([0, 0]); click([12000, 0]); key('Escape'); key('Escape'); choose(first('curtain').id); press('#right [data-act=panels]'); await wait(80); const c = document.querySelectorAll('[data-cell]'); press('[data-kind=door]'); c[c.length - 3].click(); press('[data-kind=louver]'); c[0].click(); c[1].click(); return '[data-dialog=panels]'; },
  terrain: async () => {
    await house(); app.selected.clear(); near([4500, 4000], 0.02); area('terrain', 'site', four(-9000, -8000, 28000, 24000)); tool('spot', 'site'); for (const [p, z] of [[[17000, 14000], 4500], [[4000, 15000], 2600], [[17000, -6000], 900]]) { click(p); await wait(40); type('[data-dialog=ground] [data-k=z]', z); await ok('ground'); }
    tool('pad', 'site'); for (const p of four(-1500, -1500, 12000, 10000)) click(p); key('Enter'); await wait(40); type('[data-dialog=ground] [data-k=z]', -200); await ok('ground'); key('Escape'); choose(first('terrain').id); app.show('split'); app.plan.fit(); await wait(1200);
  },
  mass: async () => { await blank(); area('mass', 'site', [[0, 0], [30000, 0], [34000, 18000], [6000, 18000]]); choose(first('mass').id); type('#right [data-key=height]', 28800); press('#right [data-act=frommass]'); await wait(60); await ok('frommass'); app.show('3d'); app.v3.look(); await wait(1200); },
  frame: async () => {
    await blank(); tab('struct'); const xs = [0, 7000, 14000]; const ys = [0, 6000, 12000]; const add = (e) => ask0('add', { elem: e }); const up = app.state.levels.find((l) => l.z > 0).id;
    app.do(() => { for (const x of xs) for (const y of ys) add({ cat: 'column', ty: app.typeOf('column'), level: app.level, path: [[x, y]] }); for (const x of xs) for (const i of [0, 1]) add({ cat: 'beam', ty: app.typeOf('beam'), level: up, path: [[x, ys[i]], [x, ys[i + 1]]] }); for (const y of ys) for (const i of [0, 1]) add({ cat: 'beam', ty: app.typeOf('beam'), level: up, path: [[xs[i], y], [xs[i + 1], y]] }); add({ cat: 'floor', ty: app.typeOf('floor'), level: app.state.levels.find((l) => l.z > 0).id, path: four(0, 0, 14000, 12000) }); return true; });
    press('[data-act=solve]'); await until(() => app.analysis, 'no analysis'); await checked(); low(380); press('#lower [data-act=tint]'); await wait(200); app.show('split'); app.plan.fit(); app.v3.look(); await wait(900);
  },
  services: async () => { await plan('08', 2); app.show('split'); app.look = undefined; tab('mep'); app.run('spaces'); await wait(900); },
  colours: async () => { await plan('16', 1); tab('room'); press('[data-act=colours]'); menu(3); await wait(300); },
  ways: async () => { await plan('17', 1); tab('room'); press('#tools [data-act=ways]'); await wait(500); },
  notes: async () => { await house(); app.selected.clear(); tab('note'); press('[data-act=autodim]'); press('[data-act=tagall]'); menu(0); press('[data-act=tagall]'); menu(1); app.plan.fit(); await wait(200); },
  lock: async () => { await house(); app.selected.clear(); tool('dim', 'note'); click([0, 5400]); click([5000, 5400]); key('Enter'); key('Escape'); choose(app.all('note').find((n) => n.p.kind === 'dim').id); await wait(100); },
  section: async () => { await sample('18'); app.show('plan'); const b = app.plan; b.fit(); tool('section', 'sheet'); const xs = app.all('wall').flatMap((w) => w.path.map((p) => p[0])); const ys = app.all('wall').flatMap((w) => w.path.map((p) => p[1])); const m = (Math.min(...ys) + Math.max(...ys)) / 2 + 700; click([Math.min(...xs) - 3000, m]); click([Math.max(...xs) + 3000, m]); await wait(700); app.plan.fit(); await wait(200); },
  elevation: async () => { await sample('26'); app.show('plan'); app.run('elevation-south'); await wait(900); app.plan.fit(); await wait(200); },
  sheet: async () => { await sample('01'); app.show('plan'); tab('sheet'); press('[data-act=sheetset]'); await wait(500); const v = app.state.views.filter((x) => x.kind === 'sheet'); app.run(`saved-${v[1].id}`); await wait(500); return '[data-dialog=sheet]'; },
  looks: async () => { await plan('01', 1); tab('sheet'); press('[data-act=looks]'); await wait(80); press('[data-dialog=looks] [data-f] [data-plus]'); await wait(80); return '[data-dialog=looks]'; },
  energy: async () => { await three('01', 'split'); tab('study'); press('#tools [data-act=energy]'); await until(() => app.energy, 'no energy'); await checked(); low(430); app.plan.fit(); await wait(400); },
  sun: async () => { await three('01'); tab('study'); press('#tools [data-act=sun]'); await wait(300); type('[data-hour]', 16); await wait(300); press('[data-hours]'); await wait(900); },
  cut: async () => { await three('01'); tab('study'); press('#tools [data-act=cutbox]'); await wait(200); const s = q('#cut [data-c="5"]'); s.value = 42; s.dispatchEvent(new Event('input', { bubbles: true })); await wait(1200); },
  walk: async () => { await three('06'); tab('study'); press('#tools [data-act=walk]'); await wait(1000); },
  render: async () => { await three('27'); tab('study'); press('#tools [data-act=render]'); for (let i = 0; i < 900 && !(q('progress')?.value >= 1); i++) await wait(50); await wait(200); },
  alternatives: async () => { await blank(); app.run('search'); await wait(60); press('[data-dialog=search] [data-b=go]'); for (let i = 0; i < 400 && !q('.alt'); i++) await wait(50); await wait(300); return '[data-dialog=search]'; },
  types: async () => { await house(); app.run('types'); await wait(80); press(`[data-ty="${first('wall').ty}"]`); await wait(80); return '[data-dialog=types]'; },
  materials: async () => { await house(); app.run('materials'); await wait(120); return '[data-dialog=materials]'; },
  component: async () => { await blank(); app.run('component'); await wait(300); return '[data-dialog=component]'; },
  globals: async () => { await house(); app.run('globals'); await wait(60); press('[data-dialog=globals] [data-a] [data-plus]'); await wait(30); type('[data-dialog=globals] [data-a] [data-k=name]', T('층고', 'storey')); type('[data-dialog=globals] [data-a] [data-k=f]', '3300'); await wait(60); return '[data-dialog=globals]'; },
  tablespec: async () => { await house(); app.run('tablespec'); await wait(60); type('[data-dialog=tablespec] [data-cat]', 'door'); await wait(60); return '[data-dialog=tablespec]'; },
  script: async () => { await blank(); app.run('script'); await wait(300); press('[data-dialog=script] [data-b=run]'); await wait(300); return '[data-dialog=script]'; },
  check: async () => { await plan('05', 1); app.run('check'); await checked(); low(330); app.plan.fit(); q('#lower [data-group]')?.click(); await wait(400); },
  phases: async () => { await house(); app.run('worksets'); await wait(60); press('[data-dialog=manage] [data-plus]'); await wait(60); return '[data-dialog=manage]'; },
  issue: async () => { await house(); app.show('split'); await wait(700); choose(first('wall').id); app.run('issue'); await wait(80); type('[data-dialog=issue] [data-k=title]', T('현관 벽 높이 확인', 'Check the entrance wall')); type('[data-dialog=issue] [data-k=text]', T('구조 도면과 200 mm 다릅니다.', 'It differs from the structural drawing by 200 mm.')); return '[data-dialog=issue]'; },
  live: async () => { await house(); app.run('live'); await wait(80); type('[data-l=url]', 'http://192.168.0.10:8717'); type('[data-l=room]', T('강변-사옥', 'river-office')); type('[data-l=name]', T('하나', 'Ada')); return '[data-dialog=live]'; },
  ai: async () => { await blank(); app.run('ai'); await wait(100); type('[data-wish]', T('지상 6층 지하 1층 유리 커튼월 업무 시설, 1층은 상가, 옥상 정원', 'A six-storey office with a glass curtain wall, shops on the ground floor, one basement and a roof garden')); return '[data-dialog=design]'; },
  aimade: async () => { await blank(); app.run('ai'); await wait(80); type('[data-wish]', T('지상 6층 지하 1층 유리 커튼월 업무 시설, 옥상 정원', 'A six-storey office with a glass curtain wall, one basement and a roof garden')); press('[data-b=go]'); await wait(2500); app.show('3d'); app.v3.look(); await wait(1000); },
  aisettings: async () => { app.saved = true; app.home(); const M = (id, kind, name, url, model) => ({ id, kind, name, url, key: '', model }); app.keep({ models: [M('a', 'ollama', 'Ollama', 'http://127.0.0.1:11434', ''), M('b', 'anthropic', 'Anthropic', 'https://api.anthropic.com', 'claude-opus-5-6')] }); app.run('settings-ai'); await wait(150); return '[data-dialog=settings]'; },
  settings: async () => { app.saved = true; app.home(); app.run('settings'); await wait(150); return '[data-dialog=settings]'; },
  printing: async () => {
    await sample('01'); app.show('plan'); tab('sheet'); press('[data-act=sheetset]'); await wait(300); const real = window.open; window.open = () => ({}); app.run('printsheets'); await wait(200); window.open = real;
    await windowed('print.html');
  },
  printguide: async () => {
    localStorage.setItem('mybuildingsketch.print', JSON.stringify({ title: '', document: 'tutorial', size: 100, language: T('ko', 'en'), theme: 'light' }));
    const f = await windowed('print.html'); const z = f.contentDocument.querySelector('[data-act=zoom-page]'); const t = f.contentDocument.querySelector('[data-k=together]'); t.value = 2; t.dispatchEvent(new Event('input', { bubbles: true })); z.click(); await wait(900); f.contentDocument.querySelectorAll('.page')[1].scrollIntoView({ block: 'center', behavior: 'instant' }); await wait(200); localStorage.removeItem('mybuildingsketch.print.setup.text');
  },
  dark: async () => { app.keep({ theme: 'midnight' }); app.theme(); await three('29', 'split'); await wait(500); },
  tower: async () => { await three('09'); app.keep({ left: false, right: false }); app.arrange(); app.v3.look(); await wait(900); },
};
