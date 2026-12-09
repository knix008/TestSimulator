# MyAppDesigner

Windows · macOS · Linux · 웹에서 쓰는 UI 디자인 프로그램입니다. 무한 캔버스에 앱과 웹 화면을 디자인하고, 자동 레이아웃 · 컴포넌트와 변형 · 스타일 · 변수로 디자인 시스템을 만들고, 화면을 이어 클릭해 보는 프로토타입을 실행하고, 개발자에게 치수와 코드(CSS · SwiftUI · Compose · Tailwind)를 넘깁니다. 다른 디자인 도구의 디자인 파일(`.fig`)도 엽니다. 빌드 도구 없이 브라우저에서 바로 도는 JavaScript(ES 모듈) UI와 Tauri 2(Rust) 백엔드로 만들었고, 빌드 · 시험 · 문서 생성은 모두 Rust(`cargo xtask`)로 합니다. **Node.js는 필요 없습니다.**

![아이콘](assets/icon-256.png)

- 버전: 1.0.0
- 사용법: [UsersGuide.md](UsersGuide.md) (English: [UsersGuide.en.md](UsersGuide.en.md))
- 구조: [ARCHITECTURE.md](ARCHITECTURE.md)
- 튜토리얼 문서: `cargo xtask tutorial docs`가 만드는 `docs/tutorial/README.md`. 튜토리얼 동영상은 `cargo xtask tutorial video`가 프로젝트 폴더에 `MyAppDesigner-Tutorial.mp4`로 만들며, 프로그램(설치 파일 · 메뉴)에는 들어가지 않습니다. 앱에서는 시작 화면의 **사용 설명서 · 튜토리얼 문서** 단추나 **도움말** 메뉴로 엽니다.

## 주요 기능

### 캔버스와 그리기

- 무한 캔버스, 한 파일에 여러 페이지, 레이어 나무(끌어서 순서 · 넣기, 잠금 · 숨기기, 검색)
- 도구 28가지: 이동 · 크기 조정 · 프레임(기기 크기 미리 설정) · 화면 · 핫스폿 · 섹션 · 슬라이스 · 사각형 · 선 · 화살표 · 타원 · 다각형 · 별 · 말풍선 · 펜 · 연필 · 붓 · 형광펜 · 텍스트 · 메모지 · 표 · 주석 · 스포이트 · 측정 · 지우개 · 손 · 댓글 · 그림 배치
- 왼쪽 **도구 · 삽입** 탭: 도구 타일, 컴포넌트, 최근 항목, 에셋 14분류 933개(분류마다 40개 이상: 도형 · 화살표 · UI · 모바일 · 웹 · 차트 · 기기 · 글자 · 그림 · 배경 · 색 묶음 · 로고 · 이모지 · 아이콘)와 직접 만드는 **내 팔레트**, 검색 · 끌어 놓기 · 모두 접기/펴기
- 아래 패널: 변수 · 스타일 · 컴포넌트 · 프로토타입 · 검사(접근성 · 끊긴 연결) · 찾기 · 코드 · 내보내기 · 기록
- 그룹 편집(브레드크럼, 그룹 내용 한꺼번에 바꾸기), 캔버스 · 레이어 · 패널마다 문맥 메뉴, 축척 막대 · 거의 무한 확대
- 벡터 경로 점 편집, 불리언 연산(합치기 · 빼기 · 교차 · 제외), 평면화, 선을 윤곽으로, 마스크, 뒤집기, 그룹, 선택을 프레임으로
- 눈금자 · 안내선 · 레이아웃 그리드(열 · 행 · 격자) · 픽셀 격자 · 윤곽선 보기, 개체 · 픽셀 맞춤, 거리 표시, 정렬 · 분배 · 가지런히 정리
- 찾기와 바꾸기(레이어 이름 · 텍스트 내용, 모든 페이지), 같은 종류 레이어 선택

### 꾸미기

- 채우기와 선 여러 개: 단색 · 선형 · 방사형 · 각도 · 마름모 그라디언트 · 그림(채우기 · 맞춤 · 자르기 · 바둑판, 노출 · 대비 · 채도 · 색온도 · 색조 · 밝은 곳 · 어두운 곳)
- 선 위치 · 점선 · 끝 모양 8가지 · 꺾임, 모서리 반지름(독립 모서리), 호 · 도넛, 다각형 · 별
- 효과: 드롭 섀도 · 안쪽 그림자 · 레이어 흐림 · 배경 흐림, 혼합 모드 16가지, 불투명도
- 텍스트: 설치된 모든 글꼴, 글자 단위 서식, 줄 높이 · 자간 · 문단 간격, 정렬, 대소문자, 목록, 자동 너비 · 자동 높이 · 고정 크기, 말줄임

