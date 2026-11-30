# MySourceEditor 구조 (Architecture)

개발자를 위한 문서입니다. 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md)를 보세요.

## 1. 한눈에

**화면은 JavaScript(Vite, 프레임워크 없음) + CodeMirror 6, 핵심은 Rust**입니다. 셸(메뉴 막대·툴바·패널·OS 창 팝업·테마·인쇄·시작 화면)은 MyHexaMaster에서 가져왔습니다.

| 층 | 위치 | 하는 일 |
| --- | --- | --- |
| 셸 | `src/app.js`, `src/popup.js`, `src/ui/*`, `src/themes.js`, `src/*.css` | 메뉴 막대(제목 표시줄 겸용), 접히는 툴바, 좌(탐색기)·우(심볼·관계·책갈피·클립·정보)·아래(메시지·결과·컨텍스트·출력·정보) 패널, 상태 표시줄, 시작 화면, OS 창 팝업, 테마, 한/영, 튜토리얼 |
| 문서·탭 | `src/editor/documents.js` | 열기(인코딩·줄 끝 감지)·저장(원래 인코딩·BOM·줄 끝, 백업)·다시 읽기·바뀐 파일 감지·세션·파일별 기억. 탭마다 편집기가 살아 있어 실행 취소·스크롤이 유지됨 |
| 편집기 | `src/editor/source.js` | CodeMirror 6 + 심볼 색(ViewPlugin), 책갈피 칸, 찾기 표시, 세로 안내선(layer), 들여쓰기 안내선, 줄 끝 표시, 덮어쓰기, 열 모드, 완성·호버, Ctrl+클릭, 나눠 보기(트랜잭션 동기화) |
| 언어·색 | `src/editor/languages.js`, `palettes.js`, `highlight.js` | 언어 id → Lezer 문법 또는 legacy 모드(지연 로드), 문법 색 구성(CSS 변수), 인쇄·컨텍스트 창용 정적 강조 |
| 헥사·비교 | `src/editor/hexview.js`, `compare.js` | 가상 스크롤 헥사 편집, @codemirror/merge 비교 |
| 코드 인텔리전스 | `src/codeintel.js` | 개요(심볼 창), 심볼 색 지도, 완성, 호버, 정의로 이동, 참조, 컨텍스트 창, 탐색 기록 |
| 프로젝트 | `src/project/project.js` | 프로젝트 목록, 데스크톱 스캔 / 웹 폴더 핸들 색인, 저장 시 재색인 |
| 패널 | `src/panels/right.js`, `bottom.js`, `explorer.js` | 심볼 창, 관계 창(지연 확장 나무), 책갈피, 클립, 정보 / 검색 결과, 컨텍스트, 출력 / 프로젝트 파일 나무 |
| 도구 창 | `src/tools/toolwin.js` ↔ `src/tools/host.js` | 찾기·파일에서 찾기·이동·심볼·프로젝트·비교·폴더 비교·정렬·열·인코딩·단어 세기·문자표·체크섬·매크로·스크립트·사용자 도구·이름 바꾸기·클립·`form`. 창은 문서를 직접 만지지 않고 주 창에 요청(`action('tool')` → `tool-reply`) |
| 원격·콘솔 | `src/remote/remote.js`, `src/remote/console.js` | 계정(로컬 저장, 암호는 원할 때만), 연결과 호스트 키 확인(`HOSTKEY|new|지문` → 묻고 다시 연결), 원격 문서 열기·저장·올리기, xterm.js 콘솔 탭 |
| Git | `src/git/git.js` | `src_git`로 git 실행: 상태·show(파일 인코딩으로 디코딩)·log·blame(`--contents -`)·add·restore·commit·pull·push, 출력 파서 |
| 사용자 언어 | `src/domain/wordfile.js`, `src/domain/userlangs.js` | UltraEdit 워드 파일 → 스트림 모드(`languages.js` `registerUserLanguages`)와 함수 목록(UltraEdit 정규식 변환 `ueRegex`) |
| 암호화·변경 표시 | `src/domain/crypto.js`, `src/editor/changes.js` | WebCrypto AES-256-GCM + PBKDF2 (`MYSRCENC` 머리), 바뀐 줄 거터와 개요 캔버스 |
| SI 가져오기 | `src/project/siproject.js` | `.siproj`(XML 값)·`.PR`(바이너리 안 ASCII·UTF-16 경로)·파일 목록 → `files`가 있는 프로젝트(스캔 루트로 그대로) |
| 다리 | `src/core/core.js`, `core-worker.js` | 데스크톱 `invoke('core_call')` / 웹 WebAssembly 워커(JSON ABI `sc_*`) |
| **Rust 코어** | `crates/srccore` | 아래 2장 |
| 웹용 Rust | `crates/srcwasm` → `public/srccore.wasm` | `sc_alloc/sc_free/sc_call/sc_result_len`, `env.sc_progress` |
| **데스크톱 백엔드** | `src-tauri` | 아래 3장 |

