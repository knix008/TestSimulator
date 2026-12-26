// Settings: this screen, accounts, how long things are kept, databases, Genetec, the AI service.
import { L, actionName, lang, problem, roleName } from './i18n.js';
import { icon } from './icons.js';
import { flagOf } from './flags.js';
import { DARK_THEMES, LIGHT_THEMES, themeName } from './themes.js';
import { $, button, confirm, esc, form, say } from './ui.js';
import { S, api, get, may, post, put } from './api.js';
import { demo } from './monitor.js';
import { badge, empty, head, saveFile, table } from './kit.js';

let host; let app;
const PAGES = () => [['look', 'palette', L('화면', 'Appearance')], ...(may('admin') ? [['accounts', 'people', L('로그인 계정', 'Accounts')], ['keep', 'clock', L('보관 기간', 'Retention')], ['security', 'certificate', L('보안 연결', 'Encryption')], ['database', 'database', L('데이터베이스', 'Database')], ['genetec', 'link', 'Genetec'], ['ai', 'ai', L('AI 연결', 'AI service')], ['audit', 'list', L('작업 이력', 'Audit log')]] : []), ['about', 'info', L('정보', 'About')]];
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
const ROLES = () => [['user', roleName('viewer')], ['admin', roleName('admin')]];
/** Two roles; a user may be trusted with people and doors as well. */
async function accountForm(o) {
  const mine = o?.name === S.me.name;
  const v = await form({ id: 'account', icon: 'person', title: o ? L('계정 바꾸기', 'Change account') : L('계정 추가', 'Add account'), width: 500, note: L('관리자는 모든 것을 합니다. 사용자는 현황, 기록, 카메라를 봅니다. 출입 관리를 허용하면 출입 인원과 권한을 다루고 문을 엽니다.', 'Administrators do everything. Users see doors, events and cameras; those who may manage access also handle people and permissions and open doors.') + (o ? L(' 비밀번호를 비워 두면 그대로입니다.', ' An empty password stays as it is.') : ''), fields: [{ k: 'name', label: L('이름', 'Name'), value: o?.name ?? '' }, { k: 'password', label: o ? L('새 비밀번호', 'New password') : L('비밀번호', 'Password'), type: 'password', place: L('8자 이상', 'At least 8 characters') }, ...(mine ? [] : [{ k: 'role', label: L('권한', 'Role'), type: 'select', value: o?.role === 'admin' ? 'admin' : 'user', options: ROLES() }, { k: 'more', label: L('출입 관리 허용', 'May manage access'), type: 'check', value: o?.role === 'operator' }])], ok: o ? L('저장', 'Save') : L('추가', 'Add') });
  return v && { name: v.name, password: v.password, role: mine || v.role === 'admin' ? 'admin' : v.more ? 'operator' : 'viewer' };
}