### 레이아웃과 디자인 시스템

- 자동 레이아웃(가로 · 세로 · 줄 바꿈, 간격 · 자동 간격, 여백, 정렬, 내용에 맞춤 · 컨테이너 채우기, 최소 · 최대, 절대 위치)
- 제약 조건(왼쪽 · 오른쪽 · 양쪽 · 가운데 · 비율), 스크롤할 때 고정
- 컴포넌트 · 인스턴스(덮어쓰기 유지, 되돌리기, 분리, 바꾸기), 변형과 컴포넌트 세트, 컴포넌트 속성(텍스트 · 보이기 · 인스턴스 바꾸기)
- 색 · 텍스트 · 효과 · 그리드 스타일
- 변수: 컬렉션 · 모드 · 별칭, 색 · 숫자 · 문자열 · 참/거짓, 속성에 연결, 프레임별 모드, 디자인 토큰(JSON) 내보내기
- 라이브러리: 파일을 게시하고 다른 파일에서 컴포넌트 · 스타일 · 변수 사용

### 프로토타입과 넘기기

- 상호작용: 트리거 16가지(밀기 4방향 · 값이 바뀌면 포함), 동작 10가지(이동 · 오버레이 열기 · 바꾸기 · 닫기 · 뒤로 · 스크롤 · 링크 · 변형 바꾸기 · 변수 설정 · 조건), 전환 8가지(스마트 애니메이트 포함), 이징 11가지
- 오버레이 위치 · 배경 · 바깥 클릭으로 닫기, 넘치는 부분 스크롤, 흐름(시작 지점)
- 기기 틀 안에서 프로토타입 실행(iPhone · Android · iPad · 데스크톱 · 노트북 · 시계)
- 동작하는 컨트롤: 입력란 · 체크 상자 · 스위치 · 슬라이더 · 탭 · 라디오 · 드롭다운을 실행 중에 실제로 입력 · 조작(변수에 연결), 끌어서 스크롤 · 밀기
- 댓글(답글 · 해결), 버전 기록(저장 · 되돌리기 · 복제)
- 검사 탭: 치수 · 색 · 글꼴 · 명암비, CSS · SwiftUI · Compose · Tailwind 코드, HTML · SVG 복사

### 파일

- `.mapd` 디자인 · `.mapdt` 템플릿(JSON), 자동 저장, 최근 파일 · 폴더, 끌어다 놓기
- **`.fig` 디자인 파일 열기**(페이지 · 레이어 · 벡터 · 텍스트 · 컴포넌트 · 인스턴스 · 그림 · 효과 · 자동 레이아웃 · 프로토타입 · 스타일 · 변수)
- SVG 가져오기, 그림 배치(PNG · JPEG · WebP · GIF · BMP)
- 내보내기: PNG · JPEG · WebP · BMP · TIFF · SVG(1× · 2× · 3×), PDF(프레임마다 한 쪽), 내보내기 설정대로 여러 파일, CSS · HTML 코드, 디자인 토큰
- 미리 보기가 있는 인쇄(종이 · 방향 · 여백 · 맞춤 · 머리글 · 바닥글)

### 화면과 사용 편의

- 시작 페이지(옮기고 크기를 바꾸는 카드), 템플릿 10가지, 예제 디자인 48가지(네 묶음에 12개씩)(컴포넌트 · 스타일 · 변수 · 프로토타입 포함)
- 밝은 테마 20 · 어두운 테마 20 · 사용자 정의 테마, 한국어 · English(국기 단추), 움직이는 배경 24가지, 3D 화면 전환과 팝업 효과
- 42단계 튜토리얼(자동 재생, 장 목록), 문서 창(사용 설명서 · 튜토리얼 문서)
- 고정 크기 설정 창, 바로 가기 키 목록, 독립된 팝업 창, 여러 개 동시 실행, 창 위치 기억

## 빠른 시작

필요: **Rust 1.80+** (stable), 설치 파일을 만들 때는 **Tauri CLI**(`cargo install tauri-cli`), 각 OS의 Tauri 준비물(Windows: WebView2 · MSVC, Linux: webkit2gtk-4.1, macOS: Xcode CLT). Node.js · npm은 쓰지 않습니다.

```bash
cargo xtask start            # 데스크톱 앱 (소스에서 바로; 고치고 새로 고침하면 반영)
cargo xtask serve --open     # 웹 앱을 브라우저에서 (빈 포트, 1450부터)
cargo xtask serve --dist     # 빌드된 dist/를 띄우기
```

