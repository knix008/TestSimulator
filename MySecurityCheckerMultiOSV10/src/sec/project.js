// The open project: new, open, save, earlier versions, its settings and which rules it uses. What is
// open lives in the engine's working file, so nothing is lost without saving; the .msec file changes
// only when the user saves.
import { api, errorCode } from '../core.js';
import { ctx, everyOf, loadState, targetOf } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { startScan } from './actions.js';
import { confirmDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { baseName, chooseFile, chooseSavePath, desktop, dirOf } from '../platform/native.js';
import { fullTime } from '../format.js';

export const ENDING = 'msec';
const FILTERS = () => [{ name: L('MySecurityChecker 프로젝트', 'MySecurityChecker project'), extensions: [ENDING] }];
export const project = () => ctx.state.project ?? {};
export const projectName = (p = project()) => p.name || L('이름 없는 프로젝트', 'Untitled project');
export const unsaved = () => Boolean(project().dirty);

/** Another project (or another state of it) is open: what the screens show and Undo belong to the old one. */
async function switched() {
  await loadState();
  await ctx.projectSwitched();
  if (project().foreign) await askTrust();
}
/** Scheduled checks of a project made elsewhere run only when the user says so. */
export async function askTrust() {
  const n = ctx.state.targets.filter((t) => everyOf(t) > 0).length;
  // Nothing would be checked without being asked for.
  if (!ctx.state.targets.length || (!n && (ctx.state.settings.afterUpdate ?? 'ask') === 'ask')) return;
  const yes = await confirmDialog({ title: L('자동 검사', 'Scheduled checks'), icon: 'calendar', message: n ? L(`이 프로젝트에는 자동 검사가 예약된 대상이 ${n}개 있습니다. 예약대로 검사할까요?`, `This project has ${n} target(s) with a scheduled check. Run them as scheduled?`) : L('새 보안 자료가 나오면 이 프로젝트의 대상도 자동으로 다시 검사할까요?', 'Should the targets of this project, too, be checked again by themselves when there is new security data?'), detail: L('이 컴퓨터에서 저장한 파일이 아닙니다. 만든 사람과 대상 주소를 알고 있을 때만 허용하세요. 허용하지 않아도 직접 검사할 수 있습니다.', 'The file was not saved on this computer. Allow it only if you know who made it and what the addresses are. You can still check by hand.'), yes: L('예약대로 검사', 'Run as scheduled'), no: L('허용 안 함', 'Do not run') });
  if (yes === 'yes') { await api('projectTrust', {}); await ctx.reload(); }
}
/** Before the open project makes room for another: true when that may happen. */
async function mayLeave() {
  await loadState();
  // An example nobody saved or added to: it can be opened again any time.
  if (!unsaved() || (project().sample && !project().file && ctx.state.targets.length <= 1)) return true;
  const a = await confirmDialog({ title: L('저장하지 않은 변경', 'Unsaved changes'), message: L(`"${projectName()}"의 변경 내용을 저장할까요?`, `Save the changes to “${projectName()}”?`), detail: L('저장하지 않으면 마지막으로 저장한 뒤의 대상, 검사 결과, 판단이 사라집니다.', 'Otherwise the targets, results and judgements since the last save are lost.'), icon: 'save', yes: L('저장', 'Save'), extra: { label: L('저장 안 함', 'Don’t save'), icon: 'trash', danger: true } });
  if (a === 'yes') return saveProject();
  return a === 'extra';
}

export async function newProject() {
  if (!await mayLeave()) return false;
  const r = await openDialogKind('project', { isNew: true });
  if (!r) return false;
  await switched();
  ctx.notify('success', L(`새 프로젝트를 만들었습니다: ${projectName()}`, `New project: ${projectName()}`));
  return true;
}
/** A .msec file: the one named, or one the user picks. */
export async function openProject(file = '') {
  let f = file;
  if (!f) {
    const at = dirOf(project().file || ctx.state.recent?.[0]?.file || '');
    f = desktop ? await chooseFile(FILTERS()) : (await openDialogKind('folder', { ending: ENDING, path: at }))?.path;
    if (!f) return false;
  }
  if (!await mayLeave()) return false;
  try { await api('projectOpen', { file: f, discard: true }); } catch (error) {
    if (errorCode(error) === 'no-project-file') { await api('projectForget', { file: f }); await ctx.reload(); }
    throw error;
  }
  await switched();
  ctx.notify('success', L(`프로젝트를 열었습니다: ${projectName()}`, `Project opened: ${projectName()}`));
  return true;
}
/** One of the examples of the start page, as a project of its own, checked at once. */
export async function openSample(id) {
  if (!await mayLeave()) return;
  const t = await api('sampleOpen', { id, language: getLanguage(), discard: true });
  await switched();
  await startScan(targetOf(t.id));
}
async function saveTo(file) {
  await api('projectSave', file ? { file } : {});
  await ctx.reload();
  ctx.notify('success', L(`프로젝트를 저장했습니다: ${project().file}`, `Project saved: ${project().file}`));
  return true;
}
export async function saveProject() { return project().file ? saveTo('') : saveProjectAs(); }
export async function saveProjectAs() {
  const suggested = project().file || await api('projectPlace', { name: project().name || L('보안 점검', 'Security checks') });
  const f = globalThis.__MYSECCHECK_SAVE_TO__ ? `${globalThis.__MYSECCHECK_SAVE_TO__}/${baseName(suggested)}` : desktop ? await chooseSavePath(suggested, FILTERS()) : (await openDialogKind('folder', { ending: ENDING, path: dirOf(suggested), name: baseName(suggested) }))?.path;
  return f ? saveTo(f) : false;
}
export async function editProject(tab = 'basic') {
  const r = await openDialogKind('project', { tab });
  if (!r) return;
  await ctx.reload();
  if (JSON.stringify(pick(r.before)) === JSON.stringify(pick(r.after))) return;
  ctx.done({ label: L('프로젝트 설정 변경', 'Project settings changed'), undo: () => api('projectEdit', pick(r.before)).then(ctx.reload), redo: () => api('projectEdit', pick(r.after)).then(ctx.reload) });
}
const pick = ({ name, description, rulesOff, standards }) => ({ name, description, rulesOff, standards });
/** Turns rules on or off in the open project; can be undone. */
export async function setRules(ids, on, title = '') {
  const off = new Set(project().rulesOff ?? []);
  for (const id of ids) if (on) off.delete(id); else off.add(id);
  const after = [...off];
  const go = (rulesOff) => api('projectEdit', { rulesOff }).then(ctx.reload);
  const { before } = await api('projectEdit', { rulesOff: after });
  await ctx.reload();
  const what = title || L(`규칙 ${ids.length}개`, `${ids.length} rules`);
  ctx.done({ label: on ? L(`규칙 켜기: ${what}`, `Rule on: ${what}`) : L(`규칙 끄기: ${what}`, `Rule off: ${what}`), undo: () => go(before.rulesOff), redo: () => go(after) });
}
export async function showVersions() {
  const r = await openDialogKind('versions', {});
  if (!r) return;
  if (unsaved() && await confirmDialog({ title: L('이전 버전으로 되돌리기', 'Go back to an earlier version'), icon: 'history', message: L(`${fullTime(r.at)}에 바꿔 둔 버전으로 되돌릴까요?`, `Go back to the version put aside on ${fullTime(r.at)}?`), detail: L('저장하지 않은 변경 내용은 사라집니다. 먼저 저장하면 지금 상태도 이전 버전으로 남습니다.', 'Changes not saved are lost. Save first, and the present state is kept as an earlier version, too.'), yes: L('되돌리기', 'Go back'), danger: true }) !== 'yes') return;
  await api('projectRestore', { at: r.at });
  await switched();
  ctx.notify('success', L('이전 버전을 불러왔습니다. 저장하면 파일에 반영됩니다.', 'The earlier version is open. Save to write it to the file.'), { label: L('저장', 'Save'), icon: 'save', run: () => ctx.run('saveProject') }, 15);
}
export async function revertProject() {
  if (await confirmDialog({ title: L('저장한 상태로 되돌리기', 'Go back to the saved state'), icon: 'revert', message: L(`"${projectName()}"을(를) 마지막으로 저장한 상태로 되돌릴까요?`, `Go back to the last saved state of “${projectName()}”?`), detail: L('그 뒤에 바꾼 대상, 검사 결과, 판단이 사라집니다. 실행 취소할 수 없습니다.', 'Targets, results and judgements changed since then are lost. This cannot be undone.'), yes: L('되돌리기', 'Go back'), danger: true }) !== 'yes') return;
  await api('projectRevert', {});
  await switched();
  ctx.notify('success', L('마지막으로 저장한 상태입니다', 'Back to the last saved state'));
}
/** The recent projects as menu entries. */
export const recentItems = (run) => {
  const list = ctx.state.recent ?? [];
  return list.length ? list.slice(0, 12).map((r) => ({ label: `${r.name || baseName(r.file)} — ${r.file}`, icon: 'project', checked: r.file === project().file, disabled: !r.there, run: () => run(r.file) })) : [{ label: L('없습니다', 'None'), icon: 'recent', disabled: true, run() {} }];
};
