// "What to do": when a mail server cannot be reached or refuses the sign-in, the steps that help with
// exactly that problem at exactly that service, with buttons to the pages where they are done.
import { errorCode, errorText } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { openExternal } from '../platform/native.js';
import { openDialogKind } from './open.js';
import { serviceOf } from '../serviceicons.js';

const enter = () => L('만든 비밀번호를 띄어쓰기 없이 받는 메일 서버의 암호 칸에 넣습니다. 보내는 메일의 암호 칸은 비워 두면 같은 것을 씁니다.', 'Enter that password, without spaces, as the password of the incoming server. Leave the outgoing one empty: it then uses the same.');
const again = () => L('연결 시험을 다시 누릅니다.', 'Press Test connection again.');

/** Signing in refused: { title, steps, links: [[words, address]] } by service. */
const LOGIN = {
  gmail: (detail) => ({
    title: /application-specific|InvalidSecondFactor/i.test(detail) ? L('Gmail에는 평소 암호가 아니라 앱 비밀번호가 필요합니다', 'Gmail needs an app password, not your usual one') : L('Gmail이 암호를 받지 않았습니다', 'Gmail did not accept the password'),
    steps: [L('Google 계정의 보안에서 2단계 인증이 켜져 있는지 봅니다. 꺼져 있으면 앱 비밀번호를 만들 수 없습니다.', 'In your Google account, under Security, check that 2-step verification is on. App passwords need it.'), L('앱 비밀번호 페이지에서 앱 이름에 MyMailBox를 적고 만들기를 누릅니다.', 'On the app passwords page, type MyMailBox as the app name and press Create.'), L('나오는 16자리 비밀번호를 복사합니다. 창을 닫으면 다시 볼 수 없습니다.', 'Copy the 16-letter password. It is shown only once.'), enter(), again()],
    more: L('앱 비밀번호 페이지가 없다고 나오면 회사·학교 계정이거나 고급 보호를 쓰는 계정입니다. 관리자에게 묻거나 계정 추가의 "암호 대신 로그인하기"를 쓰세요. Google 암호를 바꾸면 앱 비밀번호도 새로 만들어야 합니다.', 'If the page is not available, the account belongs to a company or school, or uses Advanced Protection: ask the administrator, or use “Sign in instead of a password” when adding the account. After changing your Google password, create a new app password.'),
    links: [[L('앱 비밀번호 만들기', 'Create an app password'), 'https://myaccount.google.com/apppasswords'], [L('Google 계정 보안', 'Google account security'), 'https://myaccount.google.com/security']],
  }),
  naver: () => ({
    title: L('네이버 메일이 로그인을 받지 않았습니다', 'Naver Mail did not accept the sign-in'),
    steps: [L('네이버 메일의 환경 설정 → POP3/IMAP 설정에서 IMAP/SMTP를 사용함으로 바꾸고 저장합니다.', 'In Naver Mail, Settings → POP3/IMAP, turn IMAP/SMTP on and save.'), L('2단계 인증을 쓰면 네이버 내정보의 보안 설정에서 애플리케이션 비밀번호를 만들어 그것을 암호 칸에 넣습니다.', 'With 2-step verification, create an application password in your Naver security settings and enter that.'), L('사용자 이름은 네이버 아이디입니다. 비워 두면 이메일 주소를 씁니다. 안 되면 아이디만 적어 보세요.', 'The user name is your Naver ID. Left empty, the e-mail address is used; if that fails, enter only the ID.'), again()],
    links: [[L('네이버 메일 열기', 'Open Naver Mail'), 'https://mail.naver.com/'], [L('네이버 보안 설정', 'Naver security'), 'https://nid.naver.com/user2/help/myInfo']],
  }),
  daum: () => ({
    title: L('Daum 메일이 로그인을 받지 않았습니다', 'Daum Mail did not accept the sign-in'),
    steps: [L('Daum 메일의 설정 → IMAP/POP3에서 IMAP/SMTP를 사용함으로 바꾸고 저장합니다.', 'In Daum Mail, Settings → IMAP/POP3, turn IMAP/SMTP on and save.'), L('카카오계정의 보안에서 2단계 인증을 켜고 앱 비밀번호를 만듭니다.', 'In your Kakao account, under Security, turn on 2-step verification and create an app password.'), enter(), again()],
    links: [[L('Daum 메일 열기', 'Open Daum Mail'), 'https://mail.daum.net/'], [L('카카오계정', 'Kakao account'), 'https://accounts.kakao.com/']],
  }),
  nate: () => ({
    title: L('네이트 메일이 로그인을 받지 않았습니다', 'Nate Mail did not accept the sign-in'),
    steps: [L('네이트 메일의 환경 설정에서 IMAP/SMTP 사용을 켜고 저장합니다.', 'In the settings of Nate Mail, turn on IMAP/SMTP and save.'), L('웹에서 같은 주소와 암호로 로그인되는지 확인합니다.', 'Check that you can sign in on the web with the same address and password.'), again()],
    links: [[L('네이트 메일 열기', 'Open Nate Mail'), 'https://mail.nate.com/']],
  }),
  icloud: () => ({
    title: L('iCloud에는 앱 암호가 필요합니다', 'iCloud needs an app-specific password'),
    steps: [L('Apple 계정의 로그인 및 보안 → 앱 암호에서 새 암호를 만듭니다.', 'In your Apple account, under Sign-In and Security → App-Specific Passwords, create one.'), enter(), again()],
    links: [[L('Apple 계정 열기', 'Open your Apple account'), 'https://account.apple.com/']],
  }),
  microsoft: () => ({
    title: L('이 Microsoft 서비스는 암호 로그인을 받지 않습니다', 'This Microsoft service does not accept passwords'),
    steps: [L('Outlook.com과 Microsoft 365는 서비스 자체의 로그인(OAuth)만 받습니다.', 'Outlook.com and Microsoft 365 accept only their own sign-in (OAuth).'), L('Microsoft Entra에서 앱을 등록하고 클라이언트 ID를 복사합니다. 종류는 데스크톱 앱, 리디렉션 주소는 http://127.0.0.1 입니다.', 'Register an app in Microsoft Entra and copy its client ID: a desktop app with the redirect address http://127.0.0.1.'), L('계정 추가 창에서 이 서비스를 고르고 "암호 대신 로그인하기"를 누릅니다.', 'In the window for adding an account, choose this service and “Sign in instead of a password”.')],
    more: L('회사 계정은 관리자가 IMAP을 꺼 두었을 수 있습니다.', 'In a company, the administrator may have turned IMAP off.'),
    links: [['Microsoft Entra', 'https://entra.microsoft.com/']],
  }),
  yahoo: () => ({
    title: L('Yahoo에는 앱 비밀번호가 필요합니다', 'Yahoo needs an app password'),
    steps: [L('Yahoo 계정의 보안에서 앱 비밀번호를 만듭니다.', 'In your Yahoo account, under Security, create an app password.'), enter(), again()],
    links: [[L('Yahoo 계정 보안', 'Yahoo account security'), 'https://login.yahoo.com/account/security']],
  }),
  '': () => ({
    title: L('서버가 로그인을 받지 않았습니다', 'The server did not accept the sign-in'),
    steps: [L('웹 메일에서 같은 주소와 암호로 로그인되는지 확인합니다. 대소문자와 한/영 상태도 보세요.', 'Check that you can sign in to the web mail with the same address and password. Mind capitals and the keyboard language.'), L('사용자 이름 칸을 바꿔 봅니다. 서버에 따라 이메일 주소 전체이거나 @ 앞부분만입니다.', 'Try the other user name: some servers want the whole e-mail address, some only the part before the @.'), L('2단계 인증을 쓰면 서비스의 보안 설정에서 앱 비밀번호를 만들어 넣습니다.', 'With 2-step verification, create an app password in the service’s security settings and enter that.'), L('웹 메일의 설정에서 IMAP(또는 POP3)과 SMTP 사용이 켜져 있는지 봅니다.', 'In the settings of the web mail, check that IMAP (or POP3) and SMTP are turned on.'), again()],
  }),
};
const where = (part) => (part === 'outgoing' ? L('보내는 메일 서버', 'outgoing server') : L('받는 메일 서버', 'incoming server'));
const ports = (a, part) => (part === 'outgoing' ? L('SSL/TLS는 465, STARTTLS는 587', '465 for SSL/TLS, 587 for STARTTLS') : a.kind === 'pop3' ? L('SSL/TLS는 995, STARTTLS는 110', '995 for SSL/TLS, 110 for STARTTLS') : L('SSL/TLS는 993, STARTTLS는 143', '993 for SSL/TLS, 143 for STARTTLS'));

