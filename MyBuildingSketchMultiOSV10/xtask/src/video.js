// What happens in the tutorial video (cargo xtask video). A step is [chapter, sentence, acts]; an act
// is done by a real mouse and keyboard: click, move, drag, type, key, wait, show, hold, or run (one of
// `acts` below). '@x,y' is a place in the plan in millimetres of the building.
const app = window.__app;
const ko = document.documentElement.lang === 'ko';
const T = (k, e) => (ko ? k : e);
const $1 = (s) => document.querySelector(s);
const { ask } = await import('/src/engine.js');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const all = (c) => app.all(c);
const menuRow = (text) => { for (const b of document.querySelectorAll('.menu button')) if (b.textContent.includes(text)) return b; return null; };
const find = (sel) => (sel.startsWith('menu:') ? menuRow(sel.slice(5)) : $1(sel));
const place = (sel) => {
  if (sel[0] === '@') {
    const [x, y] = sel.slice(1).split(',').map(Number);
    const r = app.plan.canvas.getBoundingClientRect(); const [a, b] = app.plan.toScreen([x, y]);
    return { x: r.left + a, y: r.top + b, left: r.left + a - 14, top: r.top + b - 14, width: 28, height: 28 };
  }
  const e = find(sel); if (!e) return null;
  const outer = e.closest('.scroll, #start, .menu');
  const o = outer?.getBoundingClientRect(); let r = e.getBoundingClientRect();
  if (o && (r.top < o.top || r.bottom > o.bottom)) { e.scrollIntoView({ block: 'center' }); r = e.getBoundingClientRect(); }
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height };
};
const seen = (sel) => { if (sel[0] === '@') return true; const e = find(sel); return Boolean(e && e.getClientRects().length); };
const near = (x, y, scale) => { app.plan.origin = [x, y]; app.plan.scale = scale; app.plan.draw(); };
const value = (sel, v) => { const e = $1(sel); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
/** The camera goes round the building. */
const turn = async (by, steps = 70) => {
  const v = app.v3; const c = v.controls.target; const p0 = v.camera.position.clone().sub(c);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps; const a = by * t * t * (3 - 2 * t);
    v.camera.position.set(c.x + p0.x * Math.cos(a) - p0.y * Math.sin(a), c.y + p0.x * Math.sin(a) + p0.y * Math.cos(a), c.z + p0.z);
    v.controls.update(); v.draw(); await frames(); await pause(20);
  }
};
const acts = {
  house: async () => { app.keep({ bottom: false }); app.lower(); app.arrange(); await frames(); near(4500, 3700, 0.056); },
  turn: () => turn(1.1), back: () => turn(-0.9), far: () => turn(1.6, 90),
  thin: async () => { app.types.wall = 'w-part'; app.tools(); },
  hip: async () => { app.types.roof = 'r-hip'; app.tools(); },
  high: async () => { const r = all('roof')[0]; app.do(() => { ask('set', { ids: [r.id], key: 'offset', value: 3000 }); ask('set', { ids: [r.id], key: 'overhang', value: 600 }); return true; }); app.selected.clear(); app.rightPanel(); app.mark(); },
  furnish: async () => { for (const [ty, x, y, rot] of [['table6', 2500, 3000, 0], ['bed-double', 7500, 5000, 0], ['bookcase', 5400, 6300, 90]]) { app.do(() => ask('add', { elem: { cat: 'asset', ty, level: 1, path: [[x, y]], p: { rot } } })); await pause(500); } },
  fit: async () => { app.plan.fit(); },
  tour: async () => { app.saved = true; await app.sample('20'); app.show('3d'); app.v3.look(); await pause(300); },
  tower: async () => { app.saved = true; await app.sample('26'); app.show('3d'); app.v3.look(); await pause(300); },
  day: async () => { for (let h = 8; h <= 17; h += 0.25) { value('[data-hour]', h); await frames(); await pause(40); } },
  walk: async () => { const press = (type) => document.body.dispatchEvent(new KeyboardEvent(type, { code: 'KeyW', key: 'w', bubbles: true })); press('keydown'); await pause(3500); press('keyup'); },
  checked: async () => { for (let i = 0; i < 400 && (app.review.busy || !app.review.parts.structure); i++) await pause(100); },
  studied: async () => { for (let i = 0; i < 400 && !app.energy; i++) await pause(100); },
  sheet: async () => { const v = app.state.views.filter((x) => x.kind === 'sheet'); app.run(`saved-${v[0].id}`); await pause(300); },
  shut: async () => { $1('.dialog [data-x]')?.click(); await pause(100); },
  plan: async () => { app.selected.clear(); app.show('plan'); near(4500, 3400, 0.055); app.rightPanel(); },
  sketched: () => app.run('style-sketch'), boned: () => app.run('style-frame'), shadedAgain: () => app.run('style-shaded'),
  home: async () => { app.saved = true; app.home(); await pause(400); },
  fresh: async () => { app.saved = true; },
  models: async () => { const M = (id, kind, name, url, model) => ({ id, kind, name, url, key: '', model }); app.keep({ models: [M('a', 'ollama', 'Ollama', 'http://127.0.0.1:11434', 'llama3.3'), M('b', 'anthropic', 'Anthropic', 'https://api.anthropic.com', 'claude-opus-5-6')], model: 'a' }); app.bar(); },
  folded: async () => { app.keep({ bottom: false }); app.lower(); app.arrange(); },
};
const START = T('시작', 'Start'), HOUSE = T('집 짓기', 'Building a house'), CHANGE = T('고치기', 'Changing it'), PAPER = T('도면', 'Drawings'), STUDY = T('해석', 'Studies'), AI = T('AI로 설계', 'Design with AI'), MORE = T('더 큰 건물', 'Larger buildings'), END = T('마무리', 'The end');
const corners = ['@0,0', '@9000,0', '@9000,7000', '@0,7000'].map((p) => ['click', p]);
const steps = () => [
  [START, T('MyBuildingSketch는 건물을 모델 하나로 그립니다. 평면, 3D, 도면, 물량이 그 모델에서 나옵니다.', 'MyBuildingSketch draws a building as one model. Plans, 3D, sheets and quantities all come from it.'), [['hold', 6500]]],
  [START, T('‘새 건물’을 눌러 빈 평면에서 시작합니다.', 'Press New building to start with an empty plan.'), [['click', '#start [data-act=new]'], ['run', 'house']]],
  [HOUSE, T('‘네모 벽’을 고르고 두 모서리를 누르면 바깥벽 네 개가 생깁니다.', 'Choose Box walls and click two corners: four outside walls.'), [['click', '[data-act=tool-rectwall]'], ['click', '@0,0'], ['click', '@9000,7000']]],
  [HOUSE, T('‘벽’으로 줄을 그어 방을 둘로 나눕니다. Esc 를 누르면 그리기가 끝납니다.', 'Wall divides the house into two rooms. Esc finishes drawing.'), [['click', '[data-act=tool-wall]'], ['run', 'thin'], ['click', '@5000,0'], ['click', '@5000,7000'], ['key', 'Escape']]],
  [HOUSE, T('문은 벽을 누르면 달립니다. 벽에는 알맞은 구멍이 납니다.', 'Click a wall to place a door. The wall gets the hole it needs.'), [['click', '[data-act=tool-door]'], ['click', '@2500,0'], ['click', '@5000,2000']]],
  [HOUSE, T('창도 같은 방법으로 냅니다.', 'Windows work the same way.'), [['click', '[data-act=tool-window]'], ['click', '@7000,0'], ['click', '@2500,7000'], ['click', '@7000,7000'], ['key', 'Escape']]],
  [HOUSE, T('바닥은 모서리를 차례로 누르고 Enter 로 닫습니다.', 'For the floor, click the corners in turn and close with Enter.'), [['click', '[data-act=tool-floor]'], ...corners, ['key', 'Enter'], ['key', 'Escape']]],
  [HOUSE, T('‘실 자동 인식’은 벽으로 닫힌 공간에 이름과 면적을 붙입니다.', 'Find rooms gives every closed space a name and an area.'), [['click', '[data-act=rooms]']]],
  [HOUSE, T('왼쪽 ‘라이브러리’에서 가구를 골라 평면에 놓습니다.', 'Choose furniture in the Library on the left and place it in the plan.'), [['click', '[data-act=tab-library]'], ['click', '[data-piece=sofa3]'], ['click', '@2500,6000'], ['key', 'Escape'], ['run', 'furnish']]],
  [HOUSE, T('지붕은 모임지붕으로 고르고 바닥처럼 외곽을 그립니다.', 'Choose a hip roof and draw its outline like the floor.'), [['click', '[data-act=tab-browser]'], ['click', '[data-act=tool-roof]'], ['run', 'hip'], ...corners, ['key', 'Enter'], ['key', 'Escape'], ['run', 'high']]],
  [HOUSE, T('‘3D’를 누르면 지은 집이 나옵니다. 빈 곳을 끌면 돌아갑니다.', 'Press 3D to see the house. Drag empty space to turn it.'), [['click', '[data-act=view-3d]'], ['hold', 900], ['drag', '#three', 260, -14], ['drag', '#three', -330, -10]]],
  [CHANGE, T('‘나란히’로 평면과 3D를 함께 봅니다. 창을 누르면 오른쪽에 속성이 나옵니다.', 'Both shows the plan beside 3D. Click a window and its properties appear on the right.'), [['click', '[data-act=view-split]'], ['run', 'fit'], ['click', '@7000,0'], ['show', '#right']]],
  [CHANGE, T('너비를 바꾸면 평면과 3D가 함께 바뀝니다.', 'Change the width, and the plan and 3D change together.'), [['type', '#right [data-key=width]', '2600'], ['key', 'Enter'], ['hold', 900]]],
  [CHANGE, T('패널 제목의 빨간 단추는 패널을 접고 폅니다. 맨 위 오른쪽의 파란 단추도 같은 일을 합니다. 패널 사이의 막대를 끌면 크기가 바뀝니다.', 'The red button in a panel title folds the panel and opens it again, and so do the blue buttons at the top right. Drag the bar between panels to change their size.'), [['click', '#right [data-act=panel-right]'], ['hold', 900], ['click', '#sides [data-act=side-right]'], ['drag', '.splitter[data-split=left]', 90, 0], ['hold', 500]]],
  [PAPER, T('‘자동 치수’와 ‘모두 태그’가 도면에 치수와 이름표를 붙입니다.', 'Dimension all and Tag all write the dimensions and tags.'), [['run', 'plan'], ['click', '[data-act=tools-note]'], ['click', '[data-act=autodim]'], ['click', '[data-act=tagall]'], ['click', T('menu:문', 'menu:Doors')]]],
  [PAPER, T('‘시트 자동 구성’은 평면, 입면, 일람표를 도면 틀에 놓습니다.', 'Make a sheet set lays plans, elevations and schedules out on sheets.'), [['click', '[data-act=tools-sheet]'], ['click', '[data-act=sheetset]'], ['hold', 700], ['run', 'sheet'], ['hold', 1800], ['run', 'shut']]],
  [PAPER, T('일람표는 모델에서 바로 셉니다. 벽을 옮기면 숫자도 바뀝니다.', 'Schedules are counted from the model. Move a wall and the numbers follow.'), [['click', '[data-act=panel-bottom]'], ['click', '#lower [data-act=schedule]'], ['show', '#lower']]],
  [STUDY, T('‘문제’는 모델, 구조, 에너지, 설비, 피난에서 찾은 문제를 모두 모읍니다. 줄을 펼쳐 누르면 그 부재로 갑니다.', 'Problems gathers what is wrong with the model, the structure, the energy, the services and the ways out. Open a line and click to go there.'), [['click', '#lower [data-act=check]'], ['run', 'checked'], ['click', '#lower [data-group]'], ['show', '#lower']]],
  [STUDY, T('에너지는 한 해 8,760시간을 실마다 풉니다. 달마다 난방과 냉방에 드는 에너지입니다.', 'Energy is worked out for every room and each of the 8,760 hours of a year. This is heating and cooling by month.'), [['click', '#lower [data-act=energy]'], ['run', 'studied'], ['show', '#lower']]],
  [AI, T('이제 말로 지어 봅시다. ‘AI로 설계’를 누르고 원하는 건물을 적습니다.', 'Now a building from words. Press Design with AI and describe it.'), [['run', 'folded'], ['run', 'fresh'], ['click', '[data-act=ai]'], ['type', '[data-wish]', T('지상 6층 지하 1층 유리 커튼월 업무 시설, 옥상 정원', 'A six-storey office with a glass curtain wall, one basement and a roof garden')]]],
  [AI, T('구조, 방, 가구, 설비까지 갖춘 건물이 생깁니다. 어디든 고칠 수 있습니다.', 'It comes with structure, rooms, furniture and services, and every part can be changed.'), [['click', '[data-dialog=design] [data-b=go]'], ['gone', '[data-dialog=design]'], ['click', '[data-act=view-3d]'], ['hold', 600], ['run', 'turn']]],
  [AI, T('설정에 AI 모델을 여러 개 등록하고 위쪽 드롭다운에서 골라 씁니다. 연결하지 않아도 내장 규칙이 짓습니다.', 'Set up any number of AI models in Settings and choose one at the top. Without any, built-in rules do the work.'), [['run', 'models'], ['click', '[data-act=settings]'], ['click', '[data-dialog=settings] [data-tab=ai]'], ['hold', 1800], ['run', 'shut'], ['click', '#bar [data-act=models]'], ['hold', 1300], ['key', 'Escape']]],
  [MORE, T('시작 화면에는 예제 건물 65개가 있습니다. 종합 병원을 열어 봅니다.', 'The start page holds 65 example buildings. This one is a general hospital.'), [['run', 'home'], ['hold', 900], ['run', 'tour'], ['run', 'far']]],
  [MORE, T('보기 모드를 바꾸면 같은 건물이 밤 풍경, 스케치, 뼈대로 보입니다. 위아래로도 한 바퀴 돌릴 수 있습니다.', 'Other ways to show it turn the same building into a night scene, a sketch or its bones. It turns all the way over the top, too.'), [['click', '[data-act=modes]'], ['hold', 1100], ['click', '#modes [data-mode=night]'], ['hold', 2000], ['run', 'sketched'], ['hold', 1700], ['run', 'boned'], ['hold', 1500], ['run', 'shadedAgain']]],
  [MORE, T('바닷가 호텔입니다. ‘해와 그림자’에서 하루의 그림자를 따라가 봅니다.', 'A hotel by the sea. Sun study follows its shadows through a day.'), [['run', 'tower'], ['click', '[data-act=tools-study]'], ['click', '#tools [data-act=sun]'], ['run', 'day'], ['click', '#sun [data-off]']]],
  [MORE, T('‘걸어 보기’로 사람 눈높이에서 건물에 다가갑니다.', 'Walk takes you to the building at eye level.'), [['click', '#tools [data-act=walk]'], ['hold', 500], ['run', 'walk'], ['click', '#walk [data-off]']]],
  [END, T('도움말의 튜토리얼이 같은 순서를 따라 하도록 안내합니다. 이제 첫 건물을 그려 보세요.', 'The tutorial under Help leads you through the same steps. Now draw your first building.'), [['run', 'home'], ['hold', 4500]]],
];
const film = { steps, place, seen, acts };
