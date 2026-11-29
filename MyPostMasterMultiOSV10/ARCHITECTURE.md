# MyPostMaster 구조 (Architecture)

개발자를 위한 문서입니다. 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md), 네트워크 엔진의 명령과 이벤트는 [dev/ENGINE-API.md](dev/ENGINE-API.md), 데이터 형식은 [dev/DATA-MODEL.md](dev/DATA-MODEL.md)를 보세요.

## 1. 한눈에

**화면은 JavaScript(Vite, 프레임워크 없음) + CodeMirror 6, 데스크톱의 네트워크는 Rust(Tauri 2)** 입니다. 같은 페이지가 데스크톱 앱과 웹 판에서 돌고, 네트워크와 파일을 다루는 곳만 갈라집니다(데스크톱: Tauri 명령 / 웹: `fetch`·브라우저 WebSocket·IndexedDB). 데이터는 Postman 의 형식(Collection v2.1, 환경, 전역)을 그대로 안에서도 써서, 가져오기·내보내기가 거의 손실 없고 스크립트가 기대하는 모양 그대로입니다.

```text
 ┌──────────── 셸 (src/app.js, popup.js, ui/*) ─────────────┐
 │ 메뉴·툴바·패널·탭·시작 화면·튜토리얼·OS 창 팝업 ·테마·한/영 │
 ├── 뷰 (src/views) ──┬── 패널 (src/panels) ──┬── 도구 창 ───┤
 │ 요청·응답·실시간·… │ 사이드바·오른쪽·아래    │ toolwin.js   │
 ├────────────── 서비스 (src/app/services.js) ───────────────┤
 ├─ 실행 (src/runner) ─ 런타임 (src/runtime) ─ 프로토콜 (src/protocols) ─┤
 ├─ 네트워크: src/net/http.js ─┬─ 데스크톱: src-tauri/src/net (Rust) ──┤
 │                             └─ 웹: fetch / WebSocket                 │
 ├─ 저장: workspace/ + domain/store.js ─ 데스크톱 파일 / 웹 IndexedDB ───┤
 └─ 변환: domain/convert (가져오기·내보내기), domain/codegen (코드) ─────┘
```

## 2. 층