const SHOW = {
  look(at) {
    const themes = (all) => `<div class="swatches">${all.map((t) => `<button type="button" data-theme-id="${t.id}" class="${app.look.theme === t.id ? 'on' : ''}"><i style="background:linear-gradient(135deg,${t.colors.bg} 50%,${t.colors.accent} 50%)"></i><span>${esc(themeName(t.id, lang()))}</span></button>`).join('')}</div>`;
    at.innerHTML = `${title(L('화면', 'Appearance'))}${field(L('언어', 'Language'), `<span class="segment">${[['ko', '한국어'], ['en', 'English']].map(([k, t]) => `<button type="button" class="btn ${lang() === k ? 'on' : ''}" data-lang="${k}">${flagOf(k)}<span>${t}</span></button>`).join('')}</span>`)}${field(L('테마', 'Theme'), `<button type="button" class="btn ${app.look.theme === 'system' ? 'on' : ''}" data-theme-id="system">${icon('palette')}<span>${L('시스템 설정 따르기', 'Follow the system')}</span></button>`)}<h3>${L('밝은 테마', 'Light')}</h3>${themes(LIGHT_THEMES)}<h3>${L('어두운 테마', 'Dark')}</h3>${themes(DARK_THEMES)}`;
    at.onclick = (e) => {
      const l = e.target.closest('[data-lang]'); if (l && l.dataset.lang !== lang()) $('#title [data-act=language]').click();
      const t = e.target.closest('[data-theme-id]'); if (t) { app.setLook({ theme: t.dataset.themeId }); for (const b of at.querySelectorAll('[data-theme-id]')) b.classList.toggle('on', b === t); }
    };
  },
  async accounts(at) {
    const all = await get('operators');
    const tool = (act, glyph, label, id) => `<button type="button" class="btn bare" data-act="${act}" data-id="${id}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;
    at.innerHTML = `${title(L('로그인 계정', 'Accounts'), L('이 프로그램에 로그인하는 사람들입니다. 문을 드나드는 사람은 ‘사용자’ 화면에서 등록합니다. 관리자는 모든 것을 하고, 사용자는 현황과 기록을 봅니다.', 'Who signs in to this program. People who pass the doors are kept under People. Administrators do everything, users see doors and events.'))}${table([{ label: L('이름', 'Name'), cell: (o) => `<b>${esc(o.name)}</b> ${o.name === S.me.name ? badge('info', L('나', 'You')) : ''}` }, { label: L('권한', 'Role'), cell: (o) => `${badge(o.role === 'admin' ? 'granted' : 'info', roleName(o.role))}${o.role === 'operator' ? ` <small>${L('+ 출입 관리', '+ manages access')}</small>` : ''}` }, { label: '', cls: 'end', cell: (o) => `<span class="tools">${tool('change', 'pen', L('바꾸기', 'Change'), o.id)}${o.name === S.me.name ? '<i></i>' : tool('drop', 'trash', L('삭제', 'Delete'), o.id)}</span>` }], all)}<div class="pair foot">${button('add', 'plus', L('계정 추가', 'Add account'), { cls: 'primary' })}</div>`;
    const of = (b) => all.find((x) => String(x.id) === b.dataset.id);
    acts(at, {
      add: async () => { const v = await accountForm(); if (v) { await post('operators', v); await SHOW.accounts(at); } },
      change: async (b) => {
        const o = of(b);
        if (o.name === S.me.name) { if (await account()) $('#title [data-act=me] span').textContent = S.me.name; } else { const v = await accountForm(o); if (v) await put(`operators/${o.id}`, v); }
        await SHOW.accounts(at);
      },
      drop: async (b) => { const o = of(b); if (await confirm(L('계정 삭제', 'Delete account'), L(`‘${o.name}’ 계정을 지울까요?`, `Delete the account ${o.name}?`), L('삭제', 'Delete'))) { await api('DELETE', `operators/${o.id}`); await SHOW.accounts(at); } },
    });
  },
  async keep(at) {
    const s = await get('settings');
    at.innerHTML = `${title(L('보관 기간', 'Retention'), L('지난 것은 자동으로 지웁니다. 0은 지우지 않음입니다. 사진은 문에서 찍힌 사진과, 이용 기간이 끝난 사람의 얼굴 사진입니다. 개인정보이니 필요한 만큼만 두세요.', 'What is older is deleted by itself; 0 keeps it for ever. Pictures are those taken at doors, and the face photos of people whose time has ended. They are personal data: keep them no longer than needed.'))}${field(L('기록 (일)', 'Events (days)'), input('eventDays', s.eventDays, 'type="number" min="0" max="36500"'))}${field(L('사진 (일)', 'Pictures (days)'), input('photoDays', s.photoDays, 'type="number" min="0" max="36500"'))}${field(L('지난 방문 (일)', 'Past visits (days)'), input('visitorDays', s.visitorDays, 'type="number" min="0" max="36500"'))}${field(L('녹화 (일)', 'Recordings (days)'), input('recordDays', s.recordDays, 'type="number" min="0" max="36500"'))}${field(L('녹화 용량 (GB)', 'Recordings at most (GB)'), input('recordGb', s.recordGb, 'type="number" min="0" max="36500"'))}<p class="hint">${L('녹화 용량을 넘으면 오래된 것부터 지웁니다.', 'Above this size the oldest recordings go first.')}</p><div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}</div><h3>${L('예제 데이터', 'Examples')}</h3><p class="hint">${L('사용자가 한 명도 없을 때만 넣을 수 있습니다.', 'Only while there are no people yet.')}</p>${button('demo', 'plus', L('예제 데이터 넣기', 'Add examples'))}`;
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
  async audit(at) {
    const all = await get('audit');
    at.innerHTML = `${title(L('작업 이력', 'Audit log'), L('누가 언제 무엇을 바꿨는지. 최근 300건입니다.', 'Who changed what, and when: the latest 300.'))}${all.length ? table([{ label: L('시각', 'Time'), cls: 'time', cell: (r) => esc(r.at) }, { label: L('누가', 'Who'), cell: (r) => esc(r.operator || '–') }, { label: L('무엇을', 'What'), cell: (r) => esc(actionName(r.action)) }, { label: L('대상', 'On'), cell: (r) => esc(r.detail) }], all) : empty('list', '–')}`;
  },
  async about(at) {
    const s = await get('state');
    at.innerHTML = `<div class="about"><img src="./assets/icon.svg" alt=""><h2>MyOfficeStation ${esc(s.version)}</h2><p>${L('출입 관리: 문, 사람, 단말기, 카메라를 한곳에서.', 'Access control: doors, people, terminals and cameras in one place.')}</p><p class="hint">${L('데모와 시험을 위한 프로그램입니다. 실제 시설에 쓰기 전에 단말기와 문의 동작, 비상 시 탈출을 꼭 확인하세요.', 'Made for demonstration and tests. Before using it at a real site, check the terminals, the doors and the way out in an emergency.')}</p></div>`;
  },
};
