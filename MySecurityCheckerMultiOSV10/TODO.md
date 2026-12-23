# MySecurityChecker — 남은 일 (2026-12-23 기준)

위에서부터 차례로 하면 됩니다. 끝난 것은 `[x]`로 바꿉니다.

## 지금 상태

- 엔진(`crates/seccore`), 명령줄(`seccheck`), 웹 서버, 화면(`src/`)이 모두 작성되어 있습니다.
- 브라우저에서 소스 검사, 여섯 화면, 대화 상자, 설정 7개 탭, 메뉴, 영어·어두운 테마를 눈으로 확인했습니다.
- 자동 시험(웹 화면, `cargo xtask test --only gui`): **53개 중 24개 통과, 29개 실패.** 원인은 아래 1번에 있습니다.
- 설치 파일은 아직 만들지 않았습니다.

## 1. 자동 시험의 실패 고치기

- [ ] **실제 버그, 23개 실패의 원인.** 발견 항목 검색에서 `(f.standards ?? []).flatMap is not a function`. 엔진은 발견 항목의 `standards`를 객체(`{"owasp-2025": ["A05:2025"]}`)로 주는데 화면은 배열(`[id, codes]`)로 읽습니다.
  - `src/sec/results.js`의 `matches`: 검색어를 넣으면 오류가 납니다.
  - `src/sec/details.js`의 `detailsHtml`: 같은 까닭으로 오른쪽 "관련 규정·표준"이 나오지 않습니다.
  - 불러올 때(`src/context.js`의 `loadScan`) 한 번 `Object.entries`로 바꾸거나 두 곳을 고칩니다. 규칙 목록(`rules`)의 `standards`는 모양이 다를 수 있으니 따로 확인합니다.
- [ ] 시험 쪽 문제: 허락 없는 대상의 오류는 `not-authorized`를 `error.message`가 아닌 곳에서 받는지 확인 (`test/checks.js`, "a public address needs permission first").
- [ ] "the start page lists the target" (심각 항목 수가 0): 시험은 공개 취약점 조회를 끄므로 심각 항목이 없을 수 있습니다. 높음까지 더해 보도록 시험을 고칩니다.
- [ ] "the choices, with the standards for this kind" (`standards`)와 "a question about the finding"은 첫 버그를 고친 뒤 다시 돌려 보고 원인을 찾습니다.
- [ ] 설명서·따라 하기 창 시험 2개는 `doc/`의 문서가 없어서 실패합니다. 3번에서 해결됩니다.

## 2. 나머지 확인

- [ ] 요약 화면을 고친 뒤(점수 칸의 주소, 폭 전체를 쓰는 "먼저 고칠 것"), 보고서 창의 점검표 이름 겹침, 바로 가기 키 창 정렬을 고친 뒤의 모습을 화면으로 확인. 코드는 고쳤으나 눈으로 보지 못했습니다.
- [ ] 인쇄 미리 보기 창 확인. 인쇄할 내용을 고르는 창까지만 보았습니다.
- [ ] Rust 시험 전체: `cargo xtask test --only rust` (src-tauri, secserver, xtask는 보안 검사용으로 바꾼 뒤 돌린 적이 없습니다).
- [ ] 데스크톱 시험: `cargo xtask test --only desktop` (새로 쓴 `xtask/src/test/desktop.rs` 포함, 아직 돌리지 않았습니다).
- [ ] 이 컴퓨터, 네트워크, 웹 사이트 검사를 화면에서 한 번씩 끝까지 돌려 보기.
- [ ] NVD 조회, 오프라인 자료 내려받기, 실제 AI 서비스 연결 확인 (AI는 시험용 가짜 서비스로만 확인).
- [ ] 쓰지 않는 코드 정리: `src-tauri`의 `open_view_window`, `open_attachment`, `read_base64_file`, `src-tauri/capabilities` 설명.
- [ ] `assets/licenses.json`을 이 프로젝트의 라이브러리로 다시 만들기 (메일 프로그램의 목록이 남아 있을 수 있음).
- [ ] 루트의 `*.cmd`, `*.sh`가 제대로 도는지 확인.

## 3. 문서

- [ ] `test/guide-shots.js` 작성 (설명서 그림의 장면, `cargo xtask shots`).
- [ ] `doc/UsersGuide.md`, `doc/UsersGuide.en.md`, `doc/Tutorial.md`, `doc/Tutorial.en.md`와 그림.
- [ ] 루트에 `README.md`, `ARCHITECTURE.md`, `USERSGUIDE.md`.
  - 적을 한계: 자동 점검만으로 인증·적합성이 증명되지 않음, CVSS v4 점수는 근사값, 국내 점검 항목(KISA)은 2차 자료로 정리해 원문과 대조가 필요하고 다른 표준도 원문 대조 전.

## 4. 마무리

- [ ] 경고 0, 실패 0으로 전체 시험 통과: `cargo xtask test`.
- [ ] Windows 설치 파일과 웹 실행 파일: `cargo xtask build all`. 설치하고 지워 보기.
- [ ] macOS·Linux 설치 파일은 각 운영체제에서 `build-mac.sh`, `build-linux.sh`로 만들어야 합니다. 이 PC에서는 컴파일도 해 보지 못했습니다.
