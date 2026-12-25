// Every dialog by its name. On the desktop each opens in a window of its own (dialogwindow.js draws it
// there); in a browser it is a layer over the page. The answer is null when it was cancelled.
import { L } from '../i18n.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';

const targets = () => import('./targets.js');
const findings = () => import('./findings.js');
const app = () => import('../ui/appdialogs.js');
const intel = () => import('./intel.js');
const relay = () => import('./relay.js');
const watching = () => import('./watching.js');
const projects = () => import('./project.js');

// name: [module, function in it, title, width, height, fixed size]
const KINDS = {
  target: [targets, 'targetDialog', (p) => (p.target?.id ? L('대상 설정', 'Target settings') : L('검사 대상 추가', 'Add a target')), 800, 640, true],
  project: [projects, 'projectDialog', (p) => (p.isNew ? L('새 프로젝트', 'New project') : L('프로젝트 설정', 'Project settings')), 960, 640, true],
  versions: [projects, 'versionsDialog', () => L('이전 버전', 'Earlier versions'), 640, 480, true],
  folder: [targets, 'folderDialog', (p) => (p.name ? L('프로젝트 저장', 'Save the project') : p.ending ? L('파일 고르기', 'Choose a file') : L('폴더 고르기', 'Choose a folder')), 520, 480, true],
  finding: [findings, 'findingDialog', () => L('발견 항목', 'Finding'), 900, 680, true],
  stored: [findings, 'storedDialog', () => L('저장된 결함', 'Stored defect'), 760, 620, true],
  judge: [findings, 'judgeDialog', () => L('상태와 메모', 'Status and note'), 540, 340, false],
  report: [findings, 'reportDialog', (p) => (p.print ? L('인쇄할 내용', 'What to print') : L('보고서 저장', 'Save a report')), 680, 560, true],
  intel: [intel, 'intelDialog', () => L('위협 정보 조회', 'Threat lookup'), 720, 560, true],
  relay: [relay, 'relayDialog', (p) => `${L('브라우저로 둘러보기', 'Browse the site')}${p.target ? ` — ${p.target.name}` : ''}`, 1080, 700, true],
  record: [watching, 'recordDialog', () => L('네트워크 기록', 'Record traffic'), 640, 460, true],
  changed: [watching, 'changedDialog', () => L('바뀐 파일', 'Changed files'), 640, 480, true],
  compare: [findings, 'compareDialog', () => L('검사 결과 비교', 'Compare results'), 900, 620, true],
  settings: [app, 'settingsDialog', () => L('설정', 'Settings'), 1000, 600, true],
  webpassword: [app, 'webPasswordDialog', () => L('웹 로그인 암호', 'Web sign-in password'), 480, 300, false],
  welcome: [app, 'welcomeDialog', () => L('튜토리얼 시작', 'Start the tutorial'), 640, 400, false],
  about: [app, 'aboutDialog', () => L('MySecurityChecker 정보', 'About MySecurityChecker'), 600, 580, false],
  licenses: [app, 'licensesDialog', () => L('라이선스', 'Licenses'), 1060, 620, true],
  shortcuts: [app, 'shortcutsDialog', () => L('바로 가기 키', 'Keyboard shortcuts'), 1000, 600, true],
};
export const dialogKinds = () => Object.keys(KINDS);

/** Draws a dialog where we are: in the dialog's own window, or over the page. */
export async function renderDialogKind(kind, params = {}) {
  const [load, name, title, width, height, fixed] = KINDS[kind];
  const result = await (await load())[name](params, { title: title(params), width, height: fixed ? height : undefined });
  return result === 'cancel' || result === undefined ? null : result;
}
export async function openDialogKind(kind, params = {}) {
  const [, , title, width, height, fixed] = KINDS[kind];
  if (!useWindows()) return renderDialogKind(kind, params);
  const result = await runInWindow(kind, params, { title: title(params), width, height, fixed });
  return result === 'cancel' ? null : result;
}