| 층 | 위치 | 하는 일 |
| --- | --- | --- |
| 셸 | `src/app.js`, `src/popup.js`, `src/ui/*`, `src/themes.js`, `src/*.css` | 명령(`commands`), 메뉴(`MENUS`·`SUBMENUS`), 툴바(`TOOLBAR` — 모든 도구는 툴바 버튼), 탭(미리보기 탭, 세션 복원), 패널 배치, 상태 표시줄, 시작 화면(`ui/startpage.js`, 카드 `ui/startboard.js`), 단축키, 테마, 한/영(`src/i18n.js`, `src/i18n/*`), 튜토리얼(`ui/tutorial.js` + `ui/tutorial-texts.js`), 팝업(설정·정보·확인·오류·진행·메뉴·시작 안내) |
| 뷰 | `src/views/*.js` (`index.js` 의 `TAB_VIEWS`) | 탭 종류마다 하나: `request`(메서드·주소·매개변수·인증·헤더·본문·스크립트·설정, `authform.js`, `graphql.js`, `snippets.js`), `response`, `realtime`(WebSocket·Socket.IO·SSE·MQTT·gRPC), `collection`·폴더, `environment`, `example`, `runner`(실행기·성능 테스트), `mock`, `monitor`, `api`, `flow`, `capture`, `docs`, `text` |
| 패널 | `src/panels/sidebar.js`, `right.js`, `bottom.js` | 사이드바(컬렉션·환경·기록·API·모의 서버·모니터·플로우·캡처, 끌어 놓기, 거르기), 오른쪽(문서·코드 스니펫·정보·변수), 아래(콘솔·메시지·테스트·정보) |
| 도구 창 | `src/tools/toolwin.js` ↔ `src/tools/host.js` | 가져오기·내보내기·코드·환경·쿠키·보관함·인증서·프록시·토큰·작업 공간·캡처와 유틸리티(JWT·인코더·해시·타임스탬프·JSONPath·비교·동적 변수), 그리고 주 창이 채우는 일반 대화 상자 `form`. 창은 작업 공간을 직접 만지지 않고 `call(op)` → 주 창의 `host.js` `ops` 로 묻습니다 |
| 서비스 | `src/app/services.js`, `src/app/variables.js` | 네트워크 옵션(프록시·인증서), `pm.sendRequest`, OAuth 2.0 흐름, GraphQL introspection, 코드 스니펫, 예시·응답 저장, 가져오기, 예제 컬렉션, 모의 서버, 모니터(앱이 열려 있는 동안 30초마다 점검), 캡처, 문서, 인쇄, 요청·응답 메뉴 |
| 실행 | `src/runner/execute.js`, `runner.js` | 요청 하나를 Postman 처럼: 보내기 전 스크립트(컬렉션 → 폴더 → 요청) → 변수 풀기 → 인증(상속) → 앱 헤더 → 보내기(Digest 재시도, 쿠키) → 받은 뒤 스크립트. 실행기(반복, 데이터 파일, `setNextRequest`, 멈춤 조건)와 성능 테스트(가상 사용자, 부하 형태, 백분위) |
| 런타임 | `src/runtime/variables.js`, `dynamic.js`, `body.js`, `auth/*`, `sandbox/*` | 변수 범위와 풀기(`SCOPE_ORDER`: local → data → environment → collection → globals, 재귀, 동적 변수, 보관함), 본문 만들기, 13가지 인증(OAuth 1.0·2.0, AWS v4, Digest, Hawk, EdgeGrid, JWT …), 스크립트 샌드박스(모듈 워커 하나, `host.js` 가 시간 제한·`sendRequest`·변수 변경을 맡음; `core.js` 의 pm 객체, `postman-chai.js`, `libs.js` 의 `require()` 라이브러리, Handlebars `visualizer.js`) |
| 프로토콜 | `src/protocols/*` | 순수 JS 클라이언트: `mqtt.js`(3.1/3.1.1/5.0 코덱과 클라이언트), `socketio.js`(Engine.IO v3/v4), `grpc.js`(protobuf 해석, 리플렉션, 프레임, gRPC-Web), `sse.js`, `graphql.js`(introspection, SDL, 검사, 완성). 전송은 `transports.js`: 데스크톱은 Rust 엔진(`ws_*`, `sock_*`, `grpc_*`), 웹은 브라우저 WebSocket·fetch, Node 시험은 `test/servers/node-transports.mjs` |
| 네트워크 | `src/net/http.js`, `src/net/webfiles.js` ↔ `src-tauri/src/net/*` | `http.js` 가 응답 모양을 하나로 맞춥니다. 데스크톱은 `http_send`(Rust: HTTP/1.1·HTTP/2, rustls TLS·클라이언트 인증서, 프록시·SOCKS5, 리디렉션, 쿠키 저장소, NTLM, 압축 풀기, 단계별 시간), 웹은 `fetch`(CORS, 금지 헤더는 경고). Rust 쪽에는 WebSocket(`ws.rs`), 원시 소켓(`sock.rs`), gRPC 전송(`grpc.rs`), 모의 서버(`mock.rs`), 캡처 프록시(`capture.rs`), OAuth 창·루프백(`oauth.rs`)도 있습니다 |
| 저장 | `src/workspace/workspace.js`, `model.js`, `src/domain/store.js` ↔ `src-tauri/src/store.rs` | 열린 작업 공간(컬렉션·환경·전역·현재 값·기록·쿠키·모의 서버·모니터·실행 기록·API·플로우·토큰·보관함·인증서)을 키별 JSON 문서로. 데스크톱은 `<appData>/store/<key>.json`(임시 파일 후 교체), 웹은 IndexedDB. `saveSoon` 으로 묶어 쓰고 창을 닫기 전에 비웁니다. 보관함은 AES-GCM(`domain/crypto.js`) |
| 변환·코드 | `src/domain/convert/*`, `src/domain/codegen/*` | 가져오기(`detectFormat`, `importAny`: Postman v1/v2/v2.1·환경·덤프, OpenAPI·Swagger, cURL, HAR, Insomnia, RAML, WSDL, GraphQL)와 내보내기(Postman v2.1/v2.0, OpenAPI 3.0/3.1, cURL, HAR), 코드 스니펫(20개 언어 34종, `LANGUAGES`, `generate`) |
| 기타 도메인 | `src/domain/*` | `url.js`(주소 ↔ 쿼리·경로 변수), `mock.js`(예시 고르기 규칙), `samples.js`(예제 컬렉션), `settings.js`(설정 기본값·정리), `helpdocs.js` |
| 편집기·인쇄·문서 창 | `src/editor/code.js`, `src/print/*`, `src/viewer.js` | CodeMirror 6(변수 색·호버·완성, pm 완성, JSON/XML/HTML/JS/GraphQL), 인쇄 창(paged.js), 설명서·튜토리얼 문서 창 |
| 데스크톱 셸 | `src-tauri/src/lib.rs` 외 | 창(프레임 없는 주 창, 팝업 OS 창 `POPUP_KINDS`, 문서 창, 인쇄 렌더 창), 여러 실행(`instance.rs`), 창 상태, 글꼴, 파일 대화 상자(`files.rs`), 인쇄(`printing.rs`), 탐색기, 한/영 백엔드 텍스트(`i18n.rs`) |

