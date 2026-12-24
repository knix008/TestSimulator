// Numbers, times and the program's own words (severities, states, steps, notes) in the chosen language.
import { L, getLanguage } from './i18n.js';

export const PALETTE = ['#2563eb', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#4f46e5', '#57534e'];
const locale = () => (getLanguage() === 'en' ? 'en-US' : 'ko-KR');
export const count = (n) => Number(n ?? 0).toLocaleString(locale());
export const dateText = (at, options) => new Intl.DateTimeFormat(locale(), options).format(new Date(at));
export const fullTime = (at) => (at ? dateText(at, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
export const timeText = (at) => dateText(at, { hour: '2-digit', minute: '2-digit' });
/** Today only the time, this year without the year. */
export function listDate(at) {
  if (!at) return '–';
  const d = new Date(at); const now = new Date();
  if (d.toDateString() === now.toDateString()) return timeText(at);
  return dateText(at, { ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
/** The same in few characters, for the narrow list on the left. */
export const shortDate = (at) => (new Date(at).toDateString() === new Date().toDateString() ? timeText(at) : dateText(at, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }));
export function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return L(`${s}초`, `${s} s`);
  if (s < 3600) return L(`${Math.floor(s / 60)}분 ${s % 60}초`, `${Math.floor(s / 60)} min ${s % 60} s`);
  return L(`${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`, `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
}

// ───────────────────────── severities, states, kinds

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
export const severityRank = (s) => SEVERITIES.length - SEVERITIES.indexOf(s);
export const severityName = (s) => ({ critical: L('심각', 'Critical'), high: L('높음', 'High'), medium: L('보통', 'Medium'), low: L('낮음', 'Low'), info: L('정보', 'Info') })[s] ?? s;
export const confidenceName = (s) => ({ high: L('확실', 'Certain'), medium: L('유력', 'Likely'), low: L('추정', 'Possible') })[s] ?? s;

export const STATUSES = ['open', 'confirmed', 'false', 'accepted', 'fixed'];
export const STATUS_ICONS = { open: 'dot', confirmed: 'flag', false: 'shieldBad', accepted: 'hand', fixed: 'check' };
export const statusName = (s) => ({ open: L('미확인', 'Open'), confirmed: L('확인됨', 'Confirmed'), false: L('오탐', 'False alarm'), accepted: L('위험 수용', 'Accepted'), fixed: L('조치 완료', 'Fixed') })[s] ?? s;
/** Judged false, accepted or fixed: no longer counted. */
export const closed = (f) => ['false', 'accepted', 'fixed'].includes(f.status);

export const KINDS = ['host', 'network', 'web', 'source', 'database', 'cloud', 'image'];
export const KIND_ICONS = { host: 'desktop', network: 'tplNetwork', web: 'globe', source: 'source', database: 'database', cloud: 'online', image: 'layers' };
export const kindName = (k) => ({ host: L('이 컴퓨터', 'This computer'), network: L('네트워크', 'Network'), web: L('웹 사이트', 'Web site'), source: L('소스·라이브러리', 'Source and libraries'), database: L('데이터베이스', 'Database'), cloud: L('클라우드', 'Cloud account'), image: L('컨테이너 이미지', 'Container image') })[k] ?? k;
export const scanState = (s) => ({ running: L('검사 중', 'Running'), done: L('완료', 'Done'), stopped: L('중지됨', 'Stopped'), failed: L('실패', 'Failed') })[s] ?? s;
export const SCAN_ICONS = { running: 'sync', done: 'check', stopped: 'stop', failed: 'error' };
/** A score in words: 100 is nothing found. */
export const scoreWords = (n) => (n >= 90 ? L('양호', 'Good') : n >= 70 ? L('주의', 'Fair') : n >= 40 ? L('취약', 'Weak') : L('위험', 'At risk'));
export const scoreTone = (n) => (n >= 90 ? 'good' : n >= 70 ? 'fair' : n >= 40 ? 'weak' : 'bad');

/** Where a scan is. */
export const stepName = (s) => ({
  system: L('시스템 설정', 'System settings'), accounts: L('계정과 암호 정책', 'Accounts and passwords'), updates: L('보안 업데이트', 'Security updates'), software: L('설치된 프로그램', 'Installed programs'), files: L('파일 읽기', 'Reading files'), resolve: L('주소 확인', 'Finding addresses'),
  discover: L('장비 찾기', 'Finding devices'), ports: L('포트 확인', 'Checking ports'), services: L('서비스 식별', 'Identifying services'), connect: L('연결', 'Connecting'), crawl: L('페이지 살펴보기', 'Reading pages'), 'files-exposed': L('노출된 파일 확인', 'Looking for exposed files'), active: L('능동 시험', 'Active tests'),
  servers: L('웹 서버와 데이터베이스 설정', 'Web server and database settings'), datagrams: L('UDP 서비스 확인', 'Checking UDP services'), history: L('지난 변경 기록에서 비밀 정보 찾기', 'Secrets in earlier versions'), questions: L('데이터베이스 설정 묻기', 'Asking the database'), cloud: L('클라우드 설정 읽기', 'Reading the cloud account'), 'image-save': L('이미지 꺼내기', 'Fetching the image'), layers: L('이미지 층 읽기', 'Reading the layers'),
  watch: L('파일 감시와 위협 대조', 'Watching files, matching threats'), traffic: L('네트워크 기록 분석', 'Reading recorded traffic'),
  details: L('취약점 상세 정보', 'Vulnerability details'), lookup: L('공개 취약점 조회', 'Looking up vulnerabilities'),
  'ai-review': L('AI 코드 검토', 'AI code review'), 'ai-summary': L('AI 요약', 'AI summary'),
})[s] ?? s ?? '';

/** What the result does not cover, in words. */
export function noteText({ code, detail = '' }) {
  const d = detail ? ` (${detail})` : '';
  return ({
    imported: () => L(`다른 곳에서 가져온 결과입니다${d}. 이 프로그램이 검사한 것이 아니므로 통과한 항목은 없습니다.`, `These findings were imported${d}. This program did not check anything itself, so no requirement passes.`),
    'no-libraries': () => L('라이브러리 목록 파일을 찾지 못했습니다.', 'No list of libraries was found.'),
    'lookup-failed': () => L(`공개 취약점 조회를 끝내지 못했습니다${d}. 라이브러리와 제품 취약점이 빠져 있을 수 있습니다.`, `Looking up public vulnerabilities did not finish${d}. Known vulnerabilities may be missing.`),
    'not-offline': () => L(`오프라인이라 조회하지 못한 프로그램이 있습니다${d}. "취약점 자료" 화면에서 NVD 자료를 받으면 오프라인에서도 조회합니다.`, `Some programs were not looked up because of offline mode${d}. Download the NVD data on the Vulnerability data screen to look them up offline.`),
    'no-set': () => L(`내려받은 자료가 없는 생태계는 조회하지 않았습니다${d}. "취약점 자료" 화면에서 받을 수 있습니다.`, `No downloaded data for${d}: not looked up. Get it on the Vulnerability data screen.`),
    'details-missing': () => L(`상세 정보를 받지 못한 취약점이 있습니다${d}.`, `Details of some vulnerabilities could not be fetched${d}.`),
    kev: () => L(`실제 공격에 쓰이는지는 확인하지 못했습니다${d}.`, `Whether they are exploited in the wild could not be checked${d}.`),
    dns: () => L(`이름을 주소로 바꿀 수 없었습니다${d}.`, `A name could not be resolved${d}.`),
    'nothing-open': () => L('응답하는 장비나 열린 포트가 없었습니다.', 'No device answered and no port was open.'),
    'moved-away': () => L(`다른 사이트로 넘어가 따라가지 않았습니다${d}.`, `The site led elsewhere and was not followed${d}.`),
    'passive-only': () => L('능동 시험은 하지 않았습니다. 대상 설정에서 켤 수 있습니다.', 'Active tests were not run. They can be turned on for the target.'),
    'pages-left': () => L(`페이지 수 한도에 걸려 보지 못한 페이지가 있습니다${d}.`, `Some pages were left out because of the page limit${d}.`),
    'no-input': () => L('입력을 받는 곳을 찾지 못해 시험할 것이 없었습니다.', 'Nothing takes input, so there was nothing to test.'),
    'not-readable': () => L(`읽을 수 없는 파일이나 설정이 있습니다${d}.`, `Some files or settings could not be read${d}.`),
    'needs-admin': () => L(`관리자 권한이 있어야 볼 수 있는 항목은 건너뛰었습니다${d}.`, `Items that need administrator rights were skipped${d}.`),
    'no-package-data': () => L(`이 배포판의 패키지 취약점 자료가 없습니다${d}.`, `There is no vulnerability data for this system’s packages${d}.`),
    'no-git': () => L('Git을 찾지 못해 지난 변경 기록은 보지 못했습니다.', 'Git was not found, so earlier versions were not searched.'),
    'history-cut': () => L(`변경 기록이 길어 일부만 보았습니다${d}.`, `The history is long; only part of it was searched${d}.`),
    'db-rights': () => L(`이 계정의 권한으로 볼 수 없는 설정이 있습니다${d}. 관리 권한이 있는 읽기 계정으로 다시 검사하면 모두 볼 수 있습니다.`, `This account may not see some settings${d}. Check again with an account that may read them.`),
    'cloud-rights': () => L(`이 자격으로 읽을 수 없는 자원이 있습니다${d}. 보안 감사용 읽기 권한이 필요합니다.`, `Some resources could not be read with these credentials${d}. Read access for a security audit is needed.`),
    'baseline-made': () => L(`파일 ${detail}개의 지금 상태를 기준으로 기억했습니다. 다음 검사부터 바뀐 것을 알립니다.`, `The present state of ${detail} file(s) is remembered. From the next check on, changes are told.`),
    'watch-needs-target': () => L('저장한 대상만 파일 상태를 기억합니다. 체크섬 목록을 적으면 바로 견줄 수 있습니다.', 'Only a saved target remembers its files. With a list of checksums they can be compared at once.'),
    'watch-too-many': () => L(`파일이 ${detail}개를 넘어 파일 감시를 하지 않았습니다. 필요 없는 폴더를 빼세요.`, `More than ${detail} files: they were not watched. Leave out folders that do not matter.`),
    'watch-more': () => L(`바뀐 파일이 너무 많아 ${detail}개는 나열하지 않았습니다.`, `${detail} more changed file(s) are not listed.`),
    'no-list': () => L(`목록 파일을 읽을 수 없습니다${d}.`, `The list could not be read${d}.`),
    'empty-list': () => L(`침해 지표 목록에서 해시나 주소를 찾지 못했습니다${d}.`, `The list of indicators holds no hash or address${d}.`),
    'license-unknown': () => L(`라이선스가 적혀 있지 않아 견주지 못한 라이브러리가 ${detail}개 있습니다.`, `The licence of ${detail} librar(ies) is not told, so it was not compared.`),
    'capture-too-big': () => L(`너무 큰 네트워크 기록은 읽지 않았습니다${d}. 512 MB보다 작게 나누세요.`, `A recording was too large to read${d}. Split it into parts below 512 MB.`),
    'not-capture': () => L(`네트워크 기록 형식이 아닙니다${d}.`, `This is no recording of traffic${d}.`),
    'no-api': () => L(`API 설명을 읽을 수 없습니다${d}. OpenAPI나 Swagger JSON이어야 합니다.`, `The API description could not be read${d}. It must be OpenAPI or Swagger JSON.`),
    'api-not-sent': () => L(`자료를 바꿀 수 있는 API 요청 ${detail}개는 보내지 않았습니다.`, `${detail} API request(s) that could change data were not sent.`),
    'rules-off': () => L(`이 프로젝트에서 끈 규칙 ${detail}개는 검사하지 않았습니다.`, `${detail} rule(s) turned off in this project were not checked.`),
    'secret-missing': () => L('이 대상의 비밀번호나 로그인 헤더가 이 컴퓨터에 없어서 로그인하지 않고 검사했습니다. 대상 설정에서 다시 넣으세요.', 'The password or sign-in headers of this target are not on this computer, so it was checked without signing in. Enter them in its settings.'),
    'ai-off': () => L('AI를 쓰지 않도록 되어 있어 AI 검토를 건너뛰었습니다.', 'AI is turned off, so the AI review was skipped.'),
    'ai-failed': () => L(`AI 검토를 끝내지 못했습니다${d}.`, `The AI review did not finish${d}.`),
    'ai-files-left': () => L(`AI가 보지 못한 파일이 있습니다${d}.`, `Some files were not shown to the AI${d}.`),
  })[code]?.() ?? `${code}${d}`;
}
export const targetAddress = (t) => (t?.kind === 'host' ? L('이 컴퓨터', 'This computer') : t?.address ?? '');
/** The largest number among a scan's counts decides its colour. */
export const worst = (counts = {}) => SEVERITIES.find((s) => counts[s] > 0) ?? 'none';
/** The standards a finding or a rule touches, as [id, codes]; the engine sends { id: [code, …] }. */
export const standardsOf = (x) => Object.entries(x.standards ?? {});
