// From a drawing to a model and back. A drawing gives its outlines, which are pulled up, turned or
// made into walls; a model gives its views, which are set out on a sheet at their real size.
import { ask, bytes } from './engine.js';
import { L } from './i18n.js';
import { form, say, base64 } from './ui.js';
import { block } from './templates.js';
import { SIDES } from './solid/view.js';

// ───────────── a drawing becomes a model

const DXF = 'outline.dxf';

/** Asks how, then makes a new model of what is selected, or of everything drawn. */
export async function toModel(app, how = null) {
  const n = app.state.selection.length;
  const part = { selected: n > 0 };
  let data;
  let can;
  try { data = bytes('outline', part).slice(); can = ask('ways', part); } catch (e) { app.fail(e); return false; }
  const offered = { parts: L('부분마다 정해 둔 높이로 (이 도면)', 'By the heights this drawing tells for its parts'), views: L('여러 방향의 그림을 하나로 합치기', 'Put the views together to one part'), axis: L('중심선을 축으로 돌리기', 'Turn it about its centre line') };
  const v = how ?? await form({
    id: 'to3', icon: 'to3', title: L('2D 도면을 3D 모델로', '2D drawing to 3D model'), ok: L('3D로 변환', 'Convert to 3D'), width: 520,
    note: n ? L(`고른 객체 ${n}개로 만듭니다. 닫힌 윤곽 안의 윤곽은 구멍이 됩니다.`, `Made of the ${n} selected entities. An outline inside another becomes a hole.`)
      : L('보이는 윤곽 전체로 만듭니다. 도면틀, 치수, 글, 중심선은 뺍니다. 한 부분만 바꾸려면 먼저 고르세요.', 'Made of all outlines on show, without frame, dimensions, text and centre lines. To convert a part only, select it first.'),
    fields: [
      { k: 'how', label: L('방법', 'How'), type: 'select', value: can.best, options: [...can.ways.map((w) => [w, offered[w]]), ['solid', L('두께 주기 (돌출)', 'Give it thickness (extrude)')], ['walls', L('선을 벽으로 세우기', 'Raise the lines as walls')], ['turned', L('왼쪽 끝을 축으로 돌리기', 'Turn it about its left edge')], ['sketch', L('스케치로만 가져오기', 'Bring it in as a sketch only')]] },
      { k: 'high', label: L('두께·높이', 'Thickness or height'), type: 'number', value: can.high, min: 0.001, unit: 'mm' },
      { k: 'wall', label: L('벽 두께', 'Thickness of walls'), type: 'number', value: can.wall, min: 0.001, unit: 'mm' },
      { k: 'angle', label: L('돌리는 각도', 'Angle to turn'), type: 'number', value: 360, min: 1, max: 360, unit: '°' },
      { k: 'plane', label: L('도면을 놓을 면', 'The drawing lies'), type: 'select', value: 'XY', options: [['XY', L('바닥에 눕혀서 (평면도)', 'Flat on the ground (plan)')], ['XZ', L('앞에 세워서 (정면도)', 'Upright in front (elevation)')]] },
    ],
  });
  if (!v) return false;
  if (v.how === 'best') v.how = can.best;
  v.high ??= can.high;
  v.wall ??= can.wall;
  if (offered[v.how]) return shaped(app, v.how, part);
  if (v.how !== 'sketch' && !(v.high > 0 && v.wall > 0 && v.angle > 0)) { say(L('0보다 큰 값이어야 합니다.', 'The values have to be greater than 0.'), true); return false; }
  const m = app.solid;
  const name = app.file('', app.title(app.state)).replace(/\.$/, '');
  if (!(await m.make(name))) return false;
  await m.engine.ask('put', { path: DXF, data: base64(data) });
  const sketch = L('윤곽', 'Outline');
  // Ends that nearly meet are joined: drawings are rarely exact to the last digit.
  const drawn = await m.act('sketch.create', { plane: v.plane, name: sketch, ...(v.plane === 'XZ' ? { flip: true } : {}) }, true) && await m.act('sketch.insert_dxf', { path: DXF, tolerance: 0.01 }, true);
  await m.engine.ask('forget', { path: DXF }).catch(() => {});
  if (!drawn || !(await m.act('sketch.finish', {}, true))) return false;
  let made = true;
  if (v.how === 'solid') made = await m.act('solid.extrude', { sketch, distance: v.high, operation: 'new' }, true);
  if (v.how === 'walls') made = await m.act('solid.extrude', { sketch, distance: v.high, thin: true, thickness: v.wall, side: 'center', operation: 'new' }, true);
  if (v.how === 'turned') made = await m.act('solid.revolve', { sketch, axis: 'y', angle: v.angle, operation: 'new' }, true);
  m.view.turn('home');
  m.view.fit();
  if (made) say(v.how === 'sketch' ? L('도면을 스케치로 가져왔습니다.', 'The drawing is in the model as a sketch.') : L('3D 모델로 바꿨습니다. 왼쪽 패널의 단계에서 두께를 고칠 수 있습니다.', 'Converted to a 3D model. Its thickness can be changed in the steps at the left.'));
  else say(L('닫힌 윤곽이 없어 입체를 만들지 못했습니다. 스케치는 남겨 두었습니다. 끊어진 곳을 잇거나 ‘선을 벽으로 세우기’를 써 보세요.', 'No solid could be made: no outline is closed. The sketch is kept. Join the open ends, or raise the lines as walls.'), true);
  return Boolean(made);
}

