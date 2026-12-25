// The engine as the screens see it: api(method, args), the sentence for an error, and its news.
import { core, onNews } from './platform/native.js';
import { L } from './i18n.js';

export const api = core;
export { onNews };

const SENTENCES = {
  connect: () => L('연결할 수 없습니다. 주소와 포트, 인터넷 연결을 확인하세요.', 'Could not connect. Check the address, the port and your internet connection.'),
  timeout: () => L('제때 답이 오지 않았습니다. 잠시 뒤에 다시 해 보세요.', 'There was no answer in time. Try again in a moment.'),
  closed: () => L('상대가 연결을 끊었습니다.', 'The other side closed the connection.'),
  dns: () => L('주소를 찾을 수 없습니다. 철자와 인터넷 연결을 확인하세요.', 'The address was not found. Check its spelling and your internet connection.'),
  tls: () => L('보안 연결을 만들 수 없습니다.', 'A secure connection could not be made.'),
  io: () => L('파일이나 연결을 읽고 쓰는 중에 문제가 생겼습니다.', 'Reading or writing a file or a connection failed.'),
  storage: () => L('결과 저장소를 읽거나 쓸 수 없습니다. 디스크의 빈 공간을 확인하세요.', 'The stored results could not be read or written. Check the free space on the disk.'),
  data: () => L('내용을 읽을 수 없습니다.', 'The content could not be read.'),
  server: () => L('서버가 요청을 받아들이지 않았습니다.', 'The server refused the request.'),
  busy: () => L('서비스가 지금 바쁩니다. 잠시 뒤에 다시 해 보세요.', 'The service is busy. Try again in a moment.'),
  refused: () => L('상대가 거절했습니다. 계정, 비밀번호, 키와 권한을 확인하세요.', 'It was refused. Check the account, the password or key, and the permissions.'),
  'not-found': () => L('찾을 수 없습니다. 주소나 모델 이름을 확인하세요.', 'Not found. Check the address or the model name.'),
  'too-big': () => L('너무 큽니다.', 'Too large.'),
  'too-many': () => L('범위가 너무 넓습니다. 나누어 검사하세요.', 'The range is too large. Check it in parts.'),
  'too-many-redirects': () => L('사이트가 계속 다른 주소로 넘깁니다.', 'The site keeps redirecting.'),
  address: () => L('주소가 올바르지 않습니다.', 'The address is not valid.'),
  port: () => L('포트가 올바르지 않습니다. 예: 22, 80, 8000-8100', 'The ports are not valid. Example: 22, 80, 8000-8100'),
  'password-in-address': () => L('비밀번호는 주소에 적지 말고 비밀번호 칸에 넣으세요.', 'Enter the password in its own field, not in the address.'),
  'needs-tls': () => L('데이터베이스가 암호화 연결을 받지 않습니다. 사설 네트워크 밖에서는 암호화 없이 비밀번호를 보내지 않습니다.', 'The database does not offer an encrypted connection. Outside a private network the password is not sent without one.'),
  certificate: () => L('서버의 인증서를 믿을 수 없습니다. 발급 기관의 인증서 파일을 적거나, 확인한 서버라면 "모든 인증서 받아들이기"를 켜세요.', 'The server’s certificate is not trusted. Enter the issuer’s certificate file or, if you know the server, turn on “Accept any certificate”.'),
  'no-program': () => L('이 검사에 필요한 명령줄 도구가 설치되어 있지 않습니다.', 'A command-line tool this check needs is not installed.'),
  image: () => L('컨테이너 이미지를 읽을 수 없습니다. "docker save"로 만든 파일이나 이 컴퓨터에 있는 이미지 이름을 적으세요.', 'The container image could not be read. Enter a file made by “docker save”, or the name of an image on this computer.'),
  'intel-what': () => L('파일 해시(MD5·SHA-1·SHA-256), 도메인, IP 주소만 조회할 수 있습니다.', 'Only a file hash (MD5, SHA-1, SHA-256), a domain or an IP address can be looked up.'),
  'intel-private': () => L('사설 네트워크의 주소는 밖에 묻지 않습니다.', 'Addresses of a private network are not asked about outside.'),
  'intel-off': () => L('공개 취약점 조회가 꺼져 있거나 오프라인입니다. 설정의 검사 탭에서 온라인으로 바꾸면 조회할 수 있습니다.', 'Online lookup is off. Turn it on in Settings, Checks.'),
  'no-state': () => L('기억한 파일 상태가 없습니다. 먼저 검사하세요.', 'No state of the files is remembered yet. Run a check first.'),
  'no-file': () => L('파일이 없습니다.', 'The file does not exist.'),
  unsaved: () => L('저장하지 않은 변경 내용이 있습니다.', 'There are changes that were not saved.'),
  'project-busy': () => L('검사가 진행 중입니다. 끝나거나 중지한 뒤에 다시 하세요.', 'A check is running. Wait for it to end, or stop it first.'),
  'project-place': () => L('프로젝트를 저장할 전체 경로를 적으세요. 예: C:\\Projects\\shop.msec', 'Enter the full path of the project file, e.g. C:\\Projects\\shop.msec'),
  'project-exists': () => L('같은 이름의 프로젝트 파일이 이미 있습니다.', 'A project file of that name is already there.'),
  'not-project': () => L('MySecurityChecker 프로젝트 파일이 아닙니다. 이 파일은 그대로 두었습니다.', 'This is not a MySecurityChecker project. The file was left as it is.'),
  'project-newer': () => L('더 새로운 버전의 프로그램에서 만든 프로젝트입니다. 프로그램을 업데이트하세요.', 'The project was made by a newer version of the program. Update the program.'),
  'project-damaged': () => L('프로젝트 파일이 손상되어 열 수 없습니다. 열려 있던 프로젝트는 그대로입니다.', 'The project file is damaged and was not opened. The open project is unchanged.'),
  'no-project-file': () => L('프로젝트 파일이 없습니다. 옮기거나 지웠을 수 있습니다.', 'The project file is not there. It may have been moved or deleted.'),
  'no-folder': () => L('폴더가 없습니다.', 'The folder does not exist.'),
  'not-authorized': () => L('점검 권한이 있다고 확인한 대상만 검사합니다. 대상 설정에서 확인란을 켜세요.', 'Only targets you confirmed you may test are checked. Tick the box in the target’s settings.'),
  'already-running': () => L('이 대상은 이미 검사하고 있습니다.', 'This target is already being checked.'),
  stopped: () => L('검사를 중지했습니다.', 'The check was stopped.'),
  'no-scan': () => L('검사 결과가 없습니다. 지워졌을 수 있습니다.', 'There is no such result. It may have been deleted.'),
  'no-finding': () => L('발견 항목이 없습니다. 지워졌을 수 있습니다.', 'There is no such finding. It may have been deleted.'),
  'no-target': () => L('검사 대상이 없습니다. 지워졌을 수 있습니다.', 'There is no such target. It may have been deleted.'),
  'relay-off': () => L('둘러보기가 끝났습니다. 다시 여세요.', 'Browsing has ended. Open it again.'),
  'relay-path': () => L('주소는 "/"로 시작해야 하고 빈칸이 없어야 합니다.', 'The path must begin with “/” and have no spaces.'),
  'relay-header': () => L('헤더는 한 줄에 하나씩 "이름: 값"으로 적으세요.', 'Write one header a line, as “Name: value”.'),
  'record-none': () => L('이 컴퓨터에 네트워크를 기록하는 도구가 없습니다. Linux와 macOS에서는 tcpdump를 설치하세요.', 'This computer has no tool that records traffic. On Linux and macOS, install tcpdump.'),
  'record-busy': () => L('이미 기록하고 있습니다.', 'A recording is running already.'),
  'record-refused': () => L('관리자 권한을 허용하지 않아 기록하지 않았습니다.', 'Administrator rights were not given, so nothing was recorded.'),
  'record-rights': () => L('관리자 권한을 얻지 못했습니다. 이 컴퓨터의 관리자 계정이 필요합니다.', 'Administrator rights could not be obtained. An administrator’s account is needed.'),
  'record-failed': () => L('기록하지 못했습니다. 다른 프로그램이 이미 네트워크를 기록하고 있을 수 있습니다.', 'Recording failed. Another program may be recording already.'),
  'import-form': () => L('읽을 수 없는 형식입니다. SARIF(JSON)이거나, 첫 줄에 "제목" 또는 "취약점명" 열이 있는 CSV여야 합니다.', 'This form cannot be read. It must be SARIF (JSON), or a CSV with a “title” column in its first line.'),
  'code-none': () => L('이 항목은 검사한 폴더의 코드 파일을 가리키지 않습니다.', 'This does not name a code file of the folder that was checked.'),
  'code-binary': () => L('글자로 된 파일이 아니어서 열 수 없습니다.', 'It is not a text file, so it cannot be shown.'),
  'code-large': () => L('파일이 너무 큽니다. 8 MB까지 열 수 있습니다.', 'The file is too large. Files up to 8 MB can be opened.'),
  'code-other': () => L('검사한 폴더가 바뀌어 다른 파일을 가리킵니다. 저장하지 않았습니다.', 'The checked folder has changed and this now means another file. Nothing was saved.'),
  'code-changed': () => L('다른 프로그램이 파일을 바꿨습니다.', 'Another program has changed the file.'),
  'code-remote': () => L('다른 컴퓨터에서 접속할 수 있게 연 서버에서는 파일을 고칠 수 없습니다. 서버를 --edit-files로 시작하면 고칠 수 있습니다.', 'Files cannot be changed on a server that other computers can reach, unless it was started with --edit-files.'),
  'code-encoding': () => L('파일의 글자 인코딩(EUC-KR)에 없는 글자가 있습니다. 저장하지 않았습니다. 줄:', 'A letter does not exist in the encoding of the file (EUC-KR). Nothing was saved. Line:'),
  internal: () => L('프로그램 안에서 문제가 생겼습니다.', 'Something went wrong inside the program.'),
  method: () => L('알 수 없는 요청입니다.', 'Unknown request.'),
  vault: () => L('이 컴퓨터의 키 저장소를 쓸 수 없습니다.', 'This computer’s key store cannot be used.'),
  'ai-off': () => L('AI를 사용하지 않도록 되어 있습니다. 도구 모음에서 모델을 고르거나 설정에서 연결을 추가하세요.', 'AI is turned off. Pick a model in the toolbar, or add a connection in Settings.'),
  'ai-no-model': () => L('이 연결에 모델이 정해지지 않았습니다.', 'No model is set for this connection.'),
  'ai-insecure': () => L('암호화하지 않은 주소(http)로는 키를 보내지 않습니다. https 주소를 쓰세요.', 'The key is not sent to an address without encryption (http). Use https.'),
  'ai-refused': () => L('AI가 이 내용에 답하지 않았습니다.', 'The AI declined to answer this.'),
  'ai-form': () => L('AI의 답이 정해진 형식이 아니어서 쓸 수 없습니다. 다른 모델을 써 보세요.', 'The AI’s answer did not have the expected form. Try another model.'),
  'ai-long': () => L('내용이 너무 길어 AI가 끝내지 못했습니다.', 'The text was too long for the AI to finish.'),
  'ai-empty': () => L('AI가 빈 답을 보냈습니다.', 'The AI sent an empty answer.'),
  'server-gone': () => L('MySecurityChecker 웹 서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.', 'The MySecurityChecker web server cannot be reached. Check that it is running.'),
};

/** What an error means, and what to do. The other side's own words follow on a line of their own. */
export function errorText(error) {
  const [code, detail = ''] = String(error?.message ?? error ?? '').split(/\|(.*)/s);
  const sentence = SENTENCES[code]?.();
  if (!sentence) return code || L('알 수 없는 문제가 생겼습니다.', 'Something went wrong.');
  return detail && !['stopped', 'server-gone', 'ai-off'].includes(code) ? `${sentence}\n(${detail})` : sentence;
}
export const errorCode = (error) => String(error?.message ?? error ?? '').split('|')[0];
