// npm run tutorial:video — the tutorial video: every feature of MyPostMaster shown with examples, one chapter after
// another, in the real app (the web build in headless Edge, the E2E harness) against the local test servers and the
// built-in sample collections. Each chapter puts a caption on the screen (title + what it shows), plays its scene
// live (requests sent, tests run, a load test charted …) and holds while the caption is read. No narration.
//
//   1. Recording: CDP Page.startScreencast — every frame the page paints, with its time.
//   2. Encoding: ffmpeg (concat demuxer: each frame held until the next) → H.264 MP4, 30 fps, faststart.
//   Output: doc/video/MyPostMaster-Tutorial[.en].mp4, a copy in the project root, and a JSON of the chapter times.
//
// Options: --lang ko|en (default ko) · --only <regex> (chapters whose id matches) · --preview (one PNG per chapter
// in test-results/video/, no video — fast, to check the scenes) · --out <dir>.
// Only data the script makes: the browser has its own temporary profile; nothing of the user's is opened.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';
import { startServers, stopServers } from '../test/servers/run.mjs';
import { GUIDE, HELPERS, R, TUTORIAL } from './doc-scenes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback; };
const lang = opt('lang', 'ko') === 'en' ? 'en' : 'ko';
const only = opt('only', '') ? new RegExp(opt('only', '')) : null;
const preview = argv.includes('--preview');
const outDir = path.resolve(root, opt('out', path.join('doc', 'video')));
const WIDTH = 1440;
const HEIGHT = 900;
const FPS = 30;
const baseName = lang === 'en' ? 'MyPostMaster-Tutorial.en' : 'MyPostMaster-Tutorial';

/** The scenes the guide has not: one request measured, the listeners, a sample load test on its mock, the samples. */
const EXTRA = {
  intro: `await T.reset(); A.app.updateSettings({ showStartPage: true }); await T.frames(4); await T.sleep(600);`,
  samples: `await T.reset(); await T.frames(2); document.querySelector('.start-samples')?.scrollIntoView({ block: 'center' }); await T.sleep(800);`,
  testsSample: `await T.reset({ start: false }); D.panels(); const c = await A.services().addSample('tests'); const it = c.item.find((x) => x.name === 'JSON body checks'); A.app.openItem(c.info._postman_id, it.id, { preview: false }); await T.frames(3);
    T.press('[data-rq-part="scripts"]', T.pane()); await T.frames(2); T.press('[data-rq-script="test"]', T.pane()); await T.sleep(600);`,
  dataSample: `await T.reset({ start: false }); D.panels(); const c = await A.services().addSample('data'); const tab = A.services().openRunner({ collectionId: c.info._postman_id }); await T.frames(2);
    await T.sleep(500); T.press('[data-run-sample-data]', T.pane()); await T.sleep(800);
    // the sample made its own environment active: the next scenes use the local one
    A.workspace.setActiveEnvironment(D.ids.env);`,
  perfRequest: `await T.reset({ start: false }); D.panels(); await T.newRequest(U.http + '/get?user={{user}}&n={{n}}'); await T.sleep(500);
    await A.run('performanceRequest'); await T.until(() => T.tab()?.kind === 'runner', 5000, 'runner'); const tab = T.tab(); await T.sleep(700);
    Object.assign(tab.config, { dataText: 'user;n\\nann;1\\nbob;2\\ncy;3\\n', dataName: 'users.csv', dataDelimiter: ';', users: 5, rampUpSec: 2, durationSec: 8, timerMode: 'uniform', timerMs: 80, timerRange: 120, assertStatus: '2xx', assertMaxMs: 2000, thresholds: { p95Ms: 500, errorRatePct: 1, minApdex: 0.8 } });
    tab.view.redraw(); T.set(T.q('[data-run-set="dataDelimiter"]'), ';'); await T.sleep(1500);
    T.press('[data-run-go]', T.pane()); await T.until(() => tab.run?.status === 'finished', 30000, 'load'); await T.sleep(800);`,
  perfReport: `const tab = T.tab(); if (tab?.kind !== 'runner') return; T.press('[data-perf-view="report"]', T.pane()); await T.sleep(1800); T.press('[data-perf-view="aggregate"]', T.pane()); await T.sleep(1500);`,
  perfGraphs: `const tab = T.tab(); if (tab?.kind !== 'runner') return; T.press('[data-perf-view="graphs"]', T.pane()); await T.sleep(1200); const body = T.q('.runner-right'); for (let y = 0; y < 3; y++) { body.scrollBy({ top: 420, behavior: 'smooth' }); await T.sleep(1100); }`,
  perfTree: `const tab = T.tab(); if (tab?.kind !== 'runner') return; T.q('.runner-right').scrollTop = 0; T.press('[data-perf-view="tree"]', T.pane()); await T.sleep(800); T.qa('[data-perf-sample]')[2]?.click(); await T.sleep(1200); T.press('[data-perf-view="errors"]', T.pane()); await T.sleep(1200);`,
  perfShop: `await T.reset({ start: false }); D.panels(); const c = await A.services().addSample('perfShop'); const tab = A.services().openRunner({ collectionId: c.info._postman_id, performance: true }); await T.frames(2); await T.sleep(1200);
    tab.config.durationSec = 10; tab.config.rampUpSec = 3; tab.view.redraw(); await T.sleep(400); T.press('[data-run-go]', T.pane()); await T.sleep(5000); T.press('[data-perf-view="graphs"]', T.pane());
    await T.until(() => tab.run?.status === 'finished', 40000, 'load'); T.press('[data-perf-view="summary"]', T.pane()); await T.sleep(800);`,
  outro: `await T.reset(); await T.frames(3); await T.sleep(600);`,
};
const scene = (key) => EXTRA[key] ?? GUIDE[key] ?? TUTORIAL[key];

