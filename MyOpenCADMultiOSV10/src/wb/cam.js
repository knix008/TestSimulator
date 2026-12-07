// CAM workbench: a job around a model (stock, origin, units, post processor), tool controllers, machining
// operations (facing, profile with tabs, pocket, adaptive clearing, drilling, engraving, helical boring, 3D
// surface, chamfer, thread milling), dressups (tabs, ramp, lead in/out, dogbone), a stock simulation, the cycle
// time and G-code export.
//
// Geometry and toolpaths: cam-lib.js (tools, model, stock, moves), cam-paths.js (generators and dressups),
// cam-stock.js (simulation), cam-gcode.js (post processors); the object types: cam-types.js.
import { typeOf } from '../core/types.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import { OP_TYPES, DRESSUP_TYPES, PATH_TYPES, jobOf, jobPathNames } from './cam-types.js';
import { postProcess, cycleTime, formatTime, POST_NAMES } from './cam-gcode.js';

export { OP_TYPES, DRESSUP_TYPES, PATH_TYPES, jobOf, jobPathNames };
export * as camLib from './cam-lib.js';
export * as camPaths from './cam-paths.js';
export * as camGcode from './cam-gcode.js';

// ───────────────────────── helpers

const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const sel = (app) => app.selectedObjects?.() ?? [];
const docOf = (app) => (app.hasDoc() ? app.doc() : null);

/** The job to work in: the selected one, the job of a selected object, or the last job of the document. */
export function currentJob(app) {
  const doc = docOf(app);
  if (!doc) return null;
  for (const n of sel(app)) {
    const o = doc.get(n);
    if (o?.type === 'cam.job') return n;
    const j = jobOf(doc, o);
    if (j && doc.get(j)) return j;
  }
  return doc.ofType('cam.job').at(-1)?.name ?? null;
}

/** The tool controller to use: a selected one, else the last one of the job. */
function currentTool(app, job) {
  const doc = docOf(app);
  const picked = sel(app).find((n) => doc.get(n)?.type === 'cam.tool');
  if (picked) return picked;
  const tools = doc.ofType('cam.tool');
  return (tools.filter((t) => t.props.Job === job).at(-1) ?? tools.at(-1))?.name ?? null;
}