프로젝트 폴더의 스크립트를 두 번 눌러도 됩니다(Windows `.cmd`, macOS · Linux `.sh`).

| 스크립트 | 하는 일 |
|---|---|
| `run.cmd` · `run.sh` | 데스크톱 앱 실행 (`cargo xtask start`) |
| `run-web.cmd` · `run-web.sh` | 웹 앱을 브라우저에서 (`cargo xtask serve --open`) |
| `build-win.cmd` · `build-mac.sh` · `build-linux.sh` | 그 OS의 설치 파일 (`cargo xtask build win/mac/linux`) |
| `build-web.cmd` · `build-web.sh` | 웹 빌드 (`cargo xtask build web`) |
| `build-all.cmd` | 이 OS에서 만들 수 있는 전부 (`cargo xtask build all`) |
| `test.cmd` · `test.sh` | 전체 시험과 요약 (`cargo xtask test`, 옵션은 그대로 넘김) |
| `clean.cmd` · `clean.sh` | 빌드 · 시험 산출물과 Rust 빌드 폴더를 모두 지움 (Rust 없이도 동작) |

## 빌드

```bash
cargo xtask build win      # Windows NSIS 설치 파일  → release/MyAppDesigner-Setup-1.0.0.exe (+ 프로젝트 루트에 사본)
cargo xtask build mac      # macOS .app + .dmg       → release/
cargo xtask build linux    # .deb · .rpm · .AppImage → release/
cargo xtask build all      # 지금 OS에서 만들 수 있는 전부
cargo xtask build web      # 웹 빌드 → dist/ (아무 정적 웹 서버에 올리면 됨)
cargo xtask docs           # UsersGuide*.md · docs/tutorial/README*.md → docs/*.html
cargo xtask icons          # assets/*.svg → 앱 · 문서 아이콘과 설치 프로그램 그림
cargo xtask samples        # samples/ 예제와 템플릿 다시 만들기
cargo xtask clean          # 빌드 · 시험 산출물 지우기: dist/ · src-tauri/gen/ · test-results/ · 루트 *.log
cargo xtask clean --all    # 위 + src-tauri/target/ · release/ · 루트 설치 파일 사본
```

`clean`에 `--dry-run`을 붙이면 지우지 않고 지울 목록만 보여 줍니다.

Tauri는 교차 빌드를 하지 않으므로 각 OS 설치 파일은 그 OS에서 만듭니다. 설치 파일에는 사용 설명서(HTML, 한국어 · 영어), 튜토리얼 문서와 그림, 예제와 템플릿이 함께 들어갑니다.

### Windows 설치 프로그램

- 설치 시작 시 **한국어/영어**를 고릅니다. 고른 언어가 프로그램의 첫 언어가 됩니다.
- 설치는 **하나만** 있습니다. 이전 설치가 있으면 먼저 **"이전 프로그램을 완전히 삭제하고 다시 설치할까요?"** 라고 묻고(**예**: 실행 중인 창을 닫고 이전 프로그램과 바로 가기를 지운 뒤 설치, **아니오**: 그만둠), 이어서 **사용자 데이터(설정, 최근 파일 · 폴더, 열린 디자인 목록, 라이브러리, 배경 그림, 튜토리얼 기록, 창 위치)를 삭제할지** 묻습니다(**예**: `%APPDATA%\com.shkwon.myappdesigner` · `%LOCALAPPDATA%\com.shkwon.myappdesigner` 삭제, **아니오**: 데이터는 두고 설정만 기본값으로, **취소**: 그만둠). 조용한 설치(`/S`)는 묻지 않고 이전 설치를 지우며 데이터를 둡니다.
- **바로 가기** 페이지에서 바탕 화면과 시작 메뉴(사용 설명서 포함) 바로 가기를 고릅니다.
- `.mapd`(디자인)와 `.mapdt`(템플릿)를 각자의 문서 아이콘으로 등록합니다.
- 현재 사용자용 설치(관리자 권한 불필요). macOS는 .dmg, Linux deb/rpm은 MIME 형식과 문서 아이콘을 등록합니다.

## 테스트

```bash
cargo xtask test                         # 전체 (설치 파일 빌드 제외)
cargo xtask test --quick                 # JS 단위 + 패키징 + Rust 단위 테스트만 (창 · 브라우저 없이)
cargo xtask test --only js,rust          # 골라서 (--skip desktop 으로 빼기도 가능)
cargo xtask test --only web --filter fig # 이름에 글자가 들어간 시험만
cargo xtask test --installer             # 설치 파일 빌드 · 검사까지
```

