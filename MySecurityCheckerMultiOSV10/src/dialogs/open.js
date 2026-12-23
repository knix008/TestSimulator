// Every dialog by its name. On the desktop each opens in a window of its own (dialogwindow.js draws it
// there); in a browser it is a layer over the page. The answer is null when it was cancelled.
import { L } from '../i18n.js';
import { runInWindow, useWindows } from '../ui/winbridge.js';

const mail = () => import('./mail.js');
const lists = () => import('./lists.js');
const accounts = () => import('./accounts.js');
const people = () => import('./people.js');
const calendar = () => import('./calendar.js');
const app = () => import('../ui/appdialogs.js');

// name: [module, function in it, title, width, height, fixed size]
const KINDS = {
  folder: [mail, 'folderDialog', (p) => p.title ?? L('폴더 고르기', 'Choose a folder'), 420, 520, true],
  senders: [mail, 'sendersDialog', () => L('정크 메일과 보낸 사람', 'Junk mail and senders'), 680, 520, true],
  sweep: [mail, 'sweepDialog', () => L('보낸 사람 메일 정리', 'Sweep a sender'), 520, 330, false],
  source: [mail, 'sourceDialog', () => L('메일 원본', 'Message source'), 820, 620, true],
  attached: [mail, 'attachedDialog', (p) => p.title || L('첨부된 메일', 'Attached message'), 820, 640, true],
  search: [mail, 'searchDialog', () => L('고급 검색', 'Advanced search'), 560, 480, false],
  away: [mail, 'awayDialog', () => L('자동 회신 (부재중)', 'Automatic replies'), 620, 480, false],
  schedule: [mail, 'scheduleDialog', () => L('나중에 보내기', 'Send later'), 460, 330, false],
  reminders: [calendar, 'remindersDialog', () => L('미리 알림', 'Reminders'), 480, 380, true],
  rules: [lists, 'rulesDialog', () => L('규칙', 'Rules'), 900, 600, true],
  categories: [lists, 'categoriesDialog', () => L('범주', 'Categories'), 640, 440, true],
  templates: [lists, 'templatesDialog', () => L('서식 파일', 'Templates'), 780, 520, true],
  signatures: [lists, 'signaturesDialog', () => L('서명', 'Signatures'), 780, 520, true],
  quicksteps: [lists, 'quickStepsDialog', () => L('빠른 단계', 'Quick steps'), 740, 480, true],
  searchfolders: [lists, 'searchFoldersDialog', () => L('검색 폴더', 'Search folders'), 700, 420, true],
  accounts: [accounts, 'accountsDialog', () => L('메일 계정', 'Mail accounts'), 900, 640, true],
  addaccount: [accounts, 'addAccountDialog', () => L('계정 추가', 'Add an account'), 640, 620, true],
  contact: [people, 'contactDialog', () => L('연락처', 'Contact'), 760, 640, true],
  group: [people, 'groupDialog', () => L('연락처 그룹', 'Contact group'), 620, 520, true],
  addressbook: [people, 'addressBookDialog', () => L('주소록', 'Address book'), 680, 560, true],
  event: [calendar, 'eventDialog', () => L('일정', 'Event'), 820, 660, true],
  collection: [calendar, 'collectionDialog', () => L('캘린더와 주소록 추가', 'Add a calendar or address book'), 560, 460, true],
  settings: [app, 'settingsDialog', () => L('설정', 'Settings'), 1000, 600, true],
  webpassword: [app, 'webPasswordDialog', () => L('웹 로그인 암호', 'Web sign-in password'), 480, 300, false],
  about: [app, 'aboutDialog', () => L('MySecurityChecker 정보', 'About MySecurityChecker'), 600, 580, false],
  remedy: [() => import('./remedy.js'), 'remedyDialog', () => L('문제 해결', 'Solving the problem'), 640, 560, true],
  licenses: [app, 'licensesDialog', () => L('라이선스', 'Licenses'), 1060, 620, true],
  shortcuts: [app, 'shortcutsDialog', () => L('바로 가기 키', 'Keyboard shortcuts'), 1000, 690, true],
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
