// Mail accounts: adding one (address and password; the servers are looked up), and the settings of
// each — servers, name, signature, what is kept — with a test of both connections.
import { api, errorText } from '../core.js';
import { attempt, ctx, accountName, loadState } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, readForm, iconButton, textButton, note, emptyHtml } from '../ui/formkit.js';
import { colorOf, validEmail, parsePeople, personFull, PALETTE } from '../format.js';
import { openExternal } from '../platform/native.js';
import { openDialogKind } from './open.js';
import { failures, remedyFor, showRemedy } from './remedy.js';
import { serviceOf, servicePicture } from '../serviceicons.js';
import { stateOf } from '../sidepanels.js';
import { serverText } from '../ui/startpage.js';

/** Asks, and takes an account out of the program. True when it is gone. */
async function removeAccount(a) {
  if (await confirmDialog({ title: L('계정 삭제', 'Remove the account'), message: L(`"${accountName(a)}" 계정을 이 프로그램에서 뺄까요?`, `Remove “${accountName(a)}” from this program?`), detail: a.kind === 'pop3' ? L('이 컴퓨터에 받은 메일도 지워집니다. 되돌릴 수 없습니다.', 'Its mail on this computer is deleted too. This cannot be undone.') : L('서버의 메일은 그대로 남습니다.', 'Mail on the server stays as it is.'), yes: L('삭제', 'Remove'), danger: true, icon: 'trash' }) !== 'yes') return false;
  await api('deleteAccount', { id: a.id });
  return true;
}

const security = () => [['tls', 'SSL/TLS'], ['starttls', 'STARTTLS'], ['none', L('암호화 없음', 'None')]];
const PORTS = { imap: { tls: 993, starttls: 143, none: 143 }, pop3: { tls: 995, starttls: 110, none: 110 }, smtp: { tls: 465, starttls: 587, none: 25 } };
const CLIENT = 'mymailbox.oauth.';
const clientOf = (provider) => { try { return JSON.parse(localStorage.getItem(CLIENT + provider) ?? '{}'); } catch { return {}; } };

/** What has to be done at the service before its mail can be read here. */
const HELP = {
  gmail: () => [L('Google 계정에서 2단계 인증을 켠 뒤 "앱 비밀번호"를 만들어 암호 칸에 넣으세요.', 'Turn on 2-step verification in your Google account, create an “app password”, and enter that as the password.'), 'https://myaccount.google.com/apppasswords'],
  microsoft: () => [L('이 서비스는 암호 대신 로그인(OAuth)만 받습니다. Microsoft Entra에서 만든 앱의 클라이언트 ID가 필요합니다.', 'This service accepts only its own sign-in (OAuth), not a password. You need the client ID of an app registered in Microsoft Entra.'), 'https://entra.microsoft.com/'],
  naver: () => [L('네이버 메일 환경 설정 → POP3/IMAP 설정에서 IMAP 사용을 켜고, 2단계 인증을 쓰면 애플리케이션 비밀번호를 만드세요.', 'In Naver Mail settings turn on IMAP; with 2-step verification, create an application password.'), 'https://mail.naver.com/'],
  daum: () => [L('Daum 메일 설정 → IMAP/POP3에서 IMAP 사용을 켜고, 카카오계정의 앱 비밀번호를 만들어 넣으세요.', 'In Daum Mail settings turn on IMAP, then create an app password in your Kakao account.'), 'https://mail.daum.net/'],
  nate: () => [L('네이트 메일 환경 설정에서 IMAP/SMTP 사용을 켜세요.', 'Turn on IMAP/SMTP in Nate Mail settings.'), 'https://mail.nate.com/'],
  icloud: () => [L('Apple 계정에서 "앱 암호"를 만들어 암호 칸에 넣으세요.', 'Create an “app-specific password” in your Apple account and enter it here.'), 'https://account.apple.com/'],
  app: () => [L('2단계 인증을 쓰면 서비스의 보안 설정에서 앱 암호를 만들어 넣으세요.', 'With 2-step verification, create an app password in the service’s security settings.'), ''],
  enable: () => [L('웹 메일의 설정에서 IMAP 사용을 먼저 켜세요.', 'First turn on IMAP in the settings of the web mail.'), ''],
};
const helpOf = (preset) => (HELP[preset.id] ?? (preset.note?.includes('enable') ? HELP.enable : preset.note?.includes('app') ? HELP.app : null))?.() ?? null;
const providerOf = (preset) => /oauth:(\w+)/.exec(preset?.note ?? '')?.[1] ?? '';
const onlySignIn = (preset) => preset?.note?.startsWith('oauth:');

