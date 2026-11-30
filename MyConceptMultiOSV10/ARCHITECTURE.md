# MyConcept 구조

이 문서는 코드를 고치거나 기능을 더하려는 개발자를 위한 것입니다. 사용법은 [사용 설명서](doc/UsersGuide.md)를 보세요.

## 한눈에

```
┌──────────────────────────── 메인 창 (label "main") ───────────────────────────────┐
│ src/app.js  메뉴 막대 · 도구 모음 · 사이드바 · 탭 · 위쪽 막대 · 페이지 · 오른쪽 패널 ·  │
│             상태 표시줄 · 시작 화면 · 명령 · 단축키 · 저장/가져오기/내보내기           │
│   ├ domain/workspace.js  Workspace: 페이지 전체 + 변경(change) + 실행 취소 + 기록       │
│   ├ ui/sidebar.js        페이지 트리, 끌어 놓기                                          │
│   ├ ui/editor.js (+ editor-menus.js, blocks-render.js, caret.js)  블록 편집기           │
│   ├ ui/dbview.js (+ dbcells.js, dbchart.js)  데이터베이스 보기 7종, 속성 편집            │
│   ├ ui/popover.js        페이지 안 떠 있는 패널 (/ 메뉴, 선택 도구 막대, 셀 편집 …)      │
│   └ platform/popups.js   PopupHost: OS 팝업 창을 열고 결과·액션을 받음                  │
└──────────────┬───────────────────────────────────────────────┬──────────────────────┘
               │ invoke (Tauri IPC) / emit · listen             │ localStorage + 메시지
┌──────────────▼───────────────────────┐        ┌──────────────▼───────────────────────┐
│ src-tauri/src (Rust)                 │        │ 팝업 창 (label "popup-<kind>")          │
│  lib.rs     명령 · 창 · 팝업 · 패닉 훅 │        │ src/popup.js (21종)                     │
│  files.rs   파일 입출력 · 백업        │        │ settings about confirm error progress   │
│  printing.rs 바로 인쇄 (Windows)      │        │ recent print menu theme welcome prompt  │
│  instance.rs 여러 실행 판별           │        │ search emoji cover history templates    │
│  window_state.rs fonts.rs i18n.rs     │        │ import export trash shortcuts workspace │
└──────────────────────────────────────┘        └───────────────────────────────────────┘
```

번들은 하나입니다(`index.html` + `src/main.js`). `main.js`는 첫 그리기 전에 설치 후 초기화, 언어, 테마, 글꼴을 적용하고, 창 라벨(데스크톱) 또는 `?popup=<kind>` · `?viewer=<kind>`(웹)를 보고 `app.js`, `popup.js`, `viewer.js`(문서 창, 라벨 `doc-<kind>`) 중 하나를 불러옵니다. 웹에서는 팝업이 메인 페이지 안의 iframe(`.web-popup-<kind>`)으로 열립니다.

## 디렉터리

