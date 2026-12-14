# MyMDShare 구조

이 문서는 코드를 고치거나 기능을 더하려는 개발자를 위한 것입니다. 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md)를 보세요.

## 한눈에

```text
┌──────────────────────────────── 메인 창 (label "main") ─────────────────────────────────┐
│ src/app.js  메뉴 · 툴바 · 명령(commands) · 왼쪽/오른쪽/아래쪽 패널 · 상태 표시줄 · 단축키    │
│   ├ notes/session.js     열린 보관함 하나: 파일, 색인(VaultIndex), 쓰기·이름 바꾸기·링크 고침 │
│   ├ notes/workspace.js   탭과 나눈 칸(leaf), 보기(노트 · 캔버스 · 그래프 · 파일)            │
│   ├ notes/panes.js       패널 내용: 파일 검색 북마크 태그 | 백링크 … | 할 일 없는 링크 기록  │
│   ├ editor/editor.js     실시간 미리 보기 · 원본 편집기 (자체 구현, contenteditable 줄)    │
│   ├ ui/startpage.js · ui/tutorial.js · ui/background.js · ui/transition.js               │
│   └ platform/popups.js   PopupHost: 팝업을 열고 결과·액션을 받음                          │
└──────────────┬───────────────────────────────────────────────┬──────────────────────────┘
               │ invoke (Tauri IPC) / emit · listen             │ localStorage + 메시지
┌──────────────▼──────────────────┐        ┌────────────────────▼──────────────────────────┐
│ src-tauri/src (Rust)            │        │ 팝업 창 (label "popup-<kind>")                  │
│  lib.rs     명령 · 창 · 패닉 훅  │        │ src/popup.js + popup-notes.js                   │
│  vault.rs   보관함 파일·감시·복구 │        │ settings about confirm error progress recent    │
│  files.rs   원자적 쓰기          │        │ print menu theme welcome image color prompt     │
│  printing.rs 프린터 목록·인쇄    │        │ switcher palette recovery templates             │
│  instance.rs 여러 실행 판별      │        │ graphsettings export hotkeys vaults             │
│  window_state.rs fonts.rs i18n.rs│        └─────────────────────────────────────────────────┘
└─────────────────────────────────┘        문서 창 (label "doc-<kind>"): src/viewer.js
                                           차트 창 (label "chart-<id>"): src/chart.js
```

하나의 번들(`index.html` + `src/main.js`)이 모든 창을 맡습니다. `main.js` 는 창 라벨(데스크톱) 또는 `?popup=<kind>` · `?viewer=<kind>` · `?chart=<id>`(웹 · 튜토리얼 프레임)를 보고 `app.js`, `popup.js`, `viewer.js`(사용 설명서 · 튜토리얼 문서 창) 또는 `chart.js`(차트 창)를 불러옵니다. 첫 그리기 전에 설치 후 초기화(`resetForNewInstall`), 설치 언어, 테마와 글꼴을 적용해 창이 잘못된 색으로 깜빡이지 않습니다. 번들러는 없습니다: 브라우저가 ES 모듈을 그대로 읽습니다.

## 디렉터리