const serverFields = (a, prefix, kind) => {
  const s = a[prefix] ?? {};
  return [
    { id: `${prefix}.host`, label: L('서버', 'Server'), icon: 'server', value: s.host, placeholder: `${kind === 'smtp' ? 'smtp' : kind === 'pop3' ? 'pop' : 'imap'}.example.com` },
    { id: `${prefix}.security`, label: L('보안', 'Security'), icon: 'lock', type: 'select', value: s.security ?? 'tls', options: security() },
    { id: `${prefix}.port`, label: L('포트', 'Port'), icon: 'hyperlink', type: 'number', value: s.port || PORTS[kind].tls, min: 1, max: 65535 },
    { id: `${prefix}.anyCertificate`, label: L('인증서 검사 안 함', 'Accept any certificate'), icon: 'shieldBad', type: 'switch', value: s.anyCertificate, tip: L('직접 운영하는 서버에만 켜세요. 가짜 서버를 알아보지 못합니다.', 'Only for a server you run yourself: a false server would not be noticed.') },
  ];
};
/** Values with a dot in their name go into the part of the account they name. */
function takeServers(v, account) {
  const out = { ...account, incoming: { ...account.incoming }, outgoing: { ...account.outgoing } };
  for (const [key, value] of Object.entries(v)) { const [part, name] = key.split('.'); if (name) out[part][name] = value; }
  return out;
}
/** Another kind of security means another port. */
function followPorts(box, kindOf) {
  box.addEventListener('change', (event) => {
    const m = /^(incoming|outgoing)\.security$/.exec(event.target.dataset?.f ?? '');
    if (!m) return;
    const port = box.querySelector(`[data-f="${m[1]}.port"]`);
    if (port) port.value = PORTS[m[1] === 'outgoing' ? 'smtp' : kindOf()][event.target.value];
  });
}
const testLine = (name, r, a, part) => `<p class="test-line ${r.ok ? 'good' : 'bad'}">${icon(r.ok ? 'check' : 'error')}<span><b>${e(name)}</b> ${r.ok ? L('연결됐습니다', 'Connected') : e((a && remedyFor(r.error, a, part)?.title) || errorText(r.error).split('\n')[0])}</span></p>`;
/** What came of a test; a failure also opens the window that says what to do about it. */
function tested(r, account, say) {
  const bad = failures(r);
  const known = bad.some((x) => remedyFor(x.error, account, x.part));
  say(testHtml(r, account) + (known ? `<button type="button" class="small-button remedy-button" data-remedy>${icon('question')}<span>${L('해결 방법…', 'What to do…')}</span></button>` : ''), known ? () => showRemedy(account, bad) : null);
  if (known) showRemedy(account, bad);
}
const testHtml = (r, a) => testLine(L('받는 메일', 'Incoming'), r.incoming, a, 'incoming') + testLine(L('보내는 메일', 'Outgoing'), r.outgoing, a, 'outgoing');

