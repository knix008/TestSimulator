// The user's own lists: categories, templates, signatures, quick steps, search folders and rules.
import { api } from '../core.js';
import { attempt, ctx, mailAccounts, accountName, folderOf } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, optionsHtml, iconButton, textButton, row, switchHtml } from '../ui/formkit.js';
import { PALETTE, categoryName, folderName, folderIcon } from '../format.js';
import { managerDialog } from './manager.js';
import { openDialogKind } from './open.js';
import { richEditor } from '../ui/richtext.js';

const dot = (color) => `<i class="cat-dot" style="background:${color}"></i>`;

export const categoriesDialog = (p, size) => managerDialog({
  id: 'categories', kind: 'category', glyph: 'categories', ...size, name: categoryName, mark: (c) => dot(c.color), start: p.id,
  blank: () => ({ name: L('새 범주', 'New category'), color: PALETTE[Math.floor(Math.random() * PALETTE.length)] }),
  fields: (c) => [{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: categoryName(c) }, { id: 'color', label: L('색', 'Colour'), icon: 'palette', type: 'colors', value: c.color, wide: true }],
  // A standard category keeps its translated name until it gets a name of its own.
  read: (v, c) => ({ ...c, ...v, name: !c.name && v.name === categoryName(c) ? '' : v.name }),
  note: L('범주는 메일, 일정, 연락처, 할 일에 함께 씁니다. 이 컴퓨터에만 저장됩니다.', 'Categories are shared by mail, events, contacts and tasks. They are kept on this computer.'),
});

const richForm = (withSubject) => ({
  html: (x) => `<div class="form-rows">${formHtml([{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: x.name }, withSubject && { id: 'subject', label: L('제목', 'Subject'), icon: 'font', value: x.subject }])}</div><div class="rich-box" data-own></div>`,
  mount: (form, x, save) => { const box = form.querySelector('.rich-box'); form.rich = richEditor(box, { html: x.html ?? '', onChange: () => { clearTimeout(box.timer); box.timer = setTimeout(save, 400); }, small: true }); },
  read: (v, x, form) => ({ ...x, ...v, html: form.rich?.html() ?? x.html ?? '' }),
});
export const templatesDialog = (p, size) => managerDialog({
  id: 'templates', kind: 'template', glyph: 'template', ...size, filter: (x) => !x.signature, start: p.id, first: p.html ? { name: p.subject || L('새 서식', 'New template'), subject: p.subject ?? '', html: p.html } : null,
  blank: () => ({ name: L('새 서식', 'New template'), subject: '', html: `<p>${L('안녕하세요.', 'Hello,')}</p><p><br></p>` }), ...richForm(true),
});
export const signaturesDialog = (p, size) => managerDialog({
  id: 'signatures', kind: 'template', glyph: 'signature', ...size, filter: (x) => x.signature, start: p.id,
  blank: () => { const a = mailAccounts()[0]; return { signature: true, name: L('새 서명', 'New signature'), html: `<p><b>${e(a?.displayName || L('이름', 'Name'))}</b></p><p>${e(a?.email ?? '')}</p>` }; }, ...richForm(false),
  note: L('어느 계정에서 어떤 서명을 쓸지는 계정 설정의 "서명" 탭에서 고릅니다.', 'Choose which account uses which signature in the account’s settings, under “Signature”.'),
});

const folderOptions = () => ctx.state.folders.filter((f) => f.selectable !== false && f.role !== 'outbox').map((f) => [f.id, `${folderName(f)}${ctx.state.accounts.length > 2 ? ` — ${accountName(ctx.state.accounts.find((a) => a.id === f.accountId))}` : ''}`, folderIcon(f)]);
const categoryOptions = () => ctx.state.categories.map((c) => [c.id, categoryName(c)]);

// ───────────────────────── a list of steps or conditions: one drop-down for the kind, one control for the value

