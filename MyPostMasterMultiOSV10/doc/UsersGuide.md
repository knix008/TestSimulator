# MyPostMaster 사용 설명서

MyPostMaster 는 API 클라이언트이자 API 플랫폼입니다. HTTP·GraphQL·WebSocket·Socket.IO·SSE·MQTT·gRPC 요청을 보내고, 요청을 컬렉션과 폴더로 정리하고, 환경과 변수로 주소와 비밀 값을 바꿔 끼우고, pm API 스크립트로 테스트하고, 컬렉션 실행기로 한꺼번에 돌립니다. 모의 서버, 모니터, 플로우, API 정의, 코드 스니펫, 가져오기·내보내기, 쿠키·인증서·프록시, 요청 캡처도 들어 있습니다. Windows·macOS·Linux 데스크톱 앱(Tauri, 네트워크 엔진은 Rust)과 웹 브라우저에서 같은 화면으로 동작합니다.

이 설명서의 메뉴·버튼·탭 이름은 프로그램 화면에 나오는 그대로입니다. 처음이라면 [튜토리얼](Tutorial.md)을 먼저 따라 해 보세요.

## 1. 한눈에 보기

![MyPostMaster 주 창: 컬렉션, 요청, 응답, 코드 스니펫, 콘솔](images/ko/guide-overview.webp)

- **요청** — 모든 HTTP 메서드(GET … PROPFIND, 직접 입력), 쿼리 매개변수·경로 변수, 헤더, 본문(없음, form-data, x-www-form-urlencoded, raw, binary, GraphQL), 요청별 설정.
- **인증** — 상위에서 상속, 인증 없음, API Key, Bearer, JWT, Basic, Digest, OAuth 1.0, OAuth 2.0, Hawk, AWS Signature, NTLM, Akamai EdgeGrid, ASAP.
- **변수** — 전역·컬렉션·환경·데이터·로컬 범위, 동적 변수(`{{$guid}}`, `{{$timestamp}}` … 약 190개), 보관함(`{{vault:키}}`).
- **스크립트와 테스트** — 요청·폴더·컬렉션 수준의 보내기 전 (Pre-request)·받은 뒤 (Post-response · Tests) 스크립트, pm API, chai 의 `pm.expect`, `pm.sendRequest`, 시각화.
- **응답** — 상태·시간·크기, 정리·원본·미리보기·시각화, JSONPath·XPath 거르기, 쿠키, 헤더, 테스트 결과, 타임라인(단계별 시간, 리디렉션, 실제로 보낸 요청, TLS 인증서), 이미지·PDF·오디오·비디오 미리보기와 헥사 보기, gzip·deflate·brotli·zstd 풀기.
- **정리** — 컬렉션과 폴더, 예시, 즐겨찾기, 끌어 놓기, 포크와 병합, 기록, 작업 공간.
- **실행** — 컬렉션 실행기(반복, 데이터 파일, 지연, 멈춤 조건), 성능 테스트(가상 사용자, 부하 형태), 모니터, 플로우.
- **API 플랫폼** — 모의 서버, API 정의(OpenAPI·Swagger·GraphQL·AsyncAPI·RAML·Protobuf), 문서 만들기, 코드 스니펫 34종, 가져오기·내보내기(컬렉션, OpenAPI, cURL, HAR, Insomnia, RAML, WSDL, GraphQL).
- **실시간 프로토콜** — GraphQL, WebSocket, Socket.IO(v2·v3·v4), Server-Sent Events, MQTT(3.1·3.1.1·5.0), gRPC(.proto 또는 서버 리플렉션, 네 가지 스트리밍).
- **네트워크** — 쿠키 저장소, CA·클라이언트 인증서, 시스템·사용자 프록시(HTTP·SOCKS5), 요청 캡처 프록시, 콘솔, 유틸리티(JWT, 인코더, 해시, 타임스탬프, JSONPath, 응답 비교, 동적 변수).

## 2. 설치와 실행

![시작 화면](images/ko/guide-start.webp)

### 소스에서 실행하기

필요한 것: Node 22 이상, 데스크톱 앱을 만들려면 Rust(rustup)와 Windows 의 WebView2, Linux 의 WebKitGTK 4.1.

```bash
npm run setup       # node_modules 설치, public/doc/ 설명서 만들기, Node·Rust 확인
npm start           # 데스크톱 앱 (Tauri, 디버그) — 빈 포트를 골라 Vite 와 함께 띄움
npm run dev         # 웹 판 (Vite 개발 서버) — 브라우저에서 엽니다
npm test            # 단위 · 텍스트 · Rust · 웹 E2E · 튜토리얼   (--desktop: 데스크톱 E2E 포함)
```

### 설치 파일 만들기

```bash
npm run build:win     # Windows 설치 파일 (NSIS: MyPostMaster-Setup-<버전>.exe)
npm run build:mac     # macOS (.dmg)
npm run build:linux   # Linux (.deb · .rpm · .AppImage)
npm run build:all     # 이 운영체제에서 만들 수 있는 것 모두
```

Tauri 는 그 운영체제에서만 설치 파일을 만듭니다(Windows 설치 파일은 Windows 에서). 만든 파일은 `release/` 에 모이고 프로젝트 폴더에도 복사됩니다. `npm run build:web` 은 웹 판을 `dist/` 에 만듭니다.

### 처음 실행하면

시작 화면이 열립니다. **시작하기** 카드에서 새 요청·GraphQL·WebSocket·gRPC·MQTT 요청, 새 컬렉션, 새 환경, 가져오기를 고르고, **예제 컬렉션** 카드에서 HTTP echo(메서드·헤더·쿠키·인증·테스트), JSONPlaceholder(REST CRUD 와 변수 연결), GraphQL, 실시간 프로토콜, 테스트 스크립트 모음(검사·스키마·변수 연결·HMAC·pm.sendRequest), httpbin(상태 코드·리디렉션·압축·캐시·바이너리), CSV 데이터 파일로 반복 실행, 성능 테스트 셋(API 하나 빠른 측정, 로컬 모의 서버 부하 시험, CSV 로그인·급증 부하) 예제 컬렉션을 더합니다. 처음 시작할 때는 예제 컬렉션과 예제 환경(Sample environment)이 자동으로 들어갑니다. 예제는 대부분 공개 시험 서버를 쓰므로 인터넷이 필요합니다(모의 서버를 쓰는 성능 예제 둘은 필요 없음). **도구** 카드에는 도구 21가지(실행기·성능 테스트·환경·쿠키·보관함·인증서·프록시·요청 캡처·모의 서버·모니터·API 정의·플로우·JWT·인코더·해시·JSONPath·타임스탬프·응답 비교·동적 변수·OAuth 2.0 토큰·작업 공간)가 있고, 예제 10개와 함께 카드 폭에 맞춰 빈칸 없이 줄을 채웁니다. 실시간 프로토콜 예제의 Socket.IO 요청은 자기 서버(3000 포트)를 씁니다. 카드는 끌어 옮기고 크기를 바꿀 수 있고, 배경 카드에서 움직이는 배경 24가지(바이트·문서 장면과 요청의 흐름·응답 코드)와 움직임 속도(%), 카드 불투명도(%)를 고릅니다. 파일 › 시작 화면으로 언제든 이 화면과 탭 사이를 오갑니다.

설정 › 시작 화면의 **시작할 때 시작 페이지 표시**가 켜져 있으면, 열어 둔 탭을 되살린 경우에도 시작 화면이 먼저 나옵니다. 탭은 그 뒤에 그대로 있어 **이어서 하기**나 탭을 누르면 돌아갑니다. 파일을 끌어 놓거나 파일로 앱을 열었을 때만 바로 그 탭이 보입니다. 튜토리얼을 권하는 안내 창도 시작 화면 위에서만 뜨고, 탭을 열면 닫힙니다.