/** The sign-in at the provider's own page; → the id of the finished sign-in, or null. */
async function signIn(provider, email, status) {
  const saved = clientOf(provider);
  let v = saved;
  const answer = await openDialog({
    id: 'client', icon: 'key', title: provider === 'google' ? L('Google 로그인', 'Google sign-in') : L('Microsoft 로그인', 'Microsoft sign-in'), width: 560,
    body: `${note(L('각 서비스에 등록한 앱의 클라이언트 ID가 필요합니다. 종류는 "데스크톱 앱"(공용 클라이언트)으로, 리디렉션 주소는 http://127.0.0.1 로 등록하세요. 한 번 넣으면 이 컴퓨터에 기억합니다.', 'A client ID registered at the service is needed: register a “desktop app” (public client) with the redirect address http://127.0.0.1. It is remembered on this computer.'))}<div class="form-rows">${formHtml([{ id: 'clientId', label: L('클라이언트 ID', 'Client ID'), icon: 'key', value: saved.clientId }, { id: 'clientSecret', label: L('클라이언트 비밀번호', 'Client secret'), icon: 'lock', type: 'password', value: '', placeholder: L('있는 경우에만', 'Only if there is one') }])}</div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('로그인 창 열기', 'Open the sign-in page'), icon: 'globe', primary: true }],
    onButton: (b, box) => { v = readForm(box); return Boolean(v.clientId.trim()); },
  });
  if (answer !== 'ok') return null;
  localStorage.setItem(CLIENT + provider, JSON.stringify({ clientId: v.clientId.trim() }));
  const { id, url } = await api('signInBegin', { client: { provider, clientId: v.clientId.trim(), clientSecret: v.clientSecret.trim() }, email });
  await openExternal(url);
  status(L('브라우저에서 로그인을 마치면 이어집니다…', 'Finish signing in in your browser…'));
  for (let i = 0; i < 600; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const s = await api('signInState', { id });
    if (s.state === 'done') { status(L('로그인됐습니다', 'Signed in')); return id; }
    if (s.state !== 'waiting') { status(errorText(s.error ?? 'oauth|')); return null; }
  }
  return null;
}

/** Adding an account in two steps: who you are, then the servers (filled in when they are known). → its id */
export async function addAccountDialog(p, size) {
  const presets = await api('presets').catch(() => []);
  let step = 1;
  let preset = null;
  let account = { id: 0, kind: 'imap', name: '', email: p.email ?? '', displayName: '', user: '', incoming: {}, outgoing: {}, smtpUser: '', smtpAuth: true, auth: 'password', enabled: true, syncDays: 90, syncMinutes: 5, saveSent: true, leaveOnServer: true, aliases: [] };
  let password = '';
  let signedIn = '';
  let id = null;
  const answer = await openDialog({
    id: 'addaccount', icon: 'accountAdd', ...size, className: 'add-account',
    body: '<div class="add-body"></div><div class="add-result" aria-live="polite"></div>',
    buttons: [{ id: 'back', label: L('뒤로', 'Back'), icon: 'chevronLeft' }, { id: 'manual', label: L('서버 직접 설정', 'Set up servers'), icon: 'server' }, { id: 'next', label: L('계속', 'Continue'), icon: 'check', primary: true }],
    onMount: (box) => {
      const body = box.querySelector('.add-body');
      box.say = (html, help) => { const el = box.querySelector('.add-result'); el.innerHTML = html; el.querySelector('[data-remedy]')?.addEventListener('click', help); };
      box.draw = () => {
        box.querySelector('[data-dialog-button="back"]').hidden = step === 1;
        box.querySelector('[data-dialog-button="manual"]').hidden = step === 2;
        box.querySelector('[data-dialog-button="next"] span').textContent = step === 1 ? L('계속', 'Continue') : L('연결하고 추가', 'Connect and add');
        if (step === 1) {
          const help = preset && helpOf(preset);
          body.innerHTML = `<div class="service-tiles">${presets.slice(0, 12).map((x) => `<button type="button" class="service-tile ${preset?.id === x.id ? 'on' : ''}" data-preset="${x.id}" title="${e(x.domains.join(', '))}">${servicePicture(x.id, colorOf(x.id))}<span>${e(x.name)}</span></button>`).join('')}</div>
            <div class="form-rows">${formHtml([{ id: 'displayName', label: L('이름', 'Your name'), icon: 'user', value: account.displayName, placeholder: L('받는 사람에게 보일 이름', 'Shown to the people you write to'), autofocus: true }, { id: 'email', label: L('이메일 주소', 'E-mail address'), icon: 'mail', type: 'text', value: account.email, placeholder: preset ? `name@${preset.domains[0]}` : 'name@example.com' }, { id: 'password', label: L('암호', 'Password'), icon: 'lock', type: 'password', value: password }])}</div>
            <div class="service-help">${help ? `${note(help[0])}<p>${help[1] ? textButton('open-help', 'globe', L('서비스 설정 열기', 'Open the service’s settings')) : ''}${providerOf(preset) ? textButton('sign-in', 'key', signedIn ? L('로그인됨', 'Signed in') : L('암호 대신 로그인하기…', 'Sign in instead of a password…'), { cls: signedIn ? 'on' : '' }) : ''}</p>` : note(L('알려진 서비스가 아니어도 됩니다. 서버를 자동으로 찾고, 못 찾으면 직접 적을 수 있습니다.', 'Any service will do: its servers are looked up, and can be typed in when they are not found.'))}</div>`;
        } else {
          body.innerHTML = `<div class="form-rows two">${formHtml([{ id: 'kind', label: L('방식', 'Kind'), icon: 'inbox', type: 'select', value: account.kind, options: [['imap', L('IMAP — 서버의 폴더와 맞춤 (권장)', 'IMAP — in step with the server (recommended)')], ['pop3', L('POP3 — 메일을 내려받기만', 'POP3 — only downloads mail')]] }, { id: 'user', label: L('사용자 이름', 'User name'), icon: 'user', value: account.user, placeholder: account.email }])}</div>
            <div class="server-columns"><section><h4 class="form-title">${icon('download')}<span>${L('받는 메일 서버', 'Incoming server')}</span></h4><div class="form-rows">${formHtml(serverFields(account, 'incoming', account.kind))}</div></section><section><h4 class="form-title">${icon('upload')}<span>${L('보내는 메일 서버 (SMTP)', 'Outgoing server (SMTP)')}</span></h4><div class="form-rows">${formHtml(serverFields(account, 'outgoing', 'smtp'))}</div></section></div>`;
        }
      };
      box.take = () => {
        const v = readForm(body);
        if (step === 1) { account.displayName = v.displayName.trim(); account.email = v.email.trim(); password = v.password; } else { account = takeServers(v, account); account.kind = v.kind; account.user = v.user.trim(); }
      };
      followPorts(body, () => account.kind);
      body.addEventListener('change', attempt(async (event) => {
        if (event.target.dataset.f === 'kind') { box.take(); if (preset) account.incoming = { ...(account.kind === 'pop3' ? preset.pop3 : preset.imap) }; box.draw(); }
        if (event.target.dataset.f === 'email') { box.take(); const domain = account.email.split('@')[1]?.toLowerCase(); const found = presets.find((x) => x.domains.includes(domain)); if (found && found.id !== preset?.id) { preset = found; box.draw(); body.querySelector('[data-f="password"]').focus(); } }
      }));
      body.addEventListener('click', attempt(async (event) => {
        const tile = event.target.closest('[data-preset]');
        if (tile) { box.take(); preset = presets.find((x) => x.id === tile.dataset.preset); if (!account.email) body.dataset.fresh = '1'; box.draw(); body.querySelector(account.displayName ? '[data-f="email"]' : '[data-f="displayName"]').focus(); return; }
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'open-help') await openExternal(helpOf(preset)[1]);
        if (act === 'sign-in') { box.take(); if (!validEmail(account.email)) { body.querySelector('[data-f="email"]').focus(); return; } signedIn = await signIn(providerOf(preset), account.email, (text) => box.say(`<p class="test-line">${icon('key')}<span>${e(text)}</span></p>`)) ?? ''; account.auth = signedIn ? 'oauth' : 'password'; box.draw(); }
      }));
      box.draw();
    },
    onButton: async (b, box) => {
      if (box.busy) return false;
      const bad = (field, text) => { box.say(`<p class="test-line bad">${icon('error')}<span>${e(text)}</span></p>`); box.querySelector(`[data-f="${field}"]`)?.focus(); return false; };
      box.take();
      box.say('');
      if (b === 'back') { step = 1; box.draw(); return false; }
      if (step === 1) {
        if (!validEmail(account.email)) return bad('email', L('이메일 주소를 확인하세요.', 'Check the e-mail address.'));
        if (!signedIn && onlySignIn(preset) && b === 'next') return bad('email', L('이 서비스는 "암호 대신 로그인하기"로 로그인해야 합니다.', 'This service needs “Sign in instead of a password”.'));
        if (!signedIn && !password && b === 'next') return bad('password', L('암호를 넣으세요.', 'Enter the password.'));
      }
      box.busy = true;
      box.querySelectorAll('.popup-foot button').forEach((x) => { x.disabled = true; });
      const wait = (text) => box.say(`<p class="test-line">${icon('sync', 'icon spin')}<span>${e(text)}</span></p>`);
      try {
        if (step === 1) {
          wait(L('서버를 찾는 중…', 'Looking for the servers…'));
          const found = await api('lookup', { email: account.email, online: true });
          if (found.id || !preset) preset = found.id ? presets.find((x) => x.id === found.id) ?? found : found;
          const s = found.id ? found : preset?.id ? preset : found;
          account.kind = s.imap.host ? 'imap' : 'pop3';
          account.incoming = { ...(account.kind === 'imap' ? s.imap : s.pop3) };
          account.outgoing = { ...s.smtp };
          account.saveSent = s.saveSent;
          account.name = account.email;
          if (b === 'manual' || s.source === 'guess') { step = 2; box.draw(); box.say(s.source === 'guess' && b === 'next' ? `<p class="test-line">${icon('info')}<span>${L('서버를 찾지 못해 짐작한 주소를 넣었습니다. 메일 서비스의 안내와 맞는지 확인하세요.', 'The servers were not found; these are guesses. Compare them with your service’s instructions.')}</span></p>` : ''); return false; }
        }
        wait(L('연결해 보는 중…', 'Connecting…'));
        const secrets = { password, signIn: signedIn };
        const r = await api('testAccount', { account, secrets });
        if (!r.incoming.ok || !r.outgoing.ok) { tested(r, account, box.say); return false; }
        account.color = PALETTE[ctx.state.accounts.length % PALETTE.length];
        id = await api('saveAccount', { account, secrets });
        return true;
      } catch (error) { box.say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error))}</span></p>`); return false; } finally {
        box.busy = false;
        box.querySelectorAll('.popup-foot button').forEach((x) => { x.disabled = false; });
      }
    },
  });
  return answer === 'next' ? id : null;
}