/** A model of several steps, which the engine works out from the drawing. */
async function shaped(app, how, part) {
  const m = app.solid;
  const name = app.file('', app.title(app.state)).replace(/\.$/, '');
  let plan;
  try { plan = ask('solids', { ...part, how, ko: L(true, false) }); } catch (e) { app.fail(e); return false; }
  const missed = await m.follow(name, plan.steps);
  if (!missed) return false;
  if (missed.length || plan.lost.length) app.tell(L(`만들지 못한 부분: ${[...plan.lost, ...missed].join(', ')}`, `Parts that could not be made: ${[...plan.lost, ...missed].join(', ')}`), 'bad');
  if (!m.state.bodies.length) { say(L('입체를 만들지 못했습니다. 다른 방법을 골라 보세요.', 'No solid could be made. Try another way.'), true); return false; }
  say(how === 'views' ? L('여러 방향의 그림을 합쳐 3D 모델로 만들었습니다.', 'The views were put together to a 3D model.') : L('3D 모델로 바꿨습니다. 왼쪽 패널의 단계에서 고칠 수 있습니다.', 'Converted to a 3D model. It can be changed in the steps at the left.'));
  return true;
}

// ───────────── a model becomes a drawing

const VIEWS = { front: SIDES.front, top: SIDES.top, right: SIDES.right, iso: SIDES.home };