/** What helps with this error of this part ('incoming' | 'outgoing') of an account; null when nothing is known. */
export function remedyFor(error, a, part) {
  const code = errorCode(error);
  const server = a[part] ?? {};
  const address = `${server.host || '?'}:${server.port || '?'}`;
  const secure = L(`보안 방식과 포트가 짝이 맞는지 봅니다. ${ports(a, part)}입니다.`, `Check that the security and the port belong together: ${ports(a, part)}.`);
  switch (code) {
    case 'login': return (LOGIN[serviceOf(a)] ?? LOGIN[''])(String(error?.message ?? error));
    case 'no-password': return { title: L('암호가 저장되어 있지 않습니다', 'No password is stored'), steps: [L('받는 메일 서버의 암호 칸에 암호를 넣고 저장합니다. 2단계 인증을 쓰는 서비스는 앱 비밀번호를 넣습니다.', 'Enter the password of the incoming server and save. Services with 2-step verification need an app password.'), again()] };
    case 'no-server': return { title: L(`${where(part)}의 주소가 비어 있습니다`, `The ${where(part)} has no address`), steps: [L('메일 서비스의 안내에서 IMAP·POP3·SMTP 서버 주소를 찾아 넣습니다.', 'Find the addresses of the IMAP, POP3 and SMTP servers in the help of your mail service and enter them.'), again()] };
    case 'dns': return { title: L(`${where(part)}의 주소를 찾을 수 없습니다`, `The address of the ${where(part)} was not found`), steps: [L(`주소의 철자를 확인합니다: ${server.host ?? ''}`, `Check the spelling of the address: ${server.host ?? ''}`), L('웹 브라우저로 다른 사이트가 열리는지 봅니다. 안 열리면 인터넷 연결 문제입니다.', 'See whether other sites open in a browser. If not, the internet connection is the problem.'), L('회사 안에서만 되는 서버라면 VPN을 켭니다.', 'If the server is only reachable inside your company, turn on the VPN.'), again()] };
    case 'connect': case 'timeout': case 'closed': return { title: L(`${where(part)}에 연결되지 않습니다 (${address})`, `The ${where(part)} does not answer (${address})`), steps: [secure, L('인터넷 연결을 확인합니다. 회사 서버라면 VPN도 확인합니다.', 'Check the internet connection and, for a company server, the VPN.'), L('백신이나 방화벽이 MyMailBox의 연결을 막는지 봅니다. 공용 Wi-Fi는 메일 포트를 막기도 합니다.', 'See whether an antivirus program or firewall blocks MyMailBox. Public Wi-Fi often blocks mail ports.'), L('잠시 뒤에 다시 해 봅니다. 짧은 시간에 여러 번 시도하면 서버가 막기도 합니다.', 'Try again a little later. Servers may block many attempts in a short time.')] };
    case 'tls': case 'protocol': case 'no-starttls': case 'login-disabled': case 'insecure': return { title: L(`${where(part)}의 보안 방식이 맞지 않습니다 (${address})`, `The security setting of the ${where(part)} does not fit (${address})`), steps: [secure, code === 'no-starttls' ? L('이 서버는 STARTTLS를 쓰지 않으니 SSL/TLS로 바꿉니다.', 'This server does not offer STARTTLS: choose SSL/TLS.') : L('SSL/TLS로 안 되면 STARTTLS로, STARTTLS로 안 되면 SSL/TLS로 바꿔 봅니다.', 'If SSL/TLS does not work try STARTTLS, and the other way round.'), again()] };
    case 'certificate': return { title: L(`${where(part)}의 인증서를 믿을 수 없습니다`, `The certificate of the ${where(part)} cannot be trusted`), steps: [L(`서버 주소가 정확한지 확인합니다: ${server.host ?? ''}`, `Check that the address is exact: ${server.host ?? ''}`), L('컴퓨터의 날짜와 시간이 맞는지 봅니다.', 'Check the date and time of this computer.'), L('백신의 "메일 검사"나 "SSL 검사"가 연결을 가로채는지 봅니다.', 'See whether an antivirus program intercepts the connection (“mail shield”, “SSL scanning”).'), L('직접 운영하는 서버가 확실할 때만 "인증서 검사 안 함"을 켭니다.', 'Only for a server you run yourself, turn on “Accept any certificate”.')] };
    case 'oauth': case 'sign-in': return { title: L('서비스 로그인이 끝났거나 취소됐습니다', 'The sign-in at the service has expired or was withdrawn'), steps: [L('계정 관리의 기본 탭에서 다시 로그인합니다.', 'Sign in again on the General tab of Mail accounts.'), again()] };
    case 'server': return { title: L(`${where(part)}가 요청을 거절했습니다`, `The ${where(part)} refused the request`), steps: [L('아래에 있는 서버의 답을 읽어 봅니다. 이유가 적혀 있을 때가 많습니다.', 'Read the server’s own words below: they often give the reason.'), L('웹 메일에 로그인해 계정이 잠겼거나 저장 공간이 찼는지 확인합니다.', 'Sign in to the web mail and see whether the account is locked or full.'), L('잠시 뒤에 다시 해 봅니다.', 'Try again a little later.')] };
    default: return null;
  }
}