| 경로 | 역할 |
| --- | --- |
| `src/domain/` | UI 와 무관한 순수 로직 (xtask 가 헤드리스 브라우저에서 단위 시험) |
| `├ markdown.js` | 마크다운 → HTML: 위키 링크, 끼워 넣기, 콜아웃, 각주, 표, 체크리스트, 주석, 블록 id, HTML 정리(스크립트 제거) |
| `├ metadata.js` | `parseNote`: 노트 하나의 속성 · 링크 · 끼워 넣기 · 태그 · 제목 · 블록 · 할 일 · 목록 (코드·수식·주석 안은 건너뜀) |
| `├ vaultindex.js` | 보관함 색인: 파일, 노트별 메타데이터와 글, 링크 풀이(`resolve`), 백링크, 연결되지 않은 언급, 없는 링크(`unresolved`), 태그 수, 속성, 그래프 노드·링크, `updateLinks` |
| `├ search.js` | 검색어 해석(`tag:` `path:` `file:` `line:` `section:` `task-todo:` `[속성:값]` `/정규식/` `OR` `-`)과 결과·정렬 |
| `├ frontmatter.js` | YAML 머리말 읽기·쓰기, 속성 종류 추측 |
| `├ settings.js` | 설정 기본값과 검증(`loadSettings`), 패널 크기 범위(`PANEL_MIN` · `BOTTOM_MAX`), 패널 목록, 핵심 플러그인 |
| `├ samples.js · samples-more.js · sampleart.js` | 예제 보관함 20종(한국어 · 영어). `samples-more.js` 는 14종을 `{ id, icon, ko, en, start, build }` 로 더함. 모든 예제의 첫 노트에 표지 그림(`sampleart.js` 가 타일 아이콘으로 그린 SVG), 몇 예제에 베이스(`SAMPLE_BASES`) |
| `├ bases.js` | 베이스(`.base`, YAML): 읽기·쓰기(`parseBase` · `stringifyBase`), 줄 찾기 · 정렬 · 묶기(`baseRows`, 조건은 search.js 문법), 열 값(`columnValue`: 속성, `file.*`, `formula.*`), 칸 글 → 속성 값(`parseCellValue`), 표지(`coverOf`), 요약 줄(`summaryText`) |
| `├ formula.js` | 베이스 수식: `eval` 없이 읽고(`parseFormula` → 나무) 계산(`evalFormula`: 사칙 · 비교 · 논리 · 글 · 날짜 · 목록 함수), 열 요약(`summarize`: 개수 · 합계 · 평균 · 중앙값 …) |
| `├ canvasimage.js` | 캔버스 → SVG 한 장(`canvasSvg`: 그룹 · 연결선과 화살표 · 이름 · 카드 글 줄바꿈), 앱이 PNG 로도 그림 |
| `├ tablesize.js` | 마우스로 바꾼 표 크기: 표 바로 위 `<!-- table: width=80% cols=25,40,35 -->` 줄 읽기·쓰기, 읽기 보기의 `<colgroup>` |
| `├ inspect.js` | 요소 속성 창: 커서 자리의 요소(`inspectAt`: 인라인 먼저, 그다음 블록)와 칸이 바뀐 요소의 새 마크다운(`applyInspect` → `{ from, to, text }`), 표 다시 쓰기(`formatTable`) |
| `├ iconsets.js` | 아이콘 고르기: 프로그램 아이콘 분류(`iconCategories`, 이름 규칙), 이모지 9분류(`EMOJI`), 색(`ICON_COLORS`, `tintedIcon`), 이름 바꾸기 따라가기(`moveItemIcons`). 고른 값은 보관함 설정 `app.itemIcons` |
| `├ datatable.js` | 노트의 데이터: 표 찾기(`findTable`), 열로 정렬(`sortTableRows`: 줄을 통째로 옮김), 줄 정렬(`sortLines`), 숫자 읽기(`parseNumber`), 표 · 글 → 차트 데이터(`chartDataFromTable` · `chartDataFromText`) |
| `├ chartsvg.js` | 차트 그리기(`renderChart` → SVG 글): 세로 · 가로 막대, 꺾은선, 영역, 원형, 분산형. 범주 색 8가지(라이트 · 다크), 값 축 하나, 마크마다 `data-s` · `data-i` |
| `├ helpdocs.js` | 문서 창 종류(`DOC_KINDS`)와 인쇄할 문서 만들기(`printableDoc`) |
| `├ hotkeys.js · dates.js · paths.js · recent.js · tex.js · diagrams.js · highlight.js · htmltomd.js` | 단축키 표기, 날짜 형식, 경로, 최근 항목, LaTeX → MathML, mermaid 그리기, 코드 색, HTML 붙여넣기 → 마크다운 |
| `src/notes/` | 보관함과 보기 |
| `├ session.js` | 열린 보관함: 읽기·쓰기·만들기·이름 바꾸기·지우기, 링크 고침, 북마크, 보관함별 설정(`.mymdshare`), 일일 노트 · 고유 노트 |
| `├ workspace.js` | 칸 나누기와 탭(고정, 끌기, 기록, 닫은 탭 되살리기), 탭 쌓기(`stackEl`: sticky 패널과 세로 제목 띠), 탭 연결(`linkTabs` · `followLinked`), 새 창(`windows`: 창마다 칸 나무 하나, `popOut` · `mergeWindow`), 작업 공간 JSON |
| `├ popout.js` | 새 창: `window.open("about:blank#tab-…")` 로 같은 JS 문맥의 창을 열고 문서를 직접 씀, 스타일시트 · 테마 따라 하기, 키는 주 창 단축키로. 데스크톱은 `src-tauri/src/popout.rs` 가 `on_new_window` 에서 창을 만듦 |
| `├ noteview.js · canvasview.js · graphview.js · fileview.js · baseview.js · webview.js` | 노트(Markdown 막대 · 편집기 · 읽기 보기 · 속성 표), 캔버스, 그래프, 그림·PDF·소리·동영상, 베이스(표 · 카드 · 목록, 칸 고치기, 열 너비), 웹 보기(주소 줄 · 프레임). 노트와 캔버스는 `inspect()` · `applyInspect()` 로 요소 속성 창에 답함 |
| `├ mdbar.js` | 노트 탭의 Markdown 막대(`MD_BAR`: [명령 id, 문법]), 넘치면 `<` `>` |
| `├ panes.js` | 세 패널의 내용. 왼쪽 `LEFT_PANES`(… 모든 속성), 오른쪽 `RIGHT_PANES`(… 각주 `footnotesOf`), 아래쪽 `BOTTOM_PANES`(할 일 · 없는 링크 · 기록). 모든 패널이 같은 틀(`frameHtml`: 아이콘 탭 줄 · 제목 줄 · 본문)을 씀 |
| `├ render.js · hover.js · slides.js · recorder.js · publish.js` | 읽기 보기 그리기(끼워 넣기 · query · 수식 · 다이어그램), 링크 미리 보기, 슬라이드 쇼, 녹음, 정적 웹 사이트 |
| `src/editor/` | 편집기: 줄 단위 모델(`lines.js`), 실시간 미리 보기 장식, 자동 완성(`[[` · `#` · `/`), 접기, 찾기·바꾸기, 실행 취소. `resize.js` 는 마우스로 그림 크기(모서리) · 위치(끌기)와 표 열 · 표 너비를 바꾸고 `resizeEmbed` · `moveEmbed` · `setTableSize` 로 글에 씀(한 번에 한 실행 취소). `cursors.js` 는 여러 커서(`extra` 선택들, `multiEdit` 로 아래에서 위로 한 실행 취소, 커서 층 `.md-carets` · CSS Highlight), `vim.js` 는 Vim 키 바인딩(노멀 · 입력 · 비주얼 모드, 연산자 · 이동 · 텍스트 객체, `.` 되풀이, `:` 명령 줄) |
| `src/platform/` | 실행 환경: `native.js`(Tauri 명령 · 이벤트, 웹 대체), `vault.js`(DesktopVault · FolderVault · BrowserVault), `popups.js`(팝업: 데스크톱은 OS 창, 웹·튜토리얼은 프레임), `idb.js` |
| `src/ui/` | 시작 화면(카드 보드 · 배치), 튜토리얼, 움직이는 배경, 화면 전환, 드롭다운, 툴팁 |
| `src/i18n/` | 한국어(`ko.js`) · 영어(`en.js`) 문자열, 같은 키 |
| `src/styles.css · notes.css` | 공통 화면 · 팝업, 노트 · 패널 · 편집기. `notes.css` 의 "side panels" 절이 세 패널의 공통 격자(제목 36 px, 안쪽 여백 8 px, 줄 28 px, 캐럿 열 12 px)를 정함 |
| `src-tauri/` | Tauri 2 백엔드, 설치 프로그램 설정(`tauri.conf.json`, `windows/hooks.nsh`, `Info.plist`, `linux/`) |
| `xtask/` | `cargo xtask`: 개발 서버, 빌드, 시험 실행기(헤드리스 브라우저 안의 `xtask/page`), 문서(`docs.rs`), 아이콘(`pictures.rs`) |
| `doc/` | 사용 설명서 · 튜토리얼 문서 원본(마크다운, 한국어 · 영어)과 그림(`doc/images/<언어>/tutorial/`) |
| `docs/` | `cargo xtask docs` 가 만든 HTML 과 그림 사본 (설치 파일 · 웹 빌드에 들어감) |
| `samples/` | `cargo xtask samples` 가 만든 예제 보관함 (설치 파일에 들어감) |
| `test/` | `unit/`(JS 단위), `static/`(패키징 · 문서), `e2e/`(웹 · 데스크톱 · 정렬 검사), `installer/` |

