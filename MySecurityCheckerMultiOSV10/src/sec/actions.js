// What can be done with targets, scans and findings, from whichever screen, panel or menu it is asked.
import { api, errorCode } from '../core.js';
import { ctx, attempt, loadState, targetOf, scansOf, runningFor, aiInUse } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { confirmDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { chooseFile, clipboardWrite, desktop, openCodeWindow, saveFile, toBase64 } from '../platform/native.js';
import { setRules } from './project.js';
import { KIND_ICONS, KINDS, kindName, listDate, STATUSES, STATUS_ICONS, statusName } from '../format.js';

// ───────────────────────── targets and scans

/** Checks a target now. One the user has not vouched for is asked about first. */
export async function startScan(t) {
  if (!t) return;
  if (runningFor(t.id)) { ctx.notify('info', L('이미 검사하고 있습니다', 'It is already being checked')); return; }
  try {
    const { scanId } = await api('start', { id: t.id });
    await loadState();
    ctx.updateSettings({ bottomTab: 'progress', bottomOpen: true }, { quiet: true });
    await ctx.openScan(scanId);
  } catch (error) {
    if (errorCode(error) !== 'not-authorized') throw error;
    if (await editTarget(t, { ask: true })) await startScan(targetOf(t.id));
  }
}
/** This computer needs no settings: made when it is not there yet, and checked. */
export async function scanHost() {
  let t = ctx.state.targets.find((x) => x.kind === 'host');
  if (!t) { t = await api('saveTarget', { target: { kind: 'host', name: L('이 컴퓨터', 'This computer'), address: '', authorized: true, options: {} } }); await loadState(); }
  await startScan(t);
}
export async function stopScan(scanId) { await api('cancel', scanId ? { scanId } : {}); }

export async function newTarget(kind = '', preset = {}) {
  const r = await openDialogKind('target', { target: { id: 0, name: '', kind: kind || 'host', address: '', authorized: false, options: {}, everyHours: -1, ...preset }, pick: !kind });
  if (!r) return null;
  const t = r.target;
  await loadState();
  ctx.done({ label: L(`대상 추가: ${t.name}`, `Target added: ${t.name}`), undo: () => api('deleteTarget', { id: t.id }).then(ctx.reload), redo: () => putBack(t).then(ctx.reload) });
  ctx.chooseTarget(t.id);
  if (r.start) await startScan(targetOf(t.id));
  return t;
}
export async function editTarget(t, { ask = false } = {}) {
  const before = structuredClone(t);
  const r = await openDialogKind('target', { target: before, ask });
  if (!r) return null;
  await loadState();
  ctx.done({ label: L(`대상 변경: ${r.target.name}`, `Target changed: ${r.target.name}`), undo: () => api('saveTarget', { target: before }).then(ctx.reload), redo: () => api('saveTarget', { target: r.target }).then(ctx.reload) });
  if (r.start && !ask) await startScan(targetOf(t.id));
  return r.target;
}
// The sign-in headers or the password were erased with the target; it comes back without them.
const putBack = (t) => api('saveTarget', { target: { ...t, options: { ...t.options, [t.kind === 'database' ? 'password' : 'headers']: '' } } });
export async function deleteTarget(t) {
  if (runningFor(t.id)) { ctx.notify('warning', L('검사 중인 대상은 지울 수 없습니다. 먼저 중지하세요.', 'It is being checked. Stop the check first.')); return; }
  if (ctx.settings().confirmDelete && await confirmDialog({ title: L('대상 삭제', 'Delete the target'), message: L(`"${t.name}"을(를) 대상에서 뺄까요?`, `Remove “${t.name}” from the targets?`), detail: t.options?.ownHeaders || t.options?.ownPassword ? L('저장한 비밀번호나 로그인 헤더도 지워지며, 실행 취소로 돌아오지 않습니다. 지난 검사 결과는 남습니다.', 'Its stored password or sign-in headers are erased for good. Earlier results stay.') : L('지난 검사 결과는 남습니다.', 'Earlier results stay.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return;
  await api('deleteTarget', { id: t.id });
  await ctx.reload();
  ctx.done({ label: L(`대상 삭제: ${t.name}`, `Target deleted: ${t.name}`), undo: () => putBack(t).then(ctx.reload), redo: () => api('deleteTarget', { id: t.id }).then(ctx.reload) });
}
export async function duplicateTarget(t) { await newTarget(t.kind, { ...structuredClone(t), id: 0, authorized: false, name: L(`${t.name} 사본`, `Copy of ${t.name}`), options: { ...t.options, ownHeaders: false, ownPassword: false } }); }

export async function deleteScans(list) {
  const ids = list.filter((s) => s.state !== 'running').map((s) => s.id);
  if (!ids.length) return;
  if (await confirmDialog({ title: L('검사 결과 삭제', 'Delete results'), message: ids.length === 1 ? L(`${listDate(list[0].started)} 검사 결과를 삭제할까요?`, `Delete the result of ${listDate(list[0].started)}?`) : L(`검사 결과 ${ids.length}개를 삭제할까요?`, `Delete ${ids.length} results?`), detail: L('되돌릴 수 없습니다. 결과 DB에 저장한 사본은 남습니다. 오탐·수용 같은 판단은 남아서 다음 검사에 적용됩니다.', 'This cannot be undone. Your judgements stay and apply to the next check.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return;
  await api('deleteScans', { ids });
  await loadState();
  if (ids.includes(ctx.data?.scan.id)) await ctx.openScan(0); else await ctx.reload();
  ctx.notify('success', L('검사 결과를 삭제했습니다', 'Deleted'));
}
/** Sends a result to the results database once more; new ones go there by themselves. */
export async function storeScan(s) {
  if (!(await api('resultsDb')).on) { await openDialogKind('settings', { tab: 'resultsdb' }); return; }
  await api('resultsDbSend', { scans: [s.id] });
  const now = await api('resultsDbRetry').catch(async (error) => { throw error; });
  ctx.notify('success', L(`결과 DB에 저장했습니다: ${now.place}`, `Stored in the results database: ${now.place}`));
}
/** The scan of the same target before this one. */
export const earlier = (scan) => scansOf(scan.targetId).find((s) => s.id !== scan.id && s.started < scan.started && s.state === 'done') ?? null;
export async function compareScans(newer, older = earlier(newer)) {
  if (!older) { ctx.notify('info', L('비교할 이전 검사가 없습니다', 'There is no earlier result to compare with')); return; }
  const r = await openDialogKind('compare', { old: older.id, new: newer.id });
  if (r?.finding) { await ctx.openScan(newer.id); await ctx.openFinding(r.finding); }
}

// ───────────────────────── findings

export async function judge(list, status, note = null) {
  if (!list.length) return;
  // A finding in a window of its own: the main window does it, so that Undo knows of it.
  if (ctx.judgeThere) { await ctx.judgeThere(list.map(({ id, title }) => ({ id, title })), status, note); return; }
  const ids = list.map((f) => f.id);
  const go = () => api('judge', { ids, status, ...(note === null ? { keepNote: true } : { note }) });
  const { before } = await go();
  await ctx.refreshScan();
  ctx.done({ label: ids.length === 1 ? `${statusName(status)}: ${list[0].title}` : L(`${ids.length}개를 "${statusName(status)}"(으)로`, `${ids.length} set to “${statusName(status)}”`), undo: async () => { await api('judge', { list: before }); await ctx.refreshScan(); }, redo: async () => { await go(); await ctx.refreshScan(); } });
}
export async function editNote(list, status = '') {
  const r = await openDialogKind('judge', { count: list.length, title: list[0].title, status: status || list[0].status, note: list[0].note });
  if (r) await judge(list, r.status, r.note);
}

// ───────────────────────── reports

const ENDINGS = { html: 'text/html', md: 'text/markdown', csv: 'text/csv', json: 'application/json', sarif: 'application/json', 'cdx.json': 'application/json' };
export async function saveReport(scan) {
  const o = await openDialogKind('report', { scan: scan.id, kind: scan.kind });
  if (!o) return;
  const { text, ending } = await api('export', { scan: scan.id, language: getLanguage(), ...o });
  const name = `${scan.name.replace(/[^\p{L}\p{N}._-]+/gu, '-')}-${new Date(scan.started).toISOString().slice(0, 10)}.${ending}`;
  // Spreadsheets take UTF-8 only with its mark.
  const path = await saveFile(name, toBase64(new TextEncoder().encode(ending === 'csv' && !text.startsWith('\uFEFF') ? `\uFEFF${text}` : text)), ENDINGS[ending] ?? 'text/plain');
  if (path) ctx.notify('success', L(`보고서를 저장했습니다: ${path}`, `Report saved: ${path}`));
}
export const summarize = async (scan) => { await api('aiSummary', { scan: scan.id }); await ctx.refreshScan(); };

/** The files as the last check saw them are right: later checks compare with them. */
export async function acceptFiles(t) {
  const yes = await confirmDialog({ title: L('파일 감시', 'File watch'), icon: 'shield', message: L(`마지막 검사 때의 "${t.name}" 파일 상태를 새 기준으로 삼을까요?`, `Take the files of “${t.name}” as the last check saw them as the known state?`), detail: L('바뀐 파일을 모두 확인한 뒤에 하세요. 다음 검사부터는 이 상태와 달라진 것만 알립니다.', 'Do this after looking at what changed. From the next check on, only differences from this state are told.') });
  if (yes !== 'yes') return;
  await api('watchAccept', { id: t.id });
  ctx.notify('success', L('새 기준으로 삼았습니다', 'This is the known state now'));
}
/** Browses a web target through the program; then, if the user wants, checks it with that sign-in. */
export async function browseTarget(t) {
  let site = t ?? ctx.state.targets.find((x) => x.kind === 'web');
  if (site?.kind !== 'web') site = ctx.state.targets.find((x) => x.kind === 'web') ?? null;
  if (!site) { ctx.notify('info', L('먼저 둘러볼 웹 사이트를 대상으로 추가하세요', 'Add the web site as a target first')); return newTarget('web'); }
  // The user's word is needed, as for an active test.
  if (!site.authorized && (!await editTarget(site, { ask: true }) || !targetOf(site.id)?.authorized)) return null;
  const opened = await api('relayStart', { id: site.id });
  let r;
  try { r = await openDialogKind('relay', { target: targetOf(site.id), opened }); } finally { await api('relayStop').catch(() => {}); }
  if (!r) return null;
  await loadState();
  ctx.notify('success', r.signedIn ? L(`로그인 상태와 주소 ${r.pages}개를 대상에 저장했습니다`, `The sign-in and ${r.pages} page(s) are kept with the target`) : L(`주소 ${r.pages}개를 대상에 저장했습니다`, `${r.pages} page(s) are kept with the target`));
  await startScan(targetOf(r.check));
  return site;
}
export async function recordTraffic() {
  const r = await openDialogKind('record');
  if (r?.scan) { await loadState(); await ctx.openScan(r.scan); }
}
/** The files of a watched folder that are not as known. */
export async function showChanged(id) {
  if ((await openDialogKind('changed', { target: id }))?.scan) await startScan(targetOf(id));
}
/** A file from this computer, in the browser: { name, text }, or null. */
const pickText = (accept) => new Promise((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept });
  input.addEventListener('cancel', () => resolve(null));
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) { resolve(null); return; }
    const bytes = await file.arrayBuffer();
    // Spreadsheet programs may save a Korean table in the system's old encoding.
    try { resolve({ name: file.name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }); } catch { resolve({ name: file.name, text: new TextDecoder('euc-kr').decode(bytes) }); }
  });
  input.click();
});
/** Findings of another tool or of a penetration test (SARIF or CSV), as a result of a target. */
export async function importResult(t) {
  if (!t) { ctx.notify('info', L('결과를 넣을 대상을 먼저 추가하세요', 'Add the target the findings belong to first')); await newTarget(); return; }
  const what = desktop ? await chooseFile([{ name: L('검사 결과 (SARIF, CSV)', 'Findings (SARIF, CSV)'), extensions: ['sarif', 'json', 'csv'] }]) : await pickText('.sarif,.json,.csv');
  if (!what) return;
  const { scanId } = await api('import', { id: t.id, ...(desktop ? { file: what } : what) });
  await loadState();
  await ctx.openScan(scanId);
  ctx.notify('success', L(`"${t.name}"에 결과를 가져왔습니다`, `Findings imported into “${t.name}”`));
}
/** What a finding names that public services may know: a hash, a domain or an address. */
const threat = (f) => (f && ['file.known-bad', 'file.bad-address', 'traffic.bad-address'].includes(f.rule) ? (f.rule === 'traffic.bad-address' ? f.params?.name : f.params?.key) ?? '' : '');

// ───────────────────────── code

/** Does the finding name a file of a folder with source code? (History and traffic are not code.) */
export const hasCode = (f) => Boolean(f) && ctx.data?.scan.kind === 'source' && !/^git:/.test(f.params?.file ?? f.location) && !/\.(pcap|pcapng|cap)(:|$)/i.test(f.params?.file ?? f.location) && Boolean(f.location);
const short = (t) => { let h = 0x811c9dc5; for (const c of t) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0; return `${h.toString(16)}-${t.length}`; };
/** The file in a window of its own, at the place. what: { finding } or { file, name, version }. */
export async function openCode(what) {
  const scan = ctx.data.scan.id;
  const d = await api('codeRead', { scan, ...what, language: getLanguage() });
  const win = await openCodeWindow(`code-${short(d.path)}`, d.file.split('/').pop(), { scan, ...what });
  if (!desktop && !win) ctx.notify('warning', L('브라우저가 새 창을 막았습니다. 이 사이트의 팝업을 허용하세요', 'The browser blocked the window. Allow pop-ups for this site'));
}
/** A finding was double-clicked: the code it is about, or all about it where there is no code. */
export async function openFound(f) {
  const details = () => openDialogKind('finding', { id: f.id, scan: ctx.data.scan.id });
  if (!hasCode(f)) { await details(); return; }
  try { await openCode({ finding: f.id }); } catch (error) {
    if (!['code-none', 'code-binary', 'code-large', 'no-file'].includes(errorCode(error))) throw error;
    ctx.notify('info', ctx.errorText(error).split('\n')[0]);
    await details();
  }
}

// ───────────────────────── menus

const run = (work) => attempt(work);
export function targetItems(t) {
  const busy = runningFor(t.id);
  const last = scansOf(t.id)[0];
  return [
    busy ? { label: L('검사 중지', 'Stop the check'), icon: 'stop', run: run(() => stopScan(busy.id)) } : { label: L('지금 검사', 'Check now'), icon: 'scan', run: run(() => startScan(t)) },
    { label: L('마지막 결과 열기', 'Open the last result'), icon: 'folderOpen', disabled: !last, run: run(() => ctx.openScan(last.id)) },
    'sep',
    { label: L('대상 설정…', 'Target settings…'), icon: 'gear', run: run(() => editTarget(t)) },
    ...(t.kind === 'web' ? [{ label: L('브라우저로 둘러보기…', 'Browse the site…'), icon: 'relay', run: run(() => browseTarget(t)) }] : []),
    ...(ctx.state.live?.some((x) => x.targetId === t.id) ? [{ label: L('바뀐 파일 보기…', 'Changed files…'), icon: 'liveWatch', run: run(() => showChanged(t.id)) }] : []),
    { label: L('검사 결과 가져오기…', 'Import findings…'), icon: 'importFile', disabled: Boolean(busy), run: run(() => importResult(t)) },
    ...(t.kind === 'source' && t.options?.watch && !t.options?.sums ? [{ label: L('지금 상태를 기준으로', 'Take the present state as known'), icon: 'shield', disabled: !last || Boolean(busy), run: run(() => acceptFiles(t)) }] : []),
    { label: L('복제…', 'Duplicate…'), icon: 'duplicate', run: run(() => duplicateTarget(t)) },
    { label: L('주소 복사', 'Copy the address'), icon: 'copy', disabled: t.kind === 'host', run: () => clipboardWrite(t.address) },
    'sep',
    { label: L('삭제', 'Delete'), icon: 'trash', danger: true, disabled: Boolean(busy), run: run(() => deleteTarget(t)) },
  ];
}
export const newTargetItems = () => KINDS.map((k) => ({ label: `${kindName(k)}…`, icon: KIND_ICONS[k], run: run(() => newTarget(k)) }));
export function scanItems(s) {
  const running = s.state === 'running';
  const older = scansOf(s.targetId).filter((x) => x.id !== s.id && x.state !== 'running' && x.started < s.started).slice(0, 12);
  return [
    { label: L('열기', 'Open'), icon: 'folderOpen', checked: ctx.data?.scan.id === s.id, run: run(() => ctx.openScan(s.id)) },
    ...(running ? [{ label: L('검사 중지', 'Stop the check'), icon: 'stop', run: run(() => stopScan(s.id)) }] : []),
    { label: L('비교…', 'Compare with…'), icon: 'compare', disabled: !older.length, ...(older.length ? { items: older.map((o) => ({ label: listDate(o.started), icon: 'clock', run: run(() => compareScans(s, o)) })) } : {}) },
    'sep',
    { label: L('결과 DB에 저장', 'Store in the database'), icon: 'dbSave', disabled: running || s.state !== 'done', run: run(() => storeScan(s)) },
    { label: L('보고서 저장…', 'Save a report…'), icon: 'exportReport', disabled: running, run: run(() => saveReport(s)) },
    { label: L('인쇄…', 'Print…'), icon: 'print', disabled: running, run: run(async () => { const { printReport } = await import('../print.js'); await printReport(s); }) },
    ...(aiInUse() ? [{ label: L('AI 요약 쓰기', 'Write an AI summary'), icon: 'ai', disabled: running, run: run(async () => { await ctx.openScan(s.id); await ctx.run('aiSummary'); }) }] : []),
    'sep',
    { label: L('삭제', 'Delete'), icon: 'trash', danger: true, disabled: running, run: run(() => deleteScans([s])) },
  ];
}
export const statusItems = (list) => STATUSES.map((s) => ({ label: statusName(s), icon: STATUS_ICONS[s], checked: list.every((f) => f.status === s), run: run(() => judge(list, s)) }));
export function findingItems(list) {
  const one = list.length === 1 ? list[0] : null;
  return [
    ...(ctx.data?.scan.kind === 'source' ? [{ label: L('코드 열기', 'Open the code'), icon: 'source', disabled: !hasCode(one), run: run(() => openCode({ finding: one.id })) }] : []),
    { label: L('자세히 보기', 'Details'), icon: 'eye', disabled: !one, run: run(() => openDialogKind('finding', { id: one.id, scan: ctx.data.scan.id })) },
    'sep',
    ...statusItems(list),
    { label: L('상태와 메모…', 'Status and note…'), icon: 'edit', run: run(() => editNote(list)) },
    'sep',
    ...(aiInUse() ? [{ label: L('AI에게 설명 듣기', 'Explain with AI'), icon: 'ai', disabled: !one, run: run(() => ctx.askAi('explain', one)) }, { label: L('AI에게 오탐인지 묻기', 'Ask AI whether it is real'), icon: 'question', disabled: !one, run: run(() => ctx.askAi('weigh', one)) }, 'sep'] : []),
    { label: L('이 규칙을 앞으로 검사하지 않기', 'Do not check this rule any more'), icon: 'close', disabled: !one || (ctx.state.project?.rulesOff ?? []).includes(one.rule), run: run(() => setRules([one.rule], false, ctx.ruleTitle(one.rule))) },
    ...(threat(one) ? [{ label: L('위협 정보 조회…', 'Threat lookup…'), icon: 'search', run: run(() => openDialogKind('intel', { value: threat(one) })) }] : []),
    { label: L('위치 복사', 'Copy the location'), icon: 'copy', run: () => clipboardWrite(list.map((f) => f.location).join('\n')) },
    { label: L('내용 복사', 'Copy the text'), icon: 'paste', run: () => clipboardWrite(list.map(plain).join('\n\n')) },
  ];
}
export const plain = (f) => [`[${f.severity}] ${f.title}`, f.location, [f.cwe, ...(f.ids ?? [])].filter(Boolean).join(', '), f.detail, f.fix].filter(Boolean).join('\n');
export const scanTitle = (s) => `${s.name} · ${listDate(s.started)}`;
