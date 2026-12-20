// Volume objects in the interface: .vdb files in and out, packing, and the panels of their data.
import { toBytes } from '../core/bytes64.js';
import { activeObject, addObject, selectOnly, setFrame } from '../core/doc.js';
import { register } from '../core/ops.js';
import { simBaked, simCache } from '../core/simulation.js';
import { VDB_COMPRESSIONS, isVDB, readVDB, writeVDB } from '../core/vdb.js';
import { SEQUENCE_MODES, VOLUME_WIREFRAMES, fileVolume, forgetVolumeFiles, gridList, pathNumber, pathOfFrame, putVolumeFile, smokeGrids, volumeContent, volumeFile, volumeGrids, volumePaths, whenVolumeWanted } from '../core/volumeobj.js';
import { defaultPoints, pointAttributes } from '../core/volumepoints.js';
import { isTauri, saveBlobFile } from '../platform/native.js';
import { loadVolumeFile, loadVolumeFrames, loadWantedVolumes, setProjectPlace } from '../platform/volumes.js';
import { progressDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { enumName, t } from './i18n.js';
import { icon } from './icons.js';
import { saveSequence, toggle } from './physicsui.js';
import { button, colorField, noteLine, numField, panel, row, select, textField } from './widgets.js';

const nameOfPath = (path) => path.split(/[\\/]/).pop();
const stemOf = (name) => name.replace(/\.vdb$/i, '').replace(/[._-]*\d+$/, '') || name.replace(/\.vdb$/i, '');
const ROOM = 256 * 1048576;

/** Several files, in the order of their names and numbers, whose numbers follow one another: one sequence. `files`: [{ path, bytes? }]. */
export function groupSequences(files) {
  const groups = new Map();
  for (const f of files) {
    const number = pathNumber(f.path);
    const key = number == null ? f.path : pathOfFrame(f.path, 0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...f, number });
  }
  const out = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.number - b.number);
    let run = [];
    for (const f of list) { if (run.length && f.number !== run.at(-1).number + 1) { out.push(run); run = []; } run.push(f); }
    if (run.length) out.push(run);
  }
  return out;
}

/** Makes a volume object of each file or sequence. Files that came without a place to read them from again are packed. */
export async function addVolumes(app, files, { pack = !isTauri } = {}) {
  const { doc } = app;
  const made = [];
  for (const run of groupSequences(files)) {
    const [first] = run;
    if (!first.bytes) { await loadVolumeFile(first.path); const held = volumeFile(first.path); if (held?.error) throw new Error(`${nameOfPath(first.path)}: ${held.error}`); first.bytes = held.bytes; }
    const usable = readVDB(first.bytes, { only: [] }).grids.filter((g) => !g.error);
    if (!usable.length) throw new Error(t(`${nameOfPath(first.path)} has no grid that can be read`, `${nameOfPath(first.path)}에 읽을 수 있는 격자가 없습니다`));
    const data = fileVolume(first.path);
    if (run.length > 1) Object.assign(data, { isSequence: true, frameDuration: run.length, frameOffset: first.number - 1 });
    if (pack) await packFiles(data, run);
    else for (const f of run) if (f.bytes) putVolumeFile(f.path, f.bytes);
    made.push(addObject(doc, { type: 'VOLUME', name: stemOf(nameOfPath(first.path)) || 'Volume', data }));
  }
  if (!made.length) return made;
  selectOnly(doc, made.at(-1));
  doc.selected = made.map((o) => o.id);
  doc.mode = 'OBJECT';
  app.commit(t('Import OpenVDB', 'OpenVDB 가져오기'));
  return made;
}

async function packFiles(data, files) {
  const packed = [];
  let total = 0;
  for (const f of files) {
    if (!f.bytes) { await loadVolumeFile(f.path); const held = volumeFile(f.path); if (!held?.bytes) throw new Error(`${nameOfPath(f.path)}: ${held?.error ?? t('it is not there', '파일이 없습니다')}`); f.bytes = held.bytes; }
    total += f.bytes.length;
    if (total > ROOM) throw new Error(t('These files are too large to keep in the project (256 MB at most)', '프로젝트에 넣기에는 파일이 너무 큽니다(최대 256 MB)'));
    packed.push({ name: nameOfPath(f.path), dataUrl: toBytes(f.bytes) });
  }
  data.packed = packed;
}

