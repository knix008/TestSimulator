# MyPostMaster

Postman 같은 API 클라이언트이자 API 플랫폼 — HTTP·GraphQL·WebSocket·Socket.IO·SSE·MQTT·gRPC 요청, 컬렉션과 환경, pm API 스크립트와 테스트, 컬렉션 실행기와 성능 테스트, 모의 서버, 모니터, 코드 스니펫, 가져오기·내보내기. Windows · macOS · Linux 데스크톱(Tauri, 네트워크 엔진은 Rust)과 웹 브라우저에서 같은 화면으로 동작합니다.

An API client and API platform like Postman — HTTP, GraphQL, WebSocket, Socket.IO, SSE, MQTT and gRPC requests, collections and environments, pm API scripts and tests, the Collection Runner and performance tests, mock servers, monitors, code snippets, import and export — on Windows, macOS and Linux (Tauri, with a Rust network engine) and in the browser.

![MyPostMaster](doc/images/ko/guide-overview.webp)

## 주요 기능

**요청** — 모든 HTTP 메서드(GET … PROPFIND, 직접 입력), 주소와 늘 맞춰지는 쿼리 매개변수·경로 변수, 헤더 제안과 끌 수 있는 자동 헤더, 본문(없음·form-data·x-www-form-urlencoded·raw JSON/XML/HTML/JavaScript/텍스트·binary·GraphQL), 요청별 설정(HTTP 버전, SSL 확인, 리디렉션, 시간 제한, URL 인코딩, 쿠키, TLS), cURL 붙여 넣기, 보내기·취소·보내고 응답 저장.

**인증** — 상속, API Key, Bearer, JWT, Basic, Digest, OAuth 1.0, OAuth 2.0(Authorization Code + PKCE, Implicit, Password, Client Credentials, 갱신, 앱 창 또는 시스템 브라우저, 토큰 관리), Hawk, AWS Signature, NTLM, Akamai EdgeGrid, ASAP. 폴더·컬렉션에서 상속.

**변수** — 전역·컬렉션·환경·데이터·로컬 범위(Postman 순서), 초기 값과 현재 값, 비밀 변수, `{{변수}}` 색·호버·완성, 동적 변수 약 190개, 암호로 잠그는 보관함(`{{vault:키}}`, 허용 도메인).

**스크립트와 테스트** — 요청·폴더·컬렉션의 보내기 전·받은 뒤 스크립트, pm API(변수, request, response, test/expect(chai), sendRequest, cookies, info, execution, visualizer, 옛 문법, `require()` 라이브러리), 스니펫, 테스트 결과(통과·실패·건너뜀), Handlebars 시각화.

**응답** — 상태·시간(단계별)·크기, 정리·원본·미리보기·시각화, JSONPath·XPath 거르기, 찾기·줄 바꿈·복사·파일로 저장, 헤더, 쿠키, 타임라인(리디렉션, 실제로 보낸 요청, TLS 인증서), 이미지·오디오·비디오·PDF 미리보기와 헥사, gzip·deflate·brotli·zstd.

**정리** — 컬렉션과 폴더(만들기·이름 바꾸기·복제·삭제와 되돌리기·정렬·즐겨찾기·끌어 놓기), 개요(Markdown)·인증·스크립트·변수·실행 기록, 포크와 병합, 저장한 예시, 날짜별 기록, 작업 공간, 미리보기 탭과 탭 복원, 작업 공간 찾기.

**실행** — 컬렉션 실행기(순서, 요청 고르기, 반복, 지연, CSV/JSON 데이터 파일, 환경, 변수 유지, 멈춤 조건, 반복별 결과, 내보내기), 성능 테스트(가상 사용자, 고정·점점 늘림·급증·정점, 처리량, 백분위, 오류율, 차트), 모니터(정기 실행, 기록, 실패 알림), 플로우(요청·조건·변수·지연·기록·반복·스크립트 블록).

**API 플랫폼** — 모의 서버(저장한 예시로 응답, 데스크톱은 실제 로컬 포트·웹은 앱 안, x-mock 헤더, 지연, CORS, 호출 기록), API 정의(OpenAPI 3.0/3.1·Swagger 2·GraphQL·AsyncAPI·RAML·Protobuf, 개요와 검사, 컬렉션 만들기·갱신), 컬렉션 문서(HTML 내보내기, 인쇄), 코드 스니펫 20개 언어 34종.