| 경로 | 역할 |
|---|---|
| `src/domain/` | UI와 무관한 순수 로직 (Node에서 단위 테스트) |
| `├ workspace.js` | `Workspace` 클래스와 데이터 모델: 페이지 생성·이동·삭제·복원·영구 삭제·복제, 섹션·즐겨찾기·최근, 변경과 실행 취소, 페이지 기록, 댓글, 구성원, 파일(`file:<id>`), 검색, 백링크, 직렬화(`normalizeWorkspace`) |
| `├ blocks.js` | 블록 종류 목록 `BLOCK_TYPES`(/ 메뉴 이름·검색어·마크다운 단축 입력·설명), `createBlock`, 트리 탐색(`walk`, `findBlock`, `visibleOrder`), `turnInto`, `cloneBlocks`, 목차(`headings`), 번호, 글(`blocksText`) |
| `├ richtext.js` | 블록 글의 인라인 HTML 부분집합(`b i u s code a`, 색 `data-color`/`data-bg`, 멘션, 인라인 수식)과 `sanitizeInline`, 평문, 인라인 Markdown 왕복, 낱말 세기 |
| `├ database.js` | 속성 유형 `PROPERTY_TYPES`, 보기 `VIEW_TYPES`, 속성·보기·데이터베이스 생성, 값 읽기·쓰기·텍스트·파싱, 필터·정렬·그룹·계산, 관계형(`setRelation`, 양방향)·롤업, 차트 데이터, 타임라인 범위, 속성 삭제·유형 변환 |
| `├ formula.js` | 수식 언어: 토크나이저, 우선순위 파서(메서드 호출 `x.f()`, 삼항, 목록), `evaluate`, `FUNCTIONS`, 속성 이름 바꾸기 |
| `├ markdown.js` | Markdown ↔ 블록, HTML → 블록(`DOMParser`), 페이지 → 독립 HTML(`pageToHtml`, 내보내기·인쇄·템플릿 미리 보기), 텍스트, CSV 읽기·쓰기·열 유형 추측 |
| `├ math.js` | TeX 부분집합 → MathML (`texToMathml`) |
| `├ codehl.js` | 코드 블록 구문 강조 (언어 표 한 개로 구동) |
| `├ templates.js` | 템플릿 18종(`TEMPLATES`), 블록 DSL `B`, `installTemplate`(데이터베이스·관계·롤업·행 템플릿까지 한 번의 변경으로), `seedWorkspace` |
| `├ dates.js` · `emoji.js` · `ids.js` | 날짜 형식·달력 격자·상대 시간, 이모지 목록과 검색, id 생성 |
| `├ settings.js` · `recent.js` · `helpdocs.js` | 설정 기본값·검증·저장, 최근 작업 공간 파일, 도움말 문서 종류 |
| `src/ui/` | 화면 |
| `├ editor.js` | `PageEditor`: 페이지 머리(커버·아이콘·제목·행 속성·백링크·페이지 댓글)와 블록 렌더링, 입력·키보드·붙여넣기·끌어 놓기·블록 선택, 데이터베이스 보기 탑재 |
| `├ editor-menus.js` | 트리거 메뉴(`/` `@` `[[` `:`), 선택 도구 막대, 색, 전환, 링크, 블록 메뉴, 코드 언어, 수식, 미디어·URL, 표, 버튼, 동기화 블록, 댓글, 크기 조절 |
| `├ blocks-render.js` | 블록별 HTML, 인라인 렌더(`renderRich`: 멘션의 현재 제목, 수식), 커버 |
| `├ caret.js` | 서식이 섞인 contenteditable 안의 글자 단위 캐럿 위치 |
| `├ popover.js` | 페이지 안 떠 있는 패널: 위치 잡기, 중첩, ↑↓ Enter, 바깥 클릭·Esc 닫기 |
| `├ dbview.js` · `dbcells.js` · `dbchart.js` | `DatabaseView`, `RowProperties`, 데이터베이스 만들기 함수, 셀 편집기와 속성 설정, SVG 차트 |
| `├ sidebar.js` · `startpage.js` · `startboard.js` · `tutorial.js` | 사이드바, 시작 화면 카드 보드, 화면 안내 투어 |
| `src/platform/` | `native.js`(Tauri 명령·파일 대화 상자·웹 대체), `popups.js`(PopupHost와 팝업 크기), `idb.js`(웹 IndexedDB) |
| `src/export/` · `src/print/` | ZIP 쓰기(`files.js`)와 읽기(`unzip.js`, 자체 inflate), 인쇄 쪽 나누기 |
| `src/i18n/` | `ko.js`·`en.js`(셸·편집기), `db.js`(데이터베이스), `popups.js`(팝업) — `i18n.js`가 합칩니다 |
| `src-tauri/` | Rust 셸, 설치 프로그램 훅(`windows/hooks.nsh`), Linux MIME, 아이콘 |
| `doc/` · `docs/` | 문서 원본(Markdown, 그림) · 만들어진 HTML(설치본과 웹 빌드에 들어감) |
| `scripts/` | `start`, `build`, `test`, `build-docs`, `make-doc-images`, `render-icons` |
| `test/` | 단위 테스트와 E2E 하네스(`test/e2e/harness.mjs` 데스크톱, `web.harness.mjs` 웹) |

## 작업 공간 데이터

