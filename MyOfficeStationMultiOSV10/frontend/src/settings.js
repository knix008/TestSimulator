// Settings: this screen, accounts, how long things are kept, databases, Genetec, the AI service.
import { L, lang, problem, roleName } from './i18n.js';
import { icon } from './icons.js';
import { flagOf } from './flags.js';
import * as looks from './look.js';
import * as logs from './logs.js';
import { $, button, confirm, dialog, esc, form, say } from './ui.js';
import { S, api, get, may, post, put } from './api.js';
import { demo } from './monitor.js';
import { badge, empty, head, saveFile, table } from './kit.js';

let host; let app;
/** How it looked when the page was opened; another language draws the page anew without leaving it. */
let before = null;
addEventListener('hashchange', () => { before = null; });
const PAGES = () => [['look', 'palette', L('화면', 'Appearance')], ...(may('admin') ? [['accounts', 'people', L('로그인 계정', 'Accounts')], ['keep', 'clock', L('보관 기간', 'Retention')], ['logfiles', 'logfile', L('로그 파일', 'Log files')], ['security', 'certificate', L('보안 연결', 'Encryption')], ['database', 'database', L('데이터베이스', 'Database')], ['directory', 'directory', L('디렉터리 (LDAP)', 'Directory (LDAP)')], ['mail', 'mail', L('메일', 'Mail')], ['genetec', 'link', 'Genetec'], ['ai', 'ai', L('AI 연결', 'AI service')], ['audit', 'list', L('감사 로그', 'Audit log')]] : []), ['about', 'info', L('정보', 'About')]];
export async function draw(h, a) {
  host = h; app = a;
  const pages = PAGES(); const page = pages.find((p) => p[0] === a.filters.page)?.[0] ?? 'look';
  host.innerHTML = `${head(L('설정', 'Settings'))}<div class="settings"><nav>${pages.map(([k, g, t]) => `<button type="button" data-page="${k}" class="${k === page ? 'on' : ''}">${icon(g)}<span>${t}</span></button>`).join('')}</nav><section class="card page" data-of="${page}"></section></div>`;
  $('.settings nav', host).onclick = (e) => { const b = e.target.closest('[data-page]'); if (b) app.go('settings', { page: b.dataset.page }); };
  const at = $('.page', host);
  await SHOW[page](at);
}
const field = (label, inner) => `<div class="field"><span>${label}</span>${inner}</div>`;
const input = (k, v, more = '') => `<input data-k="${k}" value="${esc(v)}" spellcheck="false" autocomplete="off" ${more}>`;
const values = (at) => Object.fromEntries([...at.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.type === 'checkbox' ? i.checked : i.type === 'number' ? Number(i.value) : i.value]));
const title = (t, note = '') => `<h2>${t}</h2>${note ? `<p class="hint">${note}</p>` : ''}`;
/** Buttons of a page: { act: async () => text to say or nothing }. */
function acts(at, all) {
  at.onclick = async (e) => {
    const b = e.target.closest('[data-act]'); const f = all[b?.dataset.act]; if (!f) return;
    b.disabled = true;
    try { const t = await f(b); if (t) say(t); } catch (x) { say(problem(x), true); }
    b.disabled = false;
  };
}
const saved = () => L('저장했습니다.', 'Saved.');

