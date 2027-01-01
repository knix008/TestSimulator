// The pictures of the guide and the tutorial, with the real maps of Seoraksan (this needs the
// network). Each scene sets the program up and may name the part to show.
const Y = new Date().getFullYear();
const L2 = (ko, en) => (app.s.language === 'ko' ? ko : en);
const calm = async () => { await made(); await until(() => q('#progress').hidden, 'still working', 40000); document.querySelector('#notice')?.remove(); await wait(700); };
/** The tutorial as it stands at one of its steps. */
const lesson = async (i, after = async () => {}) => { app.saved = true; await app.teach(i); await calm(); await after(); await calm(); };
const map = async (id, more) => { await app.sample(id, more); await calm(); };
const scenes = {
  step1: () => lesson(0, async () => { app.setTool('area-new'); app.change((d) => { d.region = { lon: 128.465, lat: 38.12, w: 9000, h: 9000 }; }); app.setTool('area-new'); }),
  step2: () => lesson(1),
  step3: () => lesson(2, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 30, far: 1.05 }); }),
  step4: () => lesson(3, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 30, far: 1.05 }); app.change((d) => { d.map = 'esri-imagery'; }); await calm(); press('#bar [data-act=basemap]'); }),
  step5: () => lesson(4, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 26, far: 1.05 }); app.change((d) => { d.look.up = 1.5; }); }),
  step6: () => lesson(5, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 34, far: 1.05 }); app.change((d) => { d.date = `${Y}-12-21`; d.minutes = 965; }, { undo: false }); }),
  step7: () => lesson(6, async () => { app.show('split'); app.change((d) => { d.map = 'esri-topo'; d.look.contours = true; d.minutes = 840; }); }),
  step8: () => lesson(8, async () => { app.show('split'); app.change((d) => { d.minutes = 840; }, { undo: false }); app.pick({ kind: 'shape', id: app.doc.shapes.find((s) => s.kind === 'cut').id }); app.open('cut'); app.tutorial.go(7); await wait(300); }),
  step9: () => lesson(9, async () => { app.show('3d'); app.v3.home({ turn: 335, tilt: 40, far: 1.1 }); app.pick({ kind: 'shape', id: app.doc.shapes.find((s) => s.kind === 'sight').id }); app.tutorial.at = 8; app.tutorial.show(); }),
  step10: () => lesson(9, async () => { app.show('split'); app.pick(null); app.v3.home({ turn: 335, tilt: 36, far: 1.2 }); app.open('sun'); }),
  window: async () => { await map('seorak'); app.v3.home({ turn: 335, tilt: 30, far: 1.1 }); await calm(); },
  start: async () => { app.home(); await wait(1800); },
  welcome: async () => { app.welcome(); await until(() => q('[data-look] img')?.complete, 'no picture'); await wait(400); },
  examples: async () => { app.home(); await wait(300); q('#start').scrollTop = q('[data-card=examples]')?.offsetTop ?? 700; await wait(1500); },
  city: async () => { await map('haeundae'); app.show('3d'); app.v3.home({ turn: 320, tilt: 24, far: 0.6 }); app.change((d) => { d.minutes = 1080; }, { undo: false }); await calm(); },
  hours: async () => { await map('bukhan', { after: 'hours' }); app.show('3d'); await until(() => app.heat, 'no hours', 60000); app.lower(); await calm(); },
  area: async () => { await map('bukhan', { map: 'osm' }); const { lon, lat } = app.doc.region; app.addShape('line', [[lon - 0.02, lat - 0.01], [lon, lat + 0.005], [lon + 0.015, lat + 0.02]]); await wait(300); app.addShape('area', [[lon - 0.025, lat - 0.02], [lon - 0.005, lat - 0.025], [lon, lat - 0.008], [lon - 0.02, lat - 0.005]]); await wait(600); app.run('tab-places'); await calm(); },
  strip: async () => { await map('seorak', { map: 'osm' }); const p = spotOf([app.doc.region.lon, app.doc.region.lat]); app.placeMenu({ lon: app.doc.region.lon, lat: app.doc.region.lat }, { ...p, target: q('#flat canvas') }, 'flat'); await wait(500); },
  file: async () => { await map('seorak'); app.run('menu-file'); await wait(300); },
  settings: async () => { await land(); app.keep({ detail: 'fine' }); app.run('settings-views'); await wait(400); return '[data-dialog=settings] .dialog, [data-dialog=settings]'; },
  wish: async () => { await map('yeouido'); const m = [['Claude', 'anthropic', 'claude-opus-5-6'], ['Ollama', 'ollama', 'qwen3.5:4b']]; app.keep({ models: m.map(([name, kind, model]) => ({ id: kind, kind, name, url: kind === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.anthropic.com', key: kind === 'ollama' ? '' : 'x', model })), model: 'anthropic' }); app.bar(); app.run('ai'); await wait(300); q('[data-wish]').value = L2('여의도를 가을 저녁 햇빛으로, 가운데에 400m 타워', 'Yeouido in autumn evening light with a 400 m tower in the middle'); await wait(300); },
  models: async () => { await land(); app.keep({ models: [{ id: 'a', kind: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434', key: '', model: 'qwen3.5:4b' }, { id: 'b', kind: 'anthropic', name: 'Claude', url: 'https://api.anthropic.com', key: 'sample', model: 'claude-opus-5-6' }, { id: 'c', kind: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', key: '', model: '' }], model: 'b' }); app.run('settings-ai'); await wait(400); return '[data-dialog=settings] .dialog, [data-dialog=settings]'; },
  island: async () => { app.saved = true; app.keep({ models: [], model: '' }); app.home(); app.run('ai'); await until(() => q('[data-dialog=wish]'), 'no window'); q('[data-wish]').value = L2('가상의 화산섬에 300m 타워', 'An imaginary volcano island with a 300 m tower'); press('[data-dialog=wish] [data-b=go]'); await until(() => !q('[data-dialog=wish]'), 'not built', 40000); await calm(); app.run('tab-places'); await calm(); },
  progress: async () => { await map('yeouido'); const steps = { heights: 1, land: 1, light: 1, map: 0.62, town: 0.4 }; const say = () => app.progress(0.71, L2('지도를 입히는 중 158/256', 'Laying the map 158/256'), { steps, stop: true }); say(); app.work.from -= 4200; say(); app.work.draw(); await wait(350); },
  services: async () => { await land(); app.run('settings-service'); await wait(400); return '[data-dialog=settings] .dialog, [data-dialog=settings]'; },
  contours: async () => { await map('halla', { map: 'osm' }); app.show('3d'); app.change((d) => { d.look.mode = 'height'; d.look.contours = true; }); await calm(); },
};
