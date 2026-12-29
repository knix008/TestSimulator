// What happens in the tutorial video (cargo xtask video). A step is [chapter, sentence, acts]; an act
// is done by a real mouse and keyboard: click, move, drag, type, key, wait, show, hold, or run (one of
// `acts` below). '@x,y' is a place in the drawing, in its units.
const app = window.__app;
const view = app.view2d;
const ko = document.documentElement.lang === 'ko';
const T = (k, e) => (ko ? k : e);
const $1 = (s) => document.querySelector(s);
const { ask } = await import('/src/engine.js');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const menuRow = (text) => { for (const b of document.querySelectorAll('.menu button')) if (b.textContent.includes(text)) return b; return null; };
const find = (sel) => (sel.startsWith('menu:') ? menuRow(sel.slice(5)) : $1(sel));
const place = (sel) => {
  if (sel[0] === '@') {
    const r = view.canvas.getBoundingClientRect(); const [a, b] = view.toScreen(sel.slice(1).split(',').map(Number));
    return { x: r.left + a, y: r.top + b, left: r.left + a - 14, top: r.top + b - 14, width: 28, height: 28 };
  }
  const e = find(sel); if (!e) return null;
  const outer = e.closest('.scroll, #start, .menu');
  const o = outer?.getBoundingClientRect(); let r = e.getBoundingClientRect();
  if (o && (r.top < o.top || r.bottom > o.bottom)) { e.scrollIntoView({ block: 'center' }); r = e.getBoundingClientRect(); }
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height };
};
const seen = (sel) => { if (sel[0] === '@') return true; const e = find(sel); return Boolean(e && e.getClientRects().length); };
/** Goes to a part of the drawing smoothly. */
const glide = async (a, b) => {
  const from = { ...view.at }; view.box(a, b); const to = { ...view.at };
  for (let i = 1; i <= 24; i++) { const t = i / 24; const e = t * t * (3 - 2 * t); view.go({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k * (to.k / from.k) ** e }, false); await pause(25); }
};
const example = async (id) => { app.home(); const b = $1(`[data-sample="${id}"]`); b.scrollIntoView({ block: 'center' }); await pause(700); b.click(); for (let i = 0; i < 200 && app.view === 'start'; i++) await pause(40); await pause(200); view.fit(); };
const acts = {
  plate: async () => { await pause(200); view.box([-30, -40], [200, 125]); await pause(100); },
  corners: async () => { for (const [a, b] of [['160,50', '120,0'], ['160,50', '120,100'], ['0,50', '40,100']]) { ask('type', { text: a }); ask('type', { text: b }); app.refresh(true); await pause(450); } },
  rim: () => glide([40, 10], [120, 90]),
  whole: () => glide([-30, -40], [200, 125]),
  sheet: async () => { for (let i = 0; i < 9 && ask('state').count > 12; i++) app.run('undo'); const { paper } = ask('doc'); ask('set_doc', { paper: { ...paper, width: 297, height: 210, origin: [-68.5, -55], scale: 1 } }); app.refresh(true); await glide([-85, -70], [245, 170]); },
  house: () => example('house'), flange: () => example('flange'), motor: () => example('motor'),
  rooms: () => glide([0, 0], [10000, 8000]),
  home: async () => { app.home(); await pause(400); },
  examples: async () => { $1('[data-card=examples]').scrollIntoView({ behavior: 'smooth', block: 'start' }); await pause(1200); },
  shut: async () => { $1('.dialog [data-x]')?.click(); await pause(100); },
  crank: async () => { app.home(); const b = $1('[data-sample="3d-crank"]'); b.scrollIntoView({ block: 'center' }); await pause(900); b.click(); for (let i = 0; i < 1500 && !(app.solid.state?.features.length && !app.solid.engine.busy && $1('#wait3[hidden], body:not(:has(#wait3))')); i++) await pause(40); await pause(300); if (!app.solid.player.on) app.solid.player.start(); },
  // A made-up AI with one answer: what the program does with a design is real.
  brain: async () => {
    const { EXAMPLE } = await import('/src/ai/design.js'); const real = window.fetch; const words = `${T('100 × 100 mm 플랜지입니다. 구멍과 치수를 함께 그렸습니다.', 'A flange of 100 × 100 mm with its holes and dimensions.')}\n\u0060\u0060\u0060design\n${EXAMPLE.join('\n')}\n\u0060\u0060\u0060`;
    window.fetch = async (u, o) => { if (!String(u).startsWith('http://127.0.0.1:11434')) return real(u, o); const e = new TextEncoder(); return new Response(new ReadableStream({ async start(c) { for (const p of words.match(/[\s\S]{1,24}/g)) { c.enqueue(e.encode(`${JSON.stringify({ message: { content: p } })}\n`)); await pause(70); } c.enqueue(e.encode(`${JSON.stringify({ done: true, done_reason: 'stop' })}\n`)); c.close(); } })); };
    app.keep({ models: [{ id: 'ma', kind: 'ollama', name: T('이 컴퓨터', 'This computer'), url: 'http://127.0.0.1:11434', key: '', model: 'qwen3-coder:30b' }], model: 'ma' }); await app.run('new'); await pause(300);
  },
  answered: async () => { for (let i = 0; i < 500 && !$1('#talk .did'); i++) await pause(40); },
  dark: async () => { app.keep({ theme: 'midnight' }); app.theme(); app.refresh(true); await pause(300); },
  light: async () => { app.keep({ theme: 'light' }); app.theme(); app.refresh(true); await pause(300); },
};
const START = T('시작', 'Start'), PLATE = T('받침판 그리기', 'Drawing a plate'), CHANGE = T('고치기', 'Changing it'), FAST = T('명령줄', 'Command line'), PAPER = T('용지와 인쇄', 'Paper and print'), SOLID = T('3D 모델', '3D models'), MIND = T('AI로 설계', 'Design with AI'), MORE = T('더 볼 것', 'More'), END = T('마무리', 'The end');
/** Into the command line, letter by letter, with Enter. */
const say = (...lines) => lines.flatMap((l) => [['type', '#command', l], ['key', 'Enter']]);
const tool = (group, id) => [['click', `#tools [data-act=tool-${id}]`]];
const set = (k, v) => [['type', `#ask [data-opt=${k}]`, String(v)], ['key', 'Tab']];
const steps = () => [
  [START, T('MyDraftCAD는 정확한 치수로 도면을 그리고 축척에 맞춰 인쇄하는 프로그램입니다.', 'MyDraftCAD draws exact drawings and prints them to scale.'), [['hold', 5000]]],
  [START, T('‘빈 도면’을 눌러 시작합니다. 축 받침판 하나를 그려 봅시다.', 'Press Empty drawing to begin. We are going to draw a bearing plate.'), [['click', '#start [data-act=new]'], ['run', 'plate']]],
  [PLATE, T('‘사각형’을 고르고 명령줄에 두 모서리를 칩니다. 가로 160, 세로 100입니다.', 'Choose Rectangle and type its two corners: 160 wide, 100 high.'), [...tool('line', 'rect'), ...say('0,0', '160,100')]],
  [PLATE, T('‘원 (중심·반지름)’의 반지름을 20으로 하고 한가운데 80,50을 칩니다.', 'Circle (centre, radius): set the radius to 20 and type the middle, 80,50.'), [...tool('circle', 'circle_r'), ...set('radius', 20), ...say('80,50')]],
  [PLATE, T('반지름을 32로 바꾸고 원의 중심을 가리키면 마우스가 정확히 달라붙습니다.', 'Set the radius to 32 and point at the centre. The pointer snaps to it exactly.'), [...set('radius', 32), ['move', '@80.6,50.5'], ['hold', 1300], ['click', '@80.6,50.5']]],
  [PLATE, T('볼트 구멍을 하나 그리고 Esc를 눌러 도구를 놓습니다.', 'One bolt hole, and Esc to leave the tool.'), [...set('radius', 5), ...say('15,15'), ['key', 'Escape'], ['key', 'Escape']]],
  [PLATE, T('구멍을 골라 ‘격자 배열’로 늘어놓습니다. 미리 보기가 바로 따라옵니다.', 'Select the hole and repeat it with Rectangular array. The preview follows at once.'), [['click', '@20,15'], ...tool('modify', 'array'), ...set('cols', 2), ...set('rows', 2), ...set('dx', 130), ...set('dy', 70), ['hold', 900], ['click', '#ends [data-act=finish]'], ['hold', 500], ['key', 'Escape'], ['key', 'Escape']]],
  [PLATE, T('‘모깎기’로 이웃한 두 변을 누르면 모서리가 둥글어집니다.', 'Fillet rounds the corner between two sides.'), [...tool('modify', 'fillet'), ...set('radius', 10), ['click', '@0,45'], ['click', '@45,0'], ['hold', 500], ['run', 'corners'], ['key', 'Escape']]],
  [PLATE, T('‘해치’는 누른 곳의 테두리를 스스로 찾고 안쪽 원은 비워 둡니다.', 'Hatch finds the boundary around the place you click and leaves the inner circle empty.'), [...tool('draw', 'hatch'), ['click', '@98.4,68.4'], ['hold', 700], ['key', 'Escape']]],
  [PLATE, T('‘중심 표시선’으로 원의 둘레를 누르면 중심선이 생깁니다.', 'Centre mark: click the outline of a circle.'), [...tool('line', 'cross_line'), ['click', '@112,50'], ['hold', 500], ['key', 'Escape']]],
  [PLATE, T('치수는 두 끝을 누르고 놓을 곳을 누릅니다. 값은 프로그램이 잽니다.', 'For a dimension click two ends and the place of the line. The program measures.'), [...tool('dim', 'dim_h'), ['click', '@0,20'], ['click', '@160,20'], ['click', '@80,-16'], ['key', 'Escape'], ['click', '#tools [data-act=tool-dim_v]'], ['click', '@150,0'], ['click', '@150,100'], ['click', '@178,50'], ['key', 'Escape'], ['key', 'Escape']]],
  [CHANGE, T('객체를 고르면 오른쪽에 속성이 나옵니다. 숫자를 바꾸면 도면이 바뀝니다.', 'Select an entity and its properties appear on the right. Change a number and the drawing follows.'), [['click', '@57.4,72.6'], ['show', '#right'], ['hold', 2400]]],
  [CHANGE, T('Ctrl+Z로 되돌리고 Ctrl+Y로 다시 합니다.', 'Ctrl+Z takes a change back, Ctrl+Y brings it again.'), [['key', 'Escape'], ['key', 'Ctrl+Z'], ['hold', 700], ['key', 'Ctrl+Y'], ['hold', 500]]],
  [FAST, T('명령줄에서는 @로 앞 점에서의 거리를, <로 각도를 적습니다. c는 도형을 닫습니다.', 'On the command line @ counts from the last point and < gives an angle. c closes the shape.'), [...say('li; 190,20', '@40<60', '@40<-60', 'c'), ['hold', 600], ['key', 'Escape'], ['key', 'Escape']]],
  [FAST, T('cal은 계산기입니다. 도구의 숫자 칸에도 식을 쓸 수 있습니다.', 'cal is a calculator. Formulas work in coordinates, too.'), [...say('cal', '25.4*3/2', 'sqrt(160^2+100^2)', 'cal'), ['show', '#lower'], ['hold', 900]]],
  [PAPER, T('‘용지 보기’를 켜면 도면이 용지에 어떻게 놓이는지 보입니다.', 'Show the paper tells how the drawing lies on its sheet.'), [['click', '#bar [data-act=switch-paper]'], ['run', 'sheet'], ['hold', 900]]],
  [PAPER, T('축척과 여백은 ‘용지와 축척’에서 정합니다. Ctrl+P를 누르면 인쇄 창이 따로 열립니다.', 'Paper and scale sets scale and margins. Ctrl+P opens the print window.'), [['click', '#right [data-act=page]'], ['hold', 2600], ['run', 'shut']]],
  [MORE, T('시작 화면에는 예제 45개가 있습니다. 주택 평면도를 열어 봅니다.', 'The start page holds 45 examples. This is the plan of a house.'), [['run', 'home'], ['run', 'examples'], ['run', 'house'], ['hold', 900], ['run', 'rooms']]],
  [MORE, T('선은 쓰임에 따라 레이어로 나눕니다. 눈 모양을 누르면 그 레이어가 사라집니다.', 'Layers sort the lines by their use. The eye hides a layer.'), [['click', '[data-act=tab-layers]'], ['click', '[data-act="layer_flag-shown-furniture"]'], ['hold', 1300]]],
  [MORE, T('‘부품’에는 기계 요소, 배관, 전기 기호, 가구 등 4,300가지가 넘는 부품이 있습니다.', 'Parts holds more than 4,300 pieces: machine elements, piping, electric symbols, furniture.'), [['click', '[data-act=tab-library]'], ['click', '[data-act=kind-gears]'], ['show', '#left'], ['hold', 2200]]],
  [MORE, T('어두운 테마에서는 검은 선이 밝게 보입니다. 파일의 색은 그대로입니다.', 'Dark themes show black lines in white. The colours in the file stay as they are.'), [['run', 'flange'], ['run', 'dark'], ['hold', 2200], ['run', 'light']]],
  [SOLID, T('3D 부품과 기구도 만듭니다. 크랭크가 도는 예제입니다. 모든 단계는 나중에 고칠 수 있습니다.', 'It makes 3D parts and mechanisms, too, such as this crank. Every step can be changed later.'), [['run', 'crank'], ['hold', 4500]]],
  [MIND, T('설정에 AI 모델을 넣어 두면 말로 설계할 수 있습니다. F6을 누르고 원하는 것을 적습니다.', 'With an AI model in the settings you can design by words. Press F6 and write what you want.'), [['run', 'brain'], ['click', '#bar [data-act=ai]'], ['type', '#wish', T('100 mm 플랜지, 가운데 구멍 40, 볼트 구멍 네 개', 'A flange of 100 mm, a bore of 40, four bolt holes')], ['key', 'Enter'], ['run', 'answered'], ['hold', 2500]]],
  [MIND, T('설계는 한 단계로 되돌릴 수 있습니다. AI는 틀릴 수 있으니 치수를 꼭 확인하세요.', 'One step takes the design back. An AI can be wrong, so check the sizes.'), [['show', '#talk .did'], ['hold', 2600]]],
  [END, T('도움말의 튜토리얼이 같은 순서로 안내합니다. 이제 첫 도면을 그려 보세요.', 'The tutorial under Help leads you through the same steps. Now make your first drawing.'), [['run', 'home'], ['hold', 4000]]],
];
const film = { steps, place, seen, acts };
