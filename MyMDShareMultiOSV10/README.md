# MyMDShare

Windows · macOS · Linux · 웹에서 쓰는 마크다운 노트 프로그램입니다. 노트는 내 컴퓨터의 폴더(**보관함**)에 평범한 `.md` 파일로 저장되고 `[[위키 링크]]`로 서로 이어집니다. 백링크, 그래프, 캔버스, 태그, 속성, 검색, 일일 노트, 템플릿, 슬라이드, 파일 복구, 작업 공간으로 노트를 찾고 정리하며, PDF · HTML · 정적 웹 사이트로 내보내거나 인쇄해 나눕니다. 빌드 도구 없이 브라우저에서 바로 도는 JavaScript(ES 모듈) UI와 Tauri 2(Rust) 백엔드로 만들었고, 빌드 · 시험 · 문서 생성은 모두 Rust(`cargo xtask`)로 합니다. **Node.js 는 필요 없습니다.**

![아이콘](assets/icon-256.png)

- 버전: 1.0.0 (`src-tauri/Cargo.toml` 한 곳)
- 사용 설명서: [doc/UsersGuide.md](doc/UsersGuide.md) (English: [doc/UsersGuide.en.md](doc/UsersGuide.en.md))
- 튜토리얼 문서: [doc/Tutorial.md](doc/Tutorial.md) (English: [doc/Tutorial.en.md](doc/Tutorial.en.md))
- 구조: [ARCHITECTURE.md](ARCHITECTURE.md)

## 주요 기능