## 2. Rust 코어 — `crates/srccore`

`Engine::call(method, args)` 하나의 JSON API. 위치는 1부터의 줄과 UTF-16 열(편집기 단위), 바이트는 base64.

| 모듈 | 내용 |
| --- | --- |
| `lang.rs` | 언어 표(id·이름·확장자·파일 이름·계열·주석/문자열 규칙)와 감지(파일 이름, 확장자, `#!`, `<?xml`) |
| `lexer.rs` | 토크나이저: 식별자(비 ASCII 포함)·숫자·문자열(원시·삼중 따옴표·템플릿)·구두점·전처리 줄, 주석 건너뜀, 줄 시작·들여쓰기·UTF-16 열 |
| `symbols.rs` | 심볼 파서. C 계열은 괄호 짝과 문장 단위 규칙(컨테이너·함수 정의/선언·필드·열거 값·typedef·Go/Rust/Kotlin 키워드), Python은 들여쓰기, Ruby/Lua/Julia/Elixir는 `end` 짝, VB는 `End X`, 그 밖은 줄 규칙(Pascal, Fortran, Verilog, VHDL, Haskell, Erlang, Shell, SQL, asm, HTML(+내장 스크립트), XML, CSS, JSON, YAML, TOML/INI, Markdown, Make, CMake, Dockerfile, diff). 함수마다 호출 이름(호출 그래프), 클래스마다 기반 클래스 |
| `index.rs` | 프로젝트 색인: 파일별 심볼·식별자 위치, 이름→파일. 찾기(점수: 정확·접두·단어 부분·포함·첫 글자들·순서), 정의(순위), 참조, 호출자·피호출, 호출 나무, 계층, 완성, 스니펫, 이름→종류 지도. `prepare`(잠금 밖, 병렬)와 `insert` |
| `search.rs` | 찾기(정규식·단어·대소문자), 모두 바꾸기(그룹, `\n` `\t`), 파일 필터(`*.c;*.h`, 괄호), 이진 판별 |
| `textops.rs` | 텍스트 연산 60여 가지와 통계 |
| `encoding.rs` | 29가지 인코딩 읽기(BOM·UTF-16 추정·UTF-8·대체)·쓰기(BOM, 매핑 불가 표시), 줄 끝 판별 |
| `format.rs`, `diff.rs`, `hash.rs` | JSON/XML 정리·한 줄로, 괄호 들여쓰기, 줄 비교와 unified diff, CRC-32·MD5·SHA |
| `engine.rs` | 디스패치 |

## 3. 데스크톱 — `src-tauri`

- `srccmd.rs` — `CoreState`(Engine 하나). `core_call`·`core_cancel`(진행률 `io-progress`), `src_read`(인코딩 감지, 이진이면 바이트)·`src_write`(줄 끝 변환, 임시 파일 교체, `.bak`)·`src_write_bytes`·`src_stat`, `src_project_scan`(폴더를 걸으며 여러 스레드로 읽고 파싱, 잠금 안에서 넣기만), `src_find_in_files`·`src_replace_in_files`(병렬, 파일마다 원래 인코딩), `src_compare_folders`, `src_run_tool`(출력 스트리밍 `tool-output`)·`src_kill_tool`, `src_create`·`src_rename`.
- `remote.rs` — 원격 파일과 콘솔. FTP/FTPS(`suppaftp` + rustls, 명시적·암묵적 TLS, 자체 서명 허용 선택)와 SFTP(`russh` + `russh-sftp`, 순수 Rust: curve25519·ed25519·ECDSA·RSA, 암호·keyboard-interactive·개인 키). 연결 id별 보관, list/read/write(SFTP는 임시 이름 후 교체)/stat/op. 호스트 키는 처음 쓸 때 믿기(`known_hosts.json`). 콘솔은 SSH pty 셸 또는 Telnet(옵션 협상, NAWS)을 `term-output` 이벤트로 흘림(UTF-8 조각 이어 붙임). `remote/testsrv.rs`는 시험용 SSH·SFTP·FTP·Telnet 서버(127.0.0.1)로 `cargo test`와 `examples/remote_servers.rs`(데스크톱 E2E)가 씁니다.
- `srccmd.rs`의 `src_git` — git을 창 없이 실행해 텍스트와 바이트(base64)를 돌려줌.
- `lib.rs` — 창(프레임 없는 주 창, 팝업 OS 창 `POPUP_KINDS`, 문서 창, 인쇄용 렌더 창), 글꼴, 클립보드, 배경, 창 끌기, 여러 실행. `printing.rs`, `window_state.rs`, `instance.rs`, `explorer.rs`, `files.rs`.

