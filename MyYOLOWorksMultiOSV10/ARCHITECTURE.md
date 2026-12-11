# MyYOLOWorks 구조

이 문서는 코드를 고치거나 기능을 더하려는 개발자를 위한 것입니다. 사용법은 [UsersGuide.md](UsersGuide.md)를 보세요.

## 한눈에

```
┌──────────────────────────── 메인 창 (label "main") ──────────────────────────────┐
│ src/app.js  메뉴 막대 · 툴바 · 다이어그램 탭 · 도구 상자 · 다이어그램 편집기 ·        │
│             모델 탐색기 · 편집기(속성·스타일·설명·태그) · 상태 표시줄                 │
│   ├ domain/document.js  ProjectDocument: 프로젝트 + 실행 취소 + 보기 상태 (하나만)    │
│   ├ domain/model.js · meta.js  모델 트리(StarUML .mdj 구조)와 메타모델              │
│   ├ render/notation.js  화면·내보내기·인쇄·썸네일·문서가 함께 쓰는 SVG 렌더러         │
│   ├ views/diagram.js · ui/explorer.js · ui/editors.js · ui/startpage.js · tutorial │
│   └ platform/popups.js  PopupHost: 팝업을 열고 결과·액션을 받음                     │
└──────────────┬────────────────────────────────────────────────┬──────────────────┘
               │ invoke (Tauri IPC) / emit · listen              │ localStorage + 메시지
┌──────────────▼──────────────────┐         ┌───────────────────▼────────────────────┐
│ src-tauri/src (Rust)            │         │ 팝업 창 (label "popup-<kind>")           │
│  lib.rs    명령 · 창 · 패닉 훅   │         │ src/popup.js (27종)                      │
│  instance.rs  여러 실행 판별     │         │ settings about confirm error progress    │
│  files.rs  파일 입출력·진행률    │         │ recent print menu theme welcome image    │
│  db.rs     DB 저장(sqlx Any)     │         │ database find validation codegen         │
│  fonts.rs  window_state.rs       │         │ textimport color prompt requirements     │
│  i18n.rs   (tr! 한/영 메시지)    │         │ tracematrix document baselines compare   │
└─────────────────────────────────┘         │ background diagram iconpicker            │
                                            │ diagramtheme                             │
                                            └──────────────────────────────────────────┘
```

하나의 번들(`index.html` + `src/main.js`)이 모든 창을 맡습니다. `main.js`는 창 라벨(데스크톱) 또는 `?popup=<kind>` · `?viewer=<kind>`(웹·튜토리얼 프레임)를 보고 `app.js`, `popup.js` 또는 `viewer.js`(문서·동영상 창, 라벨 `doc-<kind>`)를 불러옵니다. 첫 그리기 전에 설치 후 초기화(`resetForNewInstall`), 언어, 테마와 글꼴을 적용해 창이 잘못된 색으로 깜빡이지 않습니다.

## 디렉터리