- **보관함** — 폴더 하나가 보관함. 데스크톱은 실제 폴더(기본 `문서\MyMDShare`), 웹은 브라우저 안(IndexedDB)이나 고른 폴더. 바깥에서 고친 파일을 알아채 다시 그림. 예제 보관함 20종(한국어 · 영어, 모두 그림 포함)
- **편집기** — 실시간 미리 보기 · 원본 모드 · 읽기 보기, 탭마다 Markdown 막대, 그림을 끌어 놓기 · 넣기, **마우스로 그림 크기 · 위치와 표의 열 · 표 너비 바꾸기**, 파일은 링크로(누르면 그 프로그램으로 · 웹은 내려받기), `/` 명령, `[[` 자동 완성, 목록 이어 쓰기, 괄호 짝, 제목·목록 접기, 찾기·바꾸기, 맞춤법 검사, 자동 저장, **여러 커서**(`Alt`+클릭 · `Ctrl+D` · 세로 선택), **Vim 키 바인딩**(설정)
- **마크다운** — 콜아웃, 수식(LaTeX → MathML), mermaid 다이어그램, 코드 색, 각주, 표, 주석, 끼워 넣기(노트 · 그림 · 소리 · 동영상 · PDF · 캔버스), ` ```query ` 검색 결과 블록, 블록 참조
- **링크** — 위키 링크와 마크다운 링크, 별칭, 이름을 바꾸면 링크도 고침, 백링크 · 연결되지 않은 언급 · 나가는 링크, 링크 미리 보기
- **그래프** — 전체 그래프와 로컬 그래프, 거르기 · 색 그룹 · 힘 설정
- **캔버스** — 글 · 노트 · 그림 · 웹 페이지 카드와 그룹, 연결선(이름 · 화살표 · 색), JSON 캔버스(`.canvas`) 형식, PNG · SVG 그림으로 내보내기
- **베이스** — `.base` 파일로 노트를 속성별 표 · 카드 · 목록으로: 조건(검색 문법), 열 고르기, 정렬 · 묶기, 보기 여러 개, 칸에서 바로 속성 고치기, **수식 열**(`round(time / servings, 1)`), 열마다 **요약 줄**(합계 · 평균 · 개수 …), 노트 안 ` ```base ` 블록
- **웹 보기** — 웹 페이지를 탭으로(주소 · 뒤로 · 앞으로 · 노트로 저장), 노트의 웹 링크를 탭으로 열기(설정)
- **정리** — 빠른 전환, 명령 팔레트, 검색 연산자(`tag:` `path:` `file:` `line:` `section:` `task-todo:` `[속성:값]` `/정규식/`), 태그(중첩), 북마크(그룹, 모든 탭 북마크), 문서 아래 백링크, 속성(종류별 편집, 보관함 전체 이름 바꾸기), 개요, 단어 수
- **세 패널** — 왼쪽(파일 · 검색 · 북마크 · 태그 · 모든 속성), 오른쪽(백링크 · 나가는 링크 · 개요 · 속성 · 각주 · 로컬 그래프 · 요소 속성), **아래쪽(할 일 · 없는 링크 · 기록)**. 세 패널은 제목 높이 · 안쪽 여백 · 아이콘 열 · 단추 크기가 같고, 시험이 실제 화면에서 재어 확인합니다. 아래쪽 패널의 **할 일**은 보관함의 모든 `- [ ]` 를 모아 그 자리에서 체크합니다
- **데이터와 차트** — 편집기와 읽기 보기의 오른쪽 단추 메뉴에서 표를 아무 열로나 오름차순 · 내림차순 정렬(행 통째로, `Ctrl+Z` 한 번), 목록 · 고른 줄은 가나다순 · 숫자순 · 길이순 · 뒤집기 · 같은 줄 지우기. 표 · 고른 행 · `이름: 값` 줄 · 쉼표 · 탭으로 나눈 값을 **차트 창**으로(`Ctrl+Alt+C`): 세로 · 가로 막대, 꺾은선, 영역, 원형, 분산형, 누적, 값 표시, 정렬, 계열 끄기, 데이터 고치기, PNG · SVG 저장, 그림 복사, 인쇄, 노트에 표로 넣기. 차트 창은 원하는 만큼 따로 열립니다
- **탭과 화면** — 탭(고정, 끌어 옮기기, 닫은 탭 다시 열기, `Alt+1…9`), **탭 쌓기**(나란히 미끄러지는 탭), **탭 연결**(한쪽을 따라가는 탭), **새 창**(탭을 창 밖으로 끌거나 옮기기), 오른쪽·아래로 나누기, 작업 공간 저장, 뒤로 · 앞으로
- **노트 도구** — 일일 노트, 템플릿(`{{date}}` `{{title}}`), 고유 이름 노트, 무작위 노트, 노트 합치기 · 선택을 새 노트로, 녹음, 파일 복구(사본은 사용자 데이터 폴더에), 슬라이드 쇼(`---` 로 나눔)
- **나누기** — PDF · HTML · 마크다운 · 정적 웹 사이트(목록 · 검색 · 백링크 · 태그 · 그래프) 내보내기, 미리 보기가 있는 독립 인쇄 창(프린터 · 용지 · 여백 · 배율)
- **화면** — 라이트 · 다크 테마와 사용자 정의 테마(대비 확인), 한국어 · 영어(국기 단추), 움직이는 배경과 그림 배경, 3D 화면 전환, 카드를 옮기고 크기를 바꾸는 시작 화면, 55단계 튜토리얼, 단축키 편집, 핵심 플러그인 켜고 끄기, CSS 조각, 여러 창 실행
- **도움말** — 사용 설명서와 튜토리얼 문서를 자기 창(웹은 새 탭)에서: 장 이동, 찾기, 한국어 / English, 인쇄(인쇄 창으로)

## 빠른 시작

Rust 1.80 이상(stable)이 필요하고, 설치 파일을 만들려면 Tauri CLI(`cargo install tauri-cli`)와 각 OS 의 Tauri 준비물이 더 필요합니다.

```bash
cargo xtask start            # 데스크톱 앱 (소스에서 바로; 고치고 새로 고침하면 반영)
cargo xtask serve --open     # 웹 앱을 브라우저에서 (빈 포트, 1450부터)
cargo xtask serve --dist     # 빌드된 dist/ 를 띄우기
```

프로젝트 폴더의 두 번 눌러 실행하는 스크립트도 같은 일을 합니다.

| 스크립트 | 하는 일 |
| --- | --- |
| `run.cmd` · `run.sh` | 데스크톱 앱 실행 (`cargo xtask start`) |
| `run-web.cmd` · `run-web.sh` | 웹 앱을 브라우저에서 (`cargo xtask serve --open`) |
| `build-win.cmd` · `build-mac.sh` · `build-linux.sh` | 그 OS 의 설치 파일 (`cargo xtask build win/mac/linux`) |
| `build-web.cmd` · `build-web.sh` | 웹 빌드 (`cargo xtask build web`) |
| `build-all.cmd` | 이 OS 에서 만들 수 있는 전부 (`cargo xtask build all`) |
| `test.cmd` · `test.sh` | 전체 시험과 요약 (`cargo xtask test`, 옵션은 그대로 넘김) |
| `clean.cmd` · `clean.sh` | 빌드·시험 결과 지우기 (Rust 필요 없음) |