### 로컬 시험 서버

저장소에는 오프라인으로 쓸 수 있는 시험 서버가 있습니다. `node test/servers/run.mjs`(= `npm run test:servers`)를 실행하면 HTTP(`/get`, `/post`, `/json`, `/xml`, `/headers`, `/bearer`, `/basic-auth/:u/:p`, `/cookies`, `/redirect/:n`, `/status/:code`, `/delay/:sec`, `/gzip`, `/image/png`, `/sse` …), WebSocket(`/ws`), GraphQL, Socket.IO, MQTT(TCP 와 WebSocket), gRPC·gRPC-Web, OAuth 2.0 토큰 서버를 빈 포트에 띄우고 주소를 JSON 한 줄로 알려 줍니다. 이 설명서의 그림은 이 서버로 찍었습니다.

## 3. 화면 구성

![메뉴 막대, 툴바, 사이드바, 요청 탭, 오른쪽·아래 패널](images/ko/guide-layout.webp)

- **메뉴 막대** — 파일, 편집, 보기, 요청, 컬렉션, 도구, 도움말. 데스크톱에서는 제목 표시줄을 겸하며 오른쪽에 패널 버튼과 창 버튼이 있습니다.
- **툴바** — 모든 도구가 버튼입니다: 새 요청(▾ 새로 만들기…), 가져오기…, 내보내기…, 저장, 모두 저장 / 보내기, 취소, 컬렉션 실행, 성능 테스트, 코드 스니펫 / 환경 관리, 전역 변수, 쿠키, 보관함 (Vault), 인증서, 프록시, OAuth 2.0 토큰 / 콘솔, 응답을 옆에, 문서 보기, 요청 캡처, 새 모의 서버, 새 모니터, 새 API, 새 플로우 / JWT 디코더, 인코더·디코더, 해시·HMAC, 타임스탬프 변환, JSONPath 시험, 응답 비교, 동적 변수, 작업 공간에서 찾기 / 작업 공간. 오른쪽 끝에는 튜토리얼, 테마(▾ 테마 고르기), 언어 전환, 설정…, 프로그램 정보… 가 있습니다. 창이 좁으면 남는 버튼은 » 메뉴로 들어갑니다.
- **사이드바(왼쪽 패널)** — 컬렉션, 환경, 기록, API, 모의 서버, 모니터, 플로우, 캡처 구역. 위의 작업 공간 이름을 누르면 작업 공간 창이 열립니다. 거르기 칸과 정렬과 접기(이름순, 최근 수정순, 모두 접기)가 있습니다.
- **탭** — 요청·컬렉션·폴더·환경·예시·실행기·모의 서버·모니터·API·플로우·캡처·문서 탭. 한 번 누르면 미리보기 탭(기울임 제목)으로 열리고 고치거나 두 번 누르면 고정됩니다. 탭 줄의 오른쪽 클릭으로 탭 복제, 다른 탭 닫기, 오른쪽 탭 닫기, 사이드바에서 보기를 합니다. 저장하지 않은 탭에는 점이 붙고, Ctrl+Tab 으로 다음 탭으로 갑니다. 탭 줄 오른쪽에는 활성 환경 선택이 있습니다.
- **오른쪽 패널** — 문서(Markdown 설명), 코드 스니펫, 정보, 변수.
- **아래 패널** — 콘솔, 메시지, 테스트, 정보.
- **상태 표시줄** — 마지막 응답, 활성 환경, 작업 공간, 테마와 언어.