```
data = {
  format: 'myconcept', version: 1, name, icon, createdAt,
  members: [{ id, name, color }], me,
  sections: { teamspace: [pageId…], private: [pageId…] },   사이드바 최상위 페이지
  favorites: [pageId…], recent: [pageId…],
  pages: { [id]: Page },
  files: { [id]: { name, type, size, data(data URL) } },     블록·아이콘·커버는 "file:<id>"로 참조
  history: { [pageId]: [{ at, by, title, icon, blocks, props }] }
}
Page = { id, title, icon, cover, parent: { type: 'workspace'|'page'|'database', id?, section? },
         blocks, props, database?, font, smallText, fullWidth, locked, isTemplate?,
         comments, createdAt, createdBy, updatedAt, updatedBy, deletedAt? }
Block = { id, type, text(인라인 HTML), props, children }
Database = { properties: {id: Property}, propertyOrder, views: [View], rowOrder, inline, locked?, defaultTemplate? }
```

- 하위 페이지는 부모의 블록 `{ type: 'page', props: { pageId } }`(인라인 데이터베이스는 `type: 'database'`)로 놓입니다. 그래서 부모 페이지가 하위 페이지의 위치를 정하고, `childPages()`는 블록 순서를 따릅니다.
- 데이터베이스 행은 `parent.type === 'database'`인 페이지이며 순서는 `rowOrder`입니다. 템플릿 행은 `isTemplate`.
- 휴지통은 `deletedAt`이 있는 페이지 중 맨 위의 것입니다. 삭제하면 부모의 블록에서 빠지고(`deletedFrom`에 위치 기록), 복원하면 그 자리로 돌아갑니다.
- 그림과 파일은 `files`에 data URL로 들어가고 저장할 때 아무 곳에서도 쓰지 않는 것(`pruneFiles`: 페이지, 기록, 실행 취소 단계 모두 검사)은 지워집니다.

### 변경과 실행 취소

모든 변경은 `ws.change(label, fn, { merge })` 안에서 합니다. 변경할 페이지는 먼저 `ws.touch(id)`로 이전 상태(JSON)를 남기고, 섹션·즐겨찾기·이름·구성원은 `ws.touchMeta()`로 남깁니다. 실행 취소는 남긴 상태로 되돌리면서 그 순간의 상태를 다시 실행용으로 저장합니다. 같은 `merge` 키로 1.5초 안에 이어진 변경(입력)은 한 단계가 됩니다. 변경이 끝나면 `updatedAt/By`가 갱신되고 리스너(`ws.on`)에 `{ type: 'change'|'undo'|'redo', label, pages }`가 전달됩니다. `fn`이 예외를 던지면 그 단계는 즉시 되돌려집니다.

페이지 기록: `touch`가 페이지를 처음 건드릴 때 마지막 기록이 `historyMinutes`(설정)보다 오래됐으면 이전 모습을 `history`에 넣습니다(페이지마다 40개).

## 저장소: 데이터베이스, 동기화, 백업, 로컬 API (platform/storage.js · src-tauri db.rs · api.rs)