**가져오기·내보내기** — Postman 컬렉션 v1/v2/v2.1·환경·전역·덤프, OpenAPI 3.0/3.1, Swagger 2, cURL, HAR, Insomnia, RAML, WSDL, GraphQL (파일·폴더·링크·텍스트) / Postman v2.1·v2.0, OpenAPI 3.0·3.1, cURL 스크립트, HAR, 환경, 전역, 덤프.

**실시간 프로토콜** — GraphQL(스키마 탐색기, 쿼리 만들기, 검사, 완성), WebSocket(헤더, 하위 프로토콜, 텍스트·JSON·바이너리, 저장한 메시지), Socket.IO v2/v3/v4(이벤트, ack, 네임스페이스, 인증), SSE, MQTT 3.1/3.1.1/5.0(TCP·TLS·WebSocket, QoS 0–2, 보존, Last Will, v5 속성), gRPC(.proto 또는 리플렉션, 네 가지 스트리밍, 메타데이터, 기한, 브라우저는 gRPC-Web).

**네트워크와 도구** — Rust 엔진(헤더 순서·대소문자 그대로, 단계별 시간, keep-alive, HTTP/2), 쿠키 저장소와 관리, CA·클라이언트 인증서(PEM·PFX), 시스템·사용자 HTTP/SOCKS5 프록시, 요청 캡처 프록시(HAR 내보내기), 콘솔, JWT 디코더·인코더·해시와 HMAC·타임스탬프·JSONPath 시험·응답 비교·동적 변수, 인쇄 창, 다크·라이트 테마, 한국어·영어, 앱 안 튜토리얼.

## 시작하기

```bash
npm run setup       # node_modules, 설명서(public/doc/), Node·Rust 확인
npm start           # 데스크톱 앱 (Tauri, 디버그)
npm run dev         # 웹 판 (Vite)
npm test            # 단위 · 텍스트 · Rust · 웹 E2E · 튜토리얼   (--desktop: 데스크톱 E2E 포함)
npm run build:win   # Windows 설치 파일 (build:mac · build:linux · build:all)
```

| 명령 | 하는 일 |
| --- | --- |
| `npm run build:win` / `build:mac` / `build:linux` / `build:all` | 설치 파일(NSIS · dmg · deb/rpm/AppImage). 그 운영체제에서만 만들어지고 `release/` 와 프로젝트 폴더에 놓입니다 |
| `npm run build:web` | 웹 판을 `dist/` 에 |
| `npm run test:servers` | 로컬 시험 서버(HTTP, WebSocket, GraphQL, Socket.IO, MQTT, gRPC, OAuth 2.0)를 띄우고 주소를 출력 |
| `npm run docs:images` → `npm run build:docs` | 설명서·튜토리얼 그림(WebP, 한/영)을 만들고 HTML 설명서를 만듦 |
| `npm run i18n:check` | 한국어·영어 텍스트 키 점검 |

필요한 것: Node 22+, Rust (rustup), Windows 는 WebView2, Linux 는 WebKitGTK 4.1.

## 문서

- [사용 설명서](doc/UsersGuide.md) · [User's Guide](doc/UsersGuide.en.md)
- [튜토리얼](doc/Tutorial.md) · [Tutorial](doc/Tutorial.en.md)
- 튜토리얼 영상: `npm run tutorial:video` (한국어, `-- --lang en` 영어) → `doc/video/MyPostMaster-Tutorial.mp4` 와 프로젝트 루트. 53개 장면이 예제로 모든 기능을 보여 줍니다(시작 화면, 요청·본문·인증, 변수·환경·보관함, 스크립트·테스트, 컬렉션·실행기·CSV 데이터, JMeter식 성능 측정과 보고서, 모의 서버·모니터·플로우·API, GraphQL·WebSocket·Socket.IO·SSE·MQTT·gRPC, 쿠키·인증서·프록시·캡처, 도구, 설정·인쇄). `-- --preview` 는 장면마다 그림만 test-results/video 에 남깁니다. ffmpeg 가 필요합니다.
- [구조 (개발자용)](ARCHITECTURE.md) · [네트워크 엔진 API](dev/ENGINE-API.md) · [데이터 모델](dev/DATA-MODEL.md)

## 라이선스

MIT © SHKWON