## 빌드

```bash
cargo xtask build win      # Windows NSIS 설치 파일 → release/ (+ 프로젝트 루트에 MyMDShare-Setup-<버전>.exe 사본)
cargo xtask build mac      # macOS .app + .dmg       → release/
cargo xtask build linux    # .deb · .rpm · .AppImage → release/
cargo xtask build all      # 지금 OS 에서 만들 수 있는 전부
cargo xtask build web      # 웹 빌드 → dist/ (아무 정적 웹 서버에 올리면 됨)
cargo xtask web            # 웹 빌드만 (dist/)
cargo xtask docs           # doc/*.md → docs/*.html (그림은 doc/images → docs/images)
cargo xtask icons          # assets/*.svg → 앱 아이콘, .canvas 문서 아이콘, 설치 프로그램 그림
cargo xtask samples        # 예제 보관함 → samples/<ko|en>/<보관함>/
cargo xtask clean          # 빌드·시험 결과 지우기: dist/ · src-tauri/gen/ · test-results/ · 루트 *.log
cargo xtask clean --all    # 위 + src-tauri/target/ · release/ · 루트 설치 파일 사본
```

`clean` 에 `--dry-run` 을 붙이면 지우지 않고 지울 목록만 보여 줍니다. Tauri 는 교차 빌드를 하지 않으므로 각 OS 설치 파일은 그 OS 에서 만듭니다. 설치 파일에는 사용 설명서와 튜토리얼 문서(HTML, 한국어·영어, 그림 포함)와 예제 보관함이 함께 들어갑니다. 빌드는 경고 없이 끝나야 합니다.

### Windows 설치 프로그램

- 시작할 때 **한국어 / English** 를 고릅니다. 프로그램도 처음 실행할 때 그 언어로 열립니다.
- 설치는 하나만 있습니다. 이전 설치가 있으면 먼저 **이전 프로그램을 완전히 지우고 다시 설치할지** 묻습니다 (실행 중인 창은 묻고 닫음).
- 이어서 **이전 사용자 데이터**(설정, 단축키, 보관함 목록, 최근 보관함·노트, 파일 복구 사본, 배경 그림, 튜토리얼 기록, 창 위치)를 지울지 묻습니다. **예**: `%APPDATA%\com.shkwon.mymdshare` 와 `%LOCALAPPDATA%\com.shkwon.mymdshare` 를 지웁니다. **아니오**: 데이터는 두고 다음 실행 때 환경 설정만 기본값으로. **취소**: 설치를 그만둡니다. **보관함 폴더의 노트는 어느 쪽이든 지우지 않습니다.** 무인 설치(`/S`)는 묻지 않고 데이터를 둡니다.
- 바로가기 페이지에서 바탕 화면과 시작 메뉴(사용 설명서 포함) 바로가기를 고릅니다.
- `.canvas` 파일을 자기 문서 아이콘(`src-tauri/icons/canvas.ico`)으로 등록합니다. macOS 는 .dmg, Linux deb/rpm 은 MIME 형식과 아이콘을 등록합니다.

## 테스트

```bash
cargo xtask test                         # 전체 (설치 파일 빌드 제외)
cargo xtask test --quick                 # JS 단위 + 패키징 + Rust 단위만 (창·브라우저 없이)
cargo xtask test --only js,rust          # 골라서 (--skip desktop 으로 빼기도 가능)
cargo xtask test --only web --filter 패널   # 이름에 글자가 들어간 시험만
cargo xtask test --installer             # 설치 파일 빌드·검사까지
```

분류: **JS 단위 · 패키징/아이콘/문서 · Rust 단위 · E2E 웹 · E2E 데스크톱 · 튜토리얼 · 설치 프로그램**.