보기 메뉴에서 패널(`Ctrl+\`, `Ctrl+Shift+2`, `Ctrl+J`)과 상태 표시줄을 켜고 끄고, 사이드바·오른쪽 패널·아래 패널 하위 메뉴로 구역을 고릅니다. 패널 사이 경계선을 끌어 크기를 바꿉니다. 명령 팔레트…(Ctrl+Shift+P)에서는 모든 명령을 이름으로 찾아 실행하고, 작업 공간에서 찾기(Ctrl+K)는 요청·컬렉션·환경·API·모의 서버·모니터·플로우를 찾습니다.

## 4. 요청 보내기

![요청: 메서드, 주소, 매개변수, 응답](images/ko/guide-request.webp)

1. 새 요청(Ctrl+T)으로 탭을 엽니다. 툴바의 ▾ 나 파일 › 새로 만들기에서 GraphQL 요청, WebSocket, Socket.IO, Server-Sent Events, MQTT, gRPC 를 고를 수도 있습니다.
2. 메서드를 고릅니다. GET·POST·PUT·PATCH·DELETE·HEAD·OPTIONS 와 PROPFIND·PURGE·LINK 같은 WebDAV·확장 메서드가 있고, 직접 입력… 으로 아무 메서드나 씁니다.
3. 주소를 씁니다. cURL 명령을 붙여 넣으면 메서드·헤더·본문까지 요청 전체로 바뀝니다(cURL 붙여 넣기…).
4. 보내기(Ctrl+Enter, 주소 칸에서 Enter)를 누릅니다. 보내는 중에는 취소로 멈추고, 보내기 ▾ 의 보내고 응답 저장(Ctrl+Alt+Enter)은 응답 본문을 파일로 저장합니다.

요청 위쪽 줄에는 컬렉션·폴더 위치(누르면 그 컬렉션·폴더가 열림), 요청 이름(바로 고침), 수정됨·저장 안 됨 표시, 예시, 문서, 코드 스니펫, 더 보기 버튼이 있습니다.

### 매개변수

**매개변수** 부분의 쿼리 매개변수 표와 주소는 늘 같습니다. 표를 고치면 주소가, 주소를 고치면 표가 바뀝니다. 주소의 `:id` 같은 구간은 경로 변수 표에 나오고 보낼 때 값으로 바뀝니다. 키-값 표는 모두 같은 방식입니다: 체크로 켜고 끄고, 설명 칸, 손잡이로 순서 바꾸기, 한꺼번에 편집(한 줄에 `키:값`, 앞에 `//` 를 붙이면 꺼짐)과 표로 편집.

### 헤더

![헤더와 자동 헤더](images/ko/guide-headers.webp)

**헤더** 부분에서 보낼 헤더를 씁니다. 키를 쓰면 흔한 헤더 이름(Accept, Authorization, Content-Type …)이 제안됩니다. 자동 헤더 보기를 누르면 앱이 보낼 때 더하는 헤더(캐시 끄기, 요청 식별, 본문 형식, 클라이언트, 받을 형식, 압축, 연결 유지)가 나오고, 체크를 끄면 그 헤더를 보내지 않습니다. 데스크톱 엔진은 헤더를 쓴 순서와 대소문자 그대로 보냅니다.

### 요청별 설정

![요청의 설정 부분](images/ko/guide-settingsPart.webp)

**설정** 부분은 이 요청만의 동작입니다: HTTP 버전(자동은 HTTPS 에서 ALPN 으로 HTTP/2), SSL 인증서 확인, 리디렉션 자동 따라가기, 원래 메서드 유지, Authorization 헤더 유지, 리디렉션 때 Referer 빼기, 최대 리디렉션 수, 시간 제한 (ms, 0 = 없음), GET 에도 본문 보내기, URL 인코딩 안 함, 쿠키 끄기, 쓰지 않을 TLS 버전, 암호 스위트. 기본값으로 를 누르면 설정 › 요청의 값으로 돌아갑니다.

## 5. 본문

![raw JSON 본문과 응답](images/ko/guide-body.webp)

**본문** 부분에서 형식을 고릅니다(없음, form-data, x-www-form-urlencoded, raw, binary, GraphQL).

| 형식 | 쓰임 |
| --- | --- |
| 없음 | 본문 없음 (GET 등) |
| form-data | 텍스트와 파일 필드, 필드마다 Content-Type. 파일 고르기로 여러 파일 |
| x-www-form-urlencoded | 키-값을 URL 인코딩해 보냄 |
| raw | JSON · XML · HTML · JavaScript · 텍스트. 형식에 맞는 Content-Type 이 자동으로 붙음 |
| binary | 파일 내용을 그대로 본문으로 (파일 고르기…) |
| GraphQL | 쿼리와 GraphQL 변수 (JSON), 스키마 도우미 (22장) |

raw 의 정리 버튼은 JSON·XML 을 들여 씁니다(정리할 것이 없으면 그렇게 알려 줌). 본문 안에서도 `{{변수}}` 를 씁니다. 편집기는 Ctrl+Space 로 완성하고, Alt+Z 로 줄 바꿈을, Ctrl+= / Ctrl+- 로 글자 크기를 바꿉니다.

## 6. 인증

![OAuth 2.0 인증 설정](images/ko/guide-auth.webp)

**인증** 부분의 인증 방식에서 고릅니다.

| 방식 | 하는 일 |
| --- | --- |
| 상위에서 상속 | 상위 폴더·컬렉션의 인증을 그대로 씀 ("{from}"의 {type} 인증을 씁니다) |
| 인증 없음 | 인증 정보를 보내지 않음 |
| API Key | 키와 값을 헤더나 쿼리 매개변수에 |
| Bearer | `Authorization: Bearer <토큰>` |
| JWT | 알고리즘(HS·RS·ES·PS), 비밀 키 또는 개인 키 (PEM), 페이로드 (JSON) 로 JWT 를 만들어 서명. 만든 JWT 보기 |
| Basic | 사용자 이름과 암호를 Base64 로 |
| Digest | 서버의 401 질문에 응답해 한 번 더 보냄 (MD5·SHA-256, qop) |
| OAuth 1.0 | HMAC-SHA1/256/512, RSA, PLAINTEXT 서명, 헤더·본문·URL |
| OAuth 2.0 | 아래 참고 |
| Hawk | Hawk 인증 헤더 |
| AWS Signature | AWS Signature Version 4 (리전, 서비스 이름, Session Token, S3 의 본문 서명 안 함) |
| NTLM | NTLMv2 핸드셰이크 (데스크톱 엔진) |
| Akamai EdgeGrid | EdgeGrid 서명 |
| ASAP | Atlassian ASAP JWT |

민감한 값은 변수(`{{token}}`)나 보관함(`{{vault:키}}`)에 두세요. 컬렉션과 폴더도 인증 탭이 있고, 상속으로 둔 요청이 그 인증을 씁니다.

### OAuth 2.0

Grant Type 은 Authorization Code, Authorization Code (PKCE), Implicit, Password Credentials, Client Credentials 입니다. Auth URL, Access Token URL, Client ID, Client Secret, Scope, State, Callback URL, 클라이언트 인증(Basic 인증 헤더로 보내기 · 본문에 클라이언트 정보 보내기), Audience, Resource, Refresh Token URL 을 채우고 **새 액세스 토큰 받기**를 누릅니다.

- 데스크톱 앱은 앱 창에서 로그인하고 콜백 주소를 가로챕니다. 시스템 브라우저로 인증을 켜면 기본 브라우저를 열고 로컬 루프백 주소로 콜백을 받습니다.
- 웹 판은 새 창에서 로그인한 뒤, 브라우저 주소창의 콜백 주소를 붙여 넣으라고 묻습니다.
- 받은 토큰은 OAuth 2.0 토큰 창(툴바, 도구 › 쿠키·보안)에 남습니다. 토큰 관리, 저장한 토큰 쓰기…, 토큰 갱신, 만료되면 자동 갱신이 있습니다. state 값이 다르면 CSRF 위험으로 거부합니다.

## 7. 변수, 환경, 전역 변수, 보관함

![환경: 초기 값과 현재 값](images/ko/guide-environment.webp)

### 변수 범위

`{{이름}}` 은 가까운 범위부터 찾습니다: **로컬**(스크립트의 `pm.variables.set`) → **데이터**(실행기의 데이터 파일 한 행) → **환경**(활성 환경) → **컬렉션** → **전역**. 값 안에 다른 `{{변수}}` 가 있어도 풀립니다. 편집기에서 정의된 변수는 초록, 없는 변수는 빨강으로 표시되고, 마우스를 올리면 값과 범위가, `{{` 를 치면 완성 목록이 나옵니다. 더 가까운 범위의 같은 이름 변수가 이깁니다.

![오른쪽 패널의 변수 탭](images/ko/guide-variables.webp)

오른쪽 패널의 **변수** 탭은 지금 탭에서 보이는 모든 변수를 범위와 함께 보여 주고 현재 값을 바로 고치게 합니다.

### 환경

환경은 개발·운영처럼 같은 변수에 다른 값을 두는 묶음입니다. 새 환경으로 만들고, 사이드바의 환경 구역이나 환경 관리(Ctrl+Alt+E) 창에서 열고, 탭 줄 오른쪽의 활성 환경에서 고릅니다. 눈 모양 버튼은 환경 빠르게 보기입니다.

- **초기 값 (공유)** 은 내보낼 때 함께 가고, **현재 값 (로컬)** 은 이 컴퓨터에서만 요청에 쓰입니다. 스크립트가 바꾸는 것은 현재 값입니다.
- 모두 저장은 현재 값을 초기 값으로 복사하고, 모두 초기화는 현재 값을 초기 값으로 되돌립니다.
- 변수 종류를 비밀로 두면 화면에 가려집니다. 환경마다 색을 정할 수 있고, 활성으로·비활성으로, 복제, 내보내기를 합니다.

### 전역 변수

도구 › 전역 변수(툴바 버튼)는 모든 컬렉션과 환경에서 보이는 가장 먼 범위입니다. 컬렉션 변수는 컬렉션 탭의 변수 부분에서 정하고 그 컬렉션의 요청에서만 보입니다.

### 동적 변수

`{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomUUID}}`, `{{$randomEmail}}`, `{{$randomFirstName}}`, `{{$randomLoremSentence}}` … 처럼 `$` 로 시작하는 변수는 쓸 때마다 새로 만들어집니다. 동적 변수 창에서 전체 목록과 예시 값을 보고 다시 생성 합니다.

### 보관함

![보관함](images/ko/guide-vault.webp)

보관함 (Vault)은 암호로 암호화되어 이 컴퓨터에만 저장되는 비밀 값입니다. 처음에는 보관함 암호를 정하고(만들기), 다음부터는 열기로 엽니다. 비밀 추가로 키와 값을 넣고 요청에서 `{{vault:키}}` 로 씁니다. 허용 도메인 (쉼표)을 정하면 그 호스트로 가는 요청에만 값이 들어갑니다. 비밀 값은 내보내기에 끼지 않습니다. 잠그기, 보관함 초기화가 있습니다.

## 8. 스크립트와 pm API

![받은 뒤 스크립트와 스니펫](images/ko/guide-scripts.webp)

**스크립트** 부분에는 **보내기 전 (Pre-request)** 와 **받은 뒤 (Post-response · Tests)** 가 있습니다. 컬렉션과 폴더에도 같은 스크립트가 있고, 순서는 컬렉션 → 폴더 → 요청입니다. 오른쪽의 스니펫 목록(환경 변수 읽기·정하기, 요청 보내기, 상태 코드 200, JSON 값 확인, JSON 스키마 확인, 토큰을 환경에 저장, 다음 요청 정하기, 응답을 표로 시각화 …)을 누르면 코드가 들어갑니다. 스크립트는 격리된 작업자에서 돌고 시간 제한(설정 › 요청의 스크립트 시간 제한)을 넘으면 멈춥니다.

### 자주 쓰는 pm API

| API | 하는 일 |
| --- | --- |
| `pm.variables`, `pm.environment`, `pm.collectionVariables`, `pm.globals`, `pm.iterationData` | `get`, `set`, `unset`, `has`, `toObject`, `replaceIn` |
| `pm.request` | 주소, 메서드, 헤더(`pm.request.headers.add(...)`), 본문, 인증 — 보내기 전 스크립트에서 바꿀 수 있음 |
| `pm.response` | `code`, `status`, `headers`, `responseTime`, `json()`, `text()`, `to.have.status(...)` |
| `pm.test(이름, 함수)`, `pm.expect(값)` | chai 단언 (`to.eql`, `to.include`, `to.have.property`, `to.be.below` …), `pm.response.to.have.jsonSchema(...)` |
| `pm.sendRequest(요청, 콜백)` | 스크립트 안에서 다른 요청 (`await` 도 됨) |
| `pm.cookies`, `pm.cookies.jar()` | 응답 쿠키, 허용한 도메인의 쿠키 저장소 읽고 쓰기 |
| `pm.info` | `requestName`, `iteration`, `eventName` … |
| `pm.execution.setNextRequest(이름)`, `pm.execution.skipRequest()` | 실행기의 다음 요청 정하기, 이 요청 건너뛰기 |
| `pm.visualizer.set(템플릿, 데이터)` | 응답 시각화 (Handlebars) |
| `require('lodash')` … | lodash, crypto-js, moment, uuid, chai, ajv, tv4, cheerio, jsonpath-plus, fast-xml-parser, buffer, url, querystring, util, events, xml2js, csv-parse/lib/sync |

옛 문법(`tests["이름"] = 조건`, `postman.setEnvironmentVariable`, `responseBody`, `responseCode`)도 됩니다. `console.log` 는 콘솔에 나옵니다.

### 예: 토큰 받아 두기

```javascript
// 로그인 요청의 받은 뒤 스크립트
pm.test("Status code is 200", function () {
    pm.response.to.have.status(200);
});
const json = pm.response.json();
pm.environment.set("token", json.access_token);
```

### 예: 서명 헤더 만들기

```javascript
// 보내기 전 스크립트
const CryptoJS = require('crypto-js');
const ts = Date.now().toString();
const sig = CryptoJS.HmacSHA256(ts + pm.request.url.toString(), pm.environment.get("secret")).toString();
pm.request.headers.add({ key: "X-Timestamp", value: ts });
pm.request.headers.add({ key: "X-Signature", value: sig });
```

### 예: 스크립트에서 요청 보내기

```javascript
const res = await pm.sendRequest({ url: pm.environment.get("base") + "/json", method: "GET" });
pm.variables.set("firstId", res.json().id);
```

### 시각화

`pm.visualizer.set(template, data)` 에 Handlebars 템플릿을 주면 응답의 시각화 모드에 표나 차트가 그려집니다.

```javascript
const template = `<table><tr><th>Key</th><th>Value</th></tr>
{{#each args}}<tr><td>{{@key}}</td><td>{{this}}</td></tr>{{/each}}</table>`;
pm.visualizer.set(template, pm.response.json());
```

## 9. 테스트

![응답의 테스트 결과](images/ko/guide-tests.webp)

받은 뒤 스크립트의 `pm.test` 가 테스트입니다. 결과는 응답의 **테스트 결과** 부분(전체·통과·실패·건너뜀 거르기)과 아래 패널의 **테스트** 탭에 나오고, 상태 표시줄 알림이 "200 · 35 ms · 테스트 3개"처럼 알려 줍니다. 스크립트가 오류를 내면 "받은 뒤 스크립트 오류"처럼 어느 스크립트인지 보여 줍니다. `pm.test.skip(...)` 은 건너뜀으로 셉니다. 컬렉션 전체를 테스트하려면 컬렉션 실행기(17장)를 씁니다.

```javascript
pm.test("Status code is 200", () => pm.response.to.have.status(200));
pm.test("Body is JSON", () => pm.response.to.be.json);
pm.test("Has a name", () => pm.expect(pm.response.json()).to.have.property("name"));
pm.test("Fast enough", () => pm.expect(pm.response.responseTime).to.be.below(500));
pm.test("Schema", () => pm.response.to.have.jsonSchema({ type: "object", required: ["id"] }));
```

## 10. 응답

![응답 본문 (응답을 옆에)](images/ko/guide-response.webp)

응답 위에는 상태(마우스를 올리면 이름, 예: OK — 성공), 시간(단계별 시간 도움말), 크기(헤더·본문·전송(압축)), HTTP 버전과 TLS 가 나옵니다. 부분은 **본문**, **쿠키**, **헤더**, **테스트 결과**, **타임라인** 입니다.

- **본문** — 정리(JSON·XML·HTML 들여쓰기와 색), 원본, 미리보기(HTML 은 격리된 틀에서, 이미지·PDF·오디오·비디오는 그대로), 시각화. 형식은 자동이나 직접 고르고, JSONPath(예: `$.items[0].name`)나 XPath(예: `//item/name`)로 거르고, 본문에서 찾기, 줄 바꿈, 본문 복사, 응답을 파일로 저장 이 있습니다. 이진 응답은 헥사로 보여 줍니다. 3 MB 가 넘는 본문은 원본으로 보여 주고, 설정의 최대 응답 크기를 넘으면 잘림 표시가 붙습니다.
- **쿠키** — 이름, 값, 도메인, 경로, 만료, HttpOnly, Secure, SameSite.
- **헤더** — 응답 헤더와 복사 버튼.
- **테스트 결과** — 9장.
- **타임라인** — 아래 그림.

![타임라인: 단계별 시간과 실제로 보낸 요청](images/ko/guide-timeline.webp)

타임라인은 DNS 조회, TCP 연결, TLS 핸드셰이크, 요청 보내기, 첫 바이트 대기, 내려받기 시간, 리디렉션, 실제로 보낸 요청(헤더와 본문), 응답 헤더, 서버 주소, TLS 와 인증서(프로토콜, 암호 스위트, 주체, 발급자, 유효 기간, SHA-256 지문, 대체 이름)를 보여 줍니다.

응답 메뉴(더 보기)에는 헤더 복사, HAR 로 복사, 다른 응답과 비교, 응답 지우기, 예시로 저장 이 있습니다. 보기 › 응답을 옆에(Ctrl+Alt+V)는 응답을 요청 옆에 둡니다. gzip·deflate·brotli(데스크톱은 zstd 도) 응답은 자동으로 풀립니다.

## 11. 컬렉션, 폴더, 예시

![컬렉션 개요](images/ko/guide-collection.webp)

컬렉션은 요청의 묶음이고 폴더로 나눕니다. 새 컬렉션(Ctrl+Shift+N)을 만들고, 요청 탭의 저장(Ctrl+S)으로 요청 이름과 저장 위치(+ 새 컬렉션도 됨)를 골라 넣습니다. 다른 이름으로 저장(Ctrl+Shift+S)은 사본을 만듭니다.

- 사이드바에서 끌어 놓아 순서와 위치를 바꿉니다(폴더를 자기 안으로 옮길 수는 없음).
- 오른쪽 클릭: 요청 추가, 폴더 추가, 다른 종류 추가…, 이름 바꾸기(Ctrl+E / F2), 복제(Ctrl+D), 삭제, 컬렉션 실행, 이름순 정렬, 즐겨찾기, 포크, 모의 서버 만들기, 모니터 만들기, 문서 보기, 내보내기.
- 삭제는 파일 › 삭제 되돌리기로 되살립니다.
- 컬렉션·폴더 탭: **개요**(설명을 Markdown 으로; 폴더·요청·예시·변수 수와 수정 시각, 요청 추가·폴더 추가·모의 서버·모니터·성능 테스트·포크 — 모두 같은 크기의 카드로 가운데 맞춤), **인증**, **스크립트**, **변수**(컬렉션), **실행 기록**.
- **포크** 는 컬렉션의 사본을 만들고, 원본에 병합 과 원본 변경 가져오기로 다시 맞춥니다.

### 예시

![저장한 예시](images/ko/guide-example.webp)

응답을 받은 뒤 예시로 저장 하면 그 응답이 요청의 예시가 됩니다. 요청 머리의 예시 버튼이나 사이드바에서 엽니다. 예시 탭에서는 이름·상태·헤더·본문을 고치고, 요청으로 열기 로 예시의 요청을 새 탭에서 엽니다. 빈 예시 추가로 직접 만들 수도 있습니다. 모의 서버(18장)와 문서(16장)가 예시를 씁니다.

## 12. 기록

![사이드바의 기록](images/ko/guide-history.webp)

보낸 요청은 사이드바의 기록 구역에 날짜별(오늘, 어제 …)로 남습니다. 누르면 그때의 요청과 응답이 다시 열리고, 컬렉션에 저장… 으로 컬렉션에 넣습니다. 파일 › 기록 지우기로 지웁니다. 설정 › 데이터의 기록 남기기, 기록에 응답 본문도 남기기로 켜고 끕니다.

## 13. 작업 공간

![작업 공간 창](images/ko/guide-workspaces.webp)

작업 공간마다 컬렉션·환경·기록·모의 서버·모니터가 따로 있습니다. 작업 공간 창(툴바, 파일 › 작업 공간, 사이드바 위의 작업 공간 이름)에서 새 작업 공간, 이름 바꾸기, 설명, 열기, 삭제를 합니다.

모든 데이터는 자동으로 저장됩니다: 데스크톱은 앱 데이터 폴더의 `store` 폴더(파일 › 데이터 폴더 열기), 웹은 브라우저의 IndexedDB. 열려 있던 탭은 다음 실행 때 복원됩니다(설정 › 일반의 열려 있던 탭 복원).

## 14. 코드 스니펫

![오른쪽 패널의 코드 스니펫 (Python Requests)](images/ko/guide-code.webp)

오른쪽 패널의 **코드** 탭(요청 머리의 코드 버튼)과 코드 스니펫 창(Ctrl+Alt+K)은 지금 요청을 20개 언어, 34가지 코드로 보여 줍니다.

C (libcurl) · C# (HttpClient, RestSharp) · cURL · Dart (http, dio) · Go (Native) · HTTP · Java (OkHttp, Unirest) · JavaScript (Fetch, jQuery, XHR) · Kotlin (OkHttp) · NodeJs (Axios, Native, Request, Unirest) · Objective-C (NSURLSession) · OCaml (Cohttp) · PHP (cURL, Guzzle, HTTP_Request2, pecl_http) · PowerShell (Invoke-RestMethod) · Python (http.client, Requests) · R (httr, RCurl) · Ruby (Net::HTTP) · Rust (reqwest) · Shell (Httpie, wget) · Swift (URLSession)

변수 값 넣기를 켜면 `{{변수}}` 가 지금 값으로 바뀝니다. 코드 옵션에서 들여쓰기, 시간 제한, 리디렉션 따르기 같은 언어별 옵션을 정합니다. 요청 › cURL 로 복사는 바로 클립보드로 복사합니다.

## 15. 가져오기와 내보내기

![가져오기 창](images/ko/guide-import.webp)

가져오기…(Ctrl+O)는 **파일**, **폴더**, **링크**, **텍스트 붙여 넣기** 중에서 고릅니다. 파일은 끌어 놓아도 되고(데스크톱은 창 어디에나), 여러 개를 한꺼번에 가져옵니다. 형식 알아보기가 형식을 알려 줍니다.

- 컬렉션 v1·v2·v2.1, 환경, 전역 변수, 데이터 덤프
- OpenAPI 3.0·3.1, Swagger 2 (OpenAPI 폴더: 태그별 · 경로별)
- cURL 명령, HAR, Insomnia, RAML, WSDL, GraphQL 스키마

같은 이름의 컬렉션이 있어도 늘 새로 만듭니다.

![내보내기 창](images/ko/guide-export.webp)

내보내기…는 내보낼 것(컬렉션, 환경, 전역 변수, 전체 데이터 (덤프))과 형식을 고릅니다. 컬렉션은 컬렉션 v2.1·v2.0, OpenAPI 3.0·3.1, cURL 셸 스크립트, HAR 로 나갑니다. 환경은 환경 파일 형식이고, 현재 값으로 내보내기를 켜면 현재 값이 들어갑니다(비밀 값 주의). 파일로 저장 이나 클립보드로 복사를 고릅니다.

## 16. 문서와 인쇄

![컬렉션에서 만든 문서](images/ko/guide-docs.webp)

문서 보기는 컬렉션의 모든 요청을 설명(Markdown), 메서드와 주소, 헤더, 본문, 인증, cURL 예시, 저장한 예시와 함께 한 페이지로 만듭니다. 새로 고침, HTML 로 내보내기, 인쇄가 있습니다. 요청·폴더·컬렉션의 설명은 오른쪽 패널의 문서 탭에서 편집 / 미리보기로 씁니다.

![인쇄 창](images/ko/guide-print.webp)

파일 › 인쇄…(Ctrl+P)는 요청과 응답, 문서를 인쇄 창에서 미리 보고 인쇄합니다(프린터, 용지, 여백, 머리글·바닥글).

## 17. 컬렉션 실행기와 성능 테스트

![컬렉션 실행기 결과](images/ko/guide-runner.webp)

컬렉션 › 컬렉션 실행(Ctrl+R, 툴바, 컬렉션 오른쪽 클릭)은 컬렉션 실행기 탭을 엽니다. 왼쪽에서 정하고 실행하면 결과가 반복마다 나옵니다.

- **컬렉션**과 **폴더**(전체 또는 한 폴더), **환경**
- **반복 횟수**, **요청 사이 지연**
- **데이터 파일**: CSV / JSON 고르기. 행마다 한 번씩 돌고, 값은 `{{열 이름}}` 과 `pm.iterationData.get("열 이름")` 으로 씁니다.
- 변수 값 유지, 응답 본문 남기기, 오류가 나면 멈춤, 테스트가 실패하면 멈춤, 스크립트 건너뛰기
- **실행 순서**: 체크로 고르고(모두 · 없음), 끌어서 순서를 바꾸고, 원래 순서로 되돌림

결과는 요청 수·통과·실패·평균 응답과 반복별 줄(상태, 시간, 테스트)로 나오고, 줄을 누르면 요청·응답이 펼쳐집니다. 멈춤, 다시 실행, 결과 내보내기(JSON)가 있고, 실행은 컬렉션의 실행 기록에 남습니다. 스크립트의 `pm.execution.setNextRequest("이름")` 으로 순서를 바꾸고 `null` 로 멈춥니다.

![성능 테스트](images/ko/guide-performance.webp)

**성능 테스트**는 가상 사용자(JMeter 의 스레드)들이 요청을 반복해 보내며 API 의 성능을 잽니다. 컬렉션·폴더 전체는 **컬렉션 › 성능 테스트**로, 지금 편집 중인 요청 하나는 **요청 › 이 요청 성능 측정**(보내기 ▾ 메뉴에도 있음)으로 엽니다. 요청 하나를 잴 때는 저장하지 않은 내용 그대로, 그 요청이 들어 있는 컬렉션·폴더의 변수·인증·스크립트와 함께 실행됩니다.

설정은 JMeter 의 테스트 계획을 따릅니다.

| 묶음 | 항목 | 뜻 |
|---|---|---|
| 스레드 그룹 | 가상 사용자, 램프업 시간, 반복 횟수(사용자당, 0 = 시간 끝까지), 시간, 부하 형태(고정·점점 늘림·급증·정점) | 몇 명이 얼마 동안 어떤 모양으로 부하를 주는지 |
| 타이머 | 대기 타이머(없음·고정·균등 무작위·정규 분포) + 기본 대기·범위/표준 편차, 목표 처리량(분당) | 요청 사이 생각하는 시간, 전체 속도 맞추기(Constant Throughput Timer) |
| CSV 데이터 세트 | 데이터 파일(CSV/JSON), 구분자(자동·쉼표·세미콜론·탭·파이프), 변수 이름, 첫 줄 무시, 공유 방식(모든 사용자가 나눠 씀 / 사용자마다 처음부터), 파일 끝에서(처음부터 다시 / 그 사용자 멈춤) | 열이 `{{변수}}` 와 `pm.iterationData` 가 됩니다 |
| 어설션 | 기대 응답 코드(`2xx`, `200,201`), 최대 응답 시간, 최대 응답 크기, Apdex T/F | 어긴 샘플은 실패로 셉니다 |
| 통과 기준 | 평균·P90·P95·P99·최대 응답 시간, 오류율, 최소 처리량, 최소 Apdex | 끝나면 **통과 / 실패** 판정 |

**부하 시작**을 누르면 결과가 JMeter 의 리스너처럼 탭으로 나옵니다.

- **요약** — 샘플 수, 성공·오류 수와 비율, 시간 초과, 어설션 실패, 처리량과 최대 초당 요청, 최대 동시 사용자, 평균·최소·최대·표준 편차, 중앙값·P75·P90·P95·P99, 지연 시간(첫 바이트)·연결 시간, Apdex, 받은/보낸 데이터와 KB/초, 평균 크기, 통과 기준 표, **지난 실행과 비교**(같은 대상의 바로 전 실행 대비 변화), 응답 시간 구성(DNS·TCP·TLS·요청·첫 바이트 대기·내려받기).
- **요약 보고서 / 집계 보고서** — JMeter 의 Summary Report·Aggregate Report 와 같은 열(요청별 + TOTAL).
- **그래프** — 시간별 응답 시간(평균·P90·P95·P99), 활성 사용자, 초당 트랜잭션, 초당 응답 코드, 초당 받은 데이터, 응답 시간 분포.
- **결과 트리** — 샘플 하나하나(전체/실패), 고르면 URL·코드·실패 이유·지연·연결·크기·스레드가 보입니다.
- **응답 코드·오류** — 코드별 개수와 실패 이유 순위.

보고서는 **HTML 보고서**(그래프와 표가 든 페이지), **CSV**(요청별 집계와 초별 기록), **JTL**(JMeter 결과 파일 — `jmeter -g 파일.jtl -o 폴더` 로 JMeter 대시보드를 만들 수 있음), **JSON** 으로 저장합니다. 실행은 컬렉션의 실행 기록에 남습니다.

예제 컬렉션에 성능 시험 셋이 있습니다. **Performance — one API, quick check** 는 공개 서버 하나를 작은 부하로 잽니다. **Performance — shop API on a local mock** 과 **Performance — CSV logins, spike and loops** 는 실행기가 그 컬렉션의 **모의 서버**를 띄워 그 서버에 부하를 주므로 인터넷도, 남의 서버도 쓰지 않습니다. 셋 모두 설정(스레드 그룹·타이머·데이터·어설션·통과 기준)이 미리 들어 있어 성능 테스트를 열고 부하 시작만 누르면 됩니다.

## 18. 모의 서버

![모의 서버와 호출 기록](images/ko/guide-mock.webp)

모의 서버는 컬렉션 요청에 저장한 예시(응답)로 대답하는 가짜 서버입니다. 새 모의 서버(또는 컬렉션 오른쪽 클릭 › 모의 서버 만들기)에서 이름, 컬렉션, 환경, 포트 (0 = 자동), 응답 지연 (ms), 주소를 컬렉션 변수 `{{mockUrl}}` 로 저장, CORS 허용, 앱을 열면 자동 시작 을 정하고 시작합니다.

- 요청이 오면 메서드와 경로(경로 변수 `:id`, 변수가 든 주소 포함)가 맞는 예시를 고릅니다. 헤더 `x-mock-response-name`, `x-mock-response-code`, `x-mock-response-id` 로 특정 예시를 고릅니다. 맞는 예시가 없으면 404 입니다.
- 데스크톱은 `http://127.0.0.1:<포트>` 에서 실제로 응답하므로 다른 프로그램도 부를 수 있습니다. 웹 판은 이 앱 안에서만 응답합니다(`mock.<id>.local` 주소).
- 맞춰 보기에 경로를 넣으면 어느 예시가 응답할지 미리 봅니다. 호출 기록에는 들어온 요청과 응답이 남습니다.

## 19. 모니터

![모니터 실행 기록](images/ko/guide-monitor.webp)

모니터는 컬렉션을 정해진 간격(5분마다, 15분마다, 30분마다, 1시간마다, 6시간마다, 12시간마다, 하루마다)으로 실행해 결과를 남깁니다. 새 모니터(또는 컬렉션 오른쪽 클릭 › 모니터 만들기)에서 이름, 컬렉션, 환경, 간격, 실패하면 알림을 정합니다. 앱이 열려 있는 동안 실행되고(설정 › 데이터의 모니터 실행), 지금 실행으로 바로 돌립니다. 실행 기록은 막대와 표(통과, 실패, 오류, 걸린 시간)로 보여 줍니다.

## 20. 플로우

![플로우 블록과 실행 기록](images/ko/guide-flow.webp)

플로우는 블록을 이어 요청을 자동화합니다. 블록: 시작, 요청 보내기(컬렉션의 요청 고르기), 조건(JS 식, 거짓이면 멈춤 또는 블록으로), 변수 정하기(플로우·환경·전역 범위), 기다리기, 기록, 반복, 스크립트. 블록 안에서 `{{response.code}}`, `{{flow.이름}}` 을 씁니다. 실행 을 누르면 블록이 차례로 초록(성공)·빨강(실패)으로 바뀌고 기록이 남습니다.

## 21. API 정의

![API 정의와 개요](images/ko/guide-api.webp)

새 API 는 API 정의를 씁니다. 정의 형식: OpenAPI 3.0, OpenAPI 3.1, Swagger 2.0, GraphQL SDL, AsyncAPI, RAML 1.0, Protobuf. 편집기 옆에 작업(경로·메서드) 개요와 검사 결과(올바른 정의 · 작업 n개, 필드가 없음 …)가 나옵니다. 파일에서 불러오기, 컬렉션 만들기(정의에서 요청 만들기), 컬렉션 갱신(연결된 컬렉션을 정의에 맞춤)이 있습니다.

## 22. GraphQL

![GraphQL 스키마 탐색기와 쿼리](images/ko/guide-graphql.webp)

GraphQL 요청은 본문에 **쿼리** 와 **GraphQL 변수 (JSON)** 편집기가 있습니다. 스키마 가져오기는 주소에 introspection 쿼리를 보내 스키마를 읽고, 그다음에는 탐색기(타입·필드 찾기, 필드를 눌러 쿼리 만들기, SDL 로 보기), 자동 완성(Ctrl+Space), 스키마 검사가 켜집니다. 보내기는 POST 로 쿼리를 보냅니다.

## 23. WebSocket, Socket.IO, Server-Sent Events

![WebSocket: 연결과 메시지](images/ko/guide-websocket.webp)

**WebSocket** — 주소(`ws://`, `wss://`)를 쓰고 연결 합니다. 메시지 부분에서 텍스트·JSON·바이너리를 보내고, 메시지 저장으로 이름 붙여 두었다가 저장한 메시지에서 다시 씁니다. 헤더, 설정(하위 프로토콜 (쉼표), 연결 시간 제한, 재연결 시도 횟수, 최대 메시지 (MB))이 있습니다. 주고받은 메시지는 시각과 함께 메시지 목록에 쌓이고 메시지 거르기로 찾습니다. 브라우저판 WebSocket 은 사용자 헤더를 보낼 수 없습니다(데스크톱 앱은 가능).

![Socket.IO: 이벤트와 응답(ack)](images/ko/guide-socketio.webp)

**Socket.IO** — v2·v3·v4 클라이언트(클라이언트 버전), 경로, 네임스페이스(주소의 경로: `/chat`), 인증 데이터 (JSON) 를 정합니다. 이벤트 이름과 인수(JSON 배열은 인수 여러 개)를 보내고, 응답(ack) 기다리기를 켜면 응답을 받습니다. 이벤트 부분에서 들을 이벤트를 켜거나 모든 이벤트 받기를 켭니다. 바이너리도 됩니다.

![Server-Sent Events](images/ko/guide-sse.webp)

**Server-Sent Events** — text/event-stream 응답을 이벤트 단위(이벤트 이름, id, 데이터)로 보여 줍니다. Last-Event-ID 헤더와 쿠키 보내기를 정할 수 있습니다.

## 24. MQTT

![MQTT: 구독과 발행](images/ko/guide-mqtt.webp)

MQTT 는 `mqtt://`, `mqtts://`(TLS), `ws://`, `wss://` 주소로 연결합니다(웹 판은 WebSocket 만). **연결 설정**: MQTT 버전(3.1, 3.1.1, 5.0), 클라이언트 ID, 사용자 이름, 암호, Keep alive (초), 클린 세션, 세션 만료 (초). **구독**: 토픽 추가로 토픽과 QoS 를 넣으면 연결할 때 켠 토픽을 구독합니다(`+` 는 한 단계, `#` 는 그 아래 전부). **발행**: 토픽, QoS 0–2, 보존, 내용, v5 속성. **Last Will**: 연결이 끊기면 보낼 메시지. 받은 메시지는 토픽과 함께 목록에 나옵니다. 설정 › 데이터의 MQTT 패킷 모두 기록을 켜면 콘솔에 모든 패킷이 남습니다.

## 25. gRPC

![gRPC: 서비스 정의와 단일 호출](images/ko/guide-grpc.webp)

gRPC 는 주소(`host:50051`, TLS 는 설정에서)를 쓰고 **서비스 정의** 부분에서 서버 리플렉션 또는 .proto 파일(.proto 열기, 붙여 넣기, import 포함 여러 파일)로 서비스를 불러옵니다. 메서드를 고르면 예시 메시지로 메시지가 채워집니다. 메서드 종류는 단일 호출, 서버 스트리밍, 클라이언트 스트리밍, 양방향 스트리밍이고, 스트리밍에서는 메시지를 여러 번 보낸 뒤 스트림 끝내기를 누릅니다. 메타데이터, 기한 (ms, 0 = 없음), TLS 사용을 정합니다. 응답 메시지·응답 헤더·트레일러·상태가 목록에 나옵니다. 웹 판은 gRPC-Web 으로 호출하고(서버가 지원해야 함) 리플렉션은 데스크톱 앱에서 됩니다.

## 26. 쿠키, 인증서, 프록시

![쿠키 창](images/ko/guide-cookies.webp)

**쿠키** — 응답의 Set-Cookie 는 쿠키 저장소에 들어가고 같은 도메인의 다음 요청과 리디렉션에 붙습니다. 쿠키 창에서 도메인 추가, 쿠키 추가, 쿠키 편집 (Set-Cookie 형식), 도메인 지우기, 모두 지우기를 하고, 스크립트 허용 도메인(`pm.cookies.jar()` 로 읽고 쓸 수 있는 도메인)을 정합니다. 요청의 설정 › 쿠키 끄기는 그 요청만 쿠키를 쓰지 않습니다.

![인증서 창](images/ko/guide-certificates.webp)

**인증서** — CA 인증서(사용자 CA 인증서 쓰기, CA 파일 추가 (PEM))와 클라이언트 인증서(호스트와 포트, CRT + KEY (PEM) 또는 PFX/P12, 암호)를 둡니다. 호스트가 맞으면 상호 TLS 로 보냅니다. 인증서는 데스크톱 앱에서 씁니다. 자체 서명 인증서는 SSL 인증서 확인을 끄거나 CA 를 더하세요.

![프록시 창](images/ko/guide-proxy.webp)

**프록시** — 쓰지 않음, 시스템 프록시(환경 변수와 Windows 설정을 읽음), 사용자 프록시 중에서 고릅니다. 사용자 프록시는 프록시 주소(HTTP(S) 또는 `socks5://`), 프록시 인증(사용자, 암호), 거치지 않을 주소(`localhost`, `*.example.com` …)를 씁니다. 브라우저판은 브라우저의 프록시를 씁니다.

## 27. 요청 캡처

![요청 캡처 창](images/ko/guide-capture.webp)

요청 캡처는 로컬 HTTP 프록시를 띄웁니다(데스크톱 앱). 포트, 주소 거르기 (포함), 세션 이름을 정하고 캡처 시작 을 누른 뒤 브라우저나 기기의 HTTP 프록시를 `127.0.0.1:<포트>` 로 바꾸면 요청이 기록됩니다. HTTP 는 요청과 응답 전체가, HTTPS 는 내용 없이 호스트와 크기만 남습니다. 사이드바의 캡처 구역에서 세션을 열고, 요청으로 열기, 컬렉션에 저장, HAR 로 내보내기를 합니다.

## 28. 콘솔

![콘솔: 요청과 응답의 자세한 내용](images/ko/guide-console.webp)

아래 패널의 **콘솔**(Ctrl+Alt+C)에는 보낸 모든 요청이 메서드·주소·상태·시간·크기와 함께 남고, 줄을 누르면 요청 헤더·요청 본문·응답 헤더·응답 본문이 펼쳐집니다. 스크립트의 `console.log` / `info` / `warn` / `error` 도 나옵니다. 전체·네트워크·로그·정보·경고·오류로 거르고(오류에는 보내지 못한 요청도 나옵니다), 콘솔 검색, 시각 표시, 복사, 지우기가 있습니다. **메시지** 탭은 앱의 알림 기록입니다.

## 29. 유틸리티

![JWT 디코더](images/ko/guide-utilities.webp)

도구 › 유틸리티(툴바 버튼)에는 작은 도구 창이 있습니다.

- **JWT 디코더** — 헤더·페이로드·서명을 풀고, 만료를 보여 주고, HS 비밀 키로 서명 확인(HS256/384/512).
- **인코더·디코더** — Base64, Base64URL, URL, HTML, 16진수, 유니코드 이스케이프 … 인코딩과 디코딩, 결과를 입력으로.
- **해시·HMAC** — MD5, SHA-1, SHA-256, SHA-384, SHA-512 와 HMAC 키 (선택).
- **타임스탬프 변환** — Unix 초·밀리초, ISO 8601, UTC, 현지 시각, RFC 2822, 지금부터.
- **JSONPath 시험** — JSON 에 경로 식을 바로 시험(`$` 루트, `..` 모든 자손, `[?(@.price<10)]` 조건 …).
- **응답 비교** — 두 텍스트·응답을 줄 단위로 비교, JSON 은 키 정렬해 비교.
- **동적 변수** — 아래 그림.

![동적 변수 목록](images/ko/guide-dynamic.webp)

## 30. 설정

![설정: 요청 탭](images/ko/guide-settings.webp)

설정…(Ctrl+,)의 탭입니다.

| 탭 | 내용 |
| --- | --- |
| 일반 | 언어, 열려 있던 탭 복원, 미리보기 탭 (한 번 클릭은 같은 탭에), 상태 표시줄과 시계, 튜토리얼 시작 |
| 요청 | 요청 시간 제한 (0 = 없음), 최대 응답 크기, 최대 리디렉션 수, HTTP 버전, 스크립트 시간 제한, User-Agent, SSL 인증서 확인, 리디렉션 자동 따라가기, no-cache 헤더 보내기, X-Request-Token 헤더 보내기, 쿠키 자동 관리, 키·값 앞뒤 공백 지우기 |
| 편집기 | 편집기 글꼴, 편집기 글자 크기, 줄 간격, 문법 색 구성, 들여쓰기 너비, 들여쓰기 문자, 응답 위치(아래 · 옆), 편집기 줄 바꿈, 응답 줄 바꿈, 합자 |
| 네트워크 | 프록시(쓰지 않음 · 시스템 프록시 · 사용자 프록시), 프록시 설정…, 인증서…, 쿠키…, 요청 캡처 포트 |
| 데이터 | 기록 남기기, 기록에 응답 본문도 남기기, 모니터 실행, MQTT 패킷 모두 기록, 작업 공간…, 가져오기, 데이터 폴더 열기 |
| 테마 | 다크·라이트 테마와 직접 만드는 테마 |
| 글꼴 | 화면 글꼴과 크기 |
| 시작 화면 | 시작할 때 시작 화면·안내 창 표시, 카드마다 보이기(최근, 샘플, 도구 카드 보이기, 움직이는 배경), 튜토리얼 안내 띠 |
| 배경 | 배경 종류(움직이는 배경·이미지·없음), 움직이는 배경 24가지와 바꾸기, 움직임 속도와 배경 불투명도(% — 한 줄), 시작할 때 배경 무작위, 자동 변경 간격, 배경 이미지…·지우기, 맞춤 |
| 단축키 | 모든 단축키 (31장) |

요청 탭의 값은 요청마다 설정 부분에서 따로 바꿀 수 있습니다. 언어 전환(Ctrl+Alt+L, 툴바의 국기)은 한국어와 영어를 바꿉니다.

## 31. 단축키

![단축키 목록](images/ko/guide-shortcuts.webp)

| 단축키 | 동작 | 단축키 | 동작 |
| --- | --- | --- | --- |
| Ctrl+T | 새 요청 | Ctrl+Enter | 보내기 |
| Ctrl+Shift+N | 새 컬렉션 | Ctrl+Alt+Enter | 보내고 응답 저장 |
| Ctrl+O | 가져오기… | Ctrl+R | 컬렉션 실행 |
| Ctrl+S | 저장 | Ctrl+K | 작업 공간에서 찾기 |
| Ctrl+Shift+S | 다른 이름으로 저장… | Ctrl+F | 탭에서 찾기 |
| Ctrl+Alt+S | 모두 저장 | Ctrl+Alt+C | 콘솔 |
| Ctrl+W | 닫기 | Ctrl+Alt+E | 환경 관리 |
| Ctrl+Tab | 다음 탭 | Ctrl+Alt+K | 코드 스니펫 |
| Ctrl+E / F2 | 이름 바꾸기 | Ctrl+Alt+V | 응답을 옆에 |
| Ctrl+D | 복제 | Alt+Z | 편집기 줄 바꿈 |
| Delete | 삭제 | Ctrl+Space | 완성 (스크립트·GraphQL) |
| Ctrl+= / Ctrl+- | 편집기 글자 크기 | `{{` | 변수 완성 |
| Ctrl+0 | 실제 크기 (100%) | Ctrl+P | 인쇄… |
| Ctrl+Shift+P | 명령 팔레트… | Ctrl+, | 설정… |
| Ctrl+Alt+L | 언어 전환 | Shift+F1 | 튜토리얼 |
| F1 | 프로그램 정보… | F11 | 전체 화면 |
| Ctrl+Z / Ctrl+Y | 실행 취소·다시 실행 | Ctrl+J | 아래 패널 |

## 32. 데스크톱과 웹의 차이

![정보 패널: 플랫폼과 네트워크 엔진](images/ko/guide-info.webp)

화면과 기능은 같고, 네트워크와 파일을 다루는 곳만 다릅니다. 정보 패널의 네트워크 엔진이 Rust (데스크톱) 인지 브라우저 fetch (웹) 인지 보여 줍니다.

| 기능 | 데스크톱 (Tauri) | 웹 |
| --- | --- | --- |
| HTTP | Rust 엔진: 헤더 순서·대소문자 그대로, 단계별 시간, keep-alive, HTTP/2 (ALPN, h2c), zstd | 브라우저 fetch: CORS 규칙을 따름, 브라우저가 막는 헤더는 못 보냄 |
| 인증서·프록시 | CA·클라이언트 인증서, 시스템·사용자·SOCKS5 프록시 | 브라우저 설정을 따름 |
| NTLM | 됨 | 안 됨 |
| WebSocket | 사용자 헤더 가능 | 사용자 헤더 불가 |
| MQTT | TCP·TLS·WebSocket | WebSocket 만 |
| gRPC | HTTP/2, 서버 리플렉션 | gRPC-Web (서버가 지원해야 함) |
| 모의 서버 | 실제 로컬 포트 | 앱 안에서만 (`mock.<id>.local`) |
| 요청 캡처 | 됨 | 안 됨 |
| OAuth 2.0 | 앱 창에서 콜백 가로채기 또는 시스템 브라우저 | 콜백 주소를 붙여 넣음 |
| 저장소 | 앱 데이터 폴더의 파일 | 브라우저 IndexedDB |

웹 판에서 CORS 때문에 요청이 막히면 응답 자리에 "브라우저판은 CORS 규칙을 따릅니다" 안내가 나옵니다. 그럴 때는 데스크톱 앱을 쓰세요.

## 33. 문제 해결

- **요청을 보낼 수 없었습니다** — 응답 자리에 오류 코드(ENOTFOUND, ECONNREFUSED, ETIMEDOUT, ECERT …)와 도움말이 나옵니다. 콘솔 열기로 자세히 봅니다.
- **인증서 오류** — 이 요청만 SSL 확인 끄고 다시 보내기를 누르거나, 설정 › 요청의 SSL 인증서 확인을 끄거나, 인증서 창에 CA 를 더합니다.
- **변수가 빨강** — 정의되지 않은 변수입니다. 활성 환경을 확인하고, 오른쪽 패널의 변수 탭에서 범위를 봅니다.
- **모의 서버가 404** — 요청에 예시가 있는지, 메서드와 경로가 맞는지 맞춰 보기로 확인합니다.
- **튜토리얼** — 도움말 › 튜토리얼(Shift+F1)은 실제 화면을 움직이며 기능을 소개합니다. 아무 요청도 보내지 않고 끝나면 설정과 탭을 되돌립니다.
- **튜토리얼 영상** — 예제로 모든 기능을 차례로 보여 주는 약 5분짜리 자막 영상(53장)입니다. 저장소에서 `npm run tutorial:video`(영어는 `-- --lang en`)로 만들고, `doc/video/MyPostMaster-Tutorial.mp4` 와 프로젝트 폴더에 저장됩니다.