/** The Settings window's servers tab: the list of the accounts that are set up (test, change, remove), and
    one account's incoming and outgoing server side by side. Saving goes back to the list. */
const serverDrafts = new Map(); // what was typed and not saved yet, by account
export const forgetServers = () => serverDrafts.clear();
export function serversPane(host, wanted = 0) {
  const accounts = () => ctx.state.accounts.filter((a) => a.kind !== 'local');
  let current = accounts().find((a) => a.id === Number(wanted)) ?? null; // none: the list is shown
  let marked = 0; // the row just saved or added
  const nothing = () => { host.innerHTML = emptyHtml('server', L('메일 계정이 없습니다', 'There is no mail account'), L('계정을 추가하면 받는 서버와 보내는 서버를 여기서 정합니다', 'Add an account to set its incoming and outgoing servers here'), `<button type="button" class="small-button primary-ish" data-servers="add">${icon('accountAdd')}<span>${L('계정 추가…', 'Add an account…')}</span></button>`); };
  const button = (what, glyph, name, id, cls = '') => `<button type="button" class="icon-button ${cls}" data-servers="${what}" data-id="${id}" title="${e(name)}" aria-label="${e(name)}">${icon(glyph)}</button>`;
  const rowsHtml = () => accounts().map((a) => {
    const unsaved = serverDrafts.get(a.id)?.touched;
    const [glyph, cls, words] = unsaved ? ['edit', 'danger-text', L('저장하지 않은 변경', 'Changes not saved')] : a.enabled === false ? ['pause', '', L('꺼짐', 'Off')] : stateOf(a);
    return `<div class="server-row ${a.id === marked ? 'marked' : ''}" data-server-row="${a.id}" role="listitem">
      <button type="button" class="server-account" data-servers="edit" data-id="${a.id}" title="${e(L(`${a.email} — 서버 설정 바꾸기`, `${a.email} — change the servers`))}">${servicePicture(serviceOf(a), a.color || colorOf(a.email))}<span class="two-lines"><b>${e(accountName(a))}</b><small>${e(a.email)}</small></span></button>
      <span class="server-pair">${serverText(a.kind === 'pop3' ? 'POP3' : 'IMAP', a.incoming)}${serverText('SMTP', a.outgoing)}</span>
      <span class="server-state ${cls}" title="${e(words)}">${icon(glyph, glyph === 'sync' ? 'icon spin' : 'icon')}<span>${e(words)}</span></span>
      <span class="server-acts">${button('edit', 'gear', L('서버 설정 바꾸기', 'Change the servers'), a.id)}${button('check', 'hyperlink', L('연결 시험', 'Test connection'), a.id)}${button('remove', 'trash', L('삭제…', 'Remove…'), a.id, 'danger')}</span></div>`;
  }).join('');
  let shownRows = '';
  const drawList = (message = '') => {
    current = null;
    if (!accounts().length) { nothing(); return; }
    shownRows = rowsHtml();
    host.innerHTML = `<div class="servers-pane servers-all"><h4 class="form-title">${icon('server')}<span>${L(`설정한 메일 서버 ${accounts().length}개`, `Mail servers set up: ${accounts().length}`)}</span></h4><div class="server-list" role="list">${shownRows}</div>
      <div class="servers-foot"><button type="button" class="small-button primary-ish" data-servers="add">${icon('accountAdd')}<span>${L('계정 추가…', 'Add an account…')}</span></button><button type="button" class="small-button" data-servers="accounts">${icon('account')}<span>${L('계정 관리…', 'Manage accounts…')}</span></button><div class="add-result" aria-live="polite">${message}</div></div></div>`;
  };
  // The states in the list follow what the engine does, as long as the list is seen.
  let away = 0;
  const watch = setInterval(async () => {
    if (!host.isConnected) { away += 1; if (away > 1) clearInterval(watch); return; }
    if (current || !host.querySelector('.servers-all')) return;
    try { await loadState(); } catch { return; }
    const list = host.querySelector('.servers-all .server-list');
    if (current || !list) return;
    if (!accounts().length) { nothing(); return; }
    const now = rowsHtml();
    if (now !== shownRows) { shownRows = now; list.innerHTML = now; }
  }, 2000);
  const good = (text) => `<p class="test-line good">${icon('check')}<span>${e(text)}</span></p>`;
  const say = (html, help) => { const el = host.querySelector('.add-result'); if (el) { el.innerHTML = html; el.querySelector('[data-remedy]')?.addEventListener('click', help); } };
  const draftOf = () => { if (!serverDrafts.has(current.id)) { const account = structuredClone(current); delete account.status; serverDrafts.set(current.id, { account, secrets: {} }); } return serverDrafts.get(current.id); };
  // Each column has pictures of its own, so that the two servers are not mixed up.
  const pictures = { 'outgoing.host': 'globe', 'outgoing.security': 'shield', 'outgoing.port': 'tag', 'outgoing.anyCertificate': 'warning' };
  const servers = (a, part, kind) => serverFields(a, part, kind).map((f) => ({ ...f, icon: pictures[f.id] ?? f.icon }));
  const draw = () => {
    const { account: a, secrets } = draftOf();
    const oauth = a.auth === 'oauth';
    const hidden = L('바꿀 때만 넣으세요', 'Only to change it');
    host.innerHTML = `<div class="servers-pane"><div class="form-rows">${formHtml([{ id: 'account', label: L('계정', 'Account'), icon: 'mail', type: 'select', value: current.id, options: accounts().map((x) => [x.id, accountName(x) === x.email ? x.email : `${accountName(x)} — ${x.email}`]) }, { id: 'syncMinutes', label: L('확인 간격', 'Check every'), icon: 'clock', type: 'select', value: a.syncMinutes, options: [1, 3, 5, 10, 15, 30, 60, 0].map((m) => [m, m ? L(`${m}분마다`, `${m} min`) : L('직접 할 때만', 'Only when I ask')]) }])}</div>
      <div class="server-columns"><section><h4 class="form-title">${icon('download')}<span>${a.kind === 'pop3' ? L('받는 메일 서버 (POP3)', 'Incoming server (POP3)') : L('받는 메일 서버 (IMAP)', 'Incoming server (IMAP)')}</span></h4><div class="form-rows">${formHtml([...servers(a, 'incoming', a.kind), { id: 'user', label: L('사용자 이름', 'User name'), icon: 'user', value: a.user, placeholder: a.email }, oauth ? null : { id: 'password', label: L('암호', 'Password'), icon: 'key', type: 'password', value: secrets.password ?? '', placeholder: hidden }])}</div></section>
      <section><h4 class="form-title">${icon('upload')}<span>${L('보내는 메일 서버 (SMTP)', 'Outgoing server (SMTP)')}</span></h4><div class="form-rows">${formHtml([...servers(a, 'outgoing', 'smtp'), { id: 'smtpAuth', label: L('보낼 때 로그인', 'Sign in to send'), icon: 'check', type: 'switch', value: a.smtpAuth !== false }, { id: 'smtpUser', label: L('사용자 이름', 'User name'), icon: 'account', value: a.smtpUser, placeholder: L('받는 서버와 다를 때만', 'Only when different') }, oauth ? null : { id: 'smtpPassword', label: L('암호', 'Password'), icon: 'edit', type: 'password', value: secrets.smtpPassword ?? '', placeholder: L('받는 서버와 다를 때만', 'Only when different') }])}</div></section></div>
      <div class="servers-foot"><button type="button" class="small-button" data-servers="list">${icon('chevronLeft')}<span>${L('목록으로', 'Back to the list')}</span></button><button type="button" class="small-button" data-servers="test">${icon('hyperlink')}<span>${L('연결 시험', 'Test connection')}</span></button><button type="button" class="small-button primary-ish" data-servers="save">${icon('save')}<span>${L('서버 설정 저장', 'Save the servers')}</span></button><div class="add-result" aria-live="polite">${current.status?.error ? `<p class="test-line bad">${icon('error')}<span>${e(errorText(current.status.error))}</span></p>` : ''}</div></div></div>`;
  };
  const take = () => {
    if (!current || !host.querySelector('.servers-pane')) return;
    const d = draftOf();
    const { account: _, password, smtpPassword, syncMinutes, ...v } = readForm(host);
    if (password !== undefined) d.secrets.password = password;
    if (smtpPassword !== undefined) d.secrets.smtpPassword = smtpPassword;
    d.account = takeServers(v, d.account);
    Object.assign(d.account, { user: v.user, smtpUser: v.smtpUser, smtpAuth: v.smtpAuth, syncMinutes: Number(syncMinutes) });
  };
  followPorts(host, () => current?.kind ?? 'imap');
  host.addEventListener('change', (event) => {
    if (event.target.dataset.f === 'account') { const next = accounts().find((a) => a.id === Number(event.target.value)); event.target.value = current.id; take(); current = next; draw(); } else { take(); if (current) draftOf().touched = true; }
  });
  host.addEventListener('input', () => { take(); if (current) draftOf().touched = true; });
  host.addEventListener('click', attempt(async (event) => {
    const { servers: what, id } = event.target.closest('[data-servers]')?.dataset ?? {};
    const one = accounts().find((a) => a.id === Number(id));
    if (what === 'add') { const added = await openDialogKind('addaccount'); if (added) { await loadState(); marked = added; drawList(good(L('계정을 추가했습니다', 'The account was added'))); } return; }
    if (what === 'accounts') { await openDialogKind('accounts', {}); await loadState(); drawList(); return; }
    if (what === 'list') { take(); marked = current.id; drawList(); return; }
    if (what === 'edit' && one) { current = one; draw(); return; }
    if (what === 'remove' && one) {
      if (!await removeAccount(one)) return;
      serverDrafts.delete(one.id);
      await loadState();
      drawList(good(L(`"${accountName(one)}" 계정을 삭제했습니다`, `“${accountName(one)}” was removed`)));
      return;
    }
    if (what === 'check' && one) {
      const account = structuredClone(one); delete account.status;
      const b = event.target.closest('button');
      b.disabled = true;
      say(`<p class="test-line">${icon('sync', 'icon spin')}<span>${e(accountName(one))} — ${L('연결해 보는 중…', 'Connecting…')}</span></p>`);
      try { tested(await api('testAccount', { account, secrets: {} }), account, say); } catch (error) { say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error))}</span></p>`); } finally { b.disabled = false; }
      return;
    }
    if (!['test', 'save'].includes(what)) return;
    take();
    const { account, secrets } = draftOf();
    const buttons = host.querySelectorAll('[data-servers]');
    buttons.forEach((b) => { b.disabled = true; });
    say(`<p class="test-line">${icon('sync', 'icon spin')}<span>${L('잠시만요…', 'One moment…')}</span></p>`);
    try {
      if (what === 'test') tested(await api('testAccount', { account, secrets }), account, say);
      else { await api('saveAccount', { account, secrets }); await loadState(); serverDrafts.delete(current.id); marked = current.id; const saved = accounts().find((a) => a.id === marked); drawList(good(L(`"${accountName(saved ?? account)}" 서버 설정을 저장했습니다`, `The servers of “${accountName(saved ?? account)}” were saved`))); }
    } catch (error) { say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error))}</span></p>`); } finally { buttons.forEach((b) => { b.disabled = false; }); }
  }));
  if (current) draw(); else drawList();
}