/** The failures of a test, as { part, error }. */
export const failures = (r) => ['incoming', 'outgoing'].filter((p) => r[p] && !r[p].ok).map((part) => ({ part, error: String(r[part].error ?? '') }));
/** Opens the window with the steps. `settings`: with a button to the server settings. */
export function showRemedy(a, problems, { settings = false } = {}) {
  const { id, kind, email, incoming, outgoing } = a;
  return openDialogKind('remedy', { account: { id, kind, email, incoming, outgoing }, problems, settings });
}

export async function remedyDialog({ account, problems, settings = false }, size) {
  const seen = new Map(); // the same advice for both servers is given once
  for (const { part, error } of problems) {
    const r = remedyFor(error, account, part) ?? { title: errorText(error).split('\n')[0], steps: [] };
    const known = seen.get(r.steps.join() || r.title);
    const words = error.split(/\|(.*)/s)[1]?.trim();
    if (known) { known.parts.push(part); if (words) known.words.push([part, words]); } else seen.set(r.steps.join() || r.title, { ...r, parts: [part], words: words ? [[part, words]] : [] });
  }
  const list = [...seen.values()];
  const links = list.flatMap((r) => r.links ?? []);
  const name = (p) => (p === 'outgoing' ? L('보내는 메일', 'Outgoing') : L('받는 메일', 'Incoming'));
  const answer = await openDialog({
    id: 'remedy', icon: 'question', ...size, className: 'remedy-dialog',
    body: `<div class="remedies">${list.map((r) => `<section><p class="test-line bad">${icon('error')}<span><b>${e(r.title)}</b>\n${e(`${account.email} · ${r.parts.map(name).join(', ')}`)}</span></p>
      ${r.steps.length ? `<h4 class="form-title">${icon('listNumber')}<span>${L('이렇게 해 보세요', 'What to do')}</span></h4><ol>${r.steps.map((s) => `<li>${e(s)}</li>`).join('')}</ol>` : ''}${r.more ? `<p class="muted">${e(r.more)}</p>` : ''}
      ${r.links ? `<div class="remedy-links">${r.links.map(([words, address], i) => `<button type="button" class="small-button ${i ? '' : 'primary-ish'}" data-remedy-link="${links.findIndex((x) => x[1] === address)}" title="${e(address)}">${icon('globe')}<span>${e(words)}</span></button>`).join('')}</div>` : ''}
      ${r.words.length ? `<details><summary>${L('서버의 답', 'The server’s own words')}</summary>${r.words.map(([p, w]) => `<p><b>${name(p)}</b> ${e(w)}</p>`).join('')}</details>` : ''}</section>`).join('')}</div>`,
    buttons: [...(settings ? [{ id: 'settings', label: L('메일 서버 설정…', 'Mail server settings…'), icon: 'server' }] : []), { id: 'ok', label: L('확인', 'OK'), icon: 'check', primary: true }],
    onMount: (box) => box.addEventListener('click', (event) => { const b = event.target.closest('[data-remedy-link]'); if (b) openExternal(links[Number(b.dataset.remedyLink)][1]); }),
  });
  if (answer === 'settings') await openDialogKind('settings', { tab: 'servers', account: account.id });
}