| 경로 | 역할 |
|---|---|
| `src/domain/` | UI와 무관한 순수 로직 (xtask가 헤드리스 브라우저에서 단위 테스트) |
| `├ meta.js` | 메타모델: 요소 타입 316개(`TYPES`, 다이어그램 타입 포함, UML 2와 ERD · 순서도 · DFD · SysML · BPMN · C4 · 마인드맵(관계선 `MMRelationship` · 경계 `MMBoundary` 포함) · 와이어프레임 · 클라우드 · 간트·WBS·타임라인 · ArchiMate · 네트워크 · 애자일·UX(`UXModel`, 스토리 맵 `US*`, 고객 여정 `CJ*`) · JSON·YAML·EBNF·정규식), 다이어그램 40종(`DIAGRAM_TYPES`, `DIAGRAM_FAMILIES` 15계열), 요구사항 속성 값(`REQUIREMENT_KINDS` · `REQUIREMENT_STATUSES` · `REQUIREMENT_PRIORITIES` · `VERIFY_METHODS`), 타입별 필드(속성 패널을 만듦), 자식이 들어갈 컬렉션(`collectionFor`), 모델 없는 주석 뷰(`VIEW_ONLY`), 뷰의 `shape` |
| `├ model.js` | 프로젝트 트리와 모든 모델 편집: id(`newId`), `$ref` 참조, 색인(`buildIndex`), 요소·다이어그램 추가/삭제/이동, 관계 끝, 뷰 생성(`createNodeView`/`createEdgeView`), 찾기, 통계, 복제(`cloneWithNewIds`) |
| `├ edit.js` | 모델과 뷰를 함께 바꾸는 편집: 도구로 요소+뷰 만들기(알맞은 소유자 찾기), 두 뷰 사이 관계 그리기, 기존 요소 보이기, 관련 클래스 빠른 추가(`RELATED`), 이동·맞춤·분배·같은 크기·순서, 패키지에 놓으면 소유자 바꾸기 |
| `├ toolbox.js` | 다이어그램 종류별 도구 상자(`TOOLBOX`, 40종): 노드·간선·주석 도구(같은 타입에 다른 기본값을 준 도구도 있음: 떠 있는 토픽, 생각·고통 지점·기회·아이디어 카드). `DIAGRAM_TABS`(새 다이어그램 창의 묶음 15개 — UML 구조 · UML 행위 · ER · 순서도 · 데이터 흐름 · SysML · BPMN · C4 · 마인드맵 · 와이어프레임 · 클라우드 · 프로젝트 · ArchiMate · 애자일·UX · 데이터 — 와 그 종류, 모든 종류가 정확히 한 묶음에)와 `diagramTabOf(type)` |
| `├ labels.js` | UML 표기 문자열(`+ name: Type [0..*] = 1`, 오퍼레이션 서명, «스테레오타입», 메시지·전이 레이블)과 그 역(빠른 편집 입력 → 필드: `parseAttribute`, `parseOperation`) |
| `├ layout.js` | 자동 레이아웃(층 배치, 방향 `TB`/`BT`/`LR`/`RL`, 일반화는 위로)과 시퀀스 다이어그램 정리 |
| `├ validate.js` | 모델 검증 규칙 34개(`RULES`, 오류/경고, 한/영 메시지 — 날짜·기간·데이터 문법, 요구사항 충족·검증·ID 중복, ERD 중복 열·엔터티·열 타입·외래 키 타입·관계의 외래 키 포함)와 `validate`(앱의 색인을 받아 다시 만들지 않음), `summarize`, `sqlTypeKey` |
| `├ problems.js` | 문제 패널: 검증 결과를 고칠 자리(경로·종류·보여 주는 다이어그램과 뷰)가 담긴 줄로 바꾸기(`problemRows`), 정렬·묶기·필터(심각도·현재 다이어그램·글자)·개수, 다이어그램 표시(`problemsByView`), 두 번 누를 때 갈 필드(`problemField`) |
| `├ mindmap.js` | MindManager식 마인드맵: 토픽 추가(`addTopic`, 하위·같은 수준), 자동 배치(`layoutMindmap`, `map` · `right` · `left` · `down` · `free`), 가지 접기(`toggleCollapsed`, `collapseToLevel`)와 렌더러가 쓰는 숨은 뷰(`hiddenViews`), 개요(`outlineRows`, `outlineText` 텍스트·Markdown, 들여쓴 글 파싱 `parseOutline`과 하위 토픽 추가 `addOutline`) |
| `├ bpmnsim.js` | BPMN 토큰 시뮬레이션: 다이어그램 → 노드·시퀀스 흐름 그래프(`simulationGraph`), 실행 상태(`createSimulation`, 시드가 있는 무작위 선택, 최대 400단계)와 한 단계(`stepSimulation`: 게이트웨이 종류별 분기, 병렬·포괄 합류, 교착 판정), 끝까지 실행(`runSimulation`), 여러 번 실행해 완료·교착·반복 초과·도달 비율·도달하지 않는 요소·쓰이지 않는 흐름 모으기(`analyseSimulation`). 모델은 바꾸지 않음 |
| `├ planning.js` | 간트 차트·타임라인의 날짜 계산: 날짜 ↔ 일 번호, 쉬는 요일·날짜, 작업일 기간, 일정(`schedule`: 자기 시작일 → 선행 작업이 끝나는 날 → 프로젝트 시작) |
| `├ archimate.js` | ArchiMate 3 계층별 요소(`ARCHIMATE_LAYERS`, `ARCHIMATE_ELEMENTS`, `kind` = "<계층>-<이름>", PlantUML 스프라이트 이름)와 색·모양, 관계 11종(`ARCHIMATE_RELATIONS`) |
| `├ datatext.js` | 데이터 다이어그램의 글: JSON·YAML 파싱과 나무 표 행(`parseData`, `dataRows`), EBNF 규칙·정규식 → 철도 다이어그램 나무(`railroadOf`) |
| `├ trace.js` | 요구사항 관리와 추적: 요구사항 목록(`requirementRows`, 충족·검증·파생 수), 충족 범위(`coverage`)와 검증 문제(`coverageProblems`, 승인·구현·검증됨이고 하위 요구사항 없는 것만), 관계 매트릭스(`matrix`)와 칸 편집(`toggleRelation`), CSV/TSV. 요구사항 ID 자동 번호는 `model.js`의 `nextRequirementId`(`REQ-001` …) |
| `├ baseline.js`, `diff.js` | 기준선: `project.baselines`에 `{ _id, name, note, date, scopeId, scopeName, elements, snapshot }`(snapshot은 기준선을 뺀 모델의 JSON 글이라 id가 현재 모델과 부딪히지 않음), 만들기·삭제·`.myuml`로 내보내기·요소 복원(`restoreElement`). `diff.js`는 두 모델을 id로 맞춰 추가·삭제·변경(필드·관계 끝·다이어그램 뷰)을 구하고 `diffTree`로 소유자를 포함한 들여쓴 행을 만듦 |
| `├ report.js` | 문서 생성: 템플릿 5종(`REPORT_TEMPLATES`: full · requirements · design · usecase · data)과 구성 항목(`REPORT_SECTIONS`)으로 표지·목차·제목·문단·표·그림·쪽 나눔 블록 목록을 만듦(한/영). `export/docx.js` · `export/report-pdf.js` · HTML 작성기가 파일로 바꿈 |
| `├ docs.js` | 모델 문서: HTML 한 페이지(탐색 트리, 요구사항 표, 요소별 절, 인라인 SVG 다이어그램, 검색)와 Markdown |
| `├ codegen/` | 코드 생성: `index.js`(`generateCode`, 공통 컨텍스트, `CODE_LANGUAGES`, `DEFAULT_CODEGEN_OPTIONS`)와 `java.js` · `csharp.js` · `cpp.js` · `python.js` · `typescript.js` · `kotlin.js` · `php.js` · `sql.js`(ERD → DDL, 방언 5가지) |
| `├ reverse/` | 역공학: `index.js`(`reverseEngineer`, 중립 기술 → 모델)와 파서 `java.js`(C 계열 공용 토크나이저·커서 포함) · `csharp.js` · `cpp.js` · `python.js` · `typescript.js` · `sql.js`(DDL → ERDDataModel) |
| `├ interop/` | `staruml.js`(`.mdj` 프로젝트·`.mfj` 조각 읽기/쓰기), `mermaid.js`(Mermaid ↔ 모델, 공용 중간 표현과 층 배치), `plantuml.js`(PlantUML ↔ 모델: 모든 UML 다이어그램과 마인드맵, 전처리기 `preprocessPlantUml`), `plantuml-more.js`(`@startgantt` · `@startwbs` · `@startchronology` · ArchiMate · `@startnwdiag` · `@startjson` · `@startyaml` · `@startebnf` · `@startregex` · `@startsalt`, `plantuml.js`가 먼저 물어봄), `xmi.js`(XMI 2.x 읽기·쓰기), `xml.js`(작은 XML 파서·작성기) |
| `├ format.js` | `.myuml`/`.mumlt` 직렬화·파싱·복구(`normalizeProject`, 예전 `.muml`도 프로젝트 파일로 읽음), 파일 이름 판별(`isStarUmlFileName`, `isXmiFileName`, `isFragmentFileName`, `isSourceFileName` …). 기준선은 `.myuml`에만 저장(템플릿에서는 뺌) |
| `├ document.js`, `history.js` | 열린 프로젝트 하나(한 번에 하나만 열림): 경로, 변경 여부, 색인 캐시, 최근에 연 다이어그램 순서(`view.open`)와 다이어그램별 확대·스크롤, 스냅샷 실행 취소 |
| `├ templates.js`, `templates-more.js` | 새 프로젝트 템플릿 25종(`TEMPLATES`)과 예제 "Online Shop"(다이어그램 40개, 한/영, 일반 편집 함수로 빌드, `SAMPLE_FILES`). `templates-more.js`는 간트 · WBS · 타임라인 · ArchiMate · 네트워크 · JSON · YAML · EBNF · 정규식 예제, 애자일·UX 모델의 사용자 스토리 맵 · 고객 여정 지도 예제와 그 템플릿 |
| `├ cloud.js` | AWS · Azure · Google Cloud 서비스 목록과 그룹 종류(타일 색만, 공급자 그림 없음) |
| `├ settings.js`, `recent.js` | 설정 기본값·검증·저장(localStorage), DB 연결 설정, 설치 후 초기화, 최근 파일·폴더 10개 |
| `src/render/` | `notation.js`(뷰 상자, 시퀀스 기하, 선 경로와 UML 장식, SVG, `renderDiagramSvg`, `diagramThumbnail`, 다이어그램 색 구성 `DIAGRAM_THEMES`), `shapes.js`(`SHAPES`: `shape`마다 `size`/`draw`/`clip`, 146종(+ `shapes-stencil.js`의 스텐실 그림 13종 = 159) — `shapes-more.js`의 간트 막대·WBS·타임라인·ArchiMate·네트워크·JSON/YAML 나무 표·철도 다이어그램·스토리 맵 카드와 릴리스 띠·고객 여정 단계/행/카드/감정을 합침. 날짜를 따르는 뷰는 `place`가 위치를 정함), `text.js`(이스케이프, 폭 추정, 줄바꿈) |
| `src/views/diagram.js` | `DiagramView`: 다이어그램 편집기(마우스 조작 전부, 제자리 편집, 빠른 버튼, 확대·이동, 눈금자·격자, 시뮬레이션 프레임을 `.canvas-sim` 층에 그리는 `drawSimulation`) |
| `src/ui/` | `explorer.js`(`ModelExplorer`), `editors.js`(속성·스타일·설명·태그와 제약 패널), `startpage.js`(시작 페이지 카드), `startlayout.js`(카드 보드 계산, 순수 함수), `startboard.js`(카드 옮기기·크기 바꾸기), `tutorial.js`(`CHAPTERS` · `STEPS`), `background.js`(움직이는 배경 24종 — 모두 다이어그램: 떠다니는 격자 `drift`, 화살촉 `head`, 글자 대신 막대 `bar`), `simulation.js`(`SimulationController`: BPMN 시뮬레이션 막대 — 재생·한 단계·처음부터·속도·100회 분석·닫기·상태 줄 — 와 흐름을 따라 움직이는 토큰 애니메이션, `bpmnsim.js`를 씀), `dom.js` |
| `src/print/render.js` | 인쇄용 SVG 용지(맞춤·실제 크기·배율 나눠 찍기, 머리글·바닥글, 테마와 무관한 흰 바탕) |
| `src/export/` | `image-encode.js`(BMP·TIFF 인코더, 그림 크기 제한), `files.js`(ZIP 작성기, base64, JPEG 쪽 → PDF), `docx.js`(Word 작성기: 스타일, 열 때 갱신되는 목차 필드, 표, PNG 그림, 쪽 번호), `report-pdf.js`(문서 블록 → A4 SVG 쪽, 앱이 JPEG로 그려 PDF로 묶음) |
| `src/platform/native.js`, `idb.js` | 플랫폼 경계: 데스크톱은 Rust 명령, 웹은 브라우저 API(File System Access · 내려받기 · IndexedDB) |
| `src/platform/popups.js` | 팝업 열기/닫기/메시지, 팝업 크기 표(`POPUPS`) |
| `src/app.js` | 메인 창: 명령 표(`commands`), `MENUS`, `SUBMENUS`(하위 메뉴 줄에 `withChildren`이 항목 `children`을 붙여 메뉴 팝업이 옆에 펼침), `TOOLBAR`, 오른쪽 클릭 메뉴, 오른쪽 패널의 마인드맵 **개요** 탭, `SHORTCUTS`, 다이어그램 탭 줄(`renderTabs`), 프로젝트 바꾸기 전 확인(`confirmReplace`), 파일·가져오기·내보내기·코드 생성·역공학·DB 처리 |
| `src/popup.js` | 모든 팝업 창(요구사항 목록 · 추적 매트릭스 · 문서 생성 · 기준선 · 비교 포함)과 `SHORTCUT_LIST` |
| `src/viewer.js`, `src/domain/helpdocs.js` | 문서 창(사용 설명서 · 튜토리얼 문서)과 튜토리얼 동영상 창 — [문서 창](#문서-창) |
| `src/i18n/ko.js`, `en.js`, `i18n.js` | UI 문자열(키는 두 파일이 같음) |
| `src/themes.js`, `icons.js`, `icons-uml.js`, `flags.js`, `stepper.js` | 테마(라이트 20·다크 20·시스템·사용자 정의), SVG 아이콘(모델 요소·다이어그램 아이콘은 `icons-uml.js`), 국기, `[−] 값 [+]` 숫자 입력 |
| `src-tauri/` | Rust 백엔드, `tauri.conf.json`(번들·파일 연결·리소스), `windows/hooks.nsh`, `linux/`(MIME·postinst·postrm), `Info.plist` |
| `xtask/` | 프로젝트 도구(Rust, `cargo xtask …` — [빌드와 도구](#빌드와-도구)). `src/`: `main.rs`(명령), `tasks.rs`(start · build · clean · tutorial), `web.rs`(웹 빌드), `docs.rs`(Markdown → HTML), `pictures.rs`(아이콘, resvg), `serve.rs`(정적 서버), `host.rs`(페이지가 부르는 `/__host/` 호출), `runner.rs`(헤드리스 Edge/Chrome에서 작업 페이지 실행), `test/`(분류별 실행, 요약), `report.rs` · `spinner.rs`(색 출력). `page/`: `runner.html` · `runner.js`(작업: 테스트 폴더 · E2E · 설치 훅 · 예제 · 튜토리얼), `jobs/`, `node/`(테스트가 쓰는 `node:fs` · `node:test` 같은 모듈을 `/__host/` 위에 구현) |
| 루트 스크립트 | `run` · `run-web` · `build-win` · `build-mac` · `build-linux` · `build-web` · `build-all` · `test` · `clean`(`.cmd`는 CRLF, `.sh`는 LF — `.gitattributes`). `clean`은 Rust 없이 폴더를 직접 지움 |
| `.gitignore` | 빌드·설치 결과, 테스트 결과, 로컬 DB 접속 정보를 저장소에서 뺌 (`Cargo.lock`은 커밋) |
| `test/` | `unit/`(도메인·렌더링·내보내기), `conformance/`(StarUML · Enterprise Architect · PlantUML 기능 점검표), `static/`(패키징·문서), `e2e/`(`cdp.mjs`, `harness.mjs`, `web.harness.mjs`, 스위트, `align-check.mjs`, `clip-check.mjs`, `dialogs.ps1`), `db_integration.rs` |
| `docs/` | 생성된 HTML 설명서, `images/`(설명서 그림 — 스텐실 · 입력 도구 · 아이콘 창 · 화면 전환 · 설정; E2E 시험이 실제 창에서 다시 찍음), `tutorial/`(튜토리얼 문서·그림) — `cargo xtask docs` / `cargo xtask tutorial docs`가 만듦 |
| `src/domain/samples/` | 시작 페이지의 예제 40개: `kit.js`(다이어그램 하나를 짧게 쓰는 도구, 실제 크기로 자동 배치), `business.js` · `finance.js` · `systems.js` · `planning.js`(내용, 글은 `'한국어|English'`), `index.js`(`SAMPLE_PROJECTS` · `SAMPLE_GROUPS`) |
| `src/domain/iconlib.js` | 다이어그램 아이콘 240개(15묶음 × 16)와 내 아이콘(`localStorage`). 파일에는 id와 그림 데이터 URL만 저장(마크업 없음) |
| `src/domain/stencils.js`, `src/render/shapes-stencil.js` | 스텐실(도형 80 + 말풍선 8 · 이모티콘 320 · 아이콘 240 · 내 그림)과 입력 도구 13종 — [스텐실과 입력 도구](#스텐실과-입력-도구) |
| `src/ui/transition.js` | 3D 화면 전환과 팝업 효과 — [화면 전환과 팝업 효과](#화면-전환과-팝업-효과) |
| `src/render/diagram-themes.js` | 다이어그램 색 구성 40가지(`DIAGRAM_THEMES`, 밝은 20 · 어두운 20)와 테마 따르기(`theme`: `applyTheme`이 정한 `appDiagramPalette()`). 프로그램 테마가 바뀌면 `applySettings`가 고정 색 구성을 `theme`으로 되돌리고(같은 변경에서 색 구성을 고른 경우는 제외), `시스템` 테마는 `prefers-color-scheme` 변화에 다시 그립니다 |
| `src/ui/tooltip.js` | 빠른 툴팁: `title`을 잠시 `data-tip`으로 옮겨 브라우저 툴팁을 막고 0.1초 뒤 상자를 띄움 |
| `src-tauri/src/printing.rs` | 프린터 목록(`EnumPrintersW`), 바로 인쇄(WebView2 `ICoreWebView2_16.Print`), 시험용 PDF. Windows 외에는 목록이 비어 시스템 창을 씀 |
| `src/icon-tones.js` | 아이콘마다의 색: 뜻이 있으면 뜻대로(삭제는 빨강), 모델 요소는 이름에서 정해진 색. 색상값은 `styles.css`의 `--tone-*`(밝은·어두운 테마) |
| `samples/` | 예제(`<id>.ko.myuml` · `<id>.en.myuml` 40쌍, `online-shop.*.mdj`, `shop-domain.*.mfj`, `class-model.*.mumlt`, `staruml-sample.mdj`) — `cargo xtask samples`로 생성, 설치 파일에 포함 |

## 모델링 엔진

좌표는 모두 **다이어그램 픽셀**(y는 아래로)입니다. 노드 뷰는 `left` · `top` · `width` · `height`, 선 뷰는 꺾임점 `points`를 가집니다.

### 1. 모델과 뷰

프로젝트는 StarUML `.mdj`와 같은 요소 트리입니다.

```
{ _type: 'Project', _id, name, ownedElements: [ { _type: 'UMLModel', _id, _parent: { $ref }, name, ownedElements: [ … ] } ] }
```

| 종류 | 필드 |
|---|---|
| 요소 | `{ _type, _id, _parent: { $ref }, name, … }`. 자식은 타입별 컬렉션(`ownedElements`, `attributes`, `operations`, `literals`, `participants`, `messages`, `regions`, `vertices`, `nodes`, `edges`, `columns` …, `meta.js`의 `collectionFor`) |
| 참조 | `{ $ref: id }` (`ref` / `refId`). 타입 필드는 문자열이거나 분류자를 가리키는 참조 |
| 관계 | 엣지 타입(`TYPES[type].edge`): `source`/`target` 또는 연관 끝 `end1`/`end2`(`UMLAssociationEnd`, `ERDRelationshipEnd`) |
| 다이어그램 | 요소이기도 함. `ownedViews`에 뷰를 가짐 |
| 노드 뷰 | `{ _type: '<모델 타입>View', _id, model: { $ref }, left, top, width, height, fillColor, lineColor, … }` |
| 선 뷰 | `{ _type, _id, model, tail: { $ref }, head: { $ref }, points, lineStyle }`. 끝은 노드 뷰 또는 다른 선 뷰 |
| 주석 뷰 | 모델이 없는 뷰(`VIEW_ONLY`: 메모·메모 연결·텍스트·프레임·사각형·타원·하이퍼링크·그림·자유선·마인드맵 가지) |

뷰는 `model`로 요소를 가리키므로 한 요소를 여러 다이어그램에 보일 수 있습니다(모델 ≠ 뷰). **다이어그램에서 삭제**는 뷰만, **모델에서 삭제**(`removeElements`)는 요소와 모든 다이어그램의 뷰, 그 요소가 필요한 관계까지 지웁니다. 새 요소의 이름은 타입별 기본 이름에 번호를 붙여 형제 사이에서 겹치지 않게 합니다(`uniqueName`). 시퀀스 · 커뮤니케이션 · 타이밍 다이어그램은 인터랙션, 상태 머신은 영역, 액티비티 다이어그램은 액티비티처럼 다이어그램마다 정해진 소유자(`DIAGRAM_TYPES[…].owner`) 안에 요소가 들어갑니다(`ownerForNew`).

### 2. 메타모델 (`meta.js`)

타입은 `T(type, ko, en, { group, icon, shape, fields, edge, ends, container, namespace, … })`로 정의하고, 다이어그램은 `Dg(type, ko, en, family, icon, { owner })`입니다. 필드는 `F(key, type, extra)`(`string`, `bool`, `enum`, 참조 …)이고 속성 패널(`ui/editors.js`)이 이 정의로 그려지므로 새 타입은 항목 하나로 끝납니다. 타입·필드 이름은 StarUML을 따라 `.mdj` 파일을 번역 없이 엽니다.

### 3. 렌더러 (`render/notation.js`, `shapes.js`)

`createRenderContext`가 프로젝트·다이어그램·글꼴·선 모양·다이어그램 색 구성을 묶고, 렌더러는 그 컨텍스트로 다음을 합니다.

- **상자**: 노드는 내용(이름, 구획, 스테레오타입)에 맞춘 크기(`fittedSize`)와 사용자가 정한 크기 중 큰 쪽. 컨테이너·막대·와이어프레임 위젯처럼 사용자 크기가 이기는 모양이 있음(`FREE`). 컨테이너 모양(`CONTAINER_SHAPES`)은 다른 노드 뒤에 그리고, 옮기면 안의 뷰가 따라감.
- **시퀀스 기하**: 라이프라인 길이, 생성·소멸된 라이프라인, 실행 막대, 메시지 선과 번호(`y` 순서, `MESSAGE_GAP` 40px).
- **선 경로**(`edgeRoute`, 캐시): 직각(`rectilinear`, 꺾임점이 있으면 직각으로 맞춤) · 사선 · 둥근 직각 · 곡선, 자기 자신으로 가는 고리, 끝은 모양 윤곽(`clip`: rect · ellipse · diamond · circle)에서 자름. 마인드맵 가지와 곡선 타입은 곡선이 기본.
- **장식**(`endMark`): 삼각형, 마름모, 화살표, 까마귀발, 역할 이름과 다중성.
- **스타일**(`styleOf`): 뷰 자신의 값 → 다이어그램 색 구성(`classic` · `pastel` · `blueprint` · `dark`, 요소 그룹별 채우기) 순서.

다이어그램 편집기, 그림·SVG·PDF 내보내기, 인쇄, 썸네일, HTML 문서가 모두 같은 함수로 그리므로 화면과 결과물이 같습니다. 텍스트 폭은 넘겨받은 `measure`(앱: 캔버스 `canvasMeasure`, Node: `estimateMeasure`)로 재므로 순수 함수이고 Node에서도 돕니다.

### 4. 다이어그램 편집기 (`views/diagram.js`)

`DiagramView`는 끝없는 캔버스와 눈금을 그리고, 선택(클릭, Shift/Ctrl+클릭, 영역), 이동(눈금 맞춤, 컨테이너는 안의 뷰와 함께, 패키지에 놓으면 요소 소유자 변경), 크기 조절, 꺾임점(점 끌기, 선분 가운데를 끌어 추가, 두 번 클릭해 삭제), 선 끝 다시 붙이기, 시퀀스 메시지 위아래 이동, 도구(클릭·끌기로 노드, 뷰에서 뷰로 끌어 선), 제자리 편집(이름, 메모, 클래스의 빠른 편집: 이름·속성·오퍼레이션을 텍스트로), 선택한 클래스 아래 빠른 버튼(+속성, +오퍼레이션, 관련 클래스 …), 확대·이동을 처리합니다. 끄는 동안은 뷰를 바로 바꾸고(`moveViewsLive`) 놓을 때 `commitViews`로 실행 취소 한 단계를 만듭니다.

- **격자**(`drawGrid`): 격자 간격(`gridSize`, 5–40)은 **화면 픽셀**입니다. `gridStep()`이 확대 비율에 맞는 다이어그램 좌표 간격(정수)을 골라 화면에서 늘 같은 간격으로 보이게 하고, 확대하면 더 촘촘하게·축소하면 더 성기게 다시 그립니다. SVG 패턴 하나에 가는 선(간격마다, 화면에서 5px 이상 떨어질 때만)과 진한 선(5칸마다, 5×5)을 그리며 색은 다이어그램 색 구성(`grid`, `gridMajor`)을 따릅니다. 격자 맞추기(`snap`)와 방향키 이동도 같은 `gridStep()`을 쓰므로, 10px 격자는 200%에서 5, 50%에서 20 단위로 맞춰집니다.
- **눈금자**(`drawRulers`): 위쪽·왼쪽 가장자리에 다이어그램 좌표를 그립니다. 눈금은 격자선에, 숫자는 진한 격자선에(붐비면 2·4…칸마다) 붙고, 포인터 위치(`onHover`)를 표시합니다. 설정 `showRulers`(보기 › 표시 › 눈금자, 설정 › 다이어그램).
- **탭 줄과 새 다이어그램 창**: `app.js`의 `renderTabs`가 다이어그램 탭만 한 줄로 그리고(넘치면 ‹ ›), 프로젝트 이름은 제목 표시줄(메뉴 막대 줄)의 `renderTitleProject`가 고정 폭으로 보여 줍니다. 끝의 **+**·**다이어그램 추가**는 `addDiagramAsk` → `pickDiagramType`으로 `popup.js`의 `diagram` 팝업(`DIAGRAM_TABS` 묶음 목록, 설명 카드, 검색, 이름)을 열고, 고른 종류 하나만 `addDiagram`으로 추가합니다. 빈 새 프로젝트(`newProjectAsk`)도 같은 팝업으로 첫 다이어그램을 고릅니다.
- **마인드맵**: 접힌 토픽 아래의 뷰는 `mindmap.js`의 `hiddenViews`가 고른 대로 그리지 않고(접힌 토픽 옆에 숨은 토픽 수), 토픽을 더하거나 접으면 `layoutMindmap`이 다이어그램의 **맵 배치**대로 다시 배치합니다(`free`는 움직이지 않음). `Tab` · `Insert` · `Shift+Enter` · `Enter` · `Ctrl+.`은 `app.js`의 `mmAddChild` · `mmAddSibling` · `mmToggle` 명령입니다.
- **시뮬레이션 층**: `.canvas-sim` SVG 층은 뷰 위에 얹히고, `SimulationController`가 넘기는 프레임(지나간·토큰이 있는·교착 요소의 테두리, 합류에서 기다리는 토큰 수, 흐름 위를 움직이는 토큰, 분석 결과의 도달 비율과 도달하지 않는 요소·쓰이지 않는 흐름)을 `drawSimulation`이 그립니다. 모델과 실행 취소 기록은 건드리지 않습니다.

### 5. 모델 탐색기와 편집기 (`ui/explorer.js`, `ui/editors.js`)

모델 탐색기는 프로젝트를 트리로 보입니다(영역은 펼쳐 보이고 연관 끝·태그는 숨김). 클릭은 요소와 현재 다이어그램의 뷰를 선택하고, 두 번 클릭은 다이어그램을 열거나 이름을 바꾸며, 행을 다른 행에 끌면 요소가 옮겨지고 캔버스에 끌면 다이어그램에 보입니다. 오른쪽 편집기는 **속성**(메타모델 필드 전부와 멤버 목록: 속성·오퍼레이션·매개변수·리터럴·열·피연산자 …), **스타일**(선택한 뷰의 색·글꼴·선 모양·표시 옵션), **설명**, **태그와 제약** 탭이고, 마인드맵 다이어그램에서는 **개요** 탭(`EDITOR_TABS`의 `outline`: `outlineRows`의 들여쓴 토픽 목록과 배지·기한, 줄을 누르면 선택, 화살표로 접기, 텍스트·Markdown 복사, 들여쓴 글 → `addOutline`)이 더해집니다. 편집은 `data-*` 속성으로 앱에 보내 하나씩 실행 취소 단계가 됩니다.

### 6. 레이아웃·검증

- **자동 레이아웃**(`layout.js`): 순환을 끊고 최장 경로로 층을 나눈 뒤 무게중심으로 정렬합니다. 일반화·실현·확장·포함 관계는 위를 향해 부모가 자식 위에 놓입니다. 컨테이너·메모·텍스트·선은 제자리, 옮긴 선은 꺾임점을 잃습니다. 시퀀스 다이어그램은 라이프라인 간격과 메시지 간격을 고르게 맞춥니다. 노드 크기는 렌더러가 줍니다.
- **검증**(`validate.js`): 이름 없음·중복, 일반화 순환, 인터페이스가 아닌 실현 대상, 잘못된 다중성, 리터럴 없는 열거형, 시작 의사 상태 없는 영역, 잘못된 날짜·뒤집힌 기간, JSON·YAML·EBNF·정규식 문법, 충족·검증되지 않은 요구사항(`trace.js`의 `coverageProblems`), 중복 요구사항 ID 같은 규칙으로 프로젝트를 훑습니다. **설정**의 자동 검증이 켜져 있으면 편집 뒤 0.8초에 다시 검사해 상태 표시줄에 오류·경고 수를 보입니다.

### 7. 코드 생성과 역공학

- **코드 생성**(`codegen/index.js`): 고른 요소(클래스, 패키지, 모델 전체 …) 아래의 분류자마다 파일 하나(C++는 `.h` + `.cpp`)를 만들고 패키지는 폴더와 package/namespace 선언이 됩니다. 언어 모듈은 텍스트만 만들고, 모델에 대해 알아야 할 것(해석된 타입 이름, 상속·실현, 필드가 되는 연관 끝, 반환 매개변수 …)은 공통 컨텍스트가 줍니다. `sql`은 ER 데이터 모델을 DDL로(MySQL/MariaDB · PostgreSQL · SQLite · SQL Server · Oracle, 참조되는 테이블 먼저, 순환 외래 키는 `ALTER TABLE`). 결과는 코드 생성 팝업에서 미리 보고 ZIP으로 저장합니다.
- **역공학**(`reverse/index.js`, 언어 표 `REVERSE_LANGUAGES`): Java · C# · C++ · Python · TypeScript · Kotlin · PHP · SQL(DDL) 소스를 관대한 수제 파서로 읽어 중립 기술(`newDecl`)로 바꾸고, 여기서 패키지·분류자·멤버·일반화·실현을 만듭니다. 파싱한 클래스 타입의 필드는 방향 연관이 됩니다(`associations: false`면 속성으로 남김). 데스크톱은 `list_files`로 폴더 아래 소스를 모읍니다(빌드 폴더 건너뜀, 최대 5000개).
- **C++**(`reverse/cpp.js`, `.h .hpp .hh .hxx .cpp .cc .cxx`): 전처리 줄은 같은 길이의 공백으로 지우고(`#include` 대상은 남김) `java.js`의 토크나이저·커서로 읽습니다. 네임스페이스(중첩, `a::b`) → 패키지, `template<…>` 머리, class · struct · union · enum(`enum class`), 접근 구역(`public:` · `protected:` · `private:`, class 기본 private · struct 기본 public), 필드(static, const/constexpr → 읽기 전용, `=`·`{}` 기본값), 메서드(virtual, 순수 가상 `= 0` → 추상, static, const, 기본값 있는 매개변수), 생성자, `/** */`·`///` 문서 주석을 읽고 소멸자·연산자·friend·클래스 밖 메서드 본문은 건너뜁니다. 기반 목록(`bases`)은 일반화·실체화가 되고, 필드 없이 순수 가상 메서드만 있는 클래스는 인터페이스가 됩니다(StarUML C++ 가져오기와 같음). 타입은 `std::vector`·`std::list` 등 컬렉션 → 다중성 `*`(`std::array<T, N>` 포함), 포인터 → `0..1`, `unique_ptr`·`shared_ptr` 같은 스마트 포인터 → 대상 타입 하나로 풉니다.

## 문서와 실행 취소

- 편집은 모두 `app.js`의 `change(labelKey, mutate)` → `ProjectDocument.apply(label, change)`를 거칩니다. 바꾸기 전 프로젝트를 JSON 스냅샷으로 `History`에 넣고(최대 200), 바뀐 것이 없으면 기록하지 않습니다. 실행 취소/다시 실행은 스냅샷을 맞바꿉니다. 실행 취소 항목의 이름은 툴팁과 상태 표시줄에 쓰입니다.
- 끄는 중처럼 `apply` 밖에서 프로젝트를 바꾸면 `touch()`가 JSON·변경 여부·색인 캐시를 버립니다.
- `dirty`는 저장 시점 스냅샷과 비교합니다. 템플릿이나 가져오기(StarUML `.mdj`)로 연 프로젝트(`fromTemplate`)와 예전 `.muml` 파일은 **저장**할 때 새 `.myuml` 이름을 묻습니다.
- **한 번에 프로젝트 하나**: `addTab`은 `state.docs`를 새 문서 하나로 바꿉니다. 사용자가 시작한 새 프로젝트·템플릿·예제·열기·최근 파일·끌어다 놓기·DB 열기는 먼저 `confirmReplace()`(**저장** · **저장 안 함** · **취소**, `confirm.replaceTitle` / `confirm.replaceMessage`)를 거치고, 끝낼 때는 `confirmExit()`가 묻습니다. 열기 창에서 여러 파일을 고르면 첫 파일만 엽니다. 튜토리얼만 자기 예제 문서를 따로 넣었다가 끝나면 닫고 원래 문서로 돌아갑니다.
- **다이어그램 탭 줄**(`renderTabs`, `#tabs`): 프로젝트 이름(변경 시 ●) 뒤에 프로젝트의 모든 다이어그램(모델 순서)마다 탭 하나, **+**(다이어그램 추가 메뉴), 넘칠 때만 보이는 ‹ › 스크롤 버튼(`updateTabNav`). 누르면 열기, 두 번 누르면 이름 바꾸기, 오른쪽 클릭은 `diagramTab` 메뉴(이름 바꾸기 · 모델 탐색기에서 선택 · 이전/다음 다이어그램 · 내보내기). `Ctrl+Tab`/`Ctrl+Shift+Tab`(`cycleTab`)과 `Ctrl+PageUp/PageDown`이 다음·이전 다이어그램으로 갑니다. 다이어그램 닫기(`Ctrl+F4`)·모든 탭 닫기·모두 저장 메뉴는 없어졌고 `Ctrl+W`는 **프로젝트 닫기**입니다(`Ctrl+Alt+S`는 그대로).
- 문서는 보기 상태(`view`: 현재 다이어그램, 최근에 연 다이어그램 순서, 다이어그램별 확대·스크롤, 펼친 트리 노드)를 가집니다. 파일로 저장된 열린 프로젝트의 경로는 세션(`myyoloworks.session.v1`)에 남아 다음 실행에 다시 열립니다.

## 파일 형식

| 형식 | 구현 | 내용 |
|---|---|---|
| `.myuml` (예전 `.muml`) | `format.js` | `{ format: "myyoloworks", version: 1, kind: "project", saved, project }` (UTF-8 JSON) |
| `.mumlt` | `format.js` | 같은 형식, `kind: "template"`. 내용은 그대로(시작점) |
| StarUML `.mdj` | `interop/staruml.js` | 모델 부분은 같은 타입·필드 이름이라 그대로 둠. 뷰는 다름: StarUML은 구획·레이블을 `subViews`에 중첩하고, 점을 `"x:y;x:y"`, 선 모양과 글꼴을 숫자·문자열로 쓰고, 시퀀스·커뮤니케이션용 뷰 타입이 따로 있음(`VIEW_TYPE_MAP`). 읽기는 우리 뷰로 펴고, 쓰기는 StarUML이 그리는 데 필요한 최소 하위 뷰를 다시 만듦. 맨 `{ "_type": "Project" }` JSON도 `parseProject`가 알아봄 |
| `.mfj` | `interop/staruml.js` | StarUML 모델 조각: 요소 하나와 그 소유물. 읽으면 새 id로 바꿔(조각 안 참조도 다시 연결) 고른 소유자에 넣음 |
| Mermaid | `interop/mermaid.js` | 읽기: classDiagram · sequenceDiagram · flowchart/graph · erDiagram · stateDiagram → 소유자 요소 하나와 배치된 다이어그램 하나. 쓰기: 클래스 · 시퀀스 · 순서도 · ER · 상태 · 유스케이스 · 액티비티(뒤 둘은 flowchart) |
| PlantUML | `interop/plantuml.js`, `plantuml-more.js` | 읽기·쓰기: 모든 UML 다이어그램(클래스 · 객체 · 패키지 · 프로파일 · 유스케이스 · 컴포넌트 · 배치 · 복합 구조 · 정보 흐름 · 시퀀스 · 액티비티 새/옛 문법 · 상태 · 타이밍 · ER IE 표기), `@startmindmap`, 그리고 `plantuml-more.js`의 간트 · WBS · chronology · ArchiMate · nwdiag · JSON · YAML · EBNF · regex · Salt(와이어프레임). 쓰기에서 커뮤니케이션은 시퀀스로, 인터랙션 개요는 옛 문법 액티비티로, 프로파일은 클래스로. 읽기 전 전처리(주석, `!define`·`!$var` 치환, `!if`/`!ifdef`; `!include`·skinparam·스타일·범례·머리글은 경고와 함께 버림). 결과는 Mermaid와 같은 `{ owner, diagram, kind, warnings }`이고 경고는 앱이 목록 창으로 보임. 사용자 스토리 맵 · 고객 여정 지도는 PlantUML 형식이 없어 다루지 않음 |
| XMI 2.x | `interop/xmi.js` | 쓰기(`exportXmi`): UML 부분을 XMI 2.5.1로 — 패키지, 분류자와 속성·오퍼레이션·매개변수·리터럴, 관계, 상태 머신·액티비티·인터랙션, 인스턴스, 주석, 스테레오타입 적용. `flavor: 'ea'`(기본)는 Enterprise Architect `xmi:Extension`에 다이어그램 위치(`Left=..;Top=..`)를 더하고 `'plain'`은 모델만. UML이 아닌 표기는 뺌. 읽기(`readXmi`): EA 2.1/2.5(확장의 다이어그램, EAStub, 태그 값, 메모), MagicDraw · Papyrus(UML DI·GMF 모양). 다이어그램 정보가 없으면 패키지마다 클래스 다이어그램을 만들어 배치. 모르는 것은 경고로 건너뛰고 예외를 던지지 않음 |
| 기준선 | `baseline.js` | `.myuml`의 `project.baselines`(기준선마다 모델 JSON 글 `snapshot`). StarUML `.mdj` 쓰기와 템플릿에서는 뺌 |
| Word / PDF / HTML 문서 | `report.js`, `export/docx.js`, `export/report-pdf.js` | 문서 블록 → `.docx`(Office Open XML, ZIP), PDF(쪽마다 JPEG, 한국어 글꼴 내장 불필요), HTML(SVG 그림) |
| HTML / Markdown | `docs.js` | 모델 문서. Markdown은 다이어그램을 `images/<이름>.svg` 링크로 두고 ZIP으로 묶음 |
| 그림 · SVG · PDF | `render/notation.js`, `export/` | PNG/JPEG/WebP는 캔버스, BMP·TIFF는 `image-encode.js`, SVG는 그대로(한 변 16 000px 제한). 모든 다이어그램 그림은 ZIP. PDF는 인쇄 레이아웃의 각 용지를 JPEG로 그려 `pdfFromJpegs`로 묶음(한국어 글꼴 내장 불필요) |
| 클립보드 | `app.js` | 앱 안 복사는 메모리의 뷰·요소 묶음(`state.clipboard`), OS 클립보드에는 요소 이름 |

읽기는 고칠 수 있는 것을 고치고(빠진 id·컬렉션, 중복 id, `_parent` 다시 연결, 없는 요소를 가리키는 뷰와 끝이 사라진 선 삭제, 빠진 연관 끝 만들기) 프로젝트가 아닌 것은 `FormatError`(`format.notJson`, `format.notProject`, `format.newer`)로 거절합니다. StarUML·Mermaid·PlantUML·코드 생성·역공학 오류도 `code`를 가진 오류(`interop.*`, `reverse.*` …)이고 UI에서 번역됩니다.

## 팝업

- **데스크톱**: 팝업은 `open_popup`으로 만드는 OS 창(label `popup-<kind>`, `POPUP_KINDS`에 있는 것만)이며 메인 창에 소유됩니다. 메인 창 밖에 둘 수 있고, 메인 창이 없어지면(`Destroyed` → `exit(0)`) 함께 닫힙니다. 각 팝업은 `POPUPS` 표의 고정 크기이고 내용이 스크롤 없이 들어갑니다(긴 내용은 탭이나 쪽으로 나눔). 그린 뒤 `popup_ready`/`place_popup`으로 보여 빈 창이 깜빡이지 않습니다.
- **웹과 튜토리얼 중**: 같은 페이지를 `index.html?popup=<kind>` 프레임으로 메인 창 안에 띄우고 메시지를 씁니다(`PopupHost.useFrames`). 튜토리얼은 화면 녹화에 팝업이 찍히도록 데스크톱에서도 프레임을 씁니다(`popups.inline`).
- 매개변수는 모든 창이 공유하는 `localStorage`의 `myyoloworks.popup.<kind>`로 넘기고, 팝업은 `result`(닫으며 결과) · `action`(열린 채로 메인 창에 요청: 찾기, 최근 파일 열기, 코드 생성 미리 보기, DB 시험·목록 …) · `ready` · `place` · `close` · `hide` · `drag` 메시지로 답합니다.
- **메뉴**는 `menu` 팝업 하나를 재사용합니다. 시작 후 미리 만들어 두고(prewarm), 내용을 그린 뒤 크기를 재서 모니터 작업 영역 안에 놓습니다(아래 공간이 없으면 위로). 숨겼다가 다시 씁니다(`hide_popup`). 하위 메뉴는 따로 창을 열지 않고 같은 팝업 안의 패널입니다: `app.js`의 `withChildren`이 하위 메뉴 줄(`submenu:*`, 동적 묶음 포함)에 항목 `children`을 붙여 보내면, `popup.js`가 포인터가 그 줄에 머물 때(약 0.12초, 또는 클릭 · `→` · `Enter`) 옆에 패널을 열고(화면 오른쪽 끝이면 왼쪽에) 팝업을 모든 패널이 들어가게 키우며, 같은 패널의 다른 줄로 옮기면 조금 뒤에 닫습니다(`←` · `Esc`는 가장 안쪽부터). 창을 투명하게 만들 수 있는 곳(Windows · Linux · 웹 프레임)에서는 투명한 팝업 안에 패널만 그림자와 함께 보이고, macOS는 불투명한 상자 하나입니다. 테마 목록(`theme`)과 색 고르기(`color`)는 포커스를 잃으면 닫히는 드롭다운 팝업입니다. 메뉴 줄의 이름은 최대 320 px에서 두 줄로 접히고(`.menu-label`, 넘치면 …, 전체는 툴팁) 줄 높이가 따라 늘어납니다. 한 패널 안에서 같은 아이콘은 두 번 나오지 않습니다: 하위 메뉴 줄은 명령·하위 항목과 다른 아이콘(`SUBMENUS`), 다이어그램 색 구성 명령은 색 견본(`swatch`), 역공학 언어는 `REVERSE_ICONS`, 최근 폴더는 `recentDir1`–`recentDir10`, 관련 요소는 관계 아이콘(`RELATED_ICONS`)을 쓰고, 같은 아이콘을 나누는 도구·타입이 한 패널에 여럿이면 `render/preview.js`(`previewRepeated` · `toolPreview` · `typePreview`)가 그 노드를 작게 그린 SVG를 `preview`로 붙여 아이콘 대신 보여 줍니다(웹 E2E "no menu shows the same icon twice"가 메뉴 막대·하위 메뉴·40개 다이어그램의 모든 오른쪽 클릭 메뉴·툴바 드롭다운을 확인).
- 설정 팝업이 설정을 바꾸면 `localStorage`의 `storage` 이벤트로 메인 창이 다시 적용합니다.

## 문서 창

사용 설명서 · 튜토리얼 문서 · 튜토리얼 동영상은 각자의 창에서 열립니다(`src/viewer.js`, 순수 함수는 `src/domain/helpdocs.js`의 `DOC_KINDS` · `chapterEntries` · `findOffsets` · `parseVideoChapters` …). 시작 페이지 머리의 단추 셋, 시작 페이지의 도움말 목록, **도움말** 메뉴(`userGuide` · `tutorialDoc` · `tutorialVideo` 명령)가 모두 `openDocWindow(kind)`(app.js)를 부릅니다.

- **데스크톱**: `open_doc_window`(lib.rs, `DOC_KINDS`에 있는 것만)가 라벨 `doc-guide` · `doc-tutorial` · `doc-video`의 보통 창(시스템 제목 표시줄, 크기 조절·최대화, 소유되지 않아 작업 표시줄 단추가 따로)을 만듭니다. 이미 있으면 그 창을 앞으로 가져옵니다(문서마다 창 하나). 페이지가 그린 뒤 `popup_ready`로 보이고(4초 안에 신호가 없어도 보임), 제목은 `MyYOLOWorks — <문서 이름>`, 위치·크기는 `window_state.rs`로 `window-state.doc-<kind>.json`에 기억합니다. 주 창이 없어지면 `exit(0)`이라 함께 닫힙니다. 권한은 `capabilities/default.json`의 `doc-*`.
- **문서**: `docs/<문서>(.en).html`을 프레임에 띄우고(앱 페이지와 같은 출처 — 데스크톱은 앱 자원, 웹은 `public/docs/`), 문서 쪽의 위쪽 막대를 숨기고 앱 테마 색을 CSS 변수로 넣습니다. 막대: `h2[id]` · `h3[id]`로 만든 장 목록(스크롤하면 지금 장 표시), 한국어/English, 찾기(`Ctrl+F`, CSS Custom Highlight API로 모든 곳 표시, `Enter`/`Shift+Enter`/`F3`), 인쇄, 브라우저로 열기(`open_document`), 문서 안의 웹 링크는 `open_external`.
- **동영상**: `tutorial_video`가 설치된 `docs/video/MyYOLOWorks-Tutorial.mp4`(개발 중에는 소스 폴더의 것, 테스트는 `MYYOLOWORKS_TUTORIAL_VIDEO`)의 경로를 asset 프로토콜 범위에 넣고 옆의 `.json`(장 목록)과 함께 돌려줍니다. 페이지는 `convertFileSrc`로 `<video controls>`에 넣고, 속도(0.5–2×), 전체 화면(OS 창도 `setFullscreen`), 장 목록·장 눈금 띠, `Space` · `←/→` · `F` 키를 둡니다. 파일이 없으면 "튜토리얼 동영상이 아직 없습니다. cargo xtask tutorial video 로 만들 수 있습니다."
- **웹**: `index.html?viewer=<kind>&lang=<ko|en>`을 이름 붙은 새 탭(`myyoloworks-doc-<kind>`, 다시 고르면 그 탭)으로 엽니다. 동영상은 웹 빌드에 넣었을 때만(`cargo xtask web --with-video`) 재생합니다.
- **튜토리얼 중**: 녹화에 찍히도록 같은 페이지를 주 창 안의 프레임(`.web-popup-doc`)으로 띄웁니다(`popups.inline`).

## 플랫폼 경계

`src/platform/native.js`만 플랫폼을 압니다.

| 기능 | 데스크톱 (Rust 명령) | 웹 |
|---|---|---|
| 파일 열기/저장 | `read_text_file`, `write_text_file`, `read_base64_file`, `write_base64_file` (1 MiB 청크 단위 진행률 `io-progress`, 임시 파일에 쓰고 rename), `paths_exist` | File System Access(핸들은 IndexedDB에 보관), 없으면 `<input>`·내려받기 |
| 대화 상자 | `tauri-plugin-dialog` | 브라우저 파일 선택 |
| 역공학 소스 폴더 | `list_files` | 파일 여러 개 선택 |
| 배경 이미지 | `import_background`로 데이터 폴더에 복사, asset 프로토콜로 표시(`allow_background`, `remove_background`) | IndexedDB |
| 글꼴 목록 | `list_fonts`(fontdb) | `queryLocalFonts`(허락될 때), 아니면 후보 글꼴 검사 |
| 클립보드 | `clipboard_write`, `clipboard_read`(arboard) | `navigator.clipboard` |
| 문서·링크 열기 | `open_document`(설치 폴더 `docs/`), `open_external` | `window.open('./docs/…')` |
| 시작 파일 | `startup_files`(명령줄의 .myuml/.mumlt/.muml/.mdj/.mfj/.json) | 없음 |
| 데이터베이스 | `db_test`, `db_save`, `db_load`, `db_list`, `db_delete` | — (메뉴에 없음) |
| 인쇄 | `print_window`(팝업 창의 OS 인쇄) | `window.print` |
| 종료 | `quit_app`(저장 안 한 변경을 UI가 처리한 뒤) | — |
| 언어 · 정보 | `set_language`(백엔드 메시지 `tr!`), `app_info`(버전·커밋·빌드 정보) | 빌드 상수 |

Rust 쪽 메시지는 모두 `tr!("한국어", "English")`로 두 언어를 가집니다. WebView2는 같은 프로필의 모든 웹뷰가 같은 인자를 써야 하므로 `BROWSER_ARGS` 상수 하나를 쓰고, 창을 만드는 명령은 async여야 합니다(동기 명령은 Windows에서 교착).

### 창

메인 창은 처음엔 숨겨 두었다가 첫 화면을 그린 뒤 보입니다. 제목은 `MyYOLOWorks v<버전>`, 기본 크기 1480×900, 최소 크기는 1000×600이며, 툴바가 다 보이는 폭보다 좁아지지 않게 `setMinimumSize`를 갱신합니다. 위치·크기·최대화는 `window_state.rs`가 설정 폴더의 `window-state.json`에 저장합니다(마지막 변경 0.5초 뒤, 프로세스·호출마다 다른 임시 파일 `window-state.json.<pid>-<n>.tmp`에 쓰고 rename — 여러 복사본이 함께 써도 파일이 깨지지 않고 마지막으로 닫은 창의 값이 남음, 연결된 모니터에 보이지 않는 위치는 버림).

### 심각한 오류

Rust 패닉 훅이 메시지·위치·스레드·백트레이스를 데이터 폴더의 `crash.log`에 덧붙이고 `fatal-error` 이벤트로 메인 창에 보내면, 오류 팝업이 전부 표시하고 복사할 수 있게 합니다. JS 쪽 오류는 `showError`가 같은 오류 팝업으로 보냅니다.

## 데이터베이스

`db.rs`: sqlx `Any` 드라이버로 SQLite · MariaDB · MySQL · PostgreSQL에, tiberius(TDS, tokio TCP)로 SQL Server에 저장합니다(sqlx 0.8에는 MSSQL 드라이버가 없습니다). 테이블은 하나(`myyoloworks_projects (id, title, data, updated)`, 처음 쓸 때 생성)이고 `data`는 `.myuml` 파일 내용 그대로라 DB에서 읽은 프로젝트는 파일처럼 열립니다. 저장은 한 트랜잭션으로 행을 바꿉니다. PostgreSQL은 자리표시자를 `$1…`로, SQL Server는 `@P1…`로 바꾸고, SQL Server 표는 `IF OBJECT_ID(…) IS NULL CREATE TABLE`과 `NVARCHAR(MAX)`로 만듭니다. 연결 설정은 **설정 › 데이터베이스**(`settings.js`의 `dbConfig`/`dbProblems`)에 있고, 비밀번호는 저장을 고르지 않으면 이번 실행에만 기억합니다. DB가 설정되어 있으면 **저장**이 파일과 DB에 함께 씁니다. 오류 문구에는 비밀번호를 넣지 않습니다.

## 여러 실행

여러 복사본이 함께 실행됩니다. 실행할 때마다 자기 메인 창을 엽니다(탐색기에서 `.myuml`을 두 번 누르면 새 복사본이 그 파일을 엶). `instance.rs`는 다른 복사본이 돌고 있는지만 알려 줍니다: 복사본마다 사용자별 폴더(임시 폴더의 `myyoloworks-<사용자>\`)의 `<pid>.lock`에 OS 파일 잠금을 걸고 쥐고 있습니다. 시작할 때 `startup.lock`을 잡은 채(동시에 시작한 두 복사본이 서로 첫째라고 여기지 않게) 다른 `*.lock`을 잠가 보아, 잠기지 않는 것(살아 있는 복사본)을 세고 잠기는 것(끝난 복사본, 비정상 종료 포함 — OS가 잠금을 풂)은 지웁니다.

- 첫 복사본(`others == 0`)만 지난 세션을 되살리고(`app.js` `restoreSession`) 세션을 저장합니다(`persistSession`). 나중 복사본은 시작 페이지(또는 명령줄 파일)로 열리고 첫 복사본의 세션을 덮어쓰지 않습니다. 페이지는 `instance_info` 명령(`{ first, others }`)으로 묻습니다.
- 나중 복사본의 창은 저장된 자리 그대로가 아니라 `instance::cascade`로 복사본 수 × 32 논리 px만큼 오른쪽 아래로 비켜, 모니터 작업 영역 안에 열립니다(넘치면 작업 영역 왼쪽 위로). 저장된 상태가 최대화여도 나중 복사본은 최대화하지 않습니다.
- WebView2: 모든 복사본이 같은 사용자 데이터 폴더(`%LOCALAPPDATA%\com.shkwon.myyoloworks`)를 쓰고, 모든 웹뷰가 같은 `BROWSER_ARGS`를 써서 WebView2가 브라우저 프로세스 하나를 함께 씁니다(인자가 다르면 두 번째 환경이 만들어지지 않음). 그래서 localStorage(설정, 최근 파일·폴더, 세션, DB 연결)가 공유되고 `storage` 이벤트로 다른 창에 바로 반영됩니다. 최근 파일·폴더는 추가하기 전에 저장소에서 다시 읽어, 다른 창이 그사이 더한 항목을 지우지 않습니다.
- 메인 창이 닫히면 그 프로세스만 끝납니다(`app.exit`) — 다른 복사본은 그대로입니다.

## 설치 프로그램 훅

`src-tauri/windows/hooks.nsh` (UTF-8 BOM 유지 — 아니면 NSIS가 한국어를 ANSI로 읽음):

| 훅 | 하는 일 |
|---|---|
| `MUI_CUSTOMFUNCTION_GUIINIT` → `MumGuiInit` | 첫 페이지 전(MUI `.onGUIInit`, `/S`에서는 안 돎). 이전 설치(HKCU·HKLM의 `Uninstall\MyYOLOWorks` `UninstallString`, 없으면 `Software\SHKWON\MyYOLOWorks` 기본값)가 있으면 먼저 그 폴더와 함께 "이전 프로그램을 완전히 삭제하고 다시 설치할까요?"(`MumAskReinstall`) — 예/아니오(`Quit`, 아무것도 안 바뀜). 이전 설치나 사용자 데이터(`%APPDATA%\com.shkwon.myyoloworks` 또는 `%LOCALAPPDATA%\com.shkwon.myyoloworks`에 무엇이든 있음)가 있으면 설치 언어(`LangString` 1042/1033)로 "이전에 사용하던 사용자 데이터(…)를 삭제할까요?" — 예/아니오(기본)/취소(`Quit`, 아무것도 안 바뀜). 그다음 Restart Manager(`RmGetList`)로 이전 설치·`$INSTDIR`의 `MyYOLOWorks.exe`를 쓰는 프로세스를 세어(몇 개든) 확인/취소를 묻고 `RmShutdown`으로 모두 닫은 뒤 `MumRemoveOld`. 여기서 지워 두면 Tauri의 "이미 설치됨" 페이지는 스스로 건너뜀. `/P`는 묻지 않음 |
| `MumRemoveOldShortcuts` | 이전 설치의 바로가기 삭제(`/UPDATE`로 돈 제거 프로그램은 바로가기를 남기므로): 등록된 `StartMenuFolder`(없으면 `MyYOLOWorks`)의 앱·설명서 바로가기와 빈 폴더, 시작 메뉴 바로 아래의 것, 바탕 화면의 것. Tauri 업데이터의 `/UPDATE` 설치는 그대로 둠. 경로는 `MUM_DESKTOP` · `MUM_SMPROGRAMS`로 바꿀 수 있음 |
| `MUI_PAGE_STARTMENU` 감싸기 → **바로가기** 페이지 | 템플릿이 시작 메뉴 폴더 페이지를 넣는 자리에 nsDialogs 페이지(`MumShortcutsShow`/`MumShortcutsLeave`)를 앞에 둠: **바탕 화면에 바로가기 만들기** · **시작 메뉴에 바로가기 만들기 (사용 설명서 포함)**(둘 다 처음에 켜짐, `$MumDesktop` · `$MumStartMenu`). 시작 메뉴를 끄면 폴더 이름 앞에 `>`를 붙여 MUI·템플릿이 시작 메뉴 바로가기를 만들지 않게 하고, 폴더 페이지는 `MumStartMenuPre`에서 건너뜀. `MUI_PAGE_FINISH`도 감싸 템플릿의 "바탕 화면 바로 가기" 체크 상자를 뺌. `/P` · `/S`는 Tauri 동작 그대로 |
| `MumRemoveOld` | `MumRemoveOldShortcuts` 뒤에 현재 사용자 설치: `uninstall.exe /S /UPDATE _?=<폴더>`(제자리 실행·기다림, `/UPDATE`라 데이터는 안 지움) 후 폴더 이름이 `MyYOLOWorks`면 폴더째, 아니면 우리 파일만 삭제하고 등록 키 삭제. 컴퓨터 전체 설치: 관리자 권한으로(`ExecShellWait runas`) 같은 제거와 폴더 삭제. 파일이 없는 낡은 HKCU 등록은 지움 |
| `NSIS_HOOK_PREINSTALL` | 조용한 설치(`/S`)처럼 `MumGuiInit`이 안 돈 경우 묻지 않고 `MumFindOld` + `MumRemoveOld`(데이터 유지). 그다음 템플릿의 `CheckIfAppIsRunning`이 `$INSTDIR`의 실행 중인 복사본을 모두 닫음 |
| `NSIS_HOOK_POSTINSTALL` | **예**를 골랐으면(`$MumWipe`) `MumWipeData`로 두 데이터 폴더를 지움(표시 파일 없음). 아니면 `%APPDATA%\com.shkwon.myyoloworks\install-reset`에 토큰을 쓰고 `window-state.json`을 지움 → 다음 실행에 `window_state.rs`가 토큰을 넘기고 `resetForNewInstall`이 설정만 기본값으로(최근 파일·폴더, 세션, DB 연결, 배경 이미지, 튜토리얼 기록은 유지). `MyYOLOWorks.Project` / `MyYOLOWorks.Template`의 `DefaultIcon`을 `project.ico`("MYUML" 문서 아이콘) / `template.ico`로, **바로가기** 페이지에서 고른 바탕 화면 바로가기(`CreateOrUpdateDesktopShortcut`), 시작 메뉴 바로가기가 있으면 같은 폴더에 `MyYOLOWorks User's Guide.lnk`(→ `docs\UsersGuide.html`)와 폴더 이름(`StartMenuFolder`, 사용자가 바꾼 폴더도 제거 프로그램과 다음 설치가 찾게), 셸에 연결 변경 알림 |
| `NSIS_HOOK_PREUNINSTALL` | 템플릿이 키를 지우기 전에 `StartMenuFolder`를 읽어 둠 |
| `NSIS_HOOK_POSTUNINSTALL` | 업데이트(`/UPDATE`)가 아니면 그 폴더의 설명서 바로가기, 우리 앱을 가리키는 앱 바로가기, 빈 폴더 삭제 |

훅 파일은 `installer.nsi` 맨 위(템플릿의 `Var PassiveMode/UpdateMode`, `DeleteAppDataCheckboxState`, `!define BUNDLEID` 따위보다 앞)에서 `!include`되므로, 그 안의 `Function`은 자기 `!define /IfNDef MUM_*`(경로·키)와 자기 `Var`만 씁니다. 훅 매크로는 Section 안에서 펼쳐지므로 템플릿 것을 써도 됩니다. `MUM_*` 정의는 미리 바꿀 수 있어, `test/installer/hooks-test.nsi`가 가짜 설치본·가짜 데이터 폴더·`HKCU\Software\MyYOLOWorksHookTest`로 같은 함수를 조용히 돌리고 질문의 답은 `MessageBox /SD`(`MUM_SD_REINSTALL`, `MUM_SD_ASK`, `MUM_SD_RUNNING`)로 줍니다(`test/installer/hooks-cases.mjs`, `cargo xtask test --installer`). 실제 설치 프로그램은 개발 기계에서 돌리지 않습니다.

`tauri.conf.json`: 현재 사용자 설치, 언어 선택(Korean/English), `.myuml`/`.mumlt` 파일 연결, 리소스로 문서 아이콘·`docs/`(HTML 설명서와 그 그림 `docs/images/`, 튜토리얼 문서·그림, 동영상)·`samples/`. Linux deb/rpm은 `linux/myyoloworks.xml` MIME과 문서 아이콘을 설치하고 `postinst.sh`/`postrm.sh`가 MIME·아이콘 캐시를 갱신합니다. macOS는 `Info.plist`가 문서 타입과 아이콘을 등록합니다.

## 스텐실과 입력 도구

- **데이터** (`src/domain/stencils.js`, 순수 함수): `SHAPE_GROUPS`(5묶음 55도형 — 도형마다 `geometry(b)` → 부분들 `{ d, tone: main|light|dark|none, evenodd }`, 기본 `size`, 글자 상자 `text`(상자의 비율), `clip`), `EMOJI_GROUPS`(8묶음 × 30, 겹침 없음), `CALLOUT_STYLES`(5), `INPUT_TOOLS`(13 뷰 종류), `INPUT_DEFAULTS`(시작 값과 한/영 보기 글), `VIEW_FIELDS`(속성 패널이 보이는 필드와 종류 — select · check · number · text · shape), `cleanViewField`(허용 값만 통과), `stencilSections()`(패널의 섹션 · 묶음 · 항목), `stencilTool(id)`(`shape:` · `callout:` · `emoji:` · `icon:` · `mine:` id → 만들 도구). 파일에는 도형 id · 이모티콘 글자 · 아이콘 id만 저장하고 그리는 코드는 저장하지 않아, 남의 파일이 마크업을 넣을 수 없습니다.
- **그리기** (`src/render/shapes-stencil.js`): `STENCIL_DRAWINGS`를 `SHAPES`에 합칩니다. 도형은 `accentTones(fill, accent, line, dark)`로 색 구성의 바탕에 강조색(`palette.accent`, 모든 색 구성에 있음)을 섞어 main · light · dark 면을 만들고, 사용자가 채우기를 정했으면(`st.userFill`) 그 색을 씁니다. 대비는 단위 시험이 40개 색 구성 모두에서 확인합니다(면 글자 4.5:1, 다른 면 3:1). `clip`은 뷰에 따라 달라지는 함수일 수 있습니다(말풍선 타원·생각 풍선 → 타원). `STENCIL_FREE`는 맞춤 크기보다 저장된 크기를 따르는 종류입니다.
- **뷰 종류**는 `meta.js`의 `VIEW_ONLY`(모델 요소 없는 뷰)입니다. 주의: 뷰에 `tail`이나 `head` 필드가 있으면 `isEdgeView`가 선으로 봅니다. 그래서 말풍선 꼬리 필드 이름은 `pointer`입니다. StarUML `.mdj`에는 `VIEW_FIELDS`의 필드가 `STYLE_FLAGS`로 함께 저장됩니다.
- **패널** (`app.js` `renderToolbox` · `stencilLibraryHtml`): `settings.leftPanelView`(`toolbox` | `stencils`)와 펼친 묶음 `settings.stencilOpen`(정리: 알려진 id 형식만, 겹침 없이, 100개까지). 격자는 여덟 칸 고정(`repeat(8, minmax(0, 1fr))`: 칸이 패널 폭을 나눠 가짐, 높이 30 px · 그림 24 px · 간격 2 px, 모든 묶음 같은 들여쓰기)이고 기본 묶음 크기는 모두 8의 배수(도형 16 · 말풍선 8 · 이모티콘 40 · 아이콘 16)라 줄마다 빈 칸 없이 꽉 찹니다(단위 시험과 웹 E2E가 확인). 누르면 `insertStencil`이 보이는 화면 가운데에, 끌면 놓은 자리에 `createNodeAt`. 내 그림은 SVG는 그대로, 256 px · 96 KB 이하 PNG/JPEG/GIF/WebP는 그대로, 나머지는 256 px PNG로 줄여 `localStorage`에 둡니다.
- **아이콘 창** (`popup.js` `iconpicker`, 960×660): 16묶음(내 아이콘 포함)을 두 단 8줄로, 묶음마다 10칸 격자 한 줄 — 데스크톱 E2E가 스크롤 없음과 줄 수를 확인하고 `docs/images/icon-window.png`를 찍습니다.

## 화면 전환과 팝업 효과

`src/ui/transition.js`: 효과 14가지(`TRANSITION_MOVES`) + `random` · `none`, 속도 곡선 5(`EASING`), 원근 3(`PERSPECTIVE`), 속도 단계(화면 250–1800 ms, 팝업 150–900 ms). 시작 화면 ↔ 편집 화면은 두 화면을 3D 무대에 올려 CSS 변환으로 바꿉니다. 팝업은 데스크톱에서 OS 창이므로 효과를 **창 자체**에 줍니다: 팝업 창은 투명 창(`lib.rs`의 `transparent(true)`)이라 페이지가 곧 창의 모습이고, 효과가 도는 동안 시스템 그림자를 끄고(`setShadow(false)`) 페이지 전체에 `playPopup`(Web Animations)을 걸어 창이 뜨고, 닫을 때는 같은 움직임을 거꾸로(`exitFrames`) 돌린 뒤 창을 숨깁니다. 웹과 튜토리얼에서는 호스트 페이지(`platform/popups.js`)가 프레임에 겁니다. 설정은 `screenTransition*`(종류 · ms · 곡선 · 원근 · 돌아갈 때)와 `popupTransition*`, 팝업 종류별 덮어쓰기 `popupTransitionKinds`이고, 설정 창의 미리 보기는 같은 함수를 작은 상자에서 돌립니다.

## 빌드와 도구

Node.js는 쓰지 않습니다. UI는 번들러 없이 브라우저가 바로 읽는 ES 모듈이고(`index.html` → `src/main.js`, Tauri API는 `window.__TAURI__`), 나머지는 모두 Rust 프로젝트 도구 `xtask/`가 합니다(`.cargo/config.toml`의 `cargo xtask` 별칭).

| 명령 | 하는 일 |
|---|---|
| `cargo xtask start` | 빈 포트에 소스를 그대로 내보내는 서버를 띄우고 `cargo tauri dev`로 데스크톱 앱 실행(새로 고침하면 고친 코드 반영) |
| `cargo xtask serve [--dist] [--open]` | 소스 또는 `dist/`를 브라우저로 |
| `cargo xtask web [--with-video]` | `dist/`: `index.html`, `src/`, 아이콘, `docs/`의 HTML · `docs/images/` · 튜토리얼 그림(동영상은 `--with-video`일 때만), `buildinfo.js` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | `cargo tauri build`(앞서 `cargo xtask web`) 후 설치 파일을 `release/`와 루트에 복사 |
| `cargo xtask test …` | 아래 [테스트](#테스트) |
| `cargo xtask docs` | `docs.rs`: 의존성 없는 Markdown → HTML 변환기. `UsersGuide.md` · `UsersGuide.en.md` · `docs/tutorial/README*.md`를 `docs/UsersGuide*.html` · `docs/Tutorial*.html`로(목차, 밝은/어두운 색, 표·코드·그림; 그림 경로는 `docs/` 기준으로 바꿈) |
| `cargo xtask icons` | `pictures.rs`: `assets/*.svg`를 resvg로 그려 앱·문서 아이콘과 설치 프로그램 그림 |
| `cargo xtask samples` | 작업 페이지가 `templates.js`의 `SAMPLE_FILES`와 `buildTemplate`으로 `samples/`를 다시 만듦(`.myuml`, StarUML 사본 `.mdj`, 조각 `.mfj`, 템플릿 `.mumlt`) |
| `cargo xtask tutorial <docs\|video\|check>` | 디버그 앱을 띄워 튜토리얼을 돌림. `docs`: `STEPS`(src/ui/tutorial.js) 순서대로 `docs/tutorial/images/NN-<id>.jpg`와 `README*.md`를 만들고 HTML도 다시 만듦. `video`: 자동 재생을 CDP 화면 전송(`Page.startScreencast`)으로 받아 ffmpeg로 `docs/video/MyYOLOWorks-Tutorial.mp4`(H.264 · yuv420p · faststart · `-tune stillimage` · CRF 24)와 장 목록 `.json`. 단계를 더하거나 빼면 번호가 바뀌므로 설명서의 그림 참조도 고침 |
| `cargo xtask clean [--all] [--dry-run]` | 산출물 지우기 |

테스트 · 예제 · 튜토리얼은 JavaScript 작업으로, `runner.rs`가 헤드리스 Edge/Chrome에서 `xtask/page/runner.html?job=…`을 열어 돌립니다. 페이지는 `host.rs`의 `/__host/` 호출(127.0.0.1, xtask가 도는 동안만)로 파일 · 프로그램 · 포트를 쓰고, `xtask/page/node/*`가 그 위에 `node:fs` · `node:test` · `node:child_process` 같은 이름을 주어 테스트 파일은 그대로 둡니다. 결과·로그·진행은 메시지로 xtask에 가고, xtask가 색과 표로 보여 줍니다.

## 저장소

`.gitignore`가 아래를 커밋에서 뺍니다. 잠금 파일(`src-tauri/Cargo.lock`, `xtask/Cargo.lock`)은 커밋합니다.

| 경로 | 이유 |
|---|---|
| `dist/` | 웹 빌드 (`cargo xtask web`, Tauri `frontendDist`) |
| `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/` | Cargo 산출물, Tauri가 다시 만드는 스키마 |
| `release/`, 루트의 `MyYOLOWorks-*.exe` · `.msi` · `.dmg` · `.deb` · `.rpm` · `.AppImage` | `cargo xtask build`가 모아 두는 설치 파일 |
| `test-results/`, `*.log` | `cargo xtask test`가 쓰는 `results.json` · `report.txt`, 실행 기록 |
| `test/db.local.json` | DB 통합 테스트 접속 정보(환경 변수로 대신 줄 수 있음) |

저장은 `.<이름>.<pid>.tmp`에 쓴 뒤 이름을 바꾸므로 임시 파일이 남지 않습니다.

## 테스트

`cargo xtask test`(`xtask/src/test/`)가 분류별로 실행하고 결과를 표로 정리해 `test-results/results.json` · `report.txt`에 씁니다. `--quick`은 js · conformance · package · rust만, `--only` / `--skip`으로 분류를 고르고, `--filter 글자`는 "묶음 이름"에 그 글자가 든 시험만, `--installer`는 설치 프로그램 분류를 더합니다. 출력은 모두 영어이고, 시험마다 ✔/✖/○ · 시간 · 막대가 색으로, 끝에 분류별 표(통과 · 실패 · 건너뜀 · 비율 · 시간)가 세로로 맞춰 나오며, 실패는 이유 첫 줄을 함께 보여 줍니다. 건너뜀은 회색입니다.

| 분류 | 내용 |
|---|---|
| JS 단위 (`js`) | `test/unit/*.test.js` — 메타모델·모델/뷰 편집, 도구 상자, 렌더링, 레이아웃, 파일 형식과 복구, StarUML/Mermaid/PlantUML/XMI, 새 다이어그램 종류(`newtypes.test.js`, 애자일·UX 포함), 마인드맵(`mindmap.test.js`: 토픽 추가·배치·접기·개요), BPMN 시뮬레이션(`bpmnsim.test.js`: 게이트웨이·합류·교착·반복 한도·시드·여러 번 실행 분석), 요구사항·추적, 기준선·비교, 문서 생성, 코드 생성, 역공학(C++ 포함), 검증, 문서, 설정, 번역 키, 테마, 아이콘, 그림 인코딩 |
| 기능 비교 (`conformance`) | `test/conformance/*.test.js` — 기능 하나가 테스트 하나인 점검표. `staruml.test.js`: StarUML의 모든 다이어그램 종류와 도구 상자, 모든 도구 그리기·잇기·렌더링, 다이어그램마다 `createNode`/`createEdge`로 그린 작은 다이어그램의 SVG 표기 검사(`canvas.js`: 뷰별 SVG, 글자, 끝 표시 판별), 빠른 편집 파서, 모델 탐색기 조작, 서식 옵션, 자동 레이아웃, 모델 조각, 언어별 코드 생성·역공학, 문서, 검증. `enterprise-architect.test.js`: 구현한 EA 기능 점검표(UML 2.5 · SysML · BPMN · ArchiMate 3 · 데이터 모델링 · 간트/WBS/타임라인 · 네트워크, 요구사항·관계 매트릭스, 기준선·비교·복원, 문서 템플릿·docx·PDF·HTML, XMI(EA · MagicDraw · Papyrus), 코드 엔지니어링, DB 저장, 검색); 없는 기능은 `{ todo }`(지금은 없음). `plantuml.test.js`: PlantUML 언어 점검표(종류별 문법, 전처리기, skinparam/테마, 제목 — 가져오기 · 렌더링 · 내보내기 · 다시 가져오기). `cargo xtask test --only conformance`; `todo`는 결과에 "건너뜀 — TODO: 이유"로 나옴 |
| 패키징 · 아이콘 · 문서 (`package`) | `test/static/` — 아이콘, 파일 형식 등록, 설치 언어·훅·재설치, 설정 초기화, 문서(`docs.test.js`: HTML·링크·그림·README 빌드 명령·한/영 장 구성·단축키 표·튜토리얼 단계 수와 그림 번호) |
| Rust 단위 (`rust`) | `cargo test --lib` — 파일 입출력·진행률, 글꼴, 창 위치(여러 복사본이 함께 써도 깨지지 않음), 여러 실행(복사본 세기·창 비켜 열기), DB URL·SQLite |
| DB 통합 (`db`) | `cargo test --test db_integration` — `test/db.local.json`의 MariaDB/MySQL · SQL Server(없으면 건너뜀), 임시 PostgreSQL 서버 |
| E2E 웹 (`web`) | 웹 빌드를 헤드리스 Edge/Chrome으로 조작 (`test/e2e/web.harness.mjs`, `web.suite.mjs`, CDP 실제 포인터 이벤트). **Alignment** 사례는 `align-check.mjs`의 `LINE_CHECK`로 시작 페이지 · 다이어그램 화면(오른쪽 패널 탭마다) · 스텐실 · 팝업 22가지와 그 탭을 모두 돌며, 나란히 놓인 컨트롤의 세로 가운데(1.5 px)와 단추 높이, 단추 안 아이콘과 글자의 가운데를 검사합니다(패널 접기 단추는 툴바 크기라 가운데만) |
| E2E 데스크톱 GUI (`desktop`) | 실제 앱을 띄워 메뉴·툴바·팝업·다이어그램·모델 탐색기·파일·인쇄·설정을 조작 (`test/e2e/harness.mjs`, `desktop.suite.mjs`, WebView2 CDP + Win32 `dialogs.ps1`; 팝업 정렬·잘림은 `align-check.mjs`·`clip-check.mjs`) |
| 튜토리얼 (`tutorial`) | 모든 단계가 오류 없이 대상 요소를 표시하는지, 끝나면 설정·화면이 돌아오는지 |
| 설치 프로그램 (`installer`) | `--installer`일 때 `cargo xtask build win` 후 NSIS 설치 파일 검사, 생성된 `installer.nsi`를 makensis로 다시 컴파일해 hooks.nsh 경고 확인, 설치 훅을 가짜 설치본에 실행(다시 설치 질문·이전 바로가기 삭제·데이터 묻기 예/아니오/취소·조용한 설치·낡은 등록·실행 중인 복사본 두 개 닫기) |

### E2E 훅

| 훅 | 쓰임 |
|---|---|
| `window.__myyoloworks` | 메인 창: `state`, `t`, `commands`, `run(id)`, `popups`, `api`, `debug()`, `actions`(newProject · openPath · saveDoc · select · change · undo/redo · createNodeAt · createEdgeBetween · addDiagram · runLayout · runValidation · openCodegen · reverseFiles · openTextImport · exportAs …), `domain`(M · E · TYPES · DIAGRAM_TYPES · TEMPLATES · toolboxFor · buildSample · renderDiagramSvg …), `tutorial()` |
| `window.__myyoloworksPopup` | 팝업 창: `kind`, `state`, `render`, `close`, `errorReport`, `printLayout`, `refresh` |
| `window.__myyoloworksViewer` | 문서·동영상 창: `kind`, `state`, `runFind`, `goChapter`, `switchLanguage`, `seek`, `chapters()` (CDP 대상 제목은 `doc-<kind>`) |
| `window.__myyoloworksPrintHook` | 있으면 OS 인쇄 대신 인쇄 레이아웃을 넘겨받음 |
| `globalThis.__MYYOLOWORKS_NO_WELCOME`, URL `?nowelcome` | 첫 실행 환영 창 생략 |

### 환경 변수 (Rust)

| 변수 | 효과 |
|---|---|
| `MYYOLOWORKS_MULTI` | 다른 복사본을 세지 않음: 언제나 첫 복사본처럼(세션 복원, 저장된 창 자리) — E2E 하네스와 `cargo xtask start`가 씀 |
| `MYYOLOWORKS_LOCK_DIR` | 복사본 잠금 파일 폴더(기본: 임시 폴더의 `myyoloworks-<사용자>`) |
| `MYYOLOWORKS_CONFIG_DIR` | 창 위치 파일 폴더(사용자 것을 건드리지 않게) |
| `MYYOLOWORKS_DATA_DIR` | 데이터 폴더(배경 이미지, crash.log) |
| `MYYOLOWORKS_IO_DELAY_MS` | 파일 청크마다 지연 — 진행 팝업 확인용 |
| `MYYOLOWORKS_TEST_COMMANDS` | `raise_test_panic` 명령 허용(심각한 오류 팝업 확인) |
| `MYYOLOWORKS_OPEN_LOG` | 문서·링크를 여는 대신 경로를 이 파일에 기록 |
| `MYYOLOWORKS_NO_OPEN` | 문서·링크를 열지 않음 |
| `MYYOLOWORKS_TUTORIAL_VIDEO` | 튜토리얼 동영상 파일 대신 쓸 경로(없는 경로면 "동영상이 없음" 안내 확인) |
| `MYYOLOWORKS_TEST_MYSQL_URL`, `MYYOLOWORKS_TEST_POSTGRES_URL`, `MYYOLOWORKS_TEST_MSSQL_URL` | DB 통합 테스트 서버(`test/db.local.json` 대신) |

WebView2의 CDP 포트와 사용자 데이터 폴더는 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `WEBVIEW2_USER_DATA_FOLDER`로 테스트마다 따로 잡아 사용자의 설정·최근 기록을 건드리지 않습니다.
