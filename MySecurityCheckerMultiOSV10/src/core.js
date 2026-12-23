// The engine as the screens see it: api(method, args), the sentence for an error, and its news.
import { core, onNews } from './platform/native.js';
import { L } from './i18n.js';

export const api = core;
export { onNews };

const SENTENCES = {
  connect: () => L('서버에 연결할 수 없습니다. 서버 주소와 포트, 인터넷 연결을 확인하세요.', 'Could not connect to the server. Check its address, the port and your internet connection.'),
  timeout: () => L('서버가 제때 답하지 않았습니다. 잠시 뒤에 다시 해 보세요.', 'The server did not answer in time. Try again in a moment.'),
  closed: () => L('서버가 연결을 끊었습니다.', 'The server closed the connection.'),
  dns: () => L('서버 주소를 찾을 수 없습니다. 주소의 철자와 인터넷 연결을 확인하세요.', 'The server address was not found. Check its spelling and your internet connection.'),
  certificate: () => L('서버의 인증서를 믿을 수 없습니다. 주소가 맞는지 확인하세요. 직접 운영하는 서버라면 계정 설정에서 "인증서 검사 안 함"을 켤 수 있습니다.', 'The server’s certificate cannot be trusted. Check the address. For a server of your own you can turn off certificate checks in the account’s settings.'),
  tls: () => L('보안 연결을 만들 수 없습니다. 보안 방식(SSL/TLS, STARTTLS)과 포트를 확인하세요.', 'A secure connection could not be made. Check the security kind (SSL/TLS, STARTTLS) and the port.'),
  io: () => L('파일이나 연결을 읽고 쓰는 중에 문제가 생겼습니다.', 'Reading or writing a file or a connection failed.'),
  storage: () => L('편지함 파일을 읽거나 쓸 수 없습니다. 디스크의 빈 공간을 확인하세요.', 'The mailbox file could not be read or written. Check the free space on the disk.'),
  data: () => L('내용을 읽을 수 없습니다.', 'The content could not be read.'),
  login: () => L('로그인하지 못했습니다. 이메일 주소와 암호를 확인하세요. 2단계 인증을 쓰는 서비스는 앱 암호가 필요합니다.', 'Signing in failed. Check the address and the password. Services with two-step verification need an app password.'),
  'no-password': () => L('암호가 저장되어 있지 않습니다. 계정 설정에서 암호를 넣으세요.', 'No password is stored. Enter it in the account’s settings.'),
  'no-server': () => L('서버 주소가 비어 있습니다.', 'The server address is empty.'),
  'no-starttls': () => L('서버가 STARTTLS를 지원하지 않습니다. 보안 방식을 SSL/TLS로 바꿔 보세요.', 'The server does not offer STARTTLS. Try SSL/TLS.'),
  server: () => L('서버가 요청을 받아들이지 않았습니다.', 'The server refused the request.'),
  protocol: () => L('서버의 답을 이해할 수 없습니다. 주소와 포트를 확인하세요.', 'The server’s answer was not understood. Check the address and the port.'),
  'too-big': () => L('너무 큽니다. 첨부 파일의 크기를 줄이세요.', 'Too large. Make the attachments smaller.'),
  'not-found': () => L('찾을 수 없습니다. 이미 지워졌거나 옮겨졌을 수 있습니다.', 'Not found. It may have been deleted or moved.'),
  offline: () => L('오프라인 작업 중입니다. 받지 않은 메일은 온라인에서 볼 수 있습니다.', 'You are working offline. Mail not downloaded yet can be read once you are online.'),
  address: () => L('이메일 주소가 올바르지 않습니다.', 'The e-mail address is not valid.'),
  recipient: () => L('서버가 받는 사람을 거절했습니다.', 'The server refused a recipient.'),
  'no-recipient': () => L('받는 사람을 한 명 이상 넣으세요.', 'Add at least one recipient.'),
  smtputf8: () => L('보내는 서버가 한글 이메일 주소를 지원하지 않습니다.', 'The outgoing server does not support addresses with these letters.'),
  insecure: () => L('암호화하지 않은 연결로는 암호를 보내지 않습니다.', 'The password is not sent over a connection without encryption.'),
  oauth: () => L('서비스에서 로그인을 마치지 못했습니다. 다시 로그인하세요.', 'Signing in at the service did not finish. Sign in again.'),
  'oauth-client': () => L('이 서비스의 로그인에는 클라이언트 ID가 필요합니다.', 'This service needs a client ID for signing in.'),
  vault: () => L('이 컴퓨터의 암호 저장소를 쓸 수 없습니다.', 'This computer’s password store cannot be used.'),
  protected: () => L('기본 폴더나 항목은 지우거나 바꿀 수 없습니다.', 'Standard folders and items cannot be deleted or changed.'),
  exists: () => L('같은 이름이 이미 있습니다.', 'That name is already in use.'),
  name: () => L('쓸 수 없는 이름입니다.', 'That name cannot be used.'),
  'read-only': () => L('읽기 전용입니다.', 'This is read-only.'),
  time: () => L('날짜나 시간이 올바르지 않습니다.', 'The date or time is not valid.'),
  conflict: () => L('서버에서 먼저 바뀌었습니다. 새로 고친 뒤 다시 하세요.', 'It was changed on the server first. Refresh and try again.'),
  'no-account': () => L('메일 계정이 없습니다. 먼저 계정을 추가하세요.', 'There is no mail account. Add one first.'),
  'already-sent': () => L('이미 보냈습니다.', 'It has already been sent.'),
  'login-disabled': () => L('서버가 이 연결에서는 로그인을 허용하지 않습니다. 보안 방식을 SSL/TLS나 STARTTLS로 바꾸세요.', 'The server does not allow signing in over this connection. Use SSL/TLS or STARTTLS.'),
  refused: () => L('서버가 메일을 거절했습니다.', 'The server refused the message.'),
  'sign-in': () => L('다시 로그인해야 합니다.', 'You need to sign in again.'),
  'server-gone': () => L('MySecurityChecker 웹 서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.', 'The MySecurityChecker web server cannot be reached. Check that it is running.'),
  'blocked-file': () => L('프로그램이나 스크립트 첨부는 바로 열지 않습니다. 믿을 수 있으면 저장한 뒤 여세요.', 'Programs and scripts are not opened from mail. If you trust the file, save it first.'),
};

/** What an error means, and what to do. */
export function errorText(error) {
  const [code, detail = ''] = String(error?.message ?? error ?? '').split(/\|(.*)/s);
  const sentence = SENTENCES[code]?.();
  if (!sentence) return code || L('알 수 없는 문제가 생겼습니다.', 'Something went wrong.');
  // The server's own words help with accounts and refused mail.
  return detail && ['login', 'server', 'refused', 'recipient', 'connect', 'certificate', 'oauth', 'blocked-file', 'too-big'].includes(code) ? `${sentence}\n(${detail})` : sentence;
}
export const errorCode = (error) => String(error?.message ?? error ?? '').split('|')[0];