## 보관함과 데이터

- 페이지는 보관함 기준 상대 경로(`/` 구분)만 씁니다. 데스크톱에서는 `vault.rs` 의 `resolve` 가 절대 경로와 `..` 를 막아 보관함 밖에 닿을 수 없습니다. 쓰기는 임시 파일에 쓴 뒤 바꿔치기(`files.rs`)입니다.
- 보관함을 열면 모든 노트를 읽어 `VaultIndex` 를 만듭니다. 이후 쓰기는 파일과 색인을 함께 바꾸고, 바깥에서 바뀐 파일은 감시(데스크톱) 또는 다시 읽기(웹)로 반영합니다.
- 파일 복구 사본은 보관함이 아니라 데이터 폴더(`recovery/<보관함 id>/<파일 id>/<시각>.md`)에, 웹은 IndexedDB 에 둡니다.
- 시험용 환경 변수: `MYMDSHARE_VAULT_ROOT`(새 보관함 · 예제 보관함이 만들어질 곳, 기본은 `문서\MyMDShare`), `MYMDSHARE_CONFIG_DIR`, `MYMDSHARE_DATA_DIR`, `MYMDSHARE_MULTI`, `MYMDSHARE_NO_OPEN`, `MYMDSHARE_NO_WATCH`. E2E 는 이것으로 사용자의 파일과 설정을 건드리지 않습니다.