## 4. 웹

- 파일은 File System Access(Chrome·Edge, 같은 파일에 다시 저장) 또는 `<input>`·끌어 놓기로 읽어 코어로 디코딩하고, 저장은 코어로 인코딩해 핸들에 쓰거나 내려받기.
- 프로젝트는 `showDirectoryPicker` 핸들(IndexedDB에 보관)로 파일을 읽어 워커의 코어에 `indexFiles`.
- 팝업은 같은 페이지의 iframe 창(`src/platform/popups.js` PopupHost).

## 5. 테스트 — `npm test`

| 범주 | 내용 |
| --- | --- |
| unit | `test/unit/*.test.js` — 실제 코어(wasm)를 Node에서: 모든 언어의 강조기 존재, 모든 예제의 심볼, 정의·참조·호출 그래프·계층·완성·이름 바꾸기, 검색, 텍스트 연산, 모든 인코딩 왕복, 서식·비교·해시; 설정·매크로; 기능 점검표 |
| i18n | 쓰는 키가 한/영 모두 있는지 |
| rust | `crates/srccore`(언어 계열별 파서 시험 포함) + `src-tauri --lib` |
| web | 헤드리스 Edge + 자체 Vite: 시작 화면, 편집·여러 커서·열 모드·줄 명령·책갈피·접기·나눠 보기·헥사 모드, 정의·참조·관계·계층·컨텍스트·심볼 찾기·이름 바꾸기, 찾기·바꾸기·파일에서 찾기·이동, 정렬·열·서식·인코딩·통계·비교·매크로·스크립트·클립·미리보기, 설정·영어 + **모든 명령 한 번씩** |
| tutorial | 튜토리얼 모든 단계 |
| desktop | `--desktop`: 디버그 exe + WebView2 CDP, 임시 폴더의 파일로 인코딩 읽기·저장, 바뀐 파일 감지, 프로젝트 색인, 파일에서 찾기·바꾸기, 스마트 이름 바꾸기, 폴더 비교, 사용자 도구, 이진 파일, **시험 서버로** SFTP(호스트 키·열기·저장·올리기)·FTP(EUC-KR 왕복·폴더 조작)·SSH/Telnet 콘솔, 임시 저장소의 Git, 디스크 파일 암호화, Source Insight 프로젝트 가져오기, 백업과 비교 |

## 6. 새 기능을 더할 때

- **기능 점검표** `test/features.mjs`: 기능마다 출처(Source Insight·UltraEdit), 구현, 증명하는 시험. `test/unit/features.test.js`가 모두 실제로 있는지 확인합니다.
- **명령**: `src/app.js`의 `commands`, 메뉴(`MENUS`/`SUBMENUS`), 툴바(`TOOLBAR` — 도구는 툴바에), 단축키(`SHORTCUTS`, popup.js `SHORTCUT_LIST`), 텍스트 `src/i18n/app-texts.js`, 아이콘 `src/icons-code.js`. 웹 E2E의 "모든 명령"이 자동으로 실행합니다.
- **코드를 이해하는 일**은 `crates/srccore`에 넣고 `engine.rs`에 메서드를 엽니다 — 데스크톱과 웹이 함께 얻습니다.
- **도구 창**: `TOOL_SIZES`(toolwin.js)와 lib.rs `POPUP_KINDS`에 종류를 더하고, 창은 `call(op)`로, 주 창은 `host.js`의 `ops`로.