async function pickVolumes() {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const paths = await open({ multiple: true, filters: [{ name: 'OpenVDB', extensions: ['vdb'] }] });
    return [paths ?? []].flat().map((path) => ({ path }));
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.vdb';
    input.onchange = async () => resolve(await Promise.all([...input.files].map(async (f) => ({ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export function registerVolumeOps(app) {
  setProjectPlace(() => app.projectPath ?? null);
  const active = () => activeObject(app.doc);
  const isFile = () => active()?.type === 'VOLUME' && active().data.kind === 'FILE';
  const failed = (title) => (error) => showError(title, error?.message ?? error);
  app.addVolumes = (files, options) => addVolumes(app, files, options);
  let asked = false;
  // Drawing asks for a file; it is read afterwards and drawn then.
  whenVolumeWanted(() => { if (asked) return; asked = true; setTimeout(() => { asked = false; loadWantedVolumes(() => app.invalidate()); }); });

  register({
    id: 'object.volume_import', en: 'Import OpenVDB (.vdb)', ko: 'OpenVDB 가져오기 (.vdb)', icon: 'import', undo: false, poll: () => app.doc.mode === 'OBJECT',
    props: [{ name: 'filepath', en: 'File Path', ko: '파일 경로', type: 'string', hidden: true }],
    exec: (ctx, p) => {
      (p.filepath ? Promise.resolve([{ path: p.filepath }]) : pickVolumes()).then(async (files) => {
        if (!files.length) return;
        const made = await addVolumes(app, files);
        app.log(t(`Imported ${files.length} .vdb file(s) as ${made.length} volume(s)`, `.vdb 파일 ${files.length}개를 볼륨 ${made.length}개로 가져왔습니다`), 'report');
      }).catch(failed(t('Could not import the file', '파일을 가져올 수 없습니다')));
    },
  });
  register({
    id: 'object.volume_reload', en: 'Reload Volume', ko: '볼륨 다시 읽기', icon: 'refresh', undo: false, poll: () => isFile() && !active().data.packed && isTauri,
    exec: () => { for (const path of volumePaths(active().data)) forgetVolumeFiles(path); loadVolumeFrames(app.doc).then(() => app.invalidate()); },
  });
  register({
    id: 'object.volume_pack', en: 'Pack Volume into Project', ko: '볼륨을 프로젝트에 포함', icon: 'lock', undo: false, poll: () => isFile() && !active().data.packed && Boolean(active().data.path),
    exec: () => { const { data } = active(); packFiles(data, volumePaths(data).map((path) => ({ path }))).then(() => app.commit(t('Pack Volume', '볼륨 포함'))).catch(failed(t('Could not pack the volume', '볼륨을 포함할 수 없습니다'))); },
  });
  register({
    id: 'object.volume_unpack', en: 'Unpack Volume to Files', ko: '볼륨을 파일로 꺼내기', icon: 'unlock', undo: false, poll: () => isFile() && Boolean(active().data.packed) && isTauri,
    exec: () => {
      const { data } = active();
      const files = data.packed.map((p) => ({ name: p.name, bytes: Uint8Array.from(atob(p.dataUrl), (c) => c.charCodeAt(0)) }));
      saveSequence(files, stemOf(files[0].name)).then((target) => {
        if (!target) return;
        // The files follow the name that was chosen for the first; the numbers stay.
        data.path = target;
        data.packed = null;
        app.commit(t('Unpack Volume', '볼륨 꺼내기'));
      }).catch(failed(t('Could not save the files', '파일을 저장할 수 없습니다')));
    },
  });
  register({
    id: 'object.volume_export', en: 'Export OpenVDB (.vdb)', ko: 'OpenVDB 내보내기 (.vdb)', icon: 'export', undo: false, poll: () => active()?.type === 'VOLUME' || Boolean(active()?.smoke),
    props: [{ name: 'compression', en: 'Compression', ko: '압축', type: 'enum', def: 'BLOSC', options: VDB_COMPRESSIONS }, { name: 'half', en: 'Half Precision', ko: '16비트 정밀도', type: 'bool', def: true }, { name: 'animation', en: 'Animation', ko: '애니메이션', type: 'bool', def: true }],
    exec: (ctx, p) => {
      const obj = active();
      const smoke = Boolean(obj.smoke);
      if (smoke && !simBaked(obj)) { app.status(t('Bake the smoke first', '먼저 연기를 베이크하세요'), true); return 'CANCELLED'; }
      exportVolume(app, obj, p).then((target) => { if (target) { app.status(t(`Exported ${target}`, `내보내기 완료: ${target}`)); app.log(t(`Exported ${target}`, `${target} 내보내기 완료`), 'report'); } })
        .catch((error) => { if (!error?.cancelled) failed(t('Could not export', '내보낼 수 없습니다'))(error); });
      return undefined;
    },
  });
}

/** Writes an object's grids: one file, or a numbered one for every frame where it changes over time. */
async function exportVolume(app, obj, { compression = 'BLOSC', half = true, animation = true } = {}) {
  const { doc } = app;
  const cache = obj.smoke ? simCache.get(obj.id) : null;
  const moves = cache || obj.data.isSequence || obj.modifiers?.some((m) => m.object);
  const [from, to] = !animation || !moves ? [doc.frame, doc.frame] : cache ? [cache.start, cache.end] : [doc.frameStart, doc.frameEnd];
  const stem = obj.name.replace(/[\\/:*?"<>|\s]+/g, '_');
  const files = [];
  const back = doc.frame;
  let cancelled = false;
  const dialog = to > from ? progressDialog(t('Exporting OpenVDB', 'OpenVDB 내보내는 중'), () => { cancelled = true; }) : null;
  try {
    for (let frame = from; frame <= to; frame++) {
      if (cancelled) return null;
      setFrame(doc, frame);
      if (!cache) await loadVolumeFrames(doc);
      const grids = cache ? smokeGrids(obj, frame, { half }) : volumeGrids(doc, obj, frame, { half });
      if (!grids.length) { if (from === to) throw new Error(t('There is nothing in this volume', '이 볼륨에는 아무것도 없습니다')); continue; }
      files.push({ name: to > from ? `${stem}_${String(frame).padStart(4, '0')}.vdb` : `${stem}.vdb`, bytes: writeVDB(grids, { compression, half }) });
      dialog?.set((frame - from + 1) / (to - from + 1), t(`Frame ${frame}`, `프레임 ${frame}`));
      await new Promise((resolve) => setTimeout(resolve));
    }
  } finally { dialog?.close(); setFrame(doc, back); app.invalidate(); }
  if (!files.length) throw new Error(t('There is nothing in this volume', '이 볼륨에는 아무것도 없습니다'));
  return files.length === 1 ? saveBlobFile(files[0].name, new Blob([files[0].bytes]), [{ name: 'OpenVDB', extensions: ['vdb'] }]) : saveSequence(files, stem);
}

// ─────────────── panels

const size = (n) => (n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const short = (x) => (Math.abs(x) >= 1000 || (x !== 0 && Math.abs(x) < 0.01) ? x.toExponential(1) : String(+x.toFixed(2)));

/** The grids that may tell how a volume moves: those with three numbers a voxel, and three of one name that end in x, y and z. */
const velocityNames = (list) => list.filter((g) => !g.points && !g.error).flatMap((g) => (/^vec3/.test(g.type) ? [g.name] : /x$/.test(g.name) && ['y', 'z'].every((w) => list.some((o) => o.name === g.name.replace(/x$/, w))) ? [g.name.replace(/[._]?x$/, '')] : [])).filter(Boolean);

/** The panels of a volume's data. */
export function volumePanels(app, obj) {
  const d = obj.data;
  const changed = (label, final = true) => app.changed(label, final);
  const num = (key, label, options = {}, def = 0) => row(label, numField({ value: d[key] ?? def, testid: `prop-${key}`, ...options, onChange: (v, final) => { d[key] = v; changed(label, final); } }));
  const pick = (key, def, options, label) => row(label, select({ value: d[key] ?? def, options, testid: `prop-${key}`, onChange: (v) => { d[key] = v; changed(label); } }));
  const check = (key, label) => toggle({ value: Boolean(d[key]), label, testid: `prop-${key}`, onChange: (v) => { d[key] = v; changed(label); } });
  const colour = (key, label) => row(label, colorField({ value: d[key], testid: `prop-${key}`, onChange: (v, final) => { d[key] = v; changed(label, final); } }));
  const op = (id, label, name, testid) => button(label, () => app.op(id), { icon: name, testid, disabled: !app.canRun(id) });
  const file = d.kind === 'FILE';
  const { grids, error, path } = file ? volumeContent(d, app.doc.frame) : { grids: [], path: null, error: null };
  const bytes = d.packed ? d.packed.reduce((n, p) => n + p.dataUrl.length * 0.75, 0) : volumeFile(path ?? '')?.bytes?.length ?? 0;
  const note = !file ? null : !d.path ? t('No file is chosen.', '파일을 고르지 않았습니다.') : !path ? t('The sequence shows nothing at this frame.', '이 프레임에는 시퀀스가 보이지 않습니다.')
    : error ? t(`${nameOfPath(path)}: ${error === 'missing' ? 'it is not among the packed files' : error}`, `${nameOfPath(path)}: ${error === 'missing' ? '포함된 파일 중에 없습니다' : error}`) : `${nameOfPath(path)} · ${size(bytes)}${d.packed ? ` · ${t('packed', '포함됨')}` : ''}`;
  const list = file ? gridList(d, app.doc.frame) : [];
  const look = [
    num('density', t('Density', '밀도'), { step: 0.5, min: 0 }), colour('colour', t('Color', '색')), colour('emission', t('Emission', '발광')), num('emissionStrength', t('Emission Strength', '발광 세기'), { step: 0.5, min: 0 }, 1),
  ];
  const shownMaterial = obj.materials?.some(Boolean);
  return [
    panel('d-volume', t('Volume', '볼륨'), [
      pick('kind', 'NOISE', ['FILE', 'CONSTANT', 'SPHERE', 'NOISE'].map((k) => [k, k === 'FILE' ? t('OpenVDB File', 'OpenVDB 파일') : enumName(k)]), t('Density Shape', '밀도 모양')),
      ...(file ? [
        row(t('File Path', '파일 경로'), textField({ value: d.path, testid: 'prop-path', onChange: (v) => { d.path = v; changed(t('File Path', '파일 경로')); } })),
        noteLine(note),
        h('div', { className: 'btn-row' }, d.packed ? op('object.volume_unpack', t('Unpack', '꺼내기'), 'unlock', 'volume-unpack') : op('object.volume_pack', t('Pack', '포함'), 'lock', 'volume-pack'), op('object.volume_reload', t('Reload', '다시 읽기'), 'refresh', 'volume-reload')),
      ] : d.kind === 'NOISE' ? [num('scale', t('Noise Scale', '노이즈 크기'), { step: 0.5, min: 0.1 }, 4), num('threshold', t('Noise Threshold', '노이즈 임계값'), { step: 0.05, min: 0, max: 1 }, 0.45)] : []),
      num('res', file ? t('Max Resolution', '최대 해상도') : t('Resolution', '해상도'), { int: true, step: file ? 16 : 4, min: file ? 8 : 4, max: file ? 512 : 96 }, 32),
      h('div', { className: 'btn-row' }, op('object.volume_export', t('Export .vdb...', '.vdb 내보내기...'), 'export', 'volume-export')),
    ], { icon: 'empty' }),
    ...(file ? [
      panel('d-volume-sequence', t('Sequence', '시퀀스'), [
        check('isSequence', t('File Sequence', '파일 시퀀스')),
        ...(d.isSequence ? [num('frameDuration', t('Frames', '프레임 수'), { int: true, step: 1, min: 0 }, 1), num('frameStart', t('Start Frame', '시작 프레임'), { int: true, step: 1 }, 1), num('frameOffset', t('Offset', '오프셋'), { int: true, step: 1 }), pick('sequenceMode', 'CLIP', SEQUENCE_MODES.map((m) => [m, { CLIP: t('Clip', '범위만'), EXTEND: t('Extend', '끝에서 멈춤'), REPEAT: t('Repeat', '반복'), PING_PONG: t('Ping-Pong', '왕복') }[m]]), t('Mode', '방식'))] : []),
      ], { icon: 'video' }),
      panel('d-volume-grids', t('Grids', '격자'), list.length ? list.map((g) => h('button', {
        type: 'button', className: `volume-grid${(g.points ? d.pointsShown !== false : (d.shownGrid || 'density') === g.name) ? ' active' : ''}`, dataset: { testid: `volume-grid-${g.name}` }, disabled: Boolean(g.error),
        title: g.error ?? (g.points ? t('Points: click to show or hide them', '점: 누르면 보이거나 숨깁니다') : t(`${g.class}, ${g.count.toLocaleString()} active voxels, ${g.range.map(short).join(' to ')}`, `${g.class}, 활성 복셀 ${g.count.toLocaleString()}개, ${g.range.map(short).join(' ~ ')}`)),
        onClick: () => { if (g.points) { d.pointsShown = d.pointsShown === false; changed(t('Show Points', '점 보이기')); return; } d.shownGrid = g.name; changed(t('Shown Grid', '표시할 격자')); },
      }, icon(g.points ? 'particles' : 'mod-remesh', 13), h('span', { className: 'name' }, g.name), h('span', { className: 'dim' }, g.error ? t('not read', '읽지 못함') : `${g.points ? t('points', '점') : `${g.type}${g.half ? ' 16' : ''}`} · ${g.count.toLocaleString()}`))) : [noteLine(t('There are no grids at this frame.', '이 프레임에는 격자가 없습니다.'))], { icon: 'mod-remesh' }),
    ] : []),
    ...(list.some((g) => g.points) ? [panel('d-volume-points', t('Points', '점'), (() => {
      for (const [key, value] of Object.entries(defaultPoints())) d[key] ??= value;
      const from = (wide) => [['', t('Automatic', '자동')], ['NONE', t('None', '없음')], ...pointAttributes(d, app.doc.frame, wide).map((name) => [name, name])];
      return [
        check('pointsShown', t('Show Points', '점 보이기')),
        ...(d.pointsShown ? [
          num('pointRadius', t('Radius', '반지름'), { step: 0.01, min: 0 }, 0),
          d.pointRadius > 0 ? null : noteLine(t('Radius 0: a quarter of the grid\'s voxel, for points without a size of their own.', '반지름 0: 크기 값이 없는 점은 격자 복셀의 1/4 크기로 보입니다.')),
          pick('pointSize', '', from(1), t('Radius From', '반지름 값')),
          num('pointScale', t('Radius Scale', '반지름 배율'), { step: 0.1, min: 0 }, 1),
          pick('pointColour', '', from(3), t('Color From', '색 값')),
          num('pointsMost', t('Max Points', '최대 점 수'), { int: true, decimals: 1, step: 10000, min: 1, max: 1000000 }, 100000),
        ] : []),
      ].filter(Boolean);
    })(), { icon: 'particles' })] : []),
    panel('d-volume-view', t('Viewport Display', '뷰포트 표시'), [
      pick('wireframe', 'BOUNDS', (file ? VOLUME_WIREFRAMES : ['NONE', 'BOUNDS']).map((w) => [w, { NONE: t('None', '없음'), BOUNDS: t('Bounds', '경계'), BOXES: t('Boxes', '상자'), POINTS: t('Points', '점') }[w]]), t('Wireframe', '와이어프레임')),
      file && (d.wireframe === 'BOXES' || d.wireframe === 'POINTS') ? pick('wireDetail', 'COARSE', [['COARSE', t('Coarse', '거칠게')], ['FINE', t('Fine', '세밀하게')]], t('Detail', '세밀도')) : null,
      num('displayDensity', t('Density', '밀도'), { step: 0.1, min: 0 }, 1),
      pick('interpolation', 'LINEAR', [['LINEAR', t('Linear', '선형')], ['CUBIC', t('Cubic', '3차')], ['CLOSEST', t('Closest', '가장 가까운 값')]], t('Interpolation', '보간')),
      check('useSlice', t('Slice', '단면')),
      ...(d.useSlice ? [pick('sliceAxis', 'AUTO', ['AUTO', 'X', 'Y', 'Z'].map((a) => [a, a === 'AUTO' ? t('Auto', '자동') : a]), t('Slice Axis', '단면 축')), num('sliceDepth', t('Slice Position', '단면 위치'), { step: 0.05, min: 0, max: 1 }, 0.5)] : []),
    ].filter(Boolean), { icon: 'eye' }),
    panel('d-volume-render', t('Render', '렌더'), [
      pick('space', 'WORLD', [['OBJECT', t('Object', '오브젝트')], ['WORLD', t('World', '월드')]], t('Space', '공간')),
      file ? num('clipping', t('Clipping', '잘라내기'), { step: 0.001, min: 0, max: 1 }) : null,
      ...(file ? [
        pick('velocityGrid', '', [['', t('Automatic', '자동')], ...[...new Set([...velocityNames(list), d.velocityGrid].filter(Boolean))].map((name) => [name, name])], t('Velocity Grid', '속도 격자')),
        pick('velocityUnit', 'FRAME', [['FRAME', t('Frame', '프레임')], ['SECOND', t('Second', '초')]], t('Velocity Unit', '속도 단위')),
        num('velocityScale', t('Velocity Scale', '속도 배율'), { step: 0.1 }, 1),
      ] : []),
      ...(shownMaterial ? [noteLine(t('A material with a Volume shades it; without one, these colors do.', 'Volume이 있는 재질이 있으면 재질로, 없으면 아래 색으로 그립니다.'))] : []), ...look,
    ].filter(Boolean), { icon: 'render' }),
  ];
}

/** A dropped .vdb file or several. */
export async function dropVolumes(app, files) {
  const list = [];
  for (const f of files) { const bytes = new Uint8Array(await f.arrayBuffer()); if (!isVDB(bytes)) throw new Error(t(`${f.name} is not an OpenVDB file`, `${f.name}은(는) OpenVDB 파일이 아닙니다`)); list.push({ path: f.name, bytes }); }
  return addVolumes(app, list, { pack: true });
}