분류: **JS 단위 · 패키징/아이콘/문서 · Rust 단위 · E2E 웹 · E2E 데스크톱 GUI · 튜토리얼 · 설치 프로그램**.

- 출력은 모두 영어입니다. 테스트마다 ✔/✖/○와 실행 시간이 색으로 표시되고, 끝나면 분류별 결과 표와 요약표가 줄을 맞춰 나오며, 실패하면 이유를 한 줄로 보여 줍니다. 결과는 `test-results/results.json`에도 저장됩니다.
- JS 단위 테스트(`test/unit`)는 레이어 모델 · 기하 · 자동 레이아웃 · 텍스트 · 칠 · 불리언 · 컴포넌트 · 스타일 · 변수 · 프로토타입 · 코드 · 파일 형식 · `.fig` 가져오기(시험용 `.fig`를 직접 만들어 읽음) · SVG · 예제 · 번역 · 아이콘 · 바로 가기 키를 확인합니다.
- 정적 검사(`test/static`)는 아이콘 · 파일 형식 등록 · 설치 프로그램 · 문서(링크 · 그림 · 단축키 표 · 튜토리얼 단계 수)와, 흉내 낸 제품의 이름이나 이전 프로그램의 낱말이 소스 · 문서에 없는지를 확인합니다.
- E2E는 실제 앱(데스크톱: WebView2, 웹: 헤드리스 Edge/Chrome)을 CDP로 조작하며, 사용자의 설정 · 창 위치 · 데이터는 건드리지 않습니다(전용 폴더 사용).

## 튜토리얼 문서와 동영상

```bash
cargo xtask tutorial docs    # 튜토리얼 단계마다 화면을 캡처 → docs/tutorial/README.md (+ README.en.md), docs/tutorial/images/, 이어서 HTML
cargo xtask tutorial video   # 튜토리얼 자동 재생을 녹화 → MyAppDesigner-Tutorial.mp4 (프로젝트 폴더, ffmpeg 필요)
cargo xtask tutorial check   # 튜토리얼 단계를 실제 앱에서 끝까지 돌려 보기만
```

그림은 `docs/tutorial/images/NN-<단계 id>.jpg`(NN = 튜토리얼 단계 순서)로 저장되고, 사용 설명서도 이 그림을 씁니다. 동영상은 ffmpeg(PATH, `FFMPEG=경로`, 또는 Chocolatey)로 만들며 프로젝트 폴더에만 놓입니다. 설치 파일 · 웹 빌드 · 메뉴에는 들어가지 않습니다.

## 저장소에 넣지 않는 것

| 경로 | 이유 |
|---|---|
| `dist/` | `cargo xtask web` |
| `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/` | Rust · Tauri 빌드 |
| `release/`, 루트의 `MyAppDesigner-*.exe` · `.msi` · `.dmg` · `.deb` · `.rpm` · `.AppImage` | 설치 파일 |
| `test-results/`, `*.log` | `cargo xtask test` 결과 |

`src-tauri/Cargo.lock`과 `xtask/Cargo.lock`은 커밋합니다.

## 파일 형식

| 확장자 | 내용 |
|---|---|
| `.mapd` | 디자인 (UTF-8 JSON: 페이지 · 레이어 · 그림(data URL) · 스타일 · 변수 · 댓글 · 버전 기록 · 쓰는 라이브러리) |
| `.mapdt` | 템플릿 (같은 형식 — 열면 이름 없는 새 디자인) |
| `.fig` | 다른 디자인 도구의 디자인 파일 — 열기 · 라이브러리로 추가 |
| `.svg` · `.png` · `.jpg` · `.webp` · `.gif` · `.bmp` | 가져오기 · 그림 배치 |
| `.png` · `.jpg` · `.webp` · `.bmp` · `.tiff` · `.svg` · `.pdf` · `.css` · `.html` · `.json` | 내보내기 (`.json`: 디자인 토큰) |

자세한 구조는 [ARCHITECTURE.md](ARCHITECTURE.md), 사용법은 [UsersGuide.md](UsersGuide.md)를 보세요.

## 제작

SHKWON (knix008@naver.com)

---

## English

**MyAppDesigner** is a UI design program for Windows, macOS, Linux and the web: design app and web screens on an infinite canvas, build design systems with auto layout, components and variants, styles and variables, run clickable prototypes, and hand developers the measurements and code (CSS, SwiftUI, Compose, Tailwind). It opens `.fig` design files from other design tools. The UI is plain JavaScript (ES modules, no bundler) with a Tauri 2/Rust backend; building, testing and the documents are all `cargo xtask`, in Rust — **no Node.js**.

