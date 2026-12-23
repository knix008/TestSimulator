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
  refused: () => L('서비스가 거절했습니다. 키와 권한을 확인하세요.', 'The service refused. Check the key and its permissions.'),
  'not-found': () => L('찾을 수 없습니다. 주소나 모델 이름을 확인하세요.', 'Not found. Check the address or the model name.'),
  'too-big': () => L('너무 큽니다.', 'Too large.'),
  'too-many': () => L('범위가 너무 넓습니다. 나누어 검사하세요.', 'The range is too large. Check it in parts.'),
  'too-many-redirects': () => L('사이트가 계속 다른 주소로 넘깁니다.', 'The site keeps redirecting.'),
  address: () => L('주소가 올바르지 않습니다.', 'The address is not valid.'),
  port: () => L('포트가 올바르지 않습니다. 예: 22, 80, 8000-8100', 'The ports are not valid. Example: 22, 80, 8000-8100'),
  'no-folder': () => L('폴더가 없습니다.', 'The folder does not exist.'),
  'not-authorized': () => L('점검 권한이 있다고 확인한 대상만 검사합니다. 대상 설정에서 확인란을 켜세요.', 'Only targets you confirmed you may test are checked. Tick the box in the target’s settings.'),
  'already-running': () => L('이 대상은 이미 검사하고 있습니다.', 'This target is already being checked.'),
  stopped: () => L('검사를 중지했습니다.', 'The check was stopped.'),
  'no-scan': () => L('검사 결과가 없습니다. 지워졌을 수 있습니다.', 'There is no such result. It may have been deleted.'),
  'no-finding': () => L('발견 항목이 없습니다. 지워졌을 수 있습니다.', 'There is no such finding. It may have been deleted.'),
  'no-target': () => L('검사 대상이 없습니다. 지워졌을 수 있습니다.', 'There is no such target. It may have been deleted.'),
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