/** One view of the model as DXF text: its lines in millimetres, not made smaller. The engine counts yaw the other way round. */
async function seen(m, [yaw, pitch], hidden) {
  const path = 'view.dxf';
  await m.engine.ask('run', { id: 'file.export_view_dxf', params: { camera: { target: [0, 0, 0], yaw: -yaw, pitch, distance: 1000 }, curves: 'arcs', hidden: hidden ? 'dashed' : 'omit', zero: 'origin', path } });
  const t = new TextDecoder().decode(await m.engine.bytes('get', { path }));
  await m.engine.ask('forget', { path }).catch(() => {});
  return t;
}
/** Asks how, then opens the views of the model as a new drawing. */
export async function toDrawing(app, how = null) {
  const m = app.solid;
  if (!m.state?.bodies.length && !m.state?.sketches.length) { say(L('도면으로 만들 것이 없습니다. 먼저 모양을 만드세요.', 'There is nothing to draw yet: make a shape first.'), true); return false; }
  const v = how ?? await form({
    id: 'to2', icon: 'to2', title: L('3D 모델을 2D 도면으로', '3D model to 2D drawing'), ok: L('2D로 변환', 'Convert to 2D'), width: 520,
    note: L('보이는 바디를 실제 크기의 선으로 바꿉니다. 용지의 축척은 크기에 맞춰 정합니다.', 'The bodies on show become lines at their real size. The scale of the paper is chosen to fit.'),
    fields: [
      { k: 'what', label: L('그릴 모습', 'Views'), type: 'select', value: 'all', options: [['all', L('정면·평면·측면·입체', 'Front, top, side and pictorial')], ['three', L('정면·평면·측면', 'Front, top and side')], ['now', L('지금 보는 방향', 'As it is seen now')], ['front', L('정면만', 'Front only')], ['top', L('평면만', 'Top only')], ['right', L('측면만', 'Side only')]] },
      { k: 'first', label: L('배치', 'Arrangement'), type: 'select', value: '', options: [['', L('제3각법', 'Third angle')], ['1', L('제1각법', 'First angle')]] },
      { k: 'hidden', label: L('숨은선 넣기', 'Hidden lines'), type: 'check', value: true },
      { k: 'sizes', label: L('전체 치수 넣기', 'Overall dimensions'), type: 'check', value: true },
      { k: 'frame', label: L('도면틀 넣기', 'Frame and title block'), type: 'check', value: true },
    ],
  });
  if (!v) return false;
  // Asked for from a drawing: the model is worked on where it stands.
  if (app.view !== 'model') app.show('model');
  if (m.sketch !== null && !(await m.act('sketch.finish', {}, true))) return false;
  const name = m.title();
  m.wait(L('도면을 그리는 중…', 'Drawing the views…'));
  try {
    const names = { all: ['front', 'top', 'right', 'iso'], three: ['front', 'top', 'right'] }[v.what];
    const views = [];
    if (names) for (const k of names) views.push([k, await seen(m, VIEWS[k], v.hidden && k !== 'iso')]);
    else views.push(['one', await seen(m, v.what === 'now' ? [m.view.cam.yaw, m.view.cam.pitch] : VIEWS[v.what], v.hidden)]);
    const { places } = ask('sheet', { views, first: Boolean(v.first), name });
    finish(app, places, v, name);
  } catch (e) { app.fail(e); return false; } finally { m.wait(''); }
  app.view = 'draw';
  app.opened();
  say(L('2D 도면으로 바꿨습니다. 선의 길이는 실제 크기입니다.', 'Converted to a 2D drawing. The lines have their real lengths.'));
  return true;
}
/** The frame with its title block, and how long, high and deep the whole is. */
function finish(app, places, v, name) {
  const { paper } = ask('doc');
  const k = paper.scale;
  const p = (x, y) => `${+x.toFixed(6)},${+y.toFixed(6)}`;
  const lines = [];
  if (v.sizes) {
    ask('layer_use', { name: 'dimensions' });
    const level = ([, a, b]) => lines.push(`dh\n${p(a[0], a[1])}\n${p(b[0], a[1])}\n${p(a[0], a[1] - 12 * k)}\nk`);
    const upright = ([, a, b]) => lines.push(`dv\n${p(a[0], a[1])}\n${p(a[0], b[1])}\n${p(a[0] - 12 * k, a[1])}\nk`);
    for (const x of places) { if (['front', 'right'].includes(x[0]) || x[0] === 'one' && v.what !== 'now') level(x); if (x[0] === 'front' || x[0] === 'one' && v.what !== 'now') upright(x); }
    if (lines.length) ask('script', { text: lines.join('\n') });
  }
  if (v.frame) {
    ask('layer_use', { name: 'frame' });
    ask('script', { text: block(paper.width, paper.height, k, k < 1 ? `${+(1 / k).toPrecision(6)} : 1` : `1 : ${+k.toPrecision(6)}`, { title: name, origin: paper.origin }) });
  }
  ask('layer_use', { name: 'visible' });
  ask('zero', { p: [0, 0] });
}