- **Canvas and drawing** — infinite canvas, many pages per file, a layer tree (drag to reorder and nest, lock, hide, search); 28 tools (Move, Scale, Frame with device presets, Screen, Hotspot, Section, Slice, Rectangle, Line, Arrow, Ellipse, Polygon, Star, Speech bubble, Pen, Pencil, Brush, Highlighter, Text, Sticky note, Table, Annotation, Eyedropper, Measure, Eraser, Hand, Comment, Place image); a Tools & insert tab with 933 assets in 14 groups (at least 40 each) and your own palettes (My palettes); a bottom panel of lists (variables, styles, components, prototype, checks, find, code, export, log); group editing with a breadcrumb; context menus everywhere; a scale bar and near-endless zoom; vector point editing, boolean operations, flatten, outline stroke, masks; rulers, guides, layout grids, pixel grid, outline mode, snapping, distances, align, distribute and tidy up; find and replace.
- **Styling** — several fills and strokes (solid, linear, radial, angular and diamond gradients, images with adjustments), stroke position, dashes, 8 line ends, joins, independent corners, arcs, polygons and stars; drop and inner shadows, layer and background blur, 16 blend modes; every installed font with per-letter styling, line height, letter and paragraph spacing, case, lists and truncation.
- **Layout and design systems** — auto layout (direction, wrap, gaps, padding, alignment, hug and fill, min and max, absolute position), constraints, components and instances with overrides, variants and component properties, colour, text, effect and grid styles, variables with collections, modes and aliases, design token export, libraries.
- **Prototyping and handoff** — 16 triggers (swipes and value changes too), 10 actions, 8 transitions including smart animate, 11 easings, overlays, overflow scrolling, flows, a presentation view in device frames with working controls (fields, checkboxes, switches, sliders, tabs, radios, drop-downs bound to variables), drag scrolling and swipes; comments and version history; the Inspect tab with measurements, contrast and CSS, SwiftUI, Compose and Tailwind code.
- **Files** — `.mapd` designs and `.mapdt` templates (JSON), autosave, recent files and folders, `.fig` design files, SVG import, picture placing; export to PNG, JPEG, WebP, BMP, TIFF, SVG and PDF, per-layer export settings, CSS and HTML code, design tokens; printing with a preview.
- **UI** — a start page of movable cards, 10 templates, 48 sample designs (12 in each group), 20 light + 20 dark + custom themes, Korean and English, 24 moving backgrounds, 3D screen changes and popup effects, a 42-step tutorial, document windows, a fixed-size settings window, separate popup windows, several copies at once.

Needs Rust 1.80+ (stable), and for installers the Tauri CLI (`cargo install tauri-cli`) plus each OS's Tauri prerequisites. No Node.js or npm.

```bash
cargo xtask start                  # desktop app straight from the sources (reload to see an edit)
cargo xtask serve --open           # web app in your browser, on a free port (from 1450)
cargo xtask build win              # Windows installer → release/ and ./MyAppDesigner-Setup-1.0.0.exe
cargo xtask build mac              # macOS .dmg
cargo xtask build linux            # .deb · .rpm · .AppImage
cargo xtask build all              # everything this OS can build
cargo xtask build web              # web build → dist/
cargo xtask test                   # all tests (--quick, --only js,rust, --skip desktop, --filter text, --installer)
cargo xtask docs                   # the Markdown guides → docs/*.html
cargo xtask samples                # the samples and templates in samples/
cargo xtask icons                  # assets/*.svg → every icon and installer picture
cargo xtask tutorial docs          # tutorial pictures and documents
cargo xtask tutorial video         # the tutorial video → MyAppDesigner-Tutorial.mp4 in the project folder (ffmpeg)
cargo xtask clean                  # build and test output (--all also the Rust build folders and installers, --dry-run lists)
```

Double-click scripts in the project folder do the same: `run.cmd` / `run.sh`, `run-web.cmd` / `run-web.sh`, `build-win.cmd`, `build-mac.sh`, `build-linux.sh`, `build-web.cmd` / `build-web.sh`, `build-all.cmd`, `test.cmd` / `test.sh` and `clean.cmd` / `clean.sh` (which needs no Rust). Test output is English, coloured, with an aligned summary table and a one-line reason for every failure.

The Windows installer asks for Korean or English and keeps a single installation: it offers to remove an earlier one completely, then asks whether to delete the user data (settings, recent files and folders, the list of open designs, libraries, background pictures, tutorial history, window position). A **Shortcuts** page chooses the desktop and Start menu shortcuts. `.mapd` and `.mapdt` are registered with their own icons.

User's guide: [UsersGuide.en.md](UsersGuide.en.md) · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

Author: SHKWON (knix008@naver.com)
