// The pictures of the user's guide and the tutorial: `cargo xtask shots` opens the program in a headless
// browser, once in Korean and once in English, runs each scene here and photographs the window, or the part
// a scene returns, into doc/images/<language>/<name>.png.
const at = (path) => import(new URL(path, location.origin).href);
const { openWindow } = await at('/src/windows.js');
const app = globalThis.__app;
const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const ko = () => app.settings.language !== 'en';
const say = (a, b) => (ko() ? a : b);
async function until(what) { for (let i = 0; i < 400; i += 1) { const v = what(); if (v) return v; await sleep(25); } throw new Error(`nothing came: ${what}`); }
const popup = () => all('.popup').at(-1);
function part(el, pad = 10) { const r = el.getBoundingClientRect(); const x = Math.max(0, r.left - pad); const y = Math.max(0, r.top - pad); return { x, y, width: Math.min(innerWidth, r.right + pad) - x, height: Math.min(innerHeight, r.bottom + pad) - y }; }

/** The program as every picture begins: no window, the panels open. */
async function tidy() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  for (let i = 0; i < 5 && popup(); i += 1) { $('.popup-close, [data-dialog-button="cancel"], [data-dialog-button="close"]', popup())?.click(); await sleep(80); }
  for (const d of [...app.docs]) app.drop(d);
  app.set({ leftOpen: true, leftTab: 'outline', rightOpen: true, rightTab: 'format', bottomOpen: false });
}
const example = async (n) => { await app.openSample(n - 1); app.zoomTo?.(1); app.commands.zoomWidth.run(); await sleep(350); };
const pop = async (open, wait = 450) => { Promise.resolve(open()).catch(() => {}); await until(popup); await sleep(wait); return part(popup(), 0); };
const SCENES = [
  ['start', async () => { app.show(null); await sleep(900); }],
  ['window', async () => { await example(5); app.set({ bottomOpen: true, bottomTab: 'stats' }); await sleep(300); }],
  ['tools', async () => { await example(5); app.set({ leftTab: 'insert' }); await sleep(400); return part($('#left-panel'), 0); }],
  ['outline', async () => { await example(3); app.set({ leftTab: 'outline' }); await sleep(300); const r = part($('#left-panel'), 0); return { ...r, width: Math.min(900, innerWidth) }; }],
  ['properties', async () => { await example(5); app.run('caret', { pos: [0, 0, 0] }); app.run('select_para'); await sleep(300); const r = part($('#right-panel'), 0); return { ...r, x: r.x - 560, width: r.width + 560, height: Math.min(r.height, 640) }; }],
  ['bottom', async () => { await example(5); app.run('insert_text', { text: say('확인 ', 'Checked ') }); app.set({ bottomOpen: true, bottomTab: 'history' }); await sleep(300); const r = part($('#bottom-panel'), 0); return r; }],
  ['context', async () => { await example(5); const p = $('.doc:not([hidden]) .page').getBoundingClientRect(); const x = p.left + 260; const y = p.top + 170; $('.doc:not([hidden]) .page').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })); await sleep(400); }],
  ['letters', async () => { await example(5); app.run('caret', { pos: [0, 0, 0] }); app.run('select_para'); return pop(() => app.dialogs.charShape()); }],
  ['paragraphs', async () => { await example(5); return pop(() => app.dialogs.paraShape()); }],
  ['page-setup', async () => { await example(5); return pop(() => app.dialogs.pageSetup()); }],
  ['table', async () => { await example(5); return pop(() => app.dialogs.newTable()); }],
  ['signs', async () => { await example(5); app.set({ leftTab: 'signs' }); await until(() => all('.sign').length); await sleep(400); const r = part($('#left-panel'), 0); return { ...r, height: Math.min(r.height, 560) }; }],
  ['picture', async () => { await example(38); const o = app.view.call('objects').find((x) => x.kind !== 'table'); if (o) app.run('select_objects', { objs: [o.obj] }); await sleep(400); }],
  ['equation', async () => { await example(36); return pop(() => openWindow('equation', { script: 'x = {-b +- sqrt{b^2 -4ac}} over {2a}', size: 14, color: '#000000' }), 900); }],
  ['chart', async () => { await example(37); return pop(() => app.chart(), 900); }],
  ['symbols', async () => { await example(5); return pop(() => app.symbols?.() ?? openWindow('symbols', {})); }],
  ['contents', async () => { await example(3); return pop(() => app.dialogs.contents()); }],
  ['merge', async () => { await example(23); return pop(() => app.dialogs.mailMerge()); }],
  ['review', async () => { await example(40); app.set({ bottomOpen: true, bottomTab: 'comments' }); await sleep(400); }],
  ['markdown', async () => { app.newMarkdown(say(MD_KO, MD_EN), say('안내.md', 'Notes.md')); await sleep(900); }],
  ['pdf', async () => { await example(4); const { ask } = await at('/src/engine.js'); const { data } = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }); await app.openFile({ file: new File([data], say('회의록.pdf', 'Minutes.pdf')) }); await sleep(900); }],
  ['pdf-area', async () => { await example(4); const { ask } = await at('/src/engine.js'); const { data } = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }); await app.openFile({ file: new File([data], say('회의록.pdf', 'Minutes.pdf')) }); await sleep(700); const v = app.doc.view; const [w, h] = v.sizes[0].map((n) => n / 100); v.setAreaMode(true); v.choose({ page: 0, box: [w * 0.13, h * 0.16, w * 0.87, h * 0.285] }); await sleep(200); }],
  ['convert', async () => { await example(5); return pop(() => app.convertMany()); }],
  ['print', async () => { await example(5); const r = await pop(() => app.print(), 300); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100); await sleep(400); return r; }],
  ['ai-settings', async () => { await example(5); return pop(() => app.settingsWindow('ai')); }],
  ['ai-link', async () => { await example(5); return pop(() => app.settingsWindow('link')); }],
  ['ai', async () => { await example(5); app.set({ rightTab: 'ai' }); await sleep(500); }],
  ['settings', async () => { await example(5); return pop(() => app.settingsWindow('general')); }],
  ['macro', async () => { await example(5); return pop(() => app.macro('edit')); }],
  ['shortcuts', async () => { await example(5); return pop(() => app.shortcuts()); }],
  ['tutorial', async () => { await example(5); Promise.resolve(app.tutorial()).catch(() => {}); await sleep(900); }],
];
const MD_KO = '# 여름 캠프 안내\n\n**7월 20일**부터 사흘 동안 바닷가에서 지냅니다.\n\n## 준비물\n\n- 물통과 모자\n- 갈아입을 옷\n- [x] 신청서 내기\n- [ ] 참가비 내기\n\n| 날 | 할 일 |\n|---|---|\n| 첫날 | 도착, 저녁 식사 |\n| 둘째 날 | 바다 탐험 |\n\n> 비가 오면 실내에서 진행합니다.\n';
const MD_EN = '# Summer camp\n\nThree days by the sea from **20 July**.\n\n## What to bring\n\n- A bottle and a hat\n- Spare clothes\n- [x] Hand in the form\n- [ ] Pay the fee\n\n| Day | Plan |\n|---|---|\n| First | Arrival, dinner |\n| Second | Exploring the shore |\n\n> We stay indoors when it rains.\n';

export const names = () => SCENES.map(([name]) => [name]);
export async function run(i) { await tidy(); return (await SCENES[i][1]()) ?? null; }