- **어디에**: 데스크톱은 데이터베이스(`settings.dbKind`: sqlite 기본 · mysql · mariadb · postgres · mssql). 기본 SQLite 파일은 `db_default_file` = 문서/MyConcept/workspace.db(테스트는 `MYCONCEPT_WORKSPACE_DIR`). 웹은 IndexedDB `myconcept/kv`의 `workspace` 키(통째로 JSON).
- **Rust (db.rs)**: sqlx Any(SQLite·MySQL/MariaDB·PostgreSQL) + tiberius(SQL Server). 표 4개 — `myconcept_workspaces`(id, name, meta, revision, updated) · `myconcept_pages`(workspace, id, title, data, history, deleted, revision, client) · `myconcept_files`(같은 꼴, data URL) · `myconcept_presence`(workspace, client, member, name, color, page, seen). 저장 한 번 = 트랜잭션 하나: 작업 공간 행의 `revision`을 1 올리고(행 잠금이 동시 저장의 순서를 정함) 바뀐 행에 그 revision과 client를 찍습니다. 지운 페이지·파일은 tombstone(`deleted=1`). `changes_since(since, client)`는 내 client를 뺀 더 새 행만 돌려줍니다. 연결 풀은 URL마다 캐시(`db_forget`로 버림). 자리 표시자 `?` → `$n`(PG) / `@Pn`(MSSQL). MySQL LONGTEXT는 Any에서 BLOB으로 와서 바이트로 읽습니다. `create_database`/`drop_database`는 서버 수준 연결로.
- **JS (storage.js)**: `Storage` — `open(id)`(요청한 것 → `settings.dbWorkspace` → 가장 최근), `save(ws)`(`ChangeTracker`가 모은 바뀐 페이지·파일·메타만), `saveAll`, `poll`(`applyRemote`), `presence`, `leave`, `list`, `remove`, `copyTo`. `useSettings(snapshot)`: 지금 쓰는 DB는 마지막 연결 때의 설정 사본(+이번 실행 비밀번호)이라, 설정 창에서 값을 고쳐도 연결·이동 전에는 저장 위치가 바뀌지 않습니다.
- **메타**: `pages/files/history/id`를 뺀 모든 최상위 필드(`metaOf`, 키 정렬)를 작업 공간 행에 JSON으로 — teamspaces, sections, members, notifications, reminders, analytics 그리고 나중에 생길 필드도. `me/favorites/recent`는 사람마다 다르므로 localStorage `myconcept.personal.<id>.v1`에 두고 열 때 덮어씁니다.
- **변경 추적**: `ws.on` 이벤트의 `pages`(이벤트에는 `kind`, `before`도 있음; `type: 'remote'`는 무시)로 바뀐 페이지를 모으고, 메타·파일은 저장 때 비교합니다. 실패하면 다시 대기열로.
- **동기화 (app.js `syncTick`)**: `syncSeconds`마다(실패 시 최대 8배까지 늦춤) 내 대기 중 변경을 먼저 저장하고 `poll`. 아직 저장 안 한 같은 페이지가 오면 내 것을 두고 상대 것은 페이지 기록에(`remote: true`), 그 페이지를 되돌리는 실행 취소 단계는 버립니다. 메타는 아직 저장 안 한 내 필드를 지키고 `notifications`는 id로 합칩니다. 받은 변경은 `ws.emit({ type: 'remote' })` → `onWorkspaceChange`가 다시 그리되 저장하지 않습니다. 5초마다 presence(30초 안에 본 다른 client) → 위쪽 막대 `presenceHtml()`.
- **시작 (`loadWorkspace`)**: 서버 DB에 저장 안 한 비밀번호면 묻고(3번), 끝내 못 열면 이번 실행은 기본 SQLite로(`state.storageFallback`, 상태 표시줄 "임시 저장소"). DB가 비어 있으면 예전 `workspace.myconcept`를 옮기고(`migrateLegacyFile`), 그것도 없으면 예제 작업 공간.
- **저장 (`scheduleSave`/`saveNow`)**: 변경 후 약 0.9초(먼저 잡힌 시각을 늦추지 않음). 실패하면 오류 창은 한 번만, 10초 뒤 다시. 여러 창·여러 사람이 동시에 편집합니다(예전의 "두 번째 창은 읽기 전용"은 없어짐).
- **백업**: `maybeBackup` — `backupMinutes`마다 `write_backup`이 전체 JSON을 문서/MyConcept/backups/workspace-<초>.myconcept로, `backupKeep`개만. 복원은 같은 id로 통째 저장(다른 사람에게도 보임).
- **설정 › 데이터베이스 / API (popup.js `settingsDatabase`/`settingsApi`)**: 팝업은 단추를 누를 때 자기 설정과 비밀번호를 같이 보냅니다(`db-test`, `db-create`, `db-browse`, `db-connect`, `db-move`, `db-open`, `db-delete`, `db-refresh`, `db-new`, `db-import`, `db-export`, `api-token`, `api-copy`). 메인 창은 `{ type: 'db' | 'db-result' | 'settings-changed' }`로 답합니다.
- **로컬 API (api.rs, tiny_http)**: 127.0.0.1:`apiPort`(기본 17650). `/v1/*`는 Bearer 토큰, DB를 직접 읽고 client "api"로 써서 열린 창은 동기화로 받습니다. `POST /v1/forms/<db>/<view>`(토큰 없음, CORS)는 `api-form` 이벤트로 메인 창에 넘겨 `submitForm`(dbactions.js)으로 행을 만들고 `api_form_result`로 답합니다(필수 항목 빠지면 422). `GET /site/<slug>/…`는 `site_publish`가 문서/MyConcept/sites/<slug>에 쓴 게시 사이트(`native.publishSite`/`publishedSiteUrl`). 포트가 17650이 아니면 `settings.formEndpoint`를 맞춥니다.
- 창 닫기(`onCloseRequested`)는 저장을 마친 뒤 `quit_app`; 닫을 때 presence에서 빠집니다(`db_leave`).