## 창과 메시지

- 팝업: 데스크톱은 주 창이 소유한 고정 크기 OS 창(`popup-<kind>`), 웹과 튜토리얼 중에는 iframe. 매개변수는 `localStorage` 의 `mymdshare.popup.<kind>`, 결과는 `{ kind, type: 'result' | 'action', data }` 메시지. 데스크톱의 `popup-message` 이벤트는 `listenHere`(지금 창의 리스너)로만 받습니다 — 전역 `listen` 은 다른 창에 `emit_to` 한 이벤트도 받기 때문입니다.
- 문서 창(`doc-guide`, `doc-tutorial`): 설치된 `docs/*.html` 을 보여 줍니다. **인쇄**는 `doc-print` 액션으로 주 창의 인쇄 창을 엽니다(문서 창 안에서 시스템 인쇄를 부르지 않음).
- 차트 창(`chart-<id>`): 원하는 만큼 따로 열리는 창. 주 창이 차트(데이터 · 모양)를 `localStorage` 의 `mymdshare.chart.<id>` 에 쓰고 `open_chart_window`(웹 · 튜토리얼은 옮기고 크기를 바꾸는 프레임)로 엽니다. 창은 바꾼 모양을 같은 곳에 저장하고, `chart-open`(같은 데이터로 창 하나 더) · `chart-insert`(노트에 표로) · `doc-print`(인쇄 창) 액션을 주 창에 보냅니다.
- 인쇄 창은 `printing.rs` 로 프린터 목록을 읽고 고른 프린터로 바로 보냅니다. 목록이 없는 환경(웹)은 시스템 인쇄로.
- 여러 실행: `instance.rs` 가 실행 중인 복사본 수를 알려 주고, 첫 복사본만 지난 보관함을 다시 열고 세션을 저장합니다.

## 명령과 단축키

`app.js` 의 `commands` 가 모든 명령(아이콘 · 이름 키 · 기본 단축키 · 사용 가능 조건 · 실행)을 한 곳에 둡니다. 메뉴(`MENUS`, `SUBMENUS`), 툴바, 명령 팔레트, 단축키 창, 오른쪽 클릭 메뉴, 튜토리얼이 모두 이 표를 씁니다. 기본 단축키는 서로 겹치지 않아야 하고(`test/unit/content.test.js`), 사용 설명서의 단축키 표에 모두 있어야 합니다(`test/static/docs.test.js`).

## 패널

세 패널은 같은 `frameHtml` 틀과 같은 CSS 격자를 씁니다. 새 패널 내용을 더할 때는:

1. `panes.js` 의 `LEFT_PANES` · `RIGHT_PANES` · `BOTTOM_PANES` 에 `[id, 아이콘, 플러그인]` 을 더하고 `xxxHtml()` 을 만듭니다. 줄은 `.nav-row` · `.search-file-head` · `.pane-section-head` 를 쓰면 아이콘이 같은 열에 놓입니다(접기 캐럿이 없는 줄도 12 px 캐럿 자리를 비움).
2. `settings.js` 의 패널 목록 검증, i18n 두 파일의 `pane.<id>` 를 더합니다.
3. `test/e2e/panel-check.mjs` 가 웹 · 데스크톱 E2E 에서 그 패널을 재어 머리 · 제목 높이, 안쪽 여백, 아이콘 열, 단추 크기와 가운데, 잘림을 확인합니다.

## 빌드와 시험

- `cargo xtask start | serve | web | build <win|mac|linux|web|all> | test | docs | icons | samples | tutorial <docs|video|check> | clean`.
- 시험 분류: `js`(test/unit), `package`(test/static), `rust`(src-tauri · xtask), `web`(test/e2e/web.suite.mjs), `desktop`(test/e2e/desktop.suite.mjs), `tutorial`(모든 단계를 실제 앱에서), `installer`(선택). 출력은 영어, 세로로 맞춘 색 표.
- 튜토리얼 그림은 `cargo xtask tutorial docs` 가 실제 앱에서 한국어 · 영어로 찍고 `doc/Tutorial*.md` 를 씁니다(`xtask/page/jobs/tutorial.js`, "해 보기" 글은 `tutorial-try.js`). 동영상(`tutorial video`)은 프로젝트 루트에만 만들어지고 프로그램 · 설치 파일에는 들어가지 않습니다.
- 빌드는 경고 없이 끝나야 하고, Windows 설치 파일은 프로젝트 루트에 `MyMDShare-Setup-<버전>.exe` 로 복사됩니다.
