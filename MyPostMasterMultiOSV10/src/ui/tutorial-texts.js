// The texts of the in-app tutorial (src/ui/tutorial.js): chapter names and the title and text of every step,
// Korean and English. Names of menus, buttons and tabs are the ones the app shows (src/i18n/app-texts.js).
import { registerTexts } from '../i18n.js';

const pairs = {
  'tutorial.requestName': ['튜토리얼 요청', 'Tutorial request'],
  // ── chapters
  'tutorial.chapter.start': ['시작 화면', 'Start page'],
  'tutorial.chapter.request': ['요청 만들기', 'Building a request'],
  'tutorial.chapter.response': ['응답 보기', 'Reading the response'],
  'tutorial.chapter.organize': ['컬렉션·환경·기록', 'Collections, environments, history'],
  'tutorial.chapter.tools': ['코드·콘솔·실행기·도구', 'Code, console, Runner, tools'],
  'tutorial.chapter.finish': ['테마와 설정', 'Theme and settings'],
  // ── start page
  'tutorial.welcome.title': ['MyPostMaster', 'MyPostMaster'],
  'tutorial.welcome.text': [
    'API 를 만들고 보내고 시험하는 도구입니다. HTTP·GraphQL·WebSocket·Socket.IO·SSE·MQTT·gRPC 요청을 보내고, 컬렉션과 환경으로 정리하고, 스크립트로 테스트하고, 실행기로 한꺼번에 돌립니다. 이 튜토리얼은 실제 화면을 움직이며 설명하고, 아무 요청도 보내지 않습니다.',
    'A tool to build, send and test APIs: send HTTP, GraphQL, WebSocket, Socket.IO, SSE, MQTT and gRPC requests, organize them in collections and environments, test them with scripts and run them all with the Runner. This tour moves the real window and sends nothing.',
  ],
  'tutorial.actions.title': ['시작하기', 'Get started'],
  'tutorial.actions.text': [
    '새 요청, GraphQL·WebSocket·gRPC·MQTT 요청, 새 컬렉션, 새 환경, 가져오기를 여기서 바로 시작합니다. 시작 화면은 파일 › 시작 화면으로 언제든 다시 엽니다.',
    'Start a new request, a GraphQL, WebSocket, gRPC or MQTT request, a new collection, a new environment or an import right here. File › Start page brings this page back at any time.',
  ],
  'tutorial.samples.title': ['예제 컬렉션', 'Sample collections'],
  'tutorial.samples.text': [
    'HTTP 에코, JSONPlaceholder(CRUD와 변수 연결), GraphQL, 실시간 프로토콜, 테스트 스크립트, CSV 데이터, 성능 시험 예제입니다. 누르면 왼쪽 컬렉션에 더해집니다. 공개 시험 서버를 쓰므로 인터넷이 필요합니다.',
    'HTTP echo, JSONPlaceholder (CRUD with chained variables), GraphQL, the real-time protocols, test scripts, CSV data and performance tests. A click adds one to the collections on the left. They use public test services and need the internet.',
  ],
  'tutorial.toolsCard.title': ['도구', 'Tools'],
  'tutorial.toolsCard.text': [
    '컬렉션 실행기, 성능 테스트, 환경, 쿠키, 보관함, 인증서, 프록시, 요청 캡처, 모의 서버, 모니터, JWT·인코더·해시 같은 도구입니다. 모든 도구는 툴바에도 있습니다.',
    'The Collection Runner, performance tests, environments, cookies, the vault, certificates, proxy, request capture, mock servers, monitors and utilities such as JWT, encoder and hash. Every tool is on the toolbar too.',
  ],
  // ── a request
  'tutorial.newRequest.title': ['새 요청', 'New request'],
  'tutorial.newRequest.text': [
    '툴바의 새 요청(Ctrl+T)은 HTTP 요청 탭을 엽니다. ▾ 를 누르면 GraphQL 요청, WebSocket, Socket.IO, Server-Sent Events, MQTT, gRPC 와 새 컬렉션·환경·작업 공간·API·모의 서버·모니터·플로우를 고릅니다.',
    'New request (Ctrl+T) on the toolbar opens an HTTP request tab. Its ▾ offers a GraphQL request, WebSocket, Socket.IO, Server-Sent Events, MQTT, gRPC and a new collection, environment, workspace, API, mock server, monitor or flow.',
  ],
  'tutorial.urlBar.title': ['메서드와 주소', 'Method and URL'],
  'tutorial.urlBar.text': [
    '왼쪽에서 메서드(GET … PROPFIND, 직접 입력…)를 고르고 주소를 씁니다. {{변수}}는 초록(정의됨)·빨강(없음)으로 표시되고 {{ 를 치면 완성 목록이 나옵니다. cURL 명령을 붙여 넣으면 요청 전체로 바뀝니다.',
    'Pick the method on the left (GET … PROPFIND, or Custom…) and type the URL. {{variables}} are green when defined and red when not; typing {{ lists them. Pasting a cURL command turns it into the whole request.',
  ],
  'tutorial.params.title': ['매개변수', 'Params'],
  'tutorial.params.text': [
    '쿼리 매개변수 표는 주소와 늘 같습니다. 한쪽을 고치면 다른 쪽이 바뀝니다. 주소의 :id 같은 구간은 경로 변수 표에 나옵니다. 체크로 켜고 끄고, 한꺼번에 편집으로 키:값 줄을 씁니다.',
    'The Query params table and the URL stay in sync: change one and the other follows. Segments like :id appear under Path variables. Tick a row on or off, or use Bulk edit for key:value lines.',
  ],
  'tutorial.headers.title': ['헤더', 'Headers'],
  'tutorial.headers.text': [
    '보낼 헤더입니다. 키를 쓰면 흔한 헤더 이름이 제안됩니다. 자동 헤더 보기를 누르면 앱이 더하는 헤더(User-Agent, Accept, X-Request-Token …)가 나오고, 체크를 끄면 보내지 않습니다.',
    'The headers to send; typing a key suggests common names. Show auto-generated headers lists what the app adds (User-Agent, Accept, X-Request-Token …); untick one to leave it out.',
  ],
  'tutorial.body.title': ['본문', 'Body'],
  'tutorial.body.text': [
    'none, form-data(텍스트와 파일), x-www-form-urlencoded, raw(JSON·XML·HTML·JavaScript·텍스트), binary, GraphQL 중에서 고릅니다. 정리 버튼은 JSON·XML 을 보기 좋게 맞춥니다.',
    'Choose none, form-data (text and files), x-www-form-urlencoded, raw (JSON, XML, HTML, JavaScript, text), binary or GraphQL. Beautify lays out JSON and XML.',
  ],
  'tutorial.auth.title': ['인증', 'Authorization'],
  'tutorial.auth.text': [
    '상위에서 상속, 인증 없음, API Key, Bearer, JWT, Basic, Digest, OAuth 1.0, OAuth 2.0, Hawk, AWS Signature, NTLM, Akamai EdgeGrid, ASAP 을 씁니다. OAuth 2.0 은 새 액세스 토큰 받기로 인증 흐름을 실행합니다.',
    'Inherit auth from parent, No Auth, API Key, Bearer, JWT, Basic, Digest, OAuth 1.0, OAuth 2.0, Hawk, AWS Signature, NTLM, Akamai EdgeGrid and ASAP. For OAuth 2.0, Get New Access Token runs the authorization flow.',
  ],
  'tutorial.scripts.title': ['스크립트', 'Scripts'],
  'tutorial.scripts.text': [
    '보내기 전 (Pre-request) 스크립트는 변수와 헤더를 정하고, 받은 뒤 (Post-response · Tests) 스크립트는 pm.test 로 응답을 확인합니다. 오른쪽 스니펫 목록을 누르면 코드가 들어갑니다. 이 요청에는 테스트 두 개가 있습니다.',
    'The Pre-request script sets variables and headers; the Post-response (Tests) script checks the response with pm.test. A click on a snippet on the right inserts its code. This request has two tests.',
  ],
  'tutorial.send.title': ['보내기', 'Send'],
  'tutorial.send.text': [
    '보내기(Ctrl+Enter)로 요청을 보냅니다. ▾ 에는 보내고 응답 저장, 코드 스니펫, cURL 로 복사가 있습니다. 보내는 동안에는 취소로 멈춥니다. 저장(Ctrl+S)은 요청을 컬렉션에 넣습니다.',
    'Send (Ctrl+Enter) sends the request. Its ▾ has Send and download, Code snippet and Copy as cURL. While it is on its way, Cancel stops it. Save (Ctrl+S) puts the request into a collection.',
  ],
  // ── the response
  'tutorial.response.title': ['응답', 'Response'],
  'tutorial.response.text': [
    '상태, 시간, 크기가 위에 나오고 본문은 정리·원본·미리보기·시각화로 봅니다. JSONPath(예: $.json.name)나 XPath 로 거르고, 찾고, 복사하고, 파일로 저장합니다. 튜토리얼은 예시 응답을 보여 줍니다.',
    'Status, time and size are at the top; the body shows as Pretty, Raw, Preview or Visualize. Filter it with JSONPath (e.g. $.json.name) or XPath, search, copy or save it to a file. The tour shows an example response.',
  ],
  'tutorial.testResults.title': ['테스트 결과', 'Test Results'],
  'tutorial.testResults.text': [
    'pm.test 결과가 통과·실패·건너뜀으로 나뉘어 나옵니다. 아래 패널의 테스트 탭에도 같은 결과가 있습니다.',
    'The pm.test results, filtered by Passed, Failed and Skipped. The Tests tab of the bottom panel shows them too.',
  ],
  'tutorial.timeline.title': ['타임라인', 'Timeline'],
  'tutorial.timeline.text': [
    'DNS 조회, TCP 연결, TLS 핸드셰이크, 첫 바이트 대기, 내려받기 시간과 리디렉션, 실제로 보낸 요청, 응답 헤더, TLS 와 인증서를 보여 줍니다.',
    'DNS lookup, TCP handshake, SSL handshake, waiting (TTFB) and download times, the redirects, the request as sent, the response headers and the TLS certificate.',
  ],
  // ── collections, environments, history
  'tutorial.collections.title': ['컬렉션', 'Collections'],
  'tutorial.collections.text': [
    '요청은 컬렉션과 폴더에 저장합니다. 끌어서 옮기고, 오른쪽 클릭으로 요청 추가·폴더 추가·이름 바꾸기·복제·삭제·컬렉션 실행·모의 서버 만들기를 합니다. 컬렉션을 누르면 개요·인증·스크립트·변수·실행 기록이 열립니다.',
    'Requests are saved in collections and folders. Drag them around; right-click for Add request, Add folder, Rename, Duplicate, Delete, Run collection or Mock this collection. A click on a collection opens its Overview, Authorization, Scripts, Variables and Runs.',
  ],
  'tutorial.save.title': ['저장', 'Save'],
  'tutorial.save.text': [
    '저장(Ctrl+S)을 누르면 요청 이름과 저장 위치(컬렉션이나 폴더, + 새 컬렉션)를 묻습니다. 저장한 요청을 고치면 탭에 수정됨이 붙습니다.',
    'Save (Ctrl+S) asks for the request name and where to save it (a collection or folder, or + New collection). An edited saved request shows Edited on its tab.',
  ],
  'tutorial.environments.title': ['환경', 'Environments'],
  'tutorial.environments.text': [
    '환경은 개발·운영처럼 같은 변수에 다른 값을 둡니다. 초기 값 (공유)은 내보낼 때 함께 가고, 현재 값 (로컬)은 이 컴퓨터에서만 쓰입니다. 비밀 변수는 가려집니다. 전역 변수도 여기서 엽니다.',
    'An environment gives the same variables other values (dev, prod …). The Initial value (shared) is exported; the Current value (local) is used on this computer only. Secret variables are masked. Globals open here too.',
  ],
  'tutorial.envPicker.title': ['활성 환경', 'Active environment'],
  'tutorial.envPicker.text': [
    '탭 줄 오른쪽에서 활성 환경을 고릅니다. 변수는 로컬 → 데이터 → 환경 → 컬렉션 → 전역 순서로 찾습니다. 눈 모양 버튼은 환경 빠르게 보기입니다.',
    'Choose the active environment at the right of the tab strip. Variables resolve local → data → environment → collection → global. The eye button is the Environment quick look.',
  ],
  'tutorial.history.title': ['기록', 'History'],
  'tutorial.history.text': [
    '보낸 요청이 날짜별로 남습니다. 누르면 그때의 응답과 함께 다시 열리고, 컬렉션에 저장…으로 컬렉션에 넣습니다. 기록 지우기는 파일 메뉴에 있습니다.',
    'Every sent request is kept here by day. A click reopens it with its response; Save to a collection… puts it into a collection. Clear history is in the File menu.',
  ],
  // ── tools
  'tutorial.code.title': ['코드 스니펫', 'Code snippet'],
  'tutorial.code.text': [
    '오른쪽 패널의 코드 탭은 지금 요청을 cURL, fetch, Axios, Python, Go, Java, C#, PHP, Ruby, Rust, Swift, Kotlin, PowerShell … 34가지 코드로 보여 줍니다. 변수 값 넣기와 코드 옵션, 큰 창으로가 있습니다.',
    'The Code tab of the right panel shows the request as cURL, fetch, Axios, Python, Go, Java, C#, PHP, Ruby, Rust, Swift, Kotlin, PowerShell … 34 variants, with Resolve variables, Snippet options and Open in a window.',
  ],
  'tutorial.console.title': ['콘솔', 'Console'],
  'tutorial.console.text': [
    '보낸 모든 요청이 요청·응답 헤더와 본문과 함께 남고, 스크립트의 console.log 도 나옵니다. 로그·정보·경고·오류로 거르고 검색합니다. 메시지·테스트·정보 탭도 아래 패널에 있습니다.',
    'Every request is logged with its request and response headers and bodies, next to console.log of scripts. Filter by Log, Info, Warning and Error, and search. Messages, Tests and Info are tabs of the bottom panel too.',
  ],
  'tutorial.runner.title': ['컬렉션 실행기', 'Collection Runner'],
  'tutorial.runner.text': [
    '컬렉션 실행(Ctrl+R)은 컬렉션이나 폴더의 요청을 순서대로 보냅니다. 반복 횟수, 요청 사이 지연, 데이터 파일(CSV / JSON), 환경을 정하고 실행 순서를 바꿉니다. 결과는 반복마다 나오고 결과 내보내기로 저장합니다.',
    'Run collection (Ctrl+R) sends a collection or folder in order. Set the Iterations, the Delay, a Data file (CSV / JSON) and the Environment, and change the Run order. Results come by iteration; Export results saves them.',
  ],
  'tutorial.toolbar.title': ['툴바의 도구', 'Tools on the toolbar'],
  'tutorial.toolbar.text': [
    '모든 도구는 툴바 버튼입니다: 가져오기·내보내기, 보내기, 실행기, 성능 테스트, 코드, 환경·전역·쿠키·보관함·인증서·프록시·토큰, 콘솔, 문서, 요청 캡처, 모의 서버, 모니터, API, 플로우, JWT·인코더·해시·타임스탬프·JSONPath·비교·동적 변수, 작업 공간.',
    'Every tool is a toolbar button: import and export, send, the Runner, performance tests, code, environments, globals, cookies, vault, certificates, proxy, tokens, the console, documentation, capture, mock servers, monitors, APIs, flows, JWT, encoder, hash, timestamp, JSONPath, compare, dynamic variables and workspaces.',
  ],
  'tutorial.envWindow.title': ['환경 관리', 'Manage environments'],
  'tutorial.envWindow.text': [
    '도구 창은 따로 뜹니다. 환경 관리에서는 환경을 만들고, 복제하고, 색을 정하고, 내보내고, 활성으로 바꿉니다.',
    'Tool windows open on their own. Manage environments creates, duplicates, colours, exports and activates environments.',
  ],
  'tutorial.mocks.title': ['모의 서버', 'Mock servers'],
  'tutorial.mocks.text': [
    '모의 서버는 컬렉션 요청에 저장한 예시로 대답하는 가짜 서버입니다. 데스크톱에서는 실제 로컬 포트에서, 웹에서는 앱 안에서 응답합니다. 모니터, API, 플로우, 캡처도 사이드바에 있습니다.',
    'A mock server answers with the examples saved on a collection\'s requests: on a real local port in the desktop app, inside the app on the web. Monitors, APIs, flows and captures are in the sidebar too.',
  ],
  // ── finish
  'tutorial.theme.title': ['테마', 'Theme'],
  'tutorial.theme.text': [
    '팔레트 버튼은 테마를 무작위로 바꾸고, ▾ 는 다크·라이트 테마 목록과 직접 만드는 테마를 엽니다.',
    'The palette button picks a random theme; its ▾ opens the dark and light themes and your own.',
  ],
  'tutorial.language.title': ['한국어 · English', 'English · 한국어'],
  'tutorial.language.text': [
    '국기 버튼(Ctrl+Alt+L)은 화면 언어를 한국어와 영어 사이에서 바꿉니다.',
    'The flag button (Ctrl+Alt+L) switches the interface between English and Korean.',
  ],
  'tutorial.settings.title': ['설정', 'Settings'],
  'tutorial.settings.text': [
    '설정(Ctrl+,)은 일반, 요청, 편집기, 네트워크, 데이터, 테마, 글꼴, 시작 화면, 배경, 단축키 탭으로 나뉩니다. 요청 탭의 값은 요청마다 설정 탭에서 따로 바꿀 수 있습니다.',
    'Settings (Ctrl+,) has the tabs General, Requests, Editor, Network, Data, Theme, Font, Start page, Background and Shortcuts. Each request can override the Requests values on its own Settings part.',
  ],
  'tutorial.finish.title': ['끝', 'Done'],
  'tutorial.finish.text': [
    '튜토리얼은 툴바 오른쪽 버튼이나 도움말 › 튜토리얼(Shift+F1)로 다시 봅니다. 도움말 메뉴에는 사용 설명서와 튜토리얼 문서도 있습니다.',
    'See the tour again with the button at the right of the toolbar or Help › Tutorial (Shift+F1). The Help menu also has the User\'s guide and the Tutorial document.',
  ],
};

export const ko = {};
export const en = {};
for (const [key, [k, e]] of Object.entries(pairs)) { ko[key] = k; en[key] = e; }
registerTexts({ ko, en });