## 편집기 (ui/editor.js)

- 블록 하나에 contenteditable 하나(`[data-field="text"]`, 캡션, 표 칸 `[data-cell]`, 코드는 강조된 `<pre>` 위의 투명 `<textarea>`).
- **입력**은 `storeField`가 `sanitizeInline(innerHTML)`을 `editBlocks(…, 'op.typing', { merge })`로 저장하며 `own` 카운터를 올려 다시 그리지 않습니다(캐럿 유지). 목차 블록만 갱신합니다.
- **구조 변경**(Enter 나누기, 합치기, 전환, 들여쓰기, 끌어 놓기 …)은 `edit(label, fn, focus)`로 하고, 작업 공간 변경 알림 → `update()` → `render()` 후 `focusAfter`({ blockId, field, offset })로 캐럿을 돌려놓습니다.
- 다른 페이지만 바뀐 변경은 페이지를 다시 그리지 않고 데이터베이스 보기와 멘션 제목만 갱신합니다.
- 트리거(`/` `@` `[[` `:`)와 마크다운 단축 입력은 `onInput`/`onKeyDown`에서, 한글 조합 중(`isComposing`)에는 동작하지 않습니다.
- 데이터베이스 블록(`.db-mount`)과 행 속성은 블록 id별로 `DatabaseView`/`RowProperties` 인스턴스를 유지해 다시 그릴 때 옮겨 붙입니다.

## 데이터베이스 보기 (ui/dbview.js)

`new DatabaseView(app, host, { dbId, blockRef, full })` — 인라인(블록), 전체 페이지(`full`), 링크된 보기(`blockRef`: 보기를 블록의 `props.views`에 보관). 매번 `ws`에서 다시 읽어 그리고, 보기 안에서 입력 중이면 `update()`를 미룹니다. 큰 보기는 불러올 개수와 "더 불러오기"로 나눕니다. 값 편집과 속성 설정은 popover(dbcells.js)로, 차트는 SVG(dbchart.js)로 그립니다. 메인 창의 API는 아래 `app` 객체만 씁니다.

## 앱 API (`app`, ui 모듈이 쓰는 계약)

`ws`, `settings`, `t`, `lang()`, `openPage(id, { newTab, blockId, focusTitle })`, `peek(id, { mode })`, `closePeek()`, `notify(kind, text)`, `showError(key, error)`, `menu(anchor, items)`(OS 메뉴 팝업, `{ label, icon, shortcut, checked, danger, run, children }`), `ask()`, `confirmDelete(names, kind)`, `prompt()`, `pickEmoji(anchor)`, `pickCover(anchor)`, `chooseFiles({ accept, multiple })`(data URL), `addFile(file)`, `fileUrl(src)`, `copyText()`, `openExternal()`, `saveText(name, text, mime)`, `saveDataUrl()`, `newPage()`, `pageMenu()`, `run(commandId)`.

## 팝업 계약 (platform/popups.js ↔ popup.js)

`popups.open(kind, params, { anchor })`가 매개변수를 `localStorage['myconcept.popup.<kind>']`에 넣고 창(데스크톱: `open_popup`, 웹: iframe)을 엽니다. 팝업은 `result`(창이 닫히며 Promise로 돌아감) 또는 `action`(창은 열린 채로 메인이 처리)을 보냅니다. 메인은 `popups.post(kind, message)`로 팝업에 알립니다. 크기는 `POPUPS`에 고정되어 있고, 새 종류는 Rust `POPUP_KINDS`에도 넣어야 합니다.