/** The chapters, in order: [id, scene, Korean title, Korean text, English title, English text]. */
const CHAPTERS = [
  ['intro', 'intro', 'MyPostMaster 튜토리얼', 'API 를 만들고 보내고 시험하는 도구입니다. 이 영상은 예제로 모든 기능을 차례로 보여 줍니다.', 'The MyPostMaster tutorial', 'A tool to build, send and test APIs. This video shows every feature, one example at a time.'],
  ['start', 'samples', '시작 화면과 예제', '시작 화면의 예제 컬렉션 카드로 Echo·CRUD·GraphQL·실시간·테스트 스크립트·httpbin·CSV 데이터·성능 시험 예제를 바로 더합니다.', 'Start page and samples', 'The sample collections card adds ready-made examples: Echo, CRUD, GraphQL, real-time, test scripts, httpbin, CSV data and performance tests.'],
  ['layout', 'layout', '화면 구성', '메뉴 막대가 제목 표시줄입니다. 툴바, 왼쪽 사이드바(컬렉션·환경·기록 …), 오른쪽 패널(문서·코드·정보·변수), 아래 패널(콘솔·메시지·테스트).', 'The window', 'The menu bar is the title bar; then the toolbar, the sidebar (collections, environments, history …), the right panel (docs, code, info, variables) and the bottom panel (console, messages, tests).'],
  ['first-request', 'first-request', '첫 요청 보내기', '주소를 넣고 보내기(Ctrl+Enter)를 누르면 응답의 상태·시간·크기와 본문이 나옵니다.', 'Your first request', 'Type an address and press Send (Ctrl+Enter): the status, time, size and body of the response appear.'],
  ['params', 'params', '쿼리 매개변수', '주소의 ?a=1&b=2 는 매개변수 표와 서로 맞춰집니다. 경로 변수 :id 도 표로 채웁니다.', 'Query parameters', 'The ?a=1&b=2 of the address and the Params table follow each other; path variables like :id are filled in a table too.'],
  ['headers', 'headers', '헤더', '헤더를 표로 넣고, 앱이 자동으로 붙이는 헤더도 보고 끌 수 있습니다.', 'Headers', 'Add headers in a table; the headers the app adds by itself are shown and can be switched off.'],
  ['body', 'body', '본문', 'JSON·XML·텍스트, form-data(파일 포함), x-www-form-urlencoded, 바이너리, GraphQL 본문을 보냅니다.', 'Bodies', 'Send JSON, XML or text, form-data (with files), x-www-form-urlencoded, binary or GraphQL bodies.'],
  ['auth', 'auth', '인증', 'Basic·Bearer·API 키·Digest·OAuth 1.0/2.0·Hawk·AWS·NTLM·Akamai·ASAP·JWT … 폴더와 컬렉션에서 물려받기도 합니다.', 'Authorization', 'Basic, Bearer, API key, Digest, OAuth 1.0 and 2.0, Hawk, AWS, NTLM, Akamai, ASAP, JWT … inherited from folders and collections.'],
  ['environment', 'environment', '환경', '환경마다 변수의 초기값과 현재값을 둡니다. 위쪽 선택기로 환경을 바꿉니다.', 'Environments', 'Each environment holds variables with an initial and a current value; switch environments with the picker at the top.'],
  ['variables', 'variables', '변수', '{{변수}} 는 초록(있음)·빨강(없음)으로 보이고, 마우스를 올리면 값과 범위가 나옵니다. 변수 패널에서 바로 고칩니다.', 'Variables', '{{variables}} show green when known and red when not; hover for the value and scope, edit them in the Variables panel.'],
  ['vault', 'vault', '보관함', '비밀 값은 암호로 잠그는 보관함에 두고 {{vault:키}} 로 씁니다.', 'The vault', 'Keep secrets in the password-locked vault and use them as {{vault:key}}.'],
  ['scripts', 'scripts', '스크립트', '요청 전·후 스크립트에서 pm API 로 변수를 정하고, 요청을 바꾸고, 다른 요청을 보냅니다.', 'Scripts', 'Pre-request and post-response scripts use the pm API: set variables, change the request, send other requests.'],
  ['tests', 'tests', '테스트', 'pm.test 와 pm.expect 로 응답을 검사하고, 결과는 테스트 탭과 아래 패널에 모입니다.', 'Tests', 'pm.test and pm.expect check the response; the results gather in the Tests part and the bottom panel.'],
  ['tests-sample', 'testsSample', '테스트 스크립트 예제', '예제 컬렉션 "Test scripts — assertions cookbook" 에 상태·JSON·스키마·변수 연결·HMAC 서명 예가 있습니다.', 'Test script samples', 'The sample "Test scripts — assertions cookbook" has recipes for status, JSON, schema, chained variables and an HMAC signature.'],
  ['response', 'response', '응답 보기', '보기 좋게·원본·미리 보기, JSONPath 필터, 헤더·쿠키, 시각화가 있습니다.', 'The response', 'Pretty, raw and preview views, a JSONPath filter, headers, cookies and the visualizer.'],
  ['timeline', 'timeline', '시간 구성', 'DNS·연결·TLS·첫 바이트·내려받기로 응답 시간이 어디에 쓰였는지 봅니다.', 'The timeline', 'DNS, connect, TLS, first byte and download show where the time went.'],
  ['save', 'save', '컬렉션에 저장', '요청을 이름과 함께 컬렉션·폴더에 저장합니다.', 'Saving to a collection', 'Save a request with a name into a collection or folder.'],
  ['collection', 'collection', '컬렉션', '컬렉션에 개요·인증·스크립트·변수·실행 기록이 있고, 폴더로 나눕니다.', 'Collections', 'A collection has an overview, auth, scripts, variables and its runs, and folders inside.'],
  ['example', 'example', '예시 응답', '응답을 예시로 저장해 문서와 모의 서버에 씁니다.', 'Examples', 'Save a response as an example for the docs and the mock servers.'],
  ['history', 'history', '기록', '보낸 요청이 응답과 함께 기록에 남아 다시 엽니다.', 'History', 'Every sent request is kept with its response and can be opened again.'],
  ['code', 'code', '코드 스니펫', 'cURL·JavaScript·Python·Go·Java·C# … 34가지로 요청을 코드로 만듭니다.', 'Code snippets', 'Turn a request into code in 34 targets: cURL, JavaScript, Python, Go, Java, C# …'],
  ['import', 'import', '가져오기', '컬렉션 파일, OpenAPI, cURL, HAR, 환경·덤프를 파일·글·주소로 가져옵니다.', 'Import', 'Import collection files, OpenAPI, cURL, HAR, environments and dumps from a file, text or an address.'],
  ['export', 'export', '내보내기', '컬렉션·환경·전체 데이터를 v2.1·v2.0·OpenAPI·cURL·HAR 로 내보냅니다.', 'Export', 'Export collections, environments or everything as v2.1, v2.0, OpenAPI, cURL or HAR.'],
  ['docs', 'docs', '문서', '컬렉션 설명과 예시로 API 문서를 만들고 인쇄합니다.', 'Documentation', 'The collection\'s descriptions and examples make its API documentation, ready to print.'],
  ['runner', 'runner', '컬렉션 실행기', '컬렉션을 반복 실행하고 반복별 결과와 테스트를 봅니다.', 'The Collection Runner', 'Run a collection for a number of iterations and see the results and tests of each.'],
  ['data', 'dataSample', 'CSV 데이터로 실행', '데이터 파일의 줄마다 한 번씩 실행하고, 열은 {{변수}} 가 됩니다. 예제는 posts.csv 를 함께 줍니다.', 'Runs from CSV data', 'One iteration per row of the data file, its columns become {{variables}}; the sample comes with posts.csv.'],
  ['perf-request', 'perfRequest', '요청 하나의 성능 측정', '요청 › 이 요청 성능 측정. JMeter 처럼 스레드 그룹·타이머·CSV 데이터 세트·어설션·통과 기준을 정하고 부하를 줍니다.', 'Measuring one request', 'Request › Measure this request\'s performance: a thread group, timers, a CSV data set, assertions and pass criteria, like JMeter.'],
  ['perf-report', 'perfReport', '요약·집계 보고서', 'JMeter 의 Summary Report·Aggregate Report 와 같은 열: 표본 수, 평균, 중앙값, 90·95·99% 라인, 오류율, 처리량, KB/초.', 'Summary and aggregate reports', 'The columns of JMeter\'s Summary and Aggregate Reports: samples, average, median, 90/95/99 % lines, errors, throughput, KB/s.'],
  ['perf-graphs', 'perfGraphs', '성능 그래프', '시간별 응답 시간, 활성 사용자, 초당 트랜잭션, 초당 응답 코드, 받은 데이터, 응답 시간 분포.', 'Performance graphs', 'Response times over time, active threads, transactions and codes per second, bytes received, the time distribution.'],
  ['perf-tree', 'perfTree', '결과 트리와 오류', '샘플 하나하나의 코드·시간·크기·실패 이유를 보고, 응답 코드와 실패 이유를 모아 봅니다. HTML·CSV·JTL 로 저장합니다.', 'Results tree and errors', 'Every sample with its code, times, sizes and failure; the codes and failure messages in totals. Save as HTML, CSV or JTL.'],
  ['perf-shop', 'perfShop', '성능 예제: 모의 서버 부하 시험', '"Performance — shop API" 예제는 자기 모의 서버를 띄워 20명이 부하를 줍니다. 인터넷이 필요 없습니다.', 'A performance sample on a mock', 'The "Performance — shop API" sample starts its own mock server and loads it with 20 users — no internet needed.'],
  ['mock', 'mock', '모의 서버', '저장한 예시로 대답하는 서버를 띄워, 서버가 없어도 API 를 씁니다.', 'Mock servers', 'Start a server that answers with the saved examples: use an API before it exists.'],
  ['monitor', 'monitor', '모니터', '컬렉션을 정해진 간격으로 실행하고 결과를 쌓습니다.', 'Monitors', 'Run a collection on a schedule and keep the results.'],
  ['flow', 'flow', '플로우', '요청·조건·변수·대기·기록 블록을 이어 작업 흐름을 만듭니다.', 'Flows', 'Chain request, condition, variable, delay and log blocks into a workflow.'],
  ['api', 'api', 'API 정의', 'OpenAPI·AsyncAPI·RAML·GraphQL·proto 정의를 쓰고 개요를 보고, 컬렉션을 만듭니다.', 'API definitions', 'Write OpenAPI, AsyncAPI, RAML, GraphQL or proto definitions, see their outline and make collections from them.'],
  ['graphql', 'graphql', 'GraphQL', '스키마를 가져와 탐색기에서 필드를 고르고, 자동 완성으로 쿼리를 씁니다.', 'GraphQL', 'Fetch the schema, pick fields in the explorer and write queries with completion.'],
  ['websocket', 'websocket', 'WebSocket', '연결하고 메시지를 주고받으며, 저장한 메시지를 다시 보냅니다.', 'WebSocket', 'Connect, send and receive messages, and send saved messages again.'],
  ['socketio', 'socketio', 'Socket.IO', '이벤트 이름과 확인 응답(ack)을 정해 보냅니다.', 'Socket.IO', 'Send events with a name and wait for the acknowledgement.'],
  ['sse', 'sse', 'Server-Sent Events', '서버가 보내는 이벤트를 차례로 받습니다.', 'Server-Sent Events', 'Receive the events a server streams.'],
  ['mqtt', 'mqtt', 'MQTT', '주제를 구독하고 QoS 를 골라 발행합니다.', 'MQTT', 'Subscribe to topics and publish with a QoS.'],
  ['grpc', 'grpc', 'gRPC', 'proto 파일이나 서버 리플렉션으로 서비스를 읽고 메서드를 호출합니다.', 'gRPC', 'Read the services from a proto file or server reflection and call a method.'],
  ['cookies', 'cookies', '쿠키', '도메인별 쿠키를 보고 더하고 고칩니다.', 'Cookies', 'See, add and edit cookies per domain.'],
  ['certificates', 'certificates', '인증서', '클라이언트 인증서와 CA 인증서를 호스트별로 둡니다.', 'Certificates', 'Client certificates and CA certificates per host.'],
  ['proxy', 'proxy', '프록시', '시스템 프록시나 직접 정한 프록시를 씁니다.', 'Proxies', 'Use the system proxy or one you set.'],
  ['capture', 'capture', '요청 캡처', '앱이 프록시가 되어 다른 프로그램의 요청을 받아 적습니다.', 'Request capture', 'The app becomes a proxy and records the requests of other programs.'],
  ['console', 'console', '콘솔', '보낸 요청과 스크립트의 console.log 를 자세히 봅니다.', 'The console', 'Every request sent and every console.log of the scripts, in detail.'],
  ['utilities', 'utilities', '도구', 'JWT 디코더, 인코더, 해시·HMAC, 타임스탬프, JSONPath, 응답 비교.', 'Utilities', 'A JWT decoder, encoders, hashes and HMAC, timestamps, JSONPath, response comparison.'],
  ['dynamic', 'dynamic', '동적 변수', '{{$guid}}, {{$randomInt}}, {{$isoTimestamp}} … 보낼 때마다 새 값입니다.', 'Dynamic variables', '{{$guid}}, {{$randomInt}}, {{$isoTimestamp}} … a new value every time.'],
  ['workspaces', 'workspaces', '작업 공간', '작업 공간마다 컬렉션·환경·기록이 따로 있습니다.', 'Workspaces', 'Each workspace has its own collections, environments and history.'],
  ['settings', 'settings', '설정', '요청·편집기·네트워크·데이터·테마·글꼴·시작 화면·배경을 정합니다.', 'Settings', 'Requests, editor, network, data, theme, font, start page and background.'],
  ['shortcuts', 'shortcuts', '단축키', '모든 단축키를 한눈에 봅니다.', 'Shortcuts', 'Every shortcut at a glance.'],
  ['print', 'print', '인쇄', '요청·응답·문서를 미리 보고 인쇄합니다.', 'Printing', 'Preview and print requests, responses and documentation.'],
  ['outro', 'outro', '끝', '도움말 › 사용 설명서와 튜토리얼 문서에 더 자세한 설명이 있습니다.', 'The end', 'Help › User\'s guide and the tutorial document explain more.'],
];