/** The own name and password. True when something changed. */
export async function account() {
  const v = await form({ id: 'password', icon: 'key', title: L('내 계정', 'My account'), fields: [{ k: 'name', label: L('이름', 'Name'), value: S.me.name }, { k: 'old', label: L('지금 비밀번호', 'Current password'), type: 'password' }, { k: 'password', label: L('새 비밀번호', 'New password'), type: 'password' }, { k: 'again', label: L('새 비밀번호 확인', 'New, again'), type: 'password' }], note: L('새 비밀번호는 8자 이상입니다. 비워 두면 이름만 바꿉니다. 비밀번호를 바꾸면 다른 곳에 로그인된 이 계정은 로그아웃됩니다.', 'The new password has at least 8 characters; empty: only the name changes. With a new password this account is signed out everywhere else.') });
  if (!v) return false;
  if (v.password !== v.again) { say(L('두 비밀번호가 다릅니다.', 'The passwords differ.'), true); return false; }
  try { S.me.name = (await put('me', v)).name; if (v.password) S.me.defaultPassword = false; say(L('계정을 바꿨습니다.', 'Account changed.')); return true; } catch (e) { say(problem(e), true); return false; }
}
const LEVELS = () => [['viewer', L('사용자: 현황, 기록, 카메라 보기', 'User: sees doors, events, cameras')], ['operator', L('사용자 + 출입 관리: 사람과 권한, 문 열기', 'User who manages access: people, permissions, doors')], ['custom', L('사용자: 화면마다 직접 고름', 'User: chosen view by view')], ...(S.me.master ? [['admin', L('관리자: 모든 것', 'Administrator: everything')]] : [])];
const AREAS = () => ({ doors: L('모니터와 문', 'Monitor and doors'), people: L('사용자', 'People'), visitors: L('방문자', 'Visitors'), access: L('출입 권한', 'Access'), zones: L('구역', 'Zones'), plans: L('도면', 'Floor plans'), devices: L('단말기', 'Terminals'), cameras: L('카메라', 'Cameras'), recordings: L('녹화', 'Recordings'), events: L('기록', 'Events'), attendance: L('근태', 'Working time') });
/** Administrator or user; what a user may do can be chosen for every view. */
async function accountForm(o) {
  const mine = o?.name === S.me.name; const role = o?.role ?? 'viewer'; let out = null;
  const f = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  await dialog({
    id: 'account', icon: 'person', title: o ? L('계정 바꾸기', 'Change account') : L('계정 추가', 'Add account'), width: 580,
    body: `${f(L('이름', 'Name'), `<input data-k="name" value="${esc(o?.name)}" spellcheck="false" autocomplete="off" autofocus>`)}${f(o ? L('새 비밀번호', 'New password') : L('비밀번호', 'Password'), `<input type="password" data-k="password" autocomplete="new-password" placeholder="${o ? L('비우면 그대로', 'Empty: as it is') : L('8자 이상', 'At least 8 characters')}">`)}
      ${mine ? '' : `${f(L('권한', 'Role'), `<select data-k="role">${LEVELS().map(([k, t]) => `<option value="${k}" ${k === role ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}<div class="rights">${Object.entries(AREAS()).map(([k, t]) => `<label><span>${t}</span><select data-area="${k}">${[L('숨김', 'Hidden'), L('보기', 'Look'), L('바꾸기', 'Change')].map((x, i) => `<option value="${i}" ${i === (o?.rights?.[k] ?? 1) ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`).join('')}</div>`}<p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', o ? L('저장', 'Save') : L('추가', 'Add'), true]],
    mount: (box) => { const r = $('[data-k=role]', box); if (!r) return; const show = () => { $('.rights', box).hidden = r.value !== 'custom'; }; r.onchange = show; show(); },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = { ...values(box), role: $('[data-k=role]', box)?.value ?? 'admin', rights: Object.fromEntries([...box.querySelectorAll('[data-area]')].map((i) => [i.dataset.area, Number(i.value)])) };
      try { await (o ? put(`operators/${o.id}`, v) : post('operators', v)); out = v; return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return out;
}

const SHOW = {
  look(at) {
    before ??= { theme: app.look.theme, custom: app.look.custom, language: lang() };
    at.innerHTML = `${title(L('화면', 'Appearance'), L('고르는 대로 바로 바뀌고 저장됩니다. ‘취소’는 이 화면을 열었을 때로 되돌립니다.', 'What you choose shows and is kept at once. Cancel brings back what was there when you opened this page.'))}<div class="looks"></div><div class="pair foot">${button('look-reset', 'back', L('기본값으로', 'Default'))}${button('look-cancel', 'close', L('취소', 'Cancel'))}</div>`;
    const own = looks.themes($('.looks', at), { look: app.look, set: app.setLook, before, languages: `<span class="segment">${[['ko', '한국어'], ['en', 'English']].map(([k, t]) => `<button type="button" class="btn ${lang() === k ? 'on' : ''}" data-lang="${k}">${flagOf(k)}<span>${t}</span></button>`).join('')}</span>` });
    const speak = (l) => { if (l !== lang()) $('#bar [data-act=language]').click(); };
    at.onclick = (e) => {
      const l = e.target.closest('[data-lang]'); if (l) speak(l.dataset.lang);
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'look-reset') { own.reset(); say(L('기본 테마로 돌렸습니다.', 'Back to the default theme.')); }
      if (a === 'look-cancel') { own.cancel(); say(L('원래대로 되돌렸습니다.', 'As it was before.')); speak(before.language); }
    };
  },
  async accounts(at) {
    const all = await get('operators');
    const tool = (act, glyph, label, id) => `<button type="button" class="btn bare" data-act="${act}" data-id="${id}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;
    at.innerHTML = `${title(L('로그인 계정', 'Accounts'), L('이 프로그램에 로그인하는 사람들입니다. 문을 드나드는 사람은 ‘사용자’ 화면에서 등록합니다. 관리자는 여러 명일 수 있고, 그중 한 명이 마스터입니다. 관리자 계정은 마스터만 등록하고, 바꾸고, 지울 수 있습니다.', 'Who signs in to this program. People who pass the doors are kept under People. There can be several administrators; one of them is the master, and only the master adds, changes and deletes administrators.'))}${table([{ label: L('이름', 'Name'), cell: (o) => `<b>${esc(o.name)}</b> ${o.name === S.me.name ? badge('info', L('나', 'You')) : ''}` }, { label: L('권한', 'Role'), cell: (o) => `${badge(o.role === 'admin' ? 'granted' : 'info', roleName(o.role))}${o.master ? ` <span class="badge master">${icon('crown')}${L('마스터', 'Master')}</span>` : ''}${o.role === 'operator' ? ` <small>${L('+ 출입 관리', '+ manages access')}</small>` : o.role === 'custom' ? ` <small>${L('+ 직접 고른 권한', '+ rights of its own')}</small>` : ''}` }, { label: '', cls: 'end', cell: (o) => { const mine = o.name === S.me.name; const mayTouch = mine || o.role !== 'admin' || S.me.master; return `<span class="tools">${S.me.master && o.role === 'admin' && !mine ? tool('master', 'crown', L('마스터로 정하기', 'Make this the master'), o.id) : '<i></i>'}${mayTouch ? tool('change', 'pen', L('바꾸기', 'Change'), o.id) : '<i></i>'}${mine || !mayTouch ? '<i></i>' : tool('drop', 'trash', L('삭제', 'Delete'), o.id)}</span>`; } }], all)}<div class="pair foot">${button('add', 'plus', L('계정 추가', 'Add account'), { cls: 'primary' })}</div>`;
    const of = (b) => all.find((x) => String(x.id) === b.dataset.id);
    acts(at, {
      add: async () => { if (await accountForm()) await SHOW.accounts(at); },
      change: async (b) => {
        const o = of(b);
        if (o.name === S.me.name) { if (await account()) app.renamed(); } else await accountForm(o);
        await SHOW.accounts(at);
      },
      master: async (b) => { const o = of(b); if (await confirm(L('마스터 관리자 넘기기', 'Hand over as master'), L(`‘${o.name}’이(가) 마스터가 됩니다. 나는 관리자로 남지만, 관리자 계정은 더 이상 바꿀 수 없습니다.`, `${o.name} becomes the master. You stay an administrator but can no longer change administrators.`), L('넘기기', 'Hand over'))) { await post(`operators/${o.id}/master`); S.me.master = false; await SHOW.accounts(at); } },
      drop: async (b) => { const o = of(b); if (await confirm(L('계정 삭제', 'Delete account'), L(`‘${o.name}’ 계정을 지울까요?`, `Delete the account ${o.name}?`), L('삭제', 'Delete'))) { await api('DELETE', `operators/${o.id}`); await SHOW.accounts(at); } },
    });
  },
  async keep(at) {
    const s = await get('settings');
    at.innerHTML = `${title(L('보관 기간', 'Retention'), L('지난 것은 자동으로 지웁니다. 0은 지우지 않음입니다. 사진은 문에서 찍힌 사진과, 이용 기간이 끝난 사람의 얼굴 사진입니다. 개인정보이니 필요한 만큼만 두세요.', 'What is older is deleted by itself; 0 keeps it for ever. Pictures are those taken at doors, and the face photos of people whose time has ended. They are personal data: keep them no longer than needed.'))}${field(L('기록 (일)', 'Events (days)'), input('eventDays', s.eventDays, 'type="number" min="0" max="36500"'))}${field(L('사진 (일)', 'Pictures (days)'), input('photoDays', s.photoDays, 'type="number" min="0" max="36500"'))}${field(L('지난 방문 (일)', 'Past visits (days)'), input('visitorDays', s.visitorDays, 'type="number" min="0" max="36500"'))}${field(L('녹화 (일)', 'Recordings (days)'), input('recordDays', s.recordDays, 'type="number" min="0" max="36500"'))}${field(L('녹화 용량 (GB)', 'Recordings at most (GB)'), input('recordGb', s.recordGb, 'type="number" min="0" max="36500"'))}${field(L('감사 로그 (일)', 'Audit log (days)'), input('auditDays', s.auditDays, 'type="number" min="0" max="36500"'))}${field(L('단말기 로그 (일)', 'Terminal logs (days)'), input('logDays', s.logDays, 'type="number" min="0" max="36500"'))}<p class="hint">${L('녹화 용량을 넘으면 오래된 것부터 지웁니다.', 'Above this size the oldest recordings go first.')}</p><div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div><h3>${L('예제 데이터', 'Examples')}</h3><p class="hint">${L('사용자가 한 명도 없을 때만 넣을 수 있습니다.', 'Only while there are no people yet.')}</p>${button('demo', 'plus', L('예제 데이터 넣기', 'Add examples'))}`;
    acts(at, { save: async () => { await put('settings', values(at)); return saved(); }, demo });
  },
  async security(at) {
    const c = await get('certificate');
    at.innerHTML = `${title(L('보안 연결', 'Encryption'), L('단말기와 서버 사이, 다른 컴퓨터와 서버 사이를 HTTPS로 암호화합니다. 같은 포트에서 HTTP와 HTTPS를 함께 받습니다.', 'HTTPS between terminals and server, and between other computers and the server. One port takes HTTP and HTTPS.'))}
      <label class="tick"><input type="checkbox" data-k="on" ${c.on ? 'checked' : ''}><span>${L('HTTPS 켜기', 'Turn HTTPS on')}</span></label><label class="tick"><input type="checkbox" data-k="only" ${c.only ? 'checked' : ''}><span>${L('암호화하지 않은 연결은 거절 (HTTPS로 바꾸지 않은 단말기는 끊깁니다)', 'Refuse unencrypted connections (terminals not set to HTTPS lose theirs)')}</span></label>
      ${c.certificate ? `<h3>${L('지금 인증서', 'The certificate')}</h3><dl class="facts"><dt>${L('만든 곳', 'Made by')}</dt><dd>${c.own ? L('이 프로그램 (자체 서명)', 'This program (self-signed)') : L('직접 넣음', 'Put in by you')}</dd><dt>SHA-256</dt><dd title="${esc(c.fingerprint)}"><code>${esc(c.fingerprint)}</code></dd></dl><div class="pair">${button('save-pem', 'export', L('인증서 내보내기 (.pem)', 'Export the certificate (.pem)'))}${button('make', 'sync', L('새로 만들기', 'Make a new one'))}</div>` : `<p class="hint">${L('처음 켤 때 이 컴퓨터의 인증서를 만듭니다. 단말기와 다른 컴퓨터에는 그 인증서를 믿도록 알려 주어야 합니다.', 'The first time, a certificate for this computer is made. Terminals and other computers have to be told to trust it.')}</p>`}
      <h3>${L('가지고 있는 인증서 쓰기', 'Use your own certificate')}</h3><p class="hint">${L('PEM 형식의 인증서(중간 인증서 포함)와 개인 키입니다. 키는 암호화해 저장하고 다시 보여 주지 않습니다.', 'Certificate (with the ones in between) and private key as PEM. The key is stored encrypted and never shown again.')}</p>${field(L('인증서', 'Certificate'), '<textarea rows="3" data-k="certificate" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----"></textarea>')}${field(L('개인 키', 'Private key'), '<textarea rows="3" data-k="key" spellcheck="false" autocomplete="off" placeholder="-----BEGIN PRIVATE KEY-----"></textarea>')}
      <div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div>`;
    const send = async (more) => { const v = values(at); if (v.only && !v.on) v.only = false; if (v.on && v.only && !c.only && !(await confirm(L('암호화하지 않은 연결 거절', 'Refuse unencrypted connections'), L('HTTPS로 설정하지 않은 단말기와는 연결이 끊깁니다. 계속할까요?', 'Terminals not set to HTTPS will lose their connection. Go on?'), L('계속', 'Go on')))) return ''; await put('certificate', { ...v, ...more }); await SHOW.security(at); return saved(); };
    acts(at, { save: () => send({}), make: async () => ((await confirm(L('새 인증서', 'New certificate'), L('지금 인증서를 믿도록 설정한 단말기와 컴퓨터에 새 인증서를 다시 알려 주어야 합니다.', 'Terminals and computers that trust the present one have to be told of the new one.'), L('만들기', 'Make it'))) ? send({ make: true, certificate: '', key: '' }) : ''), 'save-pem': () => saveFile('myofficestation.pem', c.certificate) });
  },
  async database(at) {
    const d = await get('database');
    const states = { ready: ['granted', L('정상: 같은 내용이 들어 있음', 'Ready: holds the same')], following: ['info', L(`따라가는 중: ${d.behind}건 남음`, `Catching up: ${d.behind} to go`)], lost: ['alarm', L('연결할 수 없음', 'Not reachable')] };
    at.innerHTML = `${title(L('데이터베이스', 'Database'), L('기본은 파일 하나(SQLite)입니다. 서버 데이터베이스와 예비 데이터베이스를 둘 수 있고, 주 데이터베이스가 끊기면 자동으로 예비로 넘어갑니다.', 'By default one file (SQLite). A database server can be used instead, and a standby one: when the first fails, the standby takes over by itself.'))}
      <dl class="facts"><dt>${L('지금 쓰는 곳', 'In use')}</dt><dd>${esc(d.active)}</dd><dt>${L('예비', 'Standby')}</dt><dd>${d.standby ? `${esc(d.standby)} ${badge(...(states[d.state] ?? ['info', d.state]))}` : L('없음', 'None')}</dd>${d.note ? `<dt>${L('알림', 'Note')}</dt><dd>${esc(d.note)}</dd>` : ''}</dl>${d.standby ? button('switch', 'swap', L('예비로 전환', 'Switch to the standby')) : ''}
      <h3>${L('바꾸기', 'Change')}</h3>${field(L('주 데이터베이스', 'Primary'), `<span class="pair">${input('primary', '', 'placeholder="sqlite:station.db"')}${button('test-primary', 'check', L('시험', 'Test'))}</span>`)}${field(L('예비 데이터베이스', 'Standby'), `<span class="pair">${input('standby', '', `placeholder="${L('비우면 이중화 안 함', 'Empty: none')}"`)}${button('test-standby', 'check', L('시험', 'Test'))}</span>`)}
      <pre>sqlite:station.db\nmysql://${L('이름', 'user')}:${L('비밀번호', 'password')}@${L('서버', 'server')}:3306/station       (MySQL, MariaDB)\npostgres://${L('이름', 'user')}:${L('비밀번호', 'password')}@${L('서버', 'server')}:5432/station\nmssql://${L('이름', 'user')}:${L('비밀번호', 'password')}@${L('서버', 'server')}:1433/station       (SQL Server)</pre>
      <p class="hint">${L('저장하면 다음에 서버를 시작할 때부터 씁니다. 빈 데이터베이스를 주로 고르면 빈 상태로 시작합니다. 지금 내용을 옮기려면 새 곳을 먼저 예비로 두고, “정상”이 된 뒤 전환하세요.', 'Used from the next start of the server. An empty database as primary starts empty: to move what is here, make the new one the standby first, and switch once it is ready.')}</p><div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div>`;
    const test = (k) => async () => { await post('database/test', { address: values(at)[k] }); return L('연결됩니다.', 'It answers.'); };
    acts(at, { 'test-primary': test('primary'), 'test-standby': test('standby'), save: async () => { await put('database', values(at)); return L('저장했습니다. 서버를 다시 시작하면 쓰기 시작합니다.', 'Saved: used after the server starts again.'); }, switch: async () => { if (!(await confirm(L('데이터베이스 전환', 'Switch databases'), L('예비 데이터베이스를 주로 쓰고, 지금 것을 예비로 둡니다.', 'The standby becomes the one in use, this one the standby.'), L('전환', 'Switch')))) return ''; await post('database/switch'); await SHOW.database(at); return L('전환했습니다.', 'Switched.'); } });
  },
  async genetec(at) {
    const [g, doors] = await Promise.all([get('genetec'), get('doors')]);
    let known = null;
    const link = (d, k) => { const v = g.doors[d.id]?.[k] ?? ''; const list = known?.[k === 'entity' ? 'doors' : 'cameras']; return list ? `<select data-door="${d.id}" data-as="${k}" aria-label="${esc(d.name)}"><option value="">${L('없음', 'None')}</option>${list.map((x) => `<option value="${esc(x.id)}" ${x.id === v ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}${v && !list.some((x) => x.id === v) ? `<option selected>${esc(v)}</option>` : ''}</select>` : `<input data-door="${d.id}" data-as="${k}" value="${esc(v)}" placeholder="GUID" spellcheck="false" aria-label="${esc(d.name)}">`; };
    const mapping = () => `<table class="list plain"><thead><tr><th>${L('우리 문', 'Our door')}</th><th>${L('Genetec 엔터티', 'Genetec entity')}</th><th>${L('Genetec 카메라 (북마크)', 'Genetec camera (bookmark)')}</th></tr></thead><tbody>${doors.map((d) => `<tr><td>${esc(d.name)}</td><td>${link(d, 'entity')}</td><td>${link(d, 'camera')}</td></tr>`).join('')}</tbody></table>`;
    at.innerHTML = `${title('Genetec Security Center', L('Web SDK로 연결합니다. 우리 문의 기록이 Genetec의 사용자 지정 이벤트와 카메라 북마크가 되고, 사용자를 카드 소지자로 보냅니다. Genetec 쪽에 Web SDK 역할과 애플리케이션 ID(라이선스)가 필요합니다.', 'Through the Web SDK: events at our doors become custom events and camera bookmarks there, and people can be sent as cardholders. Genetec needs its Web SDK role and an application ID in its licence.'))}
      <label class="tick"><input type="checkbox" data-k="enabled" ${g.enabled ? 'checked' : ''}><span>${L('Genetec과 연동 (기록 보내기)', 'Work with Genetec (send events)')}</span></label>${g.enabled ? `<p class="hint">${L(`보낼 기록 ${g.waiting}건`, `${g.waiting} events to send`)}${g.problem ? ` · <span class="bad">${esc(problem(g.problem))}</span>` : ''}</p>` : ''}
      ${field(L('Web SDK 주소', 'Web SDK address'), input('url', g.url, 'placeholder="https://server:4590/WebSdk"'))}${field(L('사용자', 'User'), input('user', g.user))}${field(L('비밀번호', 'Password'), input('password', '', `type="password" autocomplete="new-password" placeholder="${g.hasPassword ? L('그대로 두기', 'Keep as it is') : ''}"`))}${field(L('애플리케이션 ID', 'Application ID'), input('appId', g.appId))}
      <label class="tick"><input type="checkbox" data-k="trust" ${g.trust ? 'checked' : ''}><span>${L('서버의 자체 서명 인증서를 받아들임 (시험용: 서버가 진짜인지 확인하지 않음)', 'Accept a self-signed certificate (for tests: the server’s identity is not checked)')}</span></label>
      <h3>${L('사용자 지정 이벤트 번호', 'Numbers of the custom events')}</h3><p class="hint">${L('Genetec Config Tool에서 만든 이벤트의 번호입니다. 0은 보내지 않음입니다.', 'As made in Genetec’s Config Tool; 0 sends nothing.')}</p><div class="trio">${[['granted', L('승인', 'Granted')], ['denied', L('거부', 'Denied')], ['alarm', L('경보', 'Alarm')]].map(([k, t]) => `<label><span>${t}</span><input type="number" min="0" data-e="${k}" value="${g.events[k] ?? 0}"></label>`).join('')}</div>
      <h3>${L('Genetec의 이벤트 받기', 'Hear events of Genetec')}</h3><label class="tick"><input type="checkbox" data-k="hear" ${g.hear ? 'checked' : ''}><span>${L('짝지은 문의 이벤트와 Genetec 알람을 이 프로그램의 기록에 넣기', 'Bring events of the matched doors and Genetec’s alarms into the events here')}</span></label>${field(L('이벤트 종류', 'Kinds of event'), input('types', g.types ?? 'AccessGranted, AccessRefused'))}<p class="hint">${L('Genetec의 EventType 이름을 쉼표로 나눠 적습니다.', 'Names of Genetec’s EventType, divided by commas.')}${g.enabled && g.hear ? ` · ${g.hearing === 'on' ? `<span class="good">${L('듣는 중', 'Listening')}</span>` : `<span class="bad">${esc(g.hearing ? problem(g.hearing) : L('연결하는 중', 'Connecting'))}</span>`}` : ''}</p>
      <h3>${L('문 짝짓기', 'Matching doors')}</h3><div class="map">${mapping()}</div><div class="pair foot">${button('fetch', 'sync', L('Genetec에서 목록 가져오기', 'Get the lists from Genetec'))}${button('send', 'send', L('사용자 보내기', 'Send people'))}<i class="grow"></i>${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div>`;
    const keep = async () => {
      const m = {}; for (const i of at.querySelectorAll('[data-door]')) (m[i.dataset.door] ??= {})[i.dataset.as] = i.value;
      const ev = Object.fromEntries([...at.querySelectorAll('[data-e]')].map((i) => [i.dataset.e, Number(i.value)]));
      await put('genetec', { ...values(at), events: ev, doors: m }); g.doors = m;
    };
    acts(at, {
      save: async () => { await keep(); return saved(); },
      fetch: async () => { await keep(); known = await get('genetec/entities'); $('.map', at).innerHTML = mapping(); return L(`문 ${known.doors.length}개, 카메라 ${known.cameras.length}대`, `${known.doors.length} doors, ${known.cameras.length} cameras`); },
      send: async () => { if (!(await confirm(L('사용자 보내기', 'Send people'), L('이름을 Genetec에 카드 소지자로 만듭니다. 이미 보낸 사람은 건너뜁니다.', 'Names become cardholders in Genetec. Whoever was sent before is left out.'), L('보내기', 'Send')))) return ''; const r = await post('genetec/people'); return L(`${r.sent}명을 보냈습니다.`, `${r.sent} people sent.`); },
    });
  },
  async ai(at) {
    const { ai } = await get('settings');
    const kinds = { none: L('사용 안 함 (내장 규칙)', 'None (built-in rules)'), local: L('이 컴퓨터나 사내의 AI (OpenAI 호환)', 'On this computer or network (OpenAI-compatible)'), openai: 'OpenAI', anthropic: 'Claude (Anthropic)' };
    const start = { none: ['', ''], local: ['http://127.0.0.1:11434/v1', ''], openai: ['https://api.openai.com/v1', ''], anthropic: ['https://api.anthropic.com', 'claude-opus-5-6'] };
    at.innerHTML = `${title(L('AI 연결', 'AI service'), L('없어도 채팅 검색은 내장 규칙으로 동작합니다. AI를 연결하면 더 자유롭게 물을 수 있습니다. AI에는 질문한 문장과 문·부서 이름만 보냅니다. 사용자 명단, 기록, 사진은 보내지 않습니다. 질문에 사람 이름을 쓰면 그 문장은 그대로 갑니다.', 'The chat works without one, by built-in rules. An AI understands freer questions. It is sent the question and the names of doors and departments, never the people, events or pictures; a name typed in a question goes along with it.'))}
      ${field(L('서비스', 'Service'), `<select data-k="kind">${Object.entries(kinds).map(([k, t]) => `<option value="${k}" ${ai.kind === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`)}<div class="more">${field(L('주소', 'Address'), input('url', ai.url))}${field(L('모델', 'Model'), input('model', ai.model))}${field(L('API 키', 'API key'), input('key', '', `type="password" autocomplete="new-password" placeholder="${ai.hasKey ? L('그대로 두기', 'Keep as it is') : L('로컬 AI에는 보통 필요 없음', 'A local AI usually needs none')}"`))}</div><p class="hint anthropic">${L('claude-opus-5-6은 데이터를 30일 보관하는 조직에서만 쓸 수 있습니다.', 'claude-opus-5-6 needs an organization with 30-day data retention.')}</p><div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div>`;
    const kind = $('[data-k=kind]', at);
    const show = () => { $('.more', at).hidden = kind.value === 'none'; $('.anthropic', at).hidden = kind.value !== 'anthropic'; };
    kind.onchange = () => { [$('[data-k=url]', at).value, $('[data-k=model]', at).value] = start[kind.value]; show(); };
    show();
    acts(at, { save: async () => { await put('ai', values(at)); return saved(); } });
  },
  async mail(at) {
    const m = await get('mail');
    at.innerHTML = `${title(L('메일', 'Mail'), L('자동 동작과 QR 출입증이 이 서버로 메일을 보냅니다. 비밀번호는 암호화해 저장하고 다시 보여 주지 않습니다.', 'Automatic rules and QR passes send their mails through this server. The password is stored encrypted and never shown again.'))}
      ${field(L('서버 (SMTP)', 'Server (SMTP)'), input('host', m.host, 'placeholder="smtp.example.com"'))}${field(L('포트', 'Port'), input('port', m.port, 'type="number" min="1" max="65535"'))}${field(L('암호화', 'Encryption'), `<select data-k="how">${[['starttls', 'STARTTLS (587)'], ['tls', 'TLS (465)'], ['none', L('없음 (사내 시험용)', 'None (for tests inside)')]].map(([k, t]) => `<option value="${k}" ${m.how === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
      ${field(L('사용자', 'User'), input('user', m.user))}${field(L('비밀번호', 'Password'), input('password', '', `type="password" autocomplete="new-password" placeholder="${m.hasPassword ? L('그대로 두기', 'Keep as it is') : ''}"`))}${field(L('보내는 주소', 'From'), input('from', m.from, 'type="email" placeholder="door@example.com"'))}
      <div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}${button('test', 'mail', L('시험 메일 보내기', 'Send a test mail'))}</div>`;
    acts(at, { save: async () => { await put('mail', values(at)); await SHOW.mail(at); return saved(); }, test: async () => { const v = await form({ id: 'mail-test', icon: 'mail', title: L('시험 메일', 'Test mail'), fields: [{ k: 'to', label: L('받는 주소', 'To'), type: 'email' }], note: L('저장된 설정으로 한 통을 보냅니다.', 'Sends one mail with the saved settings.'), ok: L('보내기', 'Send') }); if (!v) return ''; await post('mail/test', v); return L('보냈습니다. 받은 편지함을 확인하세요.', 'Sent: look into the mailbox.'); } });
  },
  async directory(at) {
    const [d, groups] = await Promise.all([get('directory'), get('groups')]);
    const l = d.last; const last = l?.at ? (l.problem ? `<span class="bad">${esc(l.at.slice(0, 16))} · ${esc(problem(l.problem))}</span>` : L(`${l.at.slice(0, 16)}: ${l.found}명 중 새로 ${l.added}, 바뀜 ${l.changed}, 중지 ${l.stopped}`, `${l.at.slice(0, 16)}: ${l.found} found, ${l.added} new, ${l.changed} changed, ${l.stopped} stopped`)) : L('아직 없음', 'Not yet');
    at.innerHTML = `${title(L('디렉터리 (LDAP)', 'Directory (LDAP)'), L('회사의 Active Directory나 LDAP 서버에서 사람을 가져와 최신으로 유지합니다. 디렉터리는 읽기만 합니다. 여기서 준 카드, 얼굴, 그룹은 그대로 둡니다.', 'Brings people in from an Active Directory or another LDAP server and keeps them up to date. The directory is only read; faces and groups given here stay.'))}<dl class="facts"><dt>${L('마지막 가져오기', 'Last time')}</dt><dd>${last}</dd></dl>
      ${field(L('주소', 'Address'), input('url', d.url, 'placeholder="ldaps://dc.example.com"'))}<label class="tick"><input type="checkbox" data-k="starttls" ${d.starttls ? 'checked' : ''}><span>${L('ldap:// 주소에서 STARTTLS로 암호화', 'Encrypt an ldap:// address with STARTTLS')}</span></label>${field(L('로그인 이름', 'User'), input('user', d.user, 'placeholder="CN=reader,OU=Service,DC=example,DC=com"'))}${field(L('비밀번호', 'Password'), input('password', '', `type="password" autocomplete="new-password" placeholder="${d.hasPassword ? L('그대로 두기', 'Keep as it is') : ''}"`))}
      ${field(L('찾을 위치', 'Base'), input('base', d.base, 'placeholder="OU=People,DC=example,DC=com"'))}${field(L('필터', 'Filter'), input('filter', d.filter))}
      <h3>${L('속성 이름', 'Attributes')}</h3><p class="hint">${L('번호는 숫자 1~9자리여야 합니다. 카드는 비워 둘 수 있습니다.', 'The number has 1 to 9 digits. The card may be left empty.')}</p>${field(L('번호', 'Number'), input('pin', d.pin))}${field(L('이름', 'Name'), input('name', d.name))}${field(L('부서', 'Department'), input('department', d.department))}${field(L('카드 번호', 'Card number'), input('card', d.card))}
      <h3>${L('가져올 때', 'When they come in')}</h3>${field(L('새 사람의 그룹', 'Group of new people'), `<select data-k="group"><option value="0">${L('없음', 'None')}</option>${groups.map((g) => `<option value="${g.id}" ${g.id === d.group ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>`)}<label class="tick"><input type="checkbox" data-k="off" ${d.off ? 'checked' : ''}><span>${L('디렉터리에서 사라진 사람은 출입 중지', 'Stop people who are gone from the directory')}</span></label>${field(L('몇 시간마다 (0: 안 함)', 'Every … hours (0: never)'), input('hours', d.hours, 'type="number" min="0" max="720"'))}
      <div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}${button('test', 'search', L('찾아보기', 'Look first'))}${button('sync', 'sync', L('지금 가져오기', 'Bring them in now'))}</div>`;
    const keep = () => { const v = values(at); return put('directory', { ...v, group: Number(v.group) }); };
    acts(at, {
      save: async () => { await keep(); await SHOW.directory(at); return saved(); },
      test: async () => { await keep(); const r = await post('directory/test'); await dialog({ id: 'found', icon: 'directory', title: L(`${r.found}명을 찾았습니다`, `${r.found} people found`), width: 560, body: `${r.left ? `<p class="hint warn">${L(`번호나 이름이 맞지 않아 뺀 사람: ${r.left}명`, `Left out, without a usable number or name: ${r.left}`)}</p>` : ''}${r.first.length ? table([{ label: L('번호', 'Number'), cell: (p) => esc(p.pin) }, { label: L('이름', 'Name'), cell: (p) => esc(p.name) }, { label: L('부서', 'Department'), cell: (p) => esc(p.department || '–') }, { label: L('카드', 'Card'), cell: (p) => esc(p.card || '–') }], r.first, 'pin') : empty('people', '–')}` }); return ''; },
      sync: async () => { await keep(); const r = await post('directory/sync'); await SHOW.directory(at); return L(`새로 ${r.added}명, 바뀜 ${r.changed}명, 중지 ${r.stopped}명${r.cards.length ? ` · 이미 쓰는 카드라 뺀 사람 ${r.cards.length}명` : ''}`, `${r.added} new, ${r.changed} changed, ${r.stopped} stopped${r.cards.length ? ` · ${r.cards.length} cards already in use` : ''}`); },
    });
  },
  audit: (at) => logs.draw(at),
  logfiles: (at) => logs.filePage(at, { title, field, acts, saved, put }),
  async about(at) {
    const s = await get('state');
    at.innerHTML = `<div class="about"><img src="./assets/icon.svg" alt=""><h2>MyOfficeStation ${esc(s.version)}</h2><p>${L('출입 관리: 문, 사람, 단말기, 카메라를 한곳에서.', 'Access control: doors, people, terminals and cameras in one place.')}</p><p class="hint">${L('데모와 시험을 위한 프로그램입니다. 실제 시설에 쓰기 전에 단말기와 문의 동작, 비상 시 탈출을 꼭 확인하세요.', 'Made for demonstration and tests. Before using it at a real site, check the terminals, the doors and the way out in an emergency.')}</p></div>`;
  },
};