- 출력은 모두 영어입니다. 실행 중에는 시험마다 결과와 시간이 색으로 나오고, 끝나면 분류별 결과 표와 요약표가 세로로 줄을 맞춰 나오며, 실패하면 이유를 한 줄로 보여 줍니다. 결과는 `test-results/results.json` 에도 저장됩니다.
- E2E 는 실제 앱(데스크톱: WebView2, 웹: 헤드리스 Edge/Chrome)을 DevTools 프로토콜로 조작합니다. 보관함 · 설정 · 데이터 · WebView2 프로필은 시험마다 만든 임시 폴더에 두므로 사용자의 파일과 설정은 건드리지 않습니다(`MYMDSHARE_VAULT_ROOT`, `MYMDSHARE_CONFIG_DIR`, `MYMDSHARE_DATA_DIR`).
- 화면 정렬은 눈이 아니라 측정으로 확인합니다: `test/e2e/panel-check.mjs`(왼쪽 · 오른쪽 · 아래쪽 패널의 머리 · 제목 높이, 안쪽 여백, 아이콘 열, 단추 크기와 가운데, 잘림), `align-check.mjs`(팝업의 이름·입력 줄과 단추), `clip-check.mjs`(잘린 내용).
- 문서 검사(`test/static/docs.test.js`)는 문서의 장 · 그림 · 링크, README 의 빌드 명령, 단축키 표, 튜토리얼 단계 수, 한국어 · 영어 장 일치를 확인합니다.

## 튜토리얼 문서와 동영상

```bash
cargo xtask tutorial docs    # 튜토리얼 단계마다 실제 앱 화면을 한국어·영어로 찍기 → doc/images/<ko|en>/tutorial/, doc/Tutorial.md · Tutorial.en.md, 이어서 HTML
cargo xtask tutorial check   # 튜토리얼 단계를 실제 앱에서 끝까지 돌려 보기만
cargo xtask tutorial video   # 튜토리얼 자동 재생을 녹화 → 프로젝트 루트의 MyMDShare-Tutorial.mp4 (ffmpeg 필요)
```

그림은 `doc/images/<언어>/tutorial/NN-<단계 id>.jpg`(NN = 튜토리얼 단계 순서)로 저장되고 사용 설명서도 이 그림을 씁니다. 튜토리얼 동영상은 프로젝트 루트에만 만들어지며 프로그램 · 메뉴 · 웹 빌드 · 설치 파일에는 들어가지 않습니다.

## 저장소에 넣지 않는 것

| 경로 | 이유 |
| --- | --- |
| `dist/` | `cargo xtask web` |
| `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/` | Rust · Tauri 빌드 |
| `release/`, 루트의 `MyMDShare-*.exe` · `.msi` · `.dmg` · `.deb` · `.rpm` · `.AppImage` | 설치 파일 |
| `test-results/`, `*.log` | `cargo xtask test` 결과 |

## 파일 형식

| 확장자 | 내용 |
| --- | --- |
| `.md` | 노트 (UTF-8 마크다운, 맨 위 `---` 사이에 YAML 속성) |
| `.canvas` | 캔버스 (JSON 캔버스: `nodes`, `edges`) |
| `.base` | 베이스 (YAML: `filter`, `views`) |
| 그림 · PDF · 소리 · 동영상 · 그 밖의 파일 | 첨부 파일 (그림은 노트에 보이고, 다른 파일은 링크) |
| `.mymdshare/` | 보관함별 설정 (북마크, 작업 공간, 펼친 폴더 …) |
| `.trash/` | 보관함 휴지통 (설정에 따라) |
| `.pdf` · `.html` · `.md` · `.zip` | 내보내기 (`.zip`: 여러 노트, 정적 웹 사이트) |

## 제작

SHKWON (<knix008@naver.com>)

---

## English

**MyMDShare** is a Markdown note program for Windows, macOS, Linux and the web. Notes are plain `.md` files in a folder on your computer (a **vault**), joined by `[[wiki links]]`; backlinks, the graph, canvases, tags, properties, search, daily notes, templates, slides, file recovery and workspaces find and organise them, and they go out as PDF, HTML or a static web site, or on paper. It is a plain JavaScript ES-module UI that needs no bundler with a Tauri 2/Rust backend; building, testing and the documents are all `cargo xtask`, in Rust — **no Node.js**.