const TABS = () => [['basic', 'account', L('기본', 'General')], ['servers', 'server', L('서버', 'Servers')], ['sync', 'sync', L('받기', 'Receiving')], ['write', 'signature', L('서명·주소', 'Signature')]];
export async function accountsDialog(p, size) {
  let current = null;
  let tab = p.tab ?? 'basic';
  let signatures = [];
  let draft = null;
  let secrets = {};
  await openDialog({
    id: 'accounts', icon: 'account', ...size, className: 'manager-dialog accounts-dialog',
    body: `<div class="manager"><aside class="manager-side"><div class="manager-tools">${iconButton('add', 'accountAdd', L('계정 추가', 'Add an account'))}${iconButton('remove', 'trash', L('계정 삭제', 'Remove the account'))}${iconButton('up', 'chevronUp', L('위로', 'Move up'))}${iconButton('down', 'chevronDown', L('아래로', 'Move down'))}</div><div class="manager-list" role="listbox"></div></aside><section class="manager-form"></section></div>`,
    buttons: [{ id: 'test', label: L('연결 시험', 'Test connection'), icon: 'hyperlink' }, { id: 'save', label: L('저장', 'Save'), icon: 'save' }, { id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const side = box.querySelector('.manager-list');
      const form = box.querySelector('.manager-form');
      const list = () => ctx.state.accounts.filter((a) => a.kind !== 'local');
      const drawList = () => {
        side.innerHTML = list().map((a) => `<div class="manager-row tall ${a.id === current?.id ? 'on' : ''}" data-id="${a.id}">${servicePicture(serviceOf(a), a.color || colorOf(a.email))}<span class="grow two-lines"><b>${e(accountName(a))}</b><small class="${a.status?.error ? 'danger-text' : 'muted'}">${e(a.status?.error ? L('문제 있음', 'Problem') : a.enabled === false ? L('꺼짐', 'Off') : a.kind.toUpperCase())}</small></span></div>`).join('') || `<p class="muted manager-none">${L('계정이 없습니다', 'No accounts')}</p>`;
        box.querySelector('[data-act="remove"]').disabled = !current;
        for (const b of ['test', 'save']) box.querySelector(`[data-dialog-button="${b}"]`).disabled = !current;
      };
      const fields = {
        basic: () => [{ id: 'name', label: L('계정 이름', 'Account name'), icon: 'tag', value: draft.name }, { id: 'displayName', label: L('보내는 사람 이름', 'Your name'), icon: 'user', value: draft.displayName }, { id: 'email', label: L('이메일 주소', 'E-mail address'), icon: 'mail', value: draft.email }, { id: 'replyTo', label: L('답장 받을 주소', 'Reply-to address'), icon: 'reply', value: draft.replyTo, placeholder: draft.email },
          draft.auth === 'oauth' ? { id: 'sign', label: L('로그인', 'Sign-in'), icon: 'key', type: 'html', html: textButton('sign-in', 'key', L('다시 로그인…', 'Sign in again…')) } : { id: 'password', label: L('암호', 'Password'), icon: 'lock', type: 'password', value: secrets.password ?? '', placeholder: L('바꿀 때만 넣으세요', 'Only to change it') },
          { id: 'color', label: L('색', 'Colour'), icon: 'palette', type: 'colors', value: draft.color, wide: true }, { id: 'enabled', label: L('이 계정 사용', 'Use this account'), icon: 'online', type: 'switch', value: draft.enabled !== false }],
        servers: () => [{ id: 'user', label: L('사용자 이름', 'User name'), icon: 'user', value: draft.user, placeholder: draft.email }, { type: 'title', icon: 'download', label: draft.kind === 'pop3' ? L('받는 메일 서버 (POP3)', 'Incoming server (POP3)') : L('받는 메일 서버 (IMAP)', 'Incoming server (IMAP)') }, ...serverFields(draft, 'incoming', draft.kind), { type: 'title', icon: 'upload', label: L('보내는 메일 서버 (SMTP)', 'Outgoing server (SMTP)') }, ...serverFields(draft, 'outgoing', 'smtp'),
          { id: 'smtpAuth', label: L('보낼 때 로그인', 'Sign in to send'), icon: 'key', type: 'switch', value: draft.smtpAuth !== false }, { id: 'smtpUser', label: L('보내는 서버 사용자 이름', 'Outgoing user name'), icon: 'user', value: draft.smtpUser, placeholder: L('다를 때만', 'Only when different') }, { id: 'smtpPassword', label: L('보내는 서버 암호', 'Outgoing password'), icon: 'lock', type: 'password', value: secrets.smtpPassword ?? '', placeholder: L('다를 때만', 'Only when different') }],
        sync: () => [{ id: 'syncMinutes', label: L('확인 간격', 'Check every'), icon: 'clock', type: 'select', value: draft.syncMinutes, options: [1, 3, 5, 10, 15, 30, 60, 0].map((m) => [m, m ? L(`${m}분마다`, `${m} min`) : L('직접 할 때만', 'Only when I ask')]) },
          draft.kind === 'pop3' ? { id: 'leaveOnServer', label: L('서버에 메일 남겨 두기', 'Leave mail on the server'), icon: 'server', type: 'switch', value: draft.leaveOnServer !== false } : { id: 'syncDays', label: L('본문까지 받아 둘 기간', 'Keep whole messages for'), icon: 'calMonth', type: 'select', value: draft.syncDays, options: [[7, L('1주', '1 week')], [30, L('1개월', '1 month')], [90, L('3개월', '3 months')], [365, L('1년', '1 year')], [0, L('모두', 'Everything')]] },
          draft.kind === 'pop3' ? { id: 'deleteAfterDays', label: L('서버에서 지울 때까지', 'Delete from server after'), icon: 'trash', type: 'number', value: draft.deleteAfterDays ?? 0, min: 0, max: 3650, unit: L('일 (0: 안 함)', 'days (0: never)') } : { id: 'saveSent', label: L('보낸 메일을 서버에 저장', 'Store sent mail on the server'), icon: 'sentBox', type: 'switch', value: draft.saveSent, tip: L('서비스가 알아서 저장하면(예: Gmail) 꺼 두세요. 켜면 두 번 저장됩니다.', 'Leave this off when the service does it itself (Gmail); otherwise sent mail is stored twice.') },
          { type: 'note', label: draft.kind === 'pop3' ? L('POP3는 받은 편지함만 내려받습니다. 폴더는 이 컴퓨터에만 있습니다.', 'POP3 only downloads the inbox; folders exist on this computer only.') : L('새 메일은 서버가 알려 주는 즉시 들어옵니다(IDLE). 간격은 다른 폴더를 확인하는 때입니다.', 'New mail arrives as soon as the server announces it (IDLE); the interval is for the other folders.') }],
        write: () => { const options = [['', L('없음', 'None')], ...signatures.map((x) => [x.id, x.name])]; return [{ id: 'signatureNew', label: L('새 메일 서명', 'Signature for new mail'), icon: 'signature', type: 'select', value: draft.signatureNew ?? '', options }, { id: 'signatureReply', label: L('답장·전달 서명', 'Signature for replies'), icon: 'replyAll', type: 'select', value: draft.signatureReply ?? '', options }, { id: 'sig', label: L('서명 편집', 'Edit signatures'), icon: 'edit', type: 'html', html: textButton('signatures', 'signature', L('서명 관리…', 'Manage signatures…')) },
          { id: 'aliases', label: L('다른 보내는 주소', 'Other addresses to send from'), icon: 'people', type: 'textarea', rows: 4, value: (draft.aliases ?? []).map(personFull).join('\n'), placeholder: L('홍길동 <sales@example.com>\n한 줄에 하나씩', 'Kim <sales@example.com>\none per line') }]; },
      };
      const draw = () => {
        drawList();
        if (!current) { form.innerHTML = emptyHtml('account', L('메일 계정을 추가하세요', 'Add a mail account'), L('Gmail, 네이버, Daum, iCloud, 회사 메일 등 IMAP·POP3 서버를 쓸 수 있습니다', 'Gmail, iCloud, your company or any IMAP or POP3 server'), textButton('add', 'accountAdd', L('계정 추가', 'Add an account'), { cls: 'primary-ish' })); return; }
        form.innerHTML = `<div class="tabs" role="tablist">${TABS().map(([id, g, n]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-tab="${id}">${icon(g)}<span>${n}</span></button>`).join('')}</div>${current.status?.error ? `<p class="test-line bad">${icon('error')}<span>${e(errorText(current.status.error))}</span></p>` : ''}<div class="form-rows ${tab === 'servers' ? 'dense' : ''}">${formHtml(fields[tab]())}</div><div class="add-result" aria-live="polite"></div>`;
      };
      const take = () => {
        if (!draft) return;
        const v = readForm(form);
        for (const key of ['password', 'smtpPassword']) if (v[key] !== undefined) { secrets[key] = v[key]; delete v[key]; }
        if (v.aliases !== undefined) v.aliases = v.aliases.split('\n').flatMap((x) => parsePeople(x)).filter((x) => validEmail(x.email));
        for (const key of ['syncMinutes', 'syncDays']) if (v[key] !== undefined) v[key] = Number(v[key]);
        draft = takeServers(v, draft);
        for (const key of Object.keys(v)) if (!key.includes('.')) draft[key] = v[key];
      };
      const pick = (id) => { current = list().find((a) => a.id === id) ?? list()[0] ?? null; draft = current && structuredClone(current); if (draft) delete draft.status; secrets = {}; draw(); };
      box.say = (html, help) => { const el = form.querySelector('.add-result'); if (el) { el.innerHTML = html; el.querySelector('[data-remedy]')?.addEventListener('click', help); } };
      box.current = () => { take(); return { account: draft, secrets }; };
      box.reload = async (id) => { await loadState(); pick(id ?? current?.id); };
      followPorts(form, () => draft.kind);
      form.addEventListener('click', attempt(async (event) => {
        const t = event.target.closest('[data-tab]');
        if (t) { take(); tab = t.dataset.tab; draw(); return; }
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'add') add();
        if (act === 'signatures') { take(); await openDialogKind('signatures'); signatures = (await api('items', { kind: 'template' })).filter((x) => x.signature); draw(); }
        if (act === 'sign-in') { const id = await signIn(draft.oauth?.provider || 'google', draft.email, (text) => box.say(`<p class="test-line">${icon('key')}<span>${e(text)}</span></p>`)); if (id) { secrets.signIn = id; await api('saveAccount', { account: draft, secrets }); await box.reload(); } }
      }));
      side.addEventListener('click', (event) => { const r = event.target.closest('[data-id]'); if (r) { take(); pick(Number(r.dataset.id)); } });
      const add = attempt(async () => { const id = await openDialogKind('addaccount'); if (id) { await box.reload(id); } });
      box.querySelector('.manager-tools').addEventListener('click', attempt(async (event) => {
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'add') await add();
        if (act === 'remove' && current) {
          if (!await removeAccount(current)) return;
          current = null; await box.reload();
        }
        if (act === 'up' || act === 'down') { const ids = list().map((a) => a.id); const i = ids.indexOf(current?.id); const k = i + (act === 'up' ? -1 : 1); if (i >= 0 && ids[k]) { [ids[i], ids[k]] = [ids[k], ids[i]]; await api('orderAccounts', { ids }); await box.reload(); } }
      }));
      attempt(async () => { signatures = (await api('items', { kind: 'template' })).filter((x) => x.signature); pick(p.id); })();
    },
    onButton: async (b, box) => {
      if (b === 'close') return true;
      const { account, secrets: s } = box.current();
      box.say(`<p class="test-line">${icon('sync', 'icon spin')}<span>${L('잠시만요…', 'One moment…')}</span></p>`);
      try {
        if (!validEmail(account.email)) throw new Error('address|');
        if (b === 'test') tested(await api('testAccount', { account, secrets: s }), account, box.say);
        else { await api('saveAccount', { account, secrets: s }); await box.reload(account.id); box.say(`<p class="test-line good">${icon('check')}<span>${L('저장했습니다', 'Saved')}</span></p>`); }
      } catch (error) { box.say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error))}</span></p>`); }
      return false;
    },
  });
  return null;
}