const OVERLAY = String.raw`(() => {
  let box = document.getElementById('video-caption');
  if (!box) {
    box = document.createElement('div');
    box.id = 'video-caption';
    box.style.cssText = 'position:fixed;left:50%;bottom:34px;transform:translateX(-50%);max-width:1180px;z-index:2147483647;pointer-events:none;background:rgba(18,20,38,.88);color:#fff;border-radius:14px;padding:14px 22px 16px;box-shadow:0 10px 30px rgba(0,0,0,.35);font:15px/1.5 system-ui,"Segoe UI","Malgun Gothic",sans-serif;transition:opacity .25s';
    document.body.append(box);
  }
  window.__caption = (n, total, title, text) => {
    box.innerHTML = '<div style="display:flex;align-items:baseline;gap:12px"><b style="font-size:19px">' + title + '</b><span style="margin-left:auto;opacity:.6;font-size:13px">' + n + ' / ' + total + '</span></div><div style="margin-top:4px;opacity:.92">' + text + '</div>';
    box.style.opacity = '1';
  };
  window.__captionHide = () => { box.style.opacity = '0'; };
})(); 1`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Seconds a caption stays readable: by its length (Korean reads a little slower per character). */
const readTime = (text) => Math.max(3.5, Math.min(9, text.length / (lang === 'ko' ? 11 : 16)));