| 팝업 | 매개변수 → 결과 / 액션 / 메인의 메시지 |
|---|---|
| search | `{ query, recent }` → `{ id, newTab }` 또는 `{ create }`; 액션 `search {query}` → `{ type: 'search-results' }` |
| templates | `{ templates, categories, canInsertHere }` → `{ id, where }`; 액션 `template-preview` → `{ type: 'template-preview', html }` |
| emoji · cover | `{ current, … }` → `{ emoji }` / `{ cover }` / `{ upload }` / `{ remove }` |
| history | `{ pageTitle, versions }` → `{ restore: at }` |
| import · export | `{}` / `{ title, isDatabase, hasSubpages }` → `{ kind }` / `{ format, subpages, files }` |
| trash | `{ items }`; 액션 `trash-restore` `trash-delete` `trash-empty` `trash-open` → `{ type: 'trash', items }` |
| settings | `{ tab, workspace, backups }`; 액션 `ws-rename` `ws-icon` `member-*` `ws-open-folder` `ws-move` `ws-open` `backup-now` `backup-restore` `export-all` `choose-background` … → `{ type: 'workspace' }`. 설정 값은 `localStorage`에 직접 쓰고 메인은 `storage` 이벤트로 적용 |
| print | `{ title, html, setup }`; 액션 `printed`. 문서 창의 인쇄는 `doc-print` 액션으로 메인이 같은 인쇄 창을 엶(`ui/docprint.js`) |
| workspace | `{ current, recent }` → `{ open }` / `{ browse }` / `{ create }` |
| menu · confirm · prompt · error · progress · about · welcome · theme · recent · shortcuts | MyUMLMaker와 같은 방식 |

## Rust 명령 (src-tauri/src/lib.rs)

| 명령 | 하는 일 |
|---|---|
| `app_info` `set_language` `startup_files` `instance_info` | 빌드 정보, 백엔드 메시지 언어, 명령줄 파일(`.myconcept` `.mctpl` `.md` `.txt` `.html` `.csv`), 다른 실행 수 |
| `read_text_file` `write_text_file` `read_base64_file` `write_base64_file` `paths_exist` `list_files` | 파일 입출력(진행률 이벤트 `io-progress`, 원자적 쓰기) |
| `default_workspace_path` `save_workspace` `list_backups` | 작업 공간 위치, 저장 + 백업, 백업 목록 |
| `open_popup` `popup_ready` `place_popup` `hide_popup` `close_popup` `window_drag` | 팝업 창(메인에 딸린 프레임 없는 창), 창 끌기·크기 |
| `open_doc_window` `open_document` `tutorial_video` | 사용 설명서·튜토리얼 문서 창 |
| `print_window` `list_printers` `print_direct` `print_pages_to_pdf` | 인쇄(Windows는 대화 상자 없이 바로) |
| `import_background` `remove_background` `allow_background` `list_fonts` `clipboard_write` `clipboard_read` `open_external` `quit_app` `raise_test_panic` | 시작 화면 배경 그림, 글꼴 목록, 클립보드, 외부 열기, 끝내기, 테스트 |

패닉은 `crash.log`에 남고 메인 창의 오류 팝업으로 보입니다. 메인 창은 장식 없는 창이며 위치·크기는 `window-state.json`에 남습니다. 여러 번 실행할 수 있고(`instance.rs`), 뒤의 창은 비켜서 열립니다.

## 스타일

`styles.css`(MyUMLMaker 셸: 메뉴·도구 모음·패널·팝업·시작 화면), `page.css`(편집기·사이드바·탭·위쪽 막대·엿보기·오른쪽 패널·popover·튜토리얼, 블록 색 변수 `--c-*` `--b-*`), `database.css`(보기와 옵션 색 `--opt-*`), `popups.css`(새 팝업). 색은 모두 테마 변수(`--bg --surface --text --muted --accent …`)를 써서 40개 테마와 어두운 모드에 맞습니다. 아이콘은 `icons.js` + `icons-notion.js` + `icons-db.js`, 색은 `icon-tones.js`.

## 문서와 그림

`doc/*.md`가 원본입니다. `npm run docs:images`(scripts/make-doc-images.mjs)가 웹 빌드를 헤드리스 Edge로 몰아 두 언어의 그림을 `doc/images/{ko,en}/`에 만들고, `npm run build:docs`가 `docs/*.html`과 `docs/images/`, `public/docs/`를 만듭니다. Tauri 빌드는 `docs/`를 리소스로 넣으므로 `cargo build` 전에 `build:docs`가 한 번은 돌아야 합니다.

## 빌드

`npm run build:win|mac|linux|all`(scripts/build.mjs)이 `tauri build`로 설치 파일을 만들고, 실행 파일에 웹 페이지가 모두 들어갔는지 확인한 뒤 `release/`와 프로젝트 루트로 복사합니다. 웹은 `npm run build:web`(`dist/`, 상대 경로).
