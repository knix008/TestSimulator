// The pictures of the guide and the tutorial, with the real maps of Seoraksan (this needs the
// network). Each scene sets the program up and may name the part to show.
const Y = new Date().getFullYear();
const L2 = (ko, en) => (app.s.language === 'ko' ? ko : en);
const calm = async () => { await made(); await until(() => q('#progress').hidden, 'still working', 40000); document.querySelector('#notice')?.remove(); await wait(700); };
/** The tutorial as it stands at one of its steps. */
const lesson = async (i, after = async () => {}) => { app.saved = true; await app.teach(i); await calm(); await after(); await calm(); };
const map = async (id, more) => { await app.visit(id, more); await calm(); };
const scenes = {
  step1: () => lesson(0, async () => { app.globe.show(135, 36, 1.2e7, { at: true }); await wait(2500); }),
  step2: () => lesson(1, async () => { app.globe.show(127.8, 36.5, 3.6e6, { at: true }); app.look({ lon: 127.8, lat: 36.4 }); await wait(2500); }),
  step3: () => lesson(2, async () => { app.globe.show(128.465, 38.12, 42000, { at: true }); app.setTool('area-new'); app.globe.area = { lon: 128.465, lat: 38.12, w: 9000, h: 9000 }; app.globe.draw(); await wait(3000); }),
  step4: () => lesson(3, async () => { await calm(); app.v3.home({ turn: 335, tilt: 34, far: 1.3 }); }),
  step5: () => lesson(4, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 30, far: 1.05 }); }),
  step6: () => lesson(5, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 26, far: 1.05 }); app.change((d) => { d.look.up = 1.5; }); }),
  step7: () => lesson(6, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 34, far: 1.05 }); app.change((d) => { d.map = 'esri-topo'; }); await calm(); press('#bar [data-act=basemap]'); }),
  step8: () => lesson(7, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 34, far: 1.05 }); app.change((d) => { d.map = 'esri-imagery'; d.date = `${Y}-12-21`; d.minutes = 965; }, { undo: false }); app.open('sun'); }),
  step9: () => lesson(9, async () => { app.show('split'); app.change((d) => { d.minutes = 840; }, { undo: false }); app.pick({ kind: 'shape', id: app.doc.shapes.find((s) => s.kind === 'cut').id }); app.open('cut'); app.tutorial.at = 8; app.tutorial.show(); await wait(300); }),
  step10: () => lesson(9, async () => { app.show('split'); app.pick(null); app.v3.home({ turn: 335, tilt: 36, far: 1.2 }); app.open('sun'); }),
  globe: async () => { app.saved = true; await app.opened(app.fresh()); app.look({ lon: 138.5, lat: 36.3 }); app.globe.show(132, 30, 1.25e7, { at: true }); await wait(4500); },
  night: async () => { app.saved = true; app.keep({ sunlit: true, degrees: true }); await app.opened(app.fresh({ map: 'bluemarble' })); app.change((d) => { d.date = `${Y}-06-21`; d.minutes = 1230; }, { undo: false }); app.globe.show(105, 22, 1.25e7, { at: true }); app.show('globe'); await wait(4500); },
  world: async () => { app.saved = true; await app.opened(app.fresh({ map: 'atlas' }), { view: 'map' }); app.flat.show(15, 25, 2.4e7); app.look({ lon: -52, lat: -10 }); await wait(2500); },
  print: async () => { await map('matterhorn', { map: 'esri-topo' }); app.extra = () => {}; const p = app.run('print'); await until(() => q('[data-dialog=paper]'), 'no questions'); await ok('paper'); await p; const f = document.createElement('iframe'); f.src = '/print.html'; f.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:99999;background:#fff'; document.body.append(f); await until(() => f.contentWindow.__ready, 'no print window'); await wait(1500); },
  window: async () => { await map('matterhorn'); app.v3.home({ turn: 215, tilt: 28, far: 1.15 }); await calm(); },
  start: async () => { app.keep({ homeView: 'earth', earthSpin: false }); app.home(); await wait(3500); await app.run('earth-ready-seorak'); await wait(4500); },
  cards: async () => { app.keep({ homeView: 'cards' }); app.home(); await wait(1800); },
  welcome: async () => { app.welcome(); await until(() => q('[data-look] img')?.complete, 'no picture'); await wait(400); },
  places: async () => { app.keep({ homeView: 'cards' }); app.home(); await wait(300); q('#start').scrollTop = q('[data-card=places]')?.offsetTop ?? 700; await wait(1500); },
  city: async () => { await map('busan'); app.show('3d'); app.v3.home({ turn: 320, tilt: 24, far: 0.6 }); app.change((d) => { d.minutes = 1080; }, { undo: false }); await calm(); },
  hours: async () => { await map('yosemite', { after: 'hours' }); app.show('3d'); await until(() => app.heat, 'no hours', 60000); app.lower(); await calm(); },
  area: async () => { await map('seorak', { map: 'osm' }); const { lon, lat } = app.doc.region; app.addShape('line', [[lon - 0.02, lat - 0.01], [lon, lat + 0.005], [lon + 0.015, lat + 0.02]]); await wait(300); app.addShape('area', [[lon - 0.025, lat - 0.02], [lon - 0.005, lat - 0.025], [lon, lat - 0.008], [lon - 0.02, lat - 0.005]]); await wait(600); app.run('tab-mine'); await calm(); },
  strip: async () => { await map('seorak', { map: 'osm' }); const p = spotOf([app.doc.region.lon, app.doc.region.lat]); app.placeMenu({ lon: app.doc.region.lon, lat: app.doc.region.lat }, { ...p, target: q('#flat canvas') }, 'flat'); await wait(500); },
  startmenu: async () => { app.keep({ homeView: 'earth', earthSpin: false }); app.home(); app.backdrop.show(100, 25, 1.3e7, { at: true }); await wait(4500); const b = app.backdrop; const r = b.canvas.getBoundingClientRect(); const [x, y] = b.toScreen(78, 23); const at = { clientX: r.left + x, clientY: r.top + y }; for (const k of ['pointerdown', 'pointerup']) b.canvas.dispatchEvent(new PointerEvent(k, { bubbles: true, pointerId: 1, button: 2, ...at })); await wait(900); },
  treemenu: async () => { await map('seorak', { map: 'osm' }); app.run('tab-places'); await wait(200); const e = q('#left [data-act=visit-halla]'); const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 90, clientY: r.bottom - 6 })); await wait(500); },
  file: async () => { await map('seorak'); app.run('menu-file'); await wait(300); },
  settings: async () => { await land(); app.keep({ detail: 'fine' }); app.run('settings-views'); await wait(400); return '[data-dialog=settings] .dialog, [data-dialog=settings]'; },
  progress: async () => { await map('seoul'); const steps = { heights: 1, land: 1, light: 1, map: 0.62, town: 0.4 }; const say = () => app.progress(0.71, L2('지도를 입히는 중 158/256', 'Laying the map 158/256'), { steps, stop: true }); say(); app.work.from -= 4200; say(); app.work.draw(); await wait(350); },
  services: async () => { await land(); app.run('settings-service'); await wait(400); return '[data-dialog=settings] .dialog, [data-dialog=settings]'; },
  contours: async () => { await map('halla', { map: 'osm' }); app.show('3d'); app.change((d) => { d.look.mode = 'height'; d.look.contours = true; }); await calm(); },
};