### 요청 하나가 지나가는 길

1. 요청 뷰의 보내기 → `app.js` `send()` → `runner/execute.js` `executeRequest(item, { workspace, collection, settings, sandbox, network })`.
2. 보내기 전 스크립트(컬렉션 → 폴더 → 요청)가 샌드박스 워커에서 돌고 변수·요청을 바꿉니다.
3. `runtime/variables.js` 가 `{{…}}`, 동적 변수, 보관함을 풀어 Resolved 요청(dev/DATA-MODEL.md)을 만들고, `runtime/auth` 가 상속된 인증을 붙입니다.
4. `net/http.js` 가 데스크톱이면 Rust `http_send`, 웹이면 `fetch` 로 보냅니다. Digest 는 401 에 답해 한 번 더, NTLM 은 엔진이 합니다.
5. 받은 뒤 스크립트가 테스트를 돌리고, 바뀐 변수는 작업 공간의 현재 값으로 돌아갑니다.
6. 결과는 응답 뷰, 콘솔(`logConsole`), 기록(`workspace.addHistory`), 상태 표시줄로 갑니다.

## 3. 웹 판

- 네트워크는 브라우저의 `fetch` 와 WebSocket 입니다. CORS 와 금지 헤더는 브라우저가 정하고, 실패하면 응답 자리에 안내가 나옵니다.
- MQTT 는 WebSocket 만, gRPC 는 gRPC-Web, 리플렉션·NTLM·인증서·요청 캡처는 없습니다.
- 모의 서버는 `mock.<id>.local` 주소로 앱 안에서 응답합니다(`services.matchMock`).
- 팝업과 도구 창은 같은 페이지의 iframe 창입니다(`src/platform/popups.js` `PopupHost`). 데스크톱은 각각 OS 창(`popup-<kind>`)이고, 튜토리얼이 도는 동안은 데스크톱도 iframe 을 씁니다.
- 저장은 IndexedDB(`src/platform/idb.js`).

## 4. 테스트 — `npm test`

`scripts/test.mjs` 가 범주별로 돌리고 결과를 열 맞춘 표로 보여 줍니다(`test-results/results.json`, `report.txt`). 브라우저 시험은 빈 포트에 자기 Vite 와 헤드리스 Edge/Chrome 프로필을 띄우고, 로컬 시험 서버(`test/servers/run.mjs`: HTTP, WebSocket, GraphQL, Socket.IO, MQTT, gRPC/gRPC-Web, OAuth 2.0)에 대고 돕니다. 사용자가 띄운 것은 건드리지 않습니다.