function ffmpegPath() {
  const found = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  return found.status === 0 ? found.stdout.split(/\r?\n/)[0].trim() : null;
}

const chapters = CHAPTERS.filter(([id]) => !only || only.test(id));
const ffmpeg = preview ? null : ffmpegPath();
if (!preview && !ffmpeg) { console.error('[tutorial:video] ffmpeg is needed (or use --preview)'); process.exit(1); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypm-video-'));
const previewDir = path.join(root, 'test-results', 'video');
if (preview) fs.mkdirSync(previewDir, { recursive: true });
const { urls } = await startServers();
const app = new WebApp({ width: WIDTH, height: HEIGHT });
app.urls = urls;
const frames = [];
const marks = [];
let failed = 0;
try {
  await app.start();
  const proto = fs.readFileSync(path.join(root, 'test', 'servers', 'echo.proto'), 'utf8');
  await app.run(`window.__proto = ${JSON.stringify(proto)}; return 1;`);
  await app.main.eval(HELPERS);
  await app.run(`await T.reset(); A.app.updateSettings({ language: ${JSON.stringify(lang)}, theme: 'paper', showWelcome: false, showStartPage: true }); await T.frames(3); await window.__d.setup(${JSON.stringify(lang)}); return 1;`, 30000);
  await app.main.eval(OVERLAY);
  let t0 = 0;
  if (!preview) {
    app.main.on('Page.screencastFrame', (frame) => {
      const at = frame.metadata.timestamp;
      if (!t0) t0 = at;
      const file = path.join(work, `f${String(frames.length).padStart(6, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(frame.data, 'base64'));
      frames.push({ file, at: at - t0 });
      app.main.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
    });
    await app.main.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
  }
  const clock = () => (frames.length ? frames.at(-1).at : 0);
  for (const [index, [id, key, koTitle, koText, enTitle, enText]] of chapters.entries()) {
    const title = lang === 'en' ? enTitle : koTitle;
    const text = lang === 'en' ? enText : koText;
    process.stdout.write(`[tutorial:video] ${String(index + 1).padStart(2)}/${chapters.length} ${id} … `);
    const started = Date.now();
    try {
      // the caption first, then the scene plays under it
      await app.run(`window.__caption(${index + 1}, ${chapters.length}, ${JSON.stringify(esc(title))}, ${JSON.stringify(esc(text))}); return 1;`);
      marks.push({ id, title, start: clock() });
      const script = scene(key);
      if (!script) throw new Error(`no scene ${key}`);
      await app.run(R(`${script}; window.__caption(${index + 1}, ${chapters.length}, ${JSON.stringify(esc(title))}, ${JSON.stringify(esc(text))});`), 120000);
      await app.run('await T.frames(3); return 1;');
      const spent = (Date.now() - started) / 1000;
      if (preview) {
        const shot = await app.main.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(previewDir, `${String(index + 1).padStart(2, '0')}-${id}.png`), Buffer.from(shot.result.data, 'base64'));
      } else {
        // hold until the caption has been readable long enough (the scene's own time counts)
        const hold = Math.max(1.2, readTime(text) - spent * 0.5);
        await new Promise((r) => setTimeout(r, hold * 1000));
      }
      console.log(`ok (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed += 1;
      console.log(`FAILED: ${String(error.message).split('\n')[0]}`);
    }
    app.takeErrors();
  }
  if (!preview) {
    await new Promise((r) => setTimeout(r, 1500));
    await app.main.send('Page.stopScreencast');
  }
} finally {
  await app.stop();
  await stopServers();
}

if (failed) console.error(`[tutorial:video] ${failed} chapter(s) failed`);
if (preview) {
  console.log(`[tutorial:video] preview: ${chapters.length - failed} pictures in ${path.relative(root, previewDir)}`);
} else {
  if (frames.length < 2) { console.error('[tutorial:video] no frames recorded'); process.exit(1); }
  // concat list: each frame lasts until the next one; the last one 2 s
  const list = frames.map((f, i) => `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(1 / FPS, (frames[i + 1]?.at ?? f.at + 2) - f.at).toFixed(4)}`).join('\n');
  const listFile = path.join(work, 'frames.txt');
  fs.writeFileSync(listFile, `${list}\nfile '${frames.at(-1).file.replace(/\\/g, '/')}'\n`);
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${baseName}.mp4`);
  const enc = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `fps=${FPS},scale=${WIDTH}:${HEIGHT}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-movflags', '+faststart', out], { stdio: 'inherit' });
  if (enc.status !== 0) { console.error('[tutorial:video] ffmpeg failed'); process.exit(1); }
  fs.writeFileSync(path.join(outDir, `${baseName}.chapters.json`), JSON.stringify({ lang, duration: frames.at(-1).at + 2, chapters: marks.map((m) => ({ ...m, start: Number(m.start.toFixed(2)) })) }, null, 2));
  fs.copyFileSync(out, path.join(root, `${baseName}.mp4`));
  const mb = (fs.statSync(out).size / 1048576).toFixed(1);
  console.log(`[tutorial:video] ${path.relative(root, out)} (${mb} MB, ${(frames.at(-1).at / 60).toFixed(1)} min, ${frames.length} frames) and ${baseName}.mp4 in the project root`);
}
fs.rmSync(work, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
