// The pictures of doc/ (cargo xtask shots): each scene starts from an empty page, brings the real
// program into a state by its own buttons, and may name the window to cut the picture to.
const ko = document.documentElement.lang === 'ko';
const T = (k, e) => (ko ? k : e);
const lesson = async (n) => {
  await blank(); app.teach(0); await wait(80);
  for (let i = 0; i < n; i++) { press('[data-t=make]'); await wait(40); if (i < n - 1) press('[data-t=next]'); await wait(40); }
  view.box(...(n === 10 ? [[-75, -110], [235, 165]] : n === 9 ? [[-24, -72], [190, 112]] : [[-24, -26], [190, 118]])); await wait(120);
};
/** The same for the window that offers the tutorial: only the drawing. */
const step = async (n) => {
  await lesson(n); app.tutorial.stop(); app.keep({ rulers: false, grid: false, left: false, right: false, bottom: false }); app.arrange(); await wait(120);
  view.box(...(n === 10 ? [[-72, -62], [232, 162]] : [[-16, -22], [186, 112]])); await wait(120);
  const v = q('#view').getBoundingClientRect();
  const [w, h] = [Math.min(v.width, (v.height * 5) / 3), Math.min(v.height, (v.width * 3) / 5)].map((x) => x - 22);
  const o = document.createElement('div'); o.id = 'cut'; o.style.cssText = `position:fixed;pointer-events:none;left:${v.left + (v.width - w) / 2}px;top:${v.top + (v.height - h) / 2}px;width:${w}px;height:${h}px`; document.body.append(o);
  return '#cut';
};
/** A window of its own, shown over the whole page. */
const windowed = async (src) => { const f = document.createElement('iframe'); f.dataset.dialog = 'window'; f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;border:0'; f.src = src; document.body.append(f); await new Promise((r) => { f.onload = r; }); for (let i = 0; i < 200 && !f.contentWindow.__ready; i++) await wait(50); await wait(300); return f; };
const printed = async () => { const real = window.open; window.open = () => ({}); app.run('print'); await wait(100); window.open = real; return windowed('print.html'); };
const scenes = {
  start: async () => { app.home(); await wait(900); },
  examples: async () => { app.home(); q('[data-card=examples]').scrollIntoView(); await wait(900); },
  backdrop: async () => { app.keep({ scene: 'gears', cardClear: 30 }); app.applied(false); q('[data-card=scene]').scrollIntoView({ block: 'end' }); await wait(700); },
  startsettings: async () => { app.home(); app.run('settings-home'); await wait(150); document.activeElement.blur(); return '[data-dialog=settings]'; },
  welcome: async () => { app.keep({ tutorial: true, lessons: [] }); app.home(); app.welcome(); await wait(700); },
  step1: () => step(1), step2: () => step(2), step3: () => step(3), step4: () => step(4), step5: () => step(5), step6: () => step(6), step7: () => step(7), step8: () => step(8), step9: () => step(9), step10: () => step(10),
  lesson1: () => lesson(1), lesson2: () => lesson(2), lesson3: () => lesson(3), lesson4: () => lesson(4), lesson5: () => lesson(5), lesson6: () => lesson(6), lesson7: () => lesson(7), lesson8: () => lesson(8), lesson9: () => lesson(9), lesson10: () => lesson(10),
  window: async () => { await sample('flange'); await wait(300); },
  drawing: async () => { await blank(); app.start('line'); click([0, 0]); click([60, 0]); hover([60.4, 40.3]); await wait(150); },
  snapping: async () => { await blank(); enter('ci; 40,30; 20'); enter('li; 0,0; 90,60', ''); app.start('line'); click([10, 50]); hover([40.5, 30.4]); await wait(150); },
  snapmenu: async () => { await blank(); app.snapMenu({ x: 560, y: 380 }); await wait(80); },
  selecting: async () => { await sample('bracket'); app.run('select-none'); view.box([-10, -20], [130, 100]); const a = at([-6, 92]); const b = at([84, -6]); send('pointermove', a, { buttons: 0 }); send('pointerdown', a); send('pointermove', { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }); send('pointermove', b); await wait(150); },
  properties: async () => { await sample('flange'); ask('choose', { ids: [shapes().find((e) => e.shape.kind === 'circle').id] }); app.refresh(true); await wait(150); },
  modify: async () => { await blank(); enter('rec; 0,0; 60,40', 'k', 'ci; 30,20; 8', 'k'); app.run('select-all'); app.start('rotate'); type('[data-opt=angle]', 30); type('[data-opt=keep]', true); type('[data-opt=copies]', 3); hover([30, 20]); await wait(150); },
  hatching: async () => { await sample('front'); app.start('hatch'); app.run('pattern'); await wait(200); return '[data-dialog=pattern]'; },
  dimensions: async () => { await sample('shaft'); view.box([-20, -62], [285, 62]); await wait(150); },
  dimsettings: async () => { await sample('shaft'); app.run('drawing-dims'); await wait(120); return '[data-dialog=drawing]'; },
  layers: async () => { await sample('house'); app.run('tab-layers'); await wait(150); },
  layerform: async () => { await sample('house'); app.run('layer_edit-axes'); await sample('house'); app.run('layer_edit-walls'); await wait(120); return '[data-dialog=layer]'; },
  parts: async () => { await sample('house'); app.run('tab-library'); await wait(500); },
  blocks: async () => { await sample('house'); for (const id of ['bed2', 'desk', 'round']) { await app.part(id); await wait(30); } app.start(''); app.run('tab-blocks'); await wait(300); },
  typing: async () => { await blank(); enter('rec; 0,0; 100,60', 'k', 'ci; 50,30; 20', 'k', 'x=12.5', 'cal', '2*pi*x', 'sqrt(3^2+4^2)', 'cal', 'li; 0,0; @50<30; @20,0', ''); app.view2d.fit(); await wait(150); },
  commands: async () => { await blank(); app.run('commands'); await wait(150); return '[data-dialog=commands]'; },
  measuring: async () => { await sample('bracket'); app.start('info_distance'); click([0, 0]); click([120, 14]); await wait(200); },
  paper: async () => { await sample('house'); app.run('page'); await wait(150); return '[data-dialog=page]'; },
  onpaper: async () => { await sample('house'); app.keep({ paper: true, widths: true }); view.fit(); app.bar(); await wait(200); },
  settings: async () => { app.home(); app.run('settings'); await wait(150); return '[data-dialog=settings]'; },
  viewsettings: async () => { app.home(); app.run('settings-view'); await wait(150); return '[data-dialog=settings]'; },
  printing: async () => { await sample('house'); await printed(); },
  printguide: async () => {
    localStorage.setItem('mydraftcad.print', JSON.stringify({ title: '', document: 'tutorial', size: 100, language: T('ko', 'en'), theme: 'light' }));
    const f = await windowed('print.html'); const t = q('[data-k=together]', f.contentDocument); t.value = 2; t.dispatchEvent(new Event('input', { bubbles: true })); q('[data-act=zoom-page]', f.contentDocument).click(); await wait(900); localStorage.removeItem('mydraftcad.print.setup.text');
  },
  dark: async () => { app.keep({ theme: 'midnight' }); app.theme(); await sample('motor'); await wait(300); },
};