function valueControl(spec, value, attr) {
  if (!spec) return '';
  const [, , , type, options] = spec;
  if (type === 'folder') return `<select ${attr} data-icon="folder">${optionsHtml(folderOptions(), value)}</select>`;
  if (type === 'category') return `<select ${attr} data-icon="categories">${optionsHtml(categoryOptions(), value)}</select>`;
  if (type === 'account') return `<select ${attr} data-icon="account">${optionsHtml(mailAccounts().map((a) => [a.id, accountName(a)]), value)}</select>`;
  if (type === 'select') return `<select ${attr}>${optionsHtml(options, value)}</select>`;
  if (type === 'number') return `<input type="number" min="1" max="100000" ${attr} value="${e(value || 1024)}" data-unit="KB"/>`;
  if (type === 'text') return `<input type="text" ${attr} value="${e(value ?? '')}" placeholder="${e(options ?? '')}" spellcheck="false"/>`;
  return '<span class="grow"></span>';
}
const firstValue = (spec) => ({ folder: folderOptions()[0]?.[0], category: categoryOptions()[0]?.[0], account: mailAccounts()[0]?.id, select: spec[4]?.[0]?.[0], number: 1024 }[spec[3]] ?? '');
/** specs: [id, icon, label, value type, options]. item[key]: [{ kind | field, op, value }] */
function steps(key, specs, list, field, ops = null) {
  return `<div class="steps" data-steps="${key}">${list.map((x, i) => {
    const spec = specs.find((s) => s[0] === x[field]);
    return `<div class="step-row" data-step="${i}"><select data-part="${field}">${optionsHtml(specs.map((s) => [s[0], s[2], s[1]]), x[field])}</select>${ops && spec?.[3] === 'text' ? `<select data-part="op">${optionsHtml(ops, x.op ?? 'contains')}</select>` : ''}${valueControl(spec, x.value, 'data-part="value"')}${iconButton(`remove:${key}:${i}`, 'close', L('빼기', 'Remove'), { attr: 'data-steps-act' })}</div>`;
  }).join('')}${textButton(`add:${key}`, 'plus', L('추가', 'Add'), { attr: 'data-steps-act' })}</div>`;
}
/** Keeps the lists of steps of a form: redraws the form when their shape changes. */
function mountSteps(form, item, save, groups, redraw) {
  form.onclick = (event) => {
    const act = event.target.closest('[data-steps-act]')?.dataset.stepsAct?.split(':');
    if (!act) return;
    const [, key, i] = act;
    const g = groups[key];
    item[key] ??= [];
    if (act[0] === 'add') { const spec = g.specs[0]; item[key].push({ [g.field]: spec[0], value: firstValue(spec), ...(g.ops ? { op: 'contains' } : {}) }); } else item[key].splice(Number(i), 1);
    redraw(); save();
  };
  form.onchange = (event) => {
    const part = event.target.dataset?.part;
    if (!part) return;
    const key = event.target.closest('[data-steps]').dataset.steps;
    const x = item[key][Number(event.target.closest('[data-step]').dataset.step)];
    x[part] = event.target.value;
    if (part === groups[key].field) { x.value = firstValue(groups[key].specs.find((s) => s[0] === x[part])); redraw(); }
    save();
  };
}

const QUICK = () => [
  ['read', 'mailOpen', L('읽음으로 표시', 'Mark as read'), ''], ['flag', 'flag', L('플래그 지정', 'Flag'), ''], ['pin', 'pin', L('맨 위에 고정', 'Pin'), ''], ['category', 'categories', L('범주 지정', 'Set category'), 'category'],
  ['task', 'taskNew', L('할 일로 만들기', 'Make a task'), ''], ['reply', 'reply', L('답장', 'Reply'), ''], ['replyAll', 'replyAll', L('전체 답장', 'Reply all'), ''], ['forward', 'forward', L('전달', 'Forward'), 'text', 'name@example.com'],
  ['move', 'moveTo', L('폴더로 이동', 'Move to folder'), 'folder'], ['archive', 'archive', L('보관', 'Archive'), ''], ['delete', 'trash', L('삭제', 'Delete'), ''],
];
const STEP_ICONS = ['quickStep', 'archive', 'moveTo', 'flag', 'star', 'taskNew', 'replyAll', 'forward', 'work', 'sparkles', 'check', 'pin'];
export function quickStepsDialog(p, size) {
  const html = (x) => `<div class="form-rows">${row('edit', L('이름', 'Name'), `<input type="text" data-f="name" value="${e(x.name)}"/>`)}${row('image', L('아이콘', 'Icon'), `<span class="icon-pick" data-own>${STEP_ICONS.map((g) => `<button type="button" class="tool-button ${x.icon === g ? 'active' : ''}" data-pick-icon="${g}" aria-label="${g}">${icon(g)}</button>`).join('')}</span>`)}</div><h4 class="form-title">${icon('quickStep')}<span>${L('차례로 할 일', 'Steps, in order')}</span></h4>${steps('actions', QUICK(), x.actions ?? [], 'kind')}`;
  return managerDialog({
    id: 'quicksteps', kind: 'quickstep', glyph: 'quickStep', ...size, mark: (x) => icon(x.icon || 'quickStep'), start: p.id,
    blank: () => ({ name: L('새 빠른 단계', 'New quick step'), icon: 'quickStep', actions: [{ kind: 'read', value: '' }, { kind: 'archive', value: '' }] }), html,
    mount: (form, x, save) => {
      const redraw = () => { x.name = form.querySelector('[data-f="name"]')?.value ?? x.name; form.innerHTML = html(x); };
      mountSteps(form, x, save, { actions: { specs: QUICK(), field: 'kind' } }, redraw);
      const steps = form.onclick;
      form.onclick = (event) => { const pick = event.target.closest('[data-pick-icon]'); if (pick) { x.icon = pick.dataset.pickIcon; redraw(); save(); } else steps(event); };
    },
    note: L('메일을 고르고 도구 모음의 번개 단추에서 실행합니다.', 'Choose a message, then run one from the lightning button on the toolbar.'),
  });
}