/** The picked faces grouped by object: [{ obj, subs }]. */
function pickedFaces(app) {
  const map = new Map();
  for (const s of app.selection?.() ?? []) if (/^Face\d+$/.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}

const hasJob = (app) => Boolean(currentJob(app));
const selectedPath = (app) => { const doc = docOf(app); return sel(app).find((n) => PATH_TYPES.includes(doc?.get(n)?.type)) ?? null; };

// ───────────────────────── job and tools

defineCommand('cam.job', {
  icon: 'camJob', ko: '가공 작업', en: 'Job', tipKo: '고른 모델로 가공 작업(소재·원점·포스트)과 기본 공구를 만듭니다.', tipEn: 'Makes a machining job (stock, origin, post) of the selected model, with a default tool.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.hasShape(n) && !typeOf(app.doc().get(n)?.type)?.id?.startsWith('cam.')),
  run: async (app) => {
    const doc = app.doc();
    const model = sel(app).find((n) => app.hasShape(n));
    const name = await app.create('cam.job', { props: { Model: model }, task: false });
    if (!name) return null;
    app.transact('cam.tool', () => doc.addObject('cam.tool', { props: { Job: name, ToolNumber: 1, ToolType: 'endmill', Diameter: 6 } }));
    await app.recompute?.();
    app.select?.([name]);
    app.openTask?.(name);
    return name;
  },
});

createCommand('cam.tool', 'cam.tool', {
  icon: 'camTool', needs: hasJob,
  from: (app) => {
    const job = currentJob(app); const doc = app.doc();
    const used = doc.ofType('cam.tool').map((t) => t.props.ToolNumber);
    return { Job: job, ToolNumber: used.length ? Math.max(...used) + 1 : 1 };
  },
});

// ───────────────────────── operations

const opProps = (extra = {}) => (app) => {
  const job = currentJob(app);
  return { Job: job, Tool: currentTool(app, job), Base: pickedFaces(app), ...(typeof extra === 'function' ? extra(app) : extra) };
};
const needsTool = (app) => hasJob(app) && Boolean(currentTool(app, currentJob(app)));

createCommand('cam.facing', 'cam.facing', { icon: 'camFacing', needs: needsTool, from: opProps({ Base: [] }) });
createCommand('cam.profile', 'cam.profile', { icon: 'camProfile', needs: needsTool, from: opProps() });
createCommand('cam.profileTabs', 'cam.profile', {
  icon: 'camProfileTabs', ko: '탭 윤곽 가공', en: 'Profile with tabs', tipKo: '부품을 붙잡는 탭 4개를 남기는 바깥 윤곽 가공', tipEn: 'An outside profile that leaves four tabs holding the part',
  needs: needsTool, from: opProps({ Tabs: 4 }),
});
createCommand('cam.pocket', 'cam.pocket', { icon: 'camPocket', needs: (app) => needsTool(app) && pickedFaces(app).length > 0, from: opProps() });
createCommand('cam.adaptive', 'cam.adaptive', { icon: 'camAdaptive', needs: needsTool, from: opProps({ Base: [] }) });
createCommand('cam.drilling', 'cam.drilling', { icon: 'camDrilling', needs: needsTool, from: opProps() });
createCommand('cam.engrave', 'cam.engrave', {
  icon: 'camEngrave', needs: needsTool,
  from: opProps((app) => {
    const doc = app.doc();
    return { Base: [], Shapes: sel(app).filter((n) => { const t = doc.get(n)?.type ?? ''; return !t.startsWith('cam.') && (t === 'sketch' || t.startsWith('draft.') || Boolean(app.result(n)?.lines)); }) };
  }),
});
createCommand('cam.helix', 'cam.helix', { icon: 'camHelix', needs: needsTool, from: opProps() });
createCommand('cam.surface', 'cam.surface', { icon: 'camSurface', needs: needsTool, from: opProps({ Base: [] }) });
createCommand('cam.waterline', 'cam.surface', {
  icon: 'camWaterline', ko: '등고선 가공', en: 'Waterline', tipKo: '일정한 높이마다 모델 둘레를 도는 3D 마무리', tipEn: '3D finishing round the model at constant heights',
  needs: needsTool, from: opProps({ Base: [], Strategy: 'waterline' }),
});
createCommand('cam.chamfer', 'cam.chamfer', { icon: 'camChamfer', needs: needsTool, from: opProps() });
createCommand('cam.thread', 'cam.thread', { icon: 'camThreadMill', needs: needsTool, from: opProps() });

// ───────────────────────── dressups

for (const [id, type, icon] of [['cam.dressTabs', 'cam.dressTabs', 'camDressTabs'], ['cam.dressRamp', 'cam.dressRamp', 'camDressRamp'], ['cam.dressLead', 'cam.dressLead', 'camDressLead'], ['cam.dressDogbone', 'cam.dressDogbone', 'camDressDogbone']]) {
  createCommand(id, type, { icon, needs: (app) => Boolean(selectedPath(app)), from: (app) => ({ Base: selectedPath(app) }) });
}

// ───────────────────────── simulation, time, G-code

createCommand('cam.simulate', 'cam.simulation', { icon: 'camSimulate', needs: hasJob, from: (app) => ({ Job: currentJob(app) }) });

/** The job's toolpaths in order with their tools: [{ name, label, tool, moves, time }]. */
export function jobPaths(doc, job) {
  return jobPathNames(doc, job).map((n) => ({ n, r: doc.results.get(n) })).filter(({ r }) => r?.moves && r.tool && !r.error).map(({ n, r }) => ({ name: doc.get(n).label, tool: r.tool, moves: r.moves, time: r.time }));
}

/** The G-code of a job. */
export function jobProgram(doc, jobName) {
  const r = doc.results.get(jobName);
  if (!r?.job) return null;
  const j = r.job;
  return postProcess({ name: doc.get(jobName).label, origin: j.origin, units: j.units, post: j.post, coolant: j.coolant, fixtures: j.fixtures, date: new Date().toISOString().slice(0, 19).replace('T', ' ') }, jobPaths(doc, jobName));
}

defineCommand('cam.exportGcode', {
  icon: 'camExportGcode', ko: 'G-code 내보내기', en: 'Export G-code', tipKo: '작업의 경로를 포스트 프로세서로 G-code 파일로 저장합니다.', tipEn: 'Posts the job\'s toolpaths and saves the G-code file.',
  enabled: hasJob,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    await app.recompute?.();
    const text = jobProgram(doc, job);
    if (!text || !jobPaths(doc, job).length) { app.notify?.('error', T(app, '내보낼 경로가 없습니다.', 'There are no toolpaths to export.')); return null; }
    const ext = doc.results.get(job).job.post === 'generic' ? 'ngc' : 'gcode';
    return app.saveFile(`${doc.get(job).label}.${ext}`, text, 'text/plain', ext);
  },
});

defineCommand('cam.previewGcode', {
  icon: 'camPreviewGcode', ko: 'G-code 보기', en: 'Show G-code', tipKo: '저장하기 전에 작업의 G-code를 봅니다.', tipEn: 'Shows the job\'s G-code before saving it.',
  enabled: hasJob,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    await app.recompute?.();
    const text = jobProgram(doc, job) ?? '';
    const post = POST_NAMES[doc.results.get(job)?.job?.post ?? 'generic'] ?? POST_NAMES.generic;
    return app.form({ ko: `G-code · ${post[0]}`, en: `G-code · ${post[1]}`, icon: 'camPreviewGcode', fields: [{ key: 'text', kind: 'text', rows: 24, ko: '프로그램', en: 'Program', value: text }] });
  },
});