- **Three panels** — left (files, search, bookmarks, tags, all properties), right (backlinks, outgoing links, outline, properties, footnotes, local graph, **inspector** — edit the heading, link, table cell, callout, code block or canvas card at the caret) and **bottom (tasks, unresolved links, log)**, all with one title height, content inset, icon column and button size, measured by the tests. **Tasks** gathers every `- [ ]` of the vault and ticks it in place.
- **Editor** — live preview, source mode and reading view, a **Markdown bar** on every note tab (each syntax as a button: headings, emphasis, links, tags, lists, tasks, callouts, tables, code, math, diagrams, footnotes), pictures dropped or inserted and **sized and moved with the mouse, tables sized by their column borders and corner**, other files as links that open in their own program (download on the web), `/` commands, `[[` completion, smart lists, folding, find and replace, spell check, autosave, **multiple cursors** (`Alt`+click, `Ctrl+D`, column selection), **Vim key bindings** (a setting); callouts, LaTeX math, mermaid diagrams, code colours, footnotes, tables, embeds and query blocks.
- **Links and graph** — wiki and Markdown links, aliases, links fixed on rename, backlinks with unlinked mentions, outgoing links, page preview, global and local graph with filters, groups and forces.
- **Bases** — `.base` files show notes as tables, cards and lists by their properties: a filter in the search syntax, columns, sort, grouping, several views, properties edited in the cells, **formula columns**, a **summary row** (sum, average, count …), ` ```base ` blocks in notes.
- **Web viewer** — web pages in a tab (address, back, forward, save as a note); optionally the web links of notes too.
- **Canvas** in the JSON Canvas format, exported as PNG or SVG; quick switcher, command palette, search operators, nested tags, bookmarks with groups, backlinks under the note, typed properties, outline; tabs (reopen closed, `Alt+1…9`), **stacked tabs**, **linked tabs**, **pop-out windows**, splits, workspaces; daily and unique notes, templates, merge and extract, recording, file recovery, slides.
- **Data and charts** — the right-click menu of the editor and the reading view sorts a table by any column, ascending or descending (whole rows, one `Ctrl+Z`), and a list or selected lines A to Z, by number, by length, reversed or without repeats. A table, selected rows, `name: value` lines or comma- and tab-separated values become a **chart window** (`Ctrl+Alt+C`): columns, bars, line, area, pie, scatter, stacked, values, sorting, series on and off, editable data, PNG and SVG, copy as a picture, print, insert into the note as a table. Open as many chart windows as you like.
- **Sharing** — PDF, HTML, Markdown and static web site export; an independent print window with a preview and full page setup: paper sizes and custom sizes, margins per side, header and footer, page numbers, page range, two-sided, pages per sheet, black and white.
- **Look** — light, dark and custom themes, Korean and English (flag button), moving and picture backgrounds, 3D screen changes, a start page of movable cards with twenty sample vaults, icons and emoji of your own for files and folders (500+ icons and 1,500+ emoji by category), a 55-step tutorial, editable hotkeys, core plugins, CSS snippets.

```bash
cargo xtask start                  # desktop app from the sources
cargo xtask serve --open           # web app in your browser (free port from 1450)
cargo xtask build win              # Windows installer → release/ and ./MyMDShare-Setup-<version>.exe
cargo xtask build mac              # macOS .dmg
cargo xtask build linux            # .deb · .rpm · .AppImage
cargo xtask build all              # everything this OS can build
cargo xtask build web              # web build → dist/
cargo xtask test                   # all tests (--quick, --only js,rust, --skip desktop, --filter text, --installer)
cargo xtask docs                   # doc/*.md → docs/*.html
cargo xtask icons                  # app, .canvas and installer pictures from assets/*.svg
cargo xtask samples                # sample vaults → samples/<ko|en>/
cargo xtask tutorial docs          # tutorial pictures (Korean and English) and documents
cargo xtask tutorial video         # the tutorial video → ./MyMDShare-Tutorial.mp4 (project root only)
cargo xtask clean                  # build and test output (--all also the Rust build folders and installers)
```

The end-to-end tests drive the real app (WebView2) and the web build (headless Edge/Chrome) over the DevTools protocol, with vaults, settings, data and the browser profile in temporary folders of their own: the user's files and settings are never touched. Test output is English, coloured, with an aligned summary table and a one-line reason for every failure.

User's guide: [doc/UsersGuide.en.md](doc/UsersGuide.en.md) · Tutorial: [doc/Tutorial.en.md](doc/Tutorial.en.md) · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

Author: SHKWON (<knix008@naver.com>)