export const searchFoldersDialog = (p, size) => managerDialog({
  id: 'searchfolders', kind: 'searchfolder', glyph: 'searchFolder', ...size, start: p.id, first: p.query ? { name: p.name || p.query, query: p.query } : null,
  blank: () => ({ name: L('새 검색 폴더', 'New search folder'), query: 'is:unread has:attachment' }),
  fields: (x) => [{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: x.name }, { id: 'query', label: L('검색어', 'Search'), icon: 'search', value: x.query },
    { type: 'note', label: L('예: from:kim  subject:보고서  has:attachment  is:unread  is:flagged  after:2026-01-01  in:inbox', 'Examples: from:kim  subject:report  has:attachment  is:unread  is:flagged  after:2026-01-01  in:inbox') }],
  note: L('검색 폴더는 조건에 맞는 메일을 모든 폴더에서 모아 보여 줍니다. 메일은 원래 자리에 그대로 있습니다.', 'A search folder shows matching mail from every folder; the messages stay where they are.'),
});

// ───────────────────────── rules

const OPS = () => [['contains', L('다음을 포함', 'contains')], ['is', L('다음과 같음', 'is')], ['starts', L('다음으로 시작', 'starts with')], ['ends', L('다음으로 끝남', 'ends with')], ['not', L('다음을 포함하지 않음', 'does not contain')]];
const words = () => L('여러 개는 ; 로 나눕니다', 'Separate several with ;');
const CONDITIONS = () => [
  ['from', 'user', L('보낸 사람', 'From'), 'text', words()], ['subject', 'font', L('제목', 'Subject'), 'text', words()], ['body', 'file', L('본문', 'Body'), 'text', words()], ['recipients', 'people', L('받는 사람 (참조 포함)', 'Recipients'), 'text', words()], ['to', 'user', L('받는 사람', 'To'), 'text', words()], ['cc', 'copy', L('참조', 'Cc'), 'text', words()], ['file', 'attach', L('첨부 파일 이름', 'Attachment name'), 'text', words()],
  ['hasAttachment', 'attach', L('첨부 파일이 있음', 'Has an attachment'), ''], ['important', 'importanceHigh', L('중요로 표시됨', 'Marked important'), ''], ['meeting', 'meeting', L('모임 초대', 'Is a meeting request'), ''], ['list', 'list', L('메일링 리스트·광고', 'Is list or bulk mail'), ''],
  ['toMe', 'inbox', L('받는 사람에 내가 있음', 'I am in To'), ''], ['ccMe', 'copy', L('참조에 내가 있음', 'I am in Cc'), ''], ['onlyMe', 'user', L('나에게만 옴', 'Sent only to me'), ''], ['larger', 'database', L('크기가 다음보다 큼', 'Larger than'), 'number'], ['account', 'account', L('다음 계정으로 옴', 'Came to account'), 'account'], ['all', 'mail', L('모든 메일', 'All messages'), ''],
];
const ACTIONS = () => [
  ['move', 'moveTo', L('폴더로 이동', 'Move to folder'), 'folder'], ['copy', 'copyTo', L('폴더에 복사', 'Copy to folder'), 'folder'], ['category', 'categories', L('범주 지정', 'Set category'), 'category'], ['read', 'mailOpen', L('읽음으로 표시', 'Mark as read'), ''], ['flag', 'flag', L('플래그 지정', 'Flag'), ''], ['pin', 'pin', L('맨 위에 고정', 'Pin'), ''],
  ['importance', 'importanceHigh', L('중요도 지정', 'Set importance'), 'select', [['2', L('높음', 'High')], ['1', L('보통', 'Normal')], ['0', L('낮음', 'Low')]]], ['forward', 'forward', L('다음 주소로 전달', 'Forward to'), 'text', 'name@example.com'], ['archive', 'archive', L('보관', 'Archive'), ''], ['junk', 'junk', L('정크로 이동', 'Move to junk'), ''], ['delete', 'trash', L('삭제', 'Delete'), ''], ['quiet', 'bellOff', L('알리지 않음', 'Do not notify'), ''],
];
export function rulesDialog(p, size) {
  const html = (r) => `<div class="form-rows">${row('edit', L('이름', 'Name'), `<input type="text" data-f="name" value="${e(r.name)}"/>`)}
    ${row('account', L('적용할 계정', 'Account'), `<select data-f="accountId" data-icon="account">${optionsHtml([[0, L('모든 계정', 'All accounts')], ...mailAccounts().map((a) => [a.id, accountName(a)])], r.accountId ?? 0)}</select>`)}
    ${row('filter', L('조건 맞추기', 'Match'), `<select data-f="match">${optionsHtml([['all', L('모든 조건', 'All conditions')], ['any', L('조건 하나 이상', 'Any condition')]], r.match ?? 'all')}</select>`)}</div>
    <h4 class="form-title">${icon('filter')}<span>${L('이런 메일이 오면', 'When a message')}</span></h4>${steps('conditions', CONDITIONS(), r.conditions ?? [], 'field', OPS())}
    <h4 class="form-title">${icon('quickStep')}<span>${L('이렇게 합니다', 'Do this')}</span></h4>${steps('actions', ACTIONS(), r.actions ?? [], 'kind')}
    <h4 class="form-title">${icon('close')}<span>${L('다음은 제외', 'Except when')}</span></h4>${steps('exceptions', CONDITIONS(), r.exceptions ?? [], 'field', OPS())}
    <div class="form-rows">${row('stop', L('이 규칙 뒤의 규칙은 건너뛰기', 'Stop processing more rules'), switchHtml('data-f="stop"', r.stop))}</div>`;
  const blank = (from = '') => ({ enabled: true, match: 'all', accountId: 0, name: p.name || L('새 규칙', 'New rule'), conditions: [{ field: 'from', op: 'contains', value: from }], exceptions: [], actions: [{ kind: 'move', value: folderOptions()[0]?.[0] ?? '' }], stop: false });
  return managerDialog({
    id: 'rules', kind: 'rule', glyph: 'rules', ...size, checked: 'enabled', first: p.from ? blank(p.from) : null, start: p.id,
    blank: () => blank(), html, read: (v, r) => ({ ...r, ...v, accountId: Number(v.accountId) }),
    mount: (form, r, save) => {
      const redraw = () => { r.name = form.querySelector('[data-f="name"]')?.value ?? r.name; form.innerHTML = html(r); };
      mountSteps(form, r, save, { conditions: { specs: CONDITIONS(), field: 'field', ops: true }, exceptions: { specs: CONDITIONS(), field: 'field', ops: true }, actions: { specs: ACTIONS(), field: 'kind' } }, redraw);
    },
    extra: [{ id: 'run', icon: 'play', label: L('이 규칙을 폴더에 지금 실행…', 'Run this rule on a folder now…'), run: attempt(async ({ current }) => {
      if (!current) return;
      const id = await openDialogKind('folder', { title: L('어느 폴더에 실행할까요?', 'Run on which folder?') });
      if (!id) return;
      const n = await api('runRules', { folderId: id, ruleIds: [current.id] });
      ctx.notify('success', L(`${folderName(folderOf(id))}: 메일 ${n}개를 처리했습니다`, `${folderName(folderOf(id))}: ${n} message(s) handled`));
    }) }],
    note: L('새로 받은 메일에 위에서부터 차례로 적용합니다. 프로그램이 켜져 있을 때 이 컴퓨터에서 실행됩니다.', 'Applied from top to bottom to mail as it arrives, on this computer while the program runs.'),
  });
}