defineCommand('cam.cycleTime', {
  icon: 'camCycleTime', ko: '가공 시간 추정', en: 'Estimate cycle time', tipKo: '경로마다 이송·급속 거리와 가공 시간을 계산합니다.', tipEn: 'Works out the feed and rapid lengths and the machining time of every toolpath.',
  enabled: hasJob,
  run: async (app) => {
    const doc = app.doc(); const job = currentJob(app);
    await app.recompute?.();
    const j = doc.results.get(job)?.job;
    const paths = jobPaths(doc, job);
    if (!j || !paths.length) { app.notify?.('error', T(app, '계산할 경로가 없습니다.', 'There are no toolpaths.')); return null; }
    const ct = cycleTime(paths, { rapid: j.rapid, toolChange: j.toolChange });
    const ko = isKo(app);
    const lines = paths.map((p, i) => `${p.name}: ${formatTime(ct.perOp[i], ko)}`);
    lines.push(T(app, `합계 ${formatTime(ct.total, true)} (절삭 ${formatTime(ct.cutting, true)}, 급속 ${formatTime(ct.rapid, true)}, 공구 교환 ${ct.changes}번) · 이송 ${Math.round(ct.feedLength)} mm, 급속 ${Math.round(ct.rapidLength)} mm`,
      `Total ${formatTime(ct.total)} (cutting ${formatTime(ct.cutting)}, rapids ${formatTime(ct.rapid)}, ${ct.changes} tool changes) · feed ${Math.round(ct.feedLength)} mm, rapid ${Math.round(ct.rapidLength)} mm`));
    for (const l of lines) app.report?.(l, 'log');
    app.notify?.('info', lines.at(-1));
    return ct;
  },
});

// ───────────────────────── workbench

defineWorkbench('cam', {
  icon: 'camWorkbench', ko: 'CAM', en: 'CAM', order: 75,
  toolbars: [
    { id: 'cam.setup', ko: '작업', en: 'Job', items: ['cam.job', 'cam.tool'] },
    {
      id: 'cam.ops', ko: '가공', en: 'Operations', items: [
        'cam.facing', { flyout: ['cam.profile', 'cam.profileTabs', 'cam.chamfer'], icon: 'camProfile', ko: '윤곽', en: 'Profiles' },
        { flyout: ['cam.pocket', 'cam.adaptive'], icon: 'camPocket', ko: '포켓·황삭', en: 'Pockets and clearing' },
        { flyout: ['cam.drilling', 'cam.helix', 'cam.thread'], icon: 'camDrilling', ko: '구멍', en: 'Holes' },
        'cam.engrave', { flyout: ['cam.surface', 'cam.waterline'], icon: 'camSurface', ko: '3D 곡면', en: '3D surface' },
      ],
    },
    { id: 'cam.dressups', ko: '드레스업', en: 'Dressups', items: [{ flyout: ['cam.dressTabs', 'cam.dressRamp', 'cam.dressLead', 'cam.dressDogbone'], icon: 'camDressRamp', ko: '드레스업', en: 'Dressups' }] },
    { id: 'cam.output', ko: '확인·출력', en: 'Check and output', items: ['cam.simulate', 'cam.cycleTime', 'cam.previewGcode', 'cam.exportGcode'] },
  ],
  menus: [
    {
      id: 'cam', ko: 'CAM', en: 'CAM', items: [
        'cam.job', 'cam.tool', '-',
        { sub: { ko: '2.5D 가공', en: '2.5D operations', icon: 'camProfile', items: ['cam.facing', 'cam.profile', 'cam.profileTabs', 'cam.pocket', 'cam.adaptive', 'cam.engrave', 'cam.chamfer'] } },
        { sub: { ko: '구멍 가공', en: 'Hole operations', icon: 'camDrilling', items: ['cam.drilling', 'cam.helix', 'cam.thread'] } },
        { sub: { ko: '3D 가공', en: '3D operations', icon: 'camSurface', items: ['cam.surface', 'cam.waterline'] } },
        { sub: { ko: '드레스업', en: 'Dressups', icon: 'camDressRamp', items: ['cam.dressTabs', 'cam.dressRamp', 'cam.dressLead', 'cam.dressDogbone'] } },
        '-', 'cam.simulate', 'cam.cycleTime', 'cam.previewGcode', 'cam.exportGcode',
      ],
    },
  ],
});

export const CAM_LOADED = true;