| 범주 | 내용 |
| --- | --- |
| unit | `test/unit/*.test.js` (Node): 요청 파이프라인을 로컬 서버에 대고(인증, 본문, 스크립트, 실행기, 모의 서버, 저장소, 보관함), 런타임(변수, 13가지 인증, pm 샌드박스), 프로토콜(MQTT, Socket.IO, gRPC, SSE, GraphQL, 전송), 코드 생성기, 가져오기·내보내기, **기능 점검표**(`features.test.js`) |
| i18n | `scripts/i18n-check.mjs` — 쓰는 키가 한국어·영어에 모두 있고 두 사전의 키가 같음 |
| rust | `cargo test --lib` (src-tauri): 네트워크 엔진(HTTP/1.1·HTTP/2, TLS·클라이언트 인증서, 프록시, 리디렉션, 쿠키, NTLM, WebSocket, 원시 소켓, gRPC, 모의 서버, 캡처 프록시)과 저장소 |
| web | `test/e2e/web.suite.mjs` — 헤드리스 Edge 의 실제 앱: 요청·인증·본문·스크립트·응답·컬렉션·환경·실행기·가져오기/내보내기·모의 서버·모니터·API·플로우·GraphQL·WebSocket·Socket.IO·SSE·MQTT·gRPC-Web·도구·설정, 그리고 **모든 명령 한 번씩** |
| tutorial | 튜토리얼의 모든 단계를 카드의 다음 버튼으로: 단계가 오류를 내거나, 오류를 기록하거나, 대상 윤곽이 없으면 실패. 끝나면 설정·화면이 되돌려졌는지 |
| desktop | `--desktop` (옵트인, Windows): 디버그 exe + 자기 Vite + WebView2 CDP — Rust 엔진(단계별 시간, 쿠키, 리디렉션, 본문의 파일), WebSocket 헤더, TCP MQTT, gRPC 리플렉션, 포트의 모의 서버, 캡처 프록시, 저장 파일 |

`npm test -- --only web`, `--skip rust`, `--quick`(unit + i18n + rust), `MYPM_E2E_ONLY=<정규식>`, `MYPM_NO_PREPARE=1`(설명서 다시 만들기 건너뜀)을 씁니다.

## 5. 설명서와 그림

- `doc/UsersGuide(.en).md`, `doc/Tutorial(.en).md` — 사람이 쓰는 설명서와 튜토리얼.
- `scripts/make-doc-images.mjs`(`npm run docs:images`) — 웹 판을 헤드리스 Edge 와 시험 서버로 몰아 `doc/images/{ko,en}/` 에 WebP 그림(`guide-*`, `tutorial-*`, 앱 안 둘러보기의 `tour-*`)을 만들고, 문서가 가리키는 그림이 모두 있는지 확인합니다.
- `scripts/build-docs.mjs`(`npm run build:docs`, `prepare.mjs` 가 자동으로) — Markdown 을 `doc/*.html` 과 `public/doc/` 로. 튜토리얼 페이지 끝에는 앱 안 둘러보기 단계가 붙습니다.

## 6. 새 기능을 더할 때

- **기능 점검표** `test/features.mjs`: 기능마다 구현(`cmd:`, `host:`, `tauri:`, `file:`, `export:`, `tool:`)과 증명하는 시험(`unit:`, `web:`, `desktop:`, `rust:`). `test/unit/features.test.js` 가 모두 실제로 있는지, 메뉴·툴바에 없는 명령이 없는지 확인합니다.
- **명령**: `src/app.js` 의 `commands`, 메뉴(`MENUS`/`SUBMENUS`), 툴바(`TOOLBAR` — 도구는 툴바에), 단축키(popup.js `SHORTCUT_LIST`), 텍스트(`src/i18n/app-texts.js`, `more-texts.js` — 모든 키 한/영). 웹 E2E 의 "모든 명령"이 자동으로 실행합니다.
- **탭 종류**: `src/views/` 에 `mountX(host, tab, app)` 를 만들고 `views/index.js` `TAB_VIEWS` 에 넣습니다.
- **도구 창**: `TOOL_SIZES`(toolwin.js)와 lib.rs `POPUP_KINDS` 에 종류를 더하고, 창은 `call(op)` 로, 주 창은 `host.js` 의 `ops` 로.
- **네트워크 기능**: Rust 명령을 `src-tauri/src/net` 에 만들고 dev/ENGINE-API.md 에 적고, `lib.rs` 의 `invoke_handler` 에 넣고, 웹에서 안 되면 화면에 이유를 보여 줍니다.
- **튜토리얼 단계**: `src/ui/tutorial.js` `STEPS`(대상 선택자는 그 순간 있어야 함)와 `src/ui/tutorial-texts.js`(한/영).
