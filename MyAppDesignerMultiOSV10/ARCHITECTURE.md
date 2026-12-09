# MyAppDesigner 구조

MyAppDesigner가 어떻게 짜여 있는지 정리한 문서입니다. 사용법은 [UsersGuide.md](UsersGuide.md), 빌드와 시험은 [README.md](README.md)를 보세요.

## 한눈에

- **UI**: 번들러 없이 브라우저가 바로 읽는 JavaScript ES 모듈(`index.html` → `src/main.js`). 데스크톱 앱과 웹 빌드가 같은 파일을 씁니다.
- **데스크톱**: Tauri 2(`src-tauri/`, Rust). 파일 입출력 · 진행률, 시스템 글꼴, 클립보드, 팝업 · 문서 창, 인쇄, 창 위치, 여러 실행, 설치 프로그램 훅.
- **도구**: Rust 프로젝트 도구 `xtask/`(`cargo xtask …`). 개발 서버, 웹 빌드, 설치 파일, 문서 HTML, 아이콘, 예제, 튜토리얼 캡처 · 동영상, 시험. **Node.js는 어디에도 쓰지 않습니다.**
- **문서 모델**: 평범한 JSON. 페이지마다 레이어 나무가 있고, 파일 전체에 그림 · 스타일 · 변수 · 댓글 · 버전 · 라이브러리가 있습니다. 저장된 문서를 그대로 그리지 않고, `resolve.js`가 스타일 · 변수 · 컴포넌트를 풀어 "그릴 레이어"를 만든 뒤 `render.js`가 SVG로 그립니다.

![전체 구조: 데스크톱 앱과 웹이 같은 UI를 읽고, UI는 플랫폼 경계를 거쳐 Tauri 명령이나 브라우저 API를 씁니다. 빌드와 시험은 cargo xtask](docs/images/architecture-overview.svg)

![문서가 그려지는 과정: 저장된 문서 → resolve.js 펼치기 → 그릴 레이어 → render.js SVG → 캔버스 · 실행기 · 내보내기 · 인쇄, 편집은 change()로 문서를 바꿈](docs/images/architecture-pipeline.svg)

```
저장된 문서 (design/model.js, .mapd)
   │  resolve.js: 스타일 값, 연결된 변수(모드), 컴포넌트 속성, 인스턴스 펼치기(덮어쓰기),
   │              자동 레이아웃 · 제약 조건(layout.js), 텍스트 배치(text.js)
   ▼
그릴 레이어 (_ref · _box · _parent가 붙은 복사본)
   │  render.js: 칠 · 선 · 효과 · 마스크 · 불리언 → SVG
   ▼
캔버스 (editor/canvas.js) · 프로토타입 실행기 (editor/player.js) · 내보내기 · 인쇄
```

## 디렉터리

| 경로 | 내용 |
|---|---|
| `index.html`, `src/main.js` | 페이지 하나가 모든 창을 맡음: 메인 창, `?popup=<kind>` 팝업, `?viewer=<kind>` 문서 창 |
| `src/app.js` | 메인 창: 메뉴 막대(제목 표시줄), 도구 모음, 디자인 탭, 왼쪽 · 오른쪽 · 아래 패널, 캔버스, 상태 표시줄, 시작 페이지, 배경, 팝업, 튜토리얼, 세션 |
| `src/core.js` | 공유 상태(`state`), 팝업 호스트, 알림 · 오류, 열린 디자인, 선택, 한 단계 변경(`change`) |
| `src/commands.js` | 모든 명령(아이콘 · 이름 · 바로 가기 키 · 실행 조건 · 동작), 메뉴(`MENUS` · `SUBMENUS`), 도구 모음, 바로 가기 표(`SHORTCUTS` · `PLAIN_SHORTCUTS`) |
| `src/files.js` | 새 디자인 · 열기(.mapd · .mapdt · .fig · SVG · 그림) · 저장 · 가져오기 · 내보내기 · 인쇄 항목 · 라이브러리 · 자동 저장 |
| `src/popup.js` | 팝업 창의 내용: 설정, 정보, 확인, 오류, 진행, 최근 파일, 인쇄 미리 보기, 메뉴, 테마, 색, 환영, 그림 내보내기, 찾기, 이름 입력, 라이브러리, 새 파일 |
| `src/viewer.js` | 문서 창(사용 설명서 · 튜토리얼 문서) |
| `src/design/` | 디자인 엔진(아래). DOM 없이 도는 순수 모듈이 대부분이라 단위 시험이 그대로 부름 |
| `src/editor/` | 편집기: `document.js`(열린 파일 · 실행 취소), `canvas.js`(캔버스 · 포인터 동작 · 도구), `ops.js`(편집 연산), `actions.js`(패널 컨트롤), `panels.js`(오른쪽 패널 HTML), `insertpanel.js`(왼쪽 도구 · 삽입 탭), `bottompanel.js`(아래 패널 목록), `player.js`(프로토타입 실행기) |
| `src/domain/` | 설정, 최근 파일, 템플릿, 예제(네 묶음에 12개씩 48개; `furnish`가 스타일 · 변수 · 컴포넌트를 붙임), 삽입 에셋(`assets.js` · `assets-svg.js` · `assets-more.js`: 14분류 933개, 분류마다 40개 이상; 사용자 팔레트는 `palettes.js` · 설정 `customPalettes`), 라이브러리 저장소, 실행 취소 기록, 경로, 도움말 문서, 문서를 코드로 만드는 도구(`build.js`) |
| `src/ui/` | 시작 페이지(카드 보드), 움직이는 배경, 3D 화면 전환, 튜토리얼, 툴팁, 아이콘 드롭다운 |
| `src/platform/` | 플랫폼 경계(`native.js`), 팝업 창(`popups.js`), Tauri API(`tauriapi.js`), IndexedDB(`idb.js`) |
| `src/export/`, `src/print/` | 그림 형식 인코더 · ZIP · PDF, 인쇄 쪽 배치 |
| `src/i18n/` | 한국어 · 영어 문자열(정렬된 키, 단위 시험이 사용 여부와 짝을 확인) |
| `src/icons.js`, `icons-design.js`, `icon-tones.js` | 24×24 선 아이콘과 아이콘마다의 색 |
| `src/vendor/zstd.js` | `.fig` 덩어리의 zstd 압축 풀기 |
| `src-tauri/` | Tauri 앱(`src/lib.rs` 명령, `files.rs`, `fonts.rs`, `printing.rs`, `window_state.rs`, `instance.rs`, `i18n.rs`), 아이콘, 설치 프로그램 훅, Linux MIME, macOS `Info.plist` |
| `xtask/` | 프로젝트 도구(Rust)와 작업 페이지(`xtask/page/`: 시험 · 예제 · 튜토리얼을 헤드리스 브라우저에서 돌림) |
| `samples/` | 예제 `.mapd`와 템플릿 `.mapdt`(한국어 · 영어, `cargo xtask samples`가 만듦) |
| `docs/` | 문서 HTML(`cargo xtask docs`), 튜토리얼 그림 · 문서, 그림 |
| `assets/` | 아이콘 원본 SVG(`cargo xtask icons`) |
| `test/` | 단위(`unit`) · 정적(`static`) · E2E(`e2e`) · 설치 프로그램(`installer`) 시험 |

## 디자인 엔진 (`src/design/`)

### 문서 (`model.js`, `format.js`)

문서는 `{ format, version, name, pages: [{ id, name, background, children: [레이어…], flows, guides }], images, styles, variables, comments, versions, libraries }`입니다. 레이어 종류는 `FRAME · GROUP · SECTION · SLICE · RECTANGLE · ELLIPSE · LINE · ARROW · POLYGON · STAR · VECTOR · TEXT · BOOLEAN · COMPONENT · COMPONENT_SET · INSTANCE`이고, 레이어는 위치 · 크기 · 회전 · 뒤집기, 칠(`fills`) · 선(`strokes`) · 효과(`effects`), 모서리, 자동 레이아웃(`layoutMode` · `padding` · `itemSpacing` …), 크기 조절(`layoutSizingH/V`), 제약 조건(`constraints`), 상호작용(`interactions`), 내보내기 설정, 스타일 연결(`styleIds`), 변수 연결(`bound`: `{ 'fills.0': 변수 id, width: … }`)을 가집니다. 그림은 `images`에 한 번만(data URL) 두고 칠이 해시로 가리킵니다.

`format.js`는 `.mapd`/`.mapdt` 읽기 · 쓰기입니다. 읽을 때 빠진 필드를 채우고 잘못된 값을 고치며(손으로 만든 파일, 예전 판), 쓸 때 아무도 쓰지 않는 그림을 뺍니다. 템플릿은 같은 형식에 `template: true`입니다.

### 펼치기 (`resolve.js`)

저장된 문서에서 그릴 레이어를 만듭니다. 스타일 값을 넣고(`styles.js`), 페이지 · 프레임의 모드로 변수 값을 넣고(`variables.js`), 컴포넌트 속성 값을 넣고, 인스턴스를 메인 컴포넌트에서 펼쳐 덮어쓰기(`overrides`: 메인 컴포넌트의 레이어 id → 바뀐 필드, 루트는 `''`)를 얹습니다. 중첩 인스턴스도 같은 방식이며, 인스턴스 안 레이어의 참조는 `인스턴스 id;레이어 id` 꼴(`splitRef`)이라 선택 · 편집이 그 인스턴스의 덮어쓰기로 갑니다. 글자가 바뀐 자동 크기 텍스트는 다시 잽니다. 마지막으로 자동 레이아웃과 제약 조건(`layout.js`)을 적용합니다.

### 그리기와 기하 (`render.js`, `geometry.js`, `paint.js`, `text.js`, `boolean.js`)

- `render.js`: 그릴 레이어를 SVG로 — 칠(단색, 그라디언트 넷, 그림과 보정), 선(안 · 가운데 · 밖은 자르기 경로와 두 배 두께로), 점선 · 끝 모양 · 화살촉, 효과(필터), 마스크, 불리언, 텍스트(줄마다 `<text>`), 잘라 내기.
- `geometry.js`: 2D 행렬, 벡터 레이어의 편집 가능한 경로 모델(점 · 핸들 · 닫힘), 모든 도형을 경로로, SVG 경로 데이터 양방향, 경계, 곡선을 다각형으로.
- `text.js`: 줄 나누기(단어 단위, 한중일은 아무 곳), 줄 높이 · 자간 · 문단 간격 · 목록 · 대소문자 · 정렬 · 말줄임, 글자 단위 서식(`spans`). 글자 폭은 캔버스 `measureText`로 잽니다.
- `boolean.js`: 윤곽을 짧은 직선으로 자르고, 모든 변을 만나는 곳에서 나누어 결과 안쪽 경계인 변만 남겨 다시 잇습니다(합치기 · 빼기 · 교차 · 제외). 선을 윤곽으로 · 평면화도 여기.

### 레이아웃 (`layout.js`)

자동 레이아웃은 주축 · 교차축으로 자식을 놓습니다: 고정 · 내용에 맞춤 · 채우기 크기, 최소 · 최대, 간격(자동 = 양 끝 맞춤), 줄 바꿈과 줄 간격, 여백, 정렬, 절대 위치 자식, 선 포함. 안쪽부터 바깥쪽으로 크기를 정하고(내용에 맞춤은 자식 크기 합), 바깥쪽부터 안쪽으로 채우기를 나눕니다. 제약 조건은 부모의 크기가 바뀐 만큼 자식을 옮기거나 늘립니다. 레이아웃 그리드의 열 · 행 위치도 계산합니다.

### 디자인 시스템 (`components.js`, `styles.js`, `variables.js`)

- 컴포넌트: 레이어 → 컴포넌트, 인스턴스 만들기 · 분리 · 바꾸기(덮어쓰기는 레이어 이름으로 따라감), 변형 결합(이름의 `속성=값`), 변형 축, 컴포넌트 속성(참/거짓 · 텍스트 · 인스턴스 바꾸기), 라이브러리 게시(`publishLibrary`: 컴포넌트 · 스타일 · 변수 묶음).
- 스타일: 칠 · 텍스트 · 효과 · 그리드. 레이어는 스타일 id만 가지고, 스타일을 고치면 다시 펼칠 때 모두 바뀝니다. 분리하면 값을 레이어에 복사합니다.
- 변수: 컬렉션 · 모드 · 별칭(순환은 막음), 값 형식 검사, 모드 고르기(가장 가까운 프레임 → 페이지 → 기본), 디자인 토큰 JSON.

### 프로토타입 (`prototype.js`, `controls.js`)

![프로토타입 실행기: 사람의 입력 → 컨트롤 또는 상호작용 → prototype.js 상태 기계 → 다시 펼쳐 그리기와 전환](docs/images/architecture-prototype.svg)

상호작용 = 트리거 + 동작 목록 + 전환. 트리거 16가지(클릭 · 끌기 · 밀기 4방향 · 키 · 시간이 지나면 · 값이 바뀌면 …), 동작 10가지(`ACTIONS`), 전환 8가지(`TRANSITIONS`), 이징 11가지, 오버레이 위치 8가지. 실행기의 상태 기계(`createPlayer`)가 지금 화면, 뒤로 기록, 열린 오버레이, 변수 값, 바뀐 변형, 스크롤 위치를 들고, 동작마다 다음 상태를 돌려줍니다. 변수 설정과 조건 동작은 작은 식(`evaluateExpression`: 숫자 · 문자열 · 참/거짓, `{Count}`처럼 중괄호로 쓴 변수, 사칙연산과 `%`, 비교, `&&` · `||` · `!`, 괄호)을 계산합니다. 조건 동작은 맞을 때와 아닐 때 갈 화면을 고를 수 있습니다. 그리기는 `editor/player.js`가 합니다(기기 틀, 스마트 애니메이트는 이름이 같은 레이어를 두 화면 사이에서 옮김).

`controls.js`는 레이어를 실제로 동작하는 컨트롤로 만듭니다(레이어의 `control: { kind, variableId, … }`, 오른쪽 패널 › 프로토타입 › 동작 방식). 종류는 입력란 · 켜고 끄기(체크 상자 · 스위치) · 슬라이더 · 탭(라디오 묶음 · 세그먼트 포함) · 드롭다운입니다. 값은 실행기 상태의 `controls`에 두고, 변수를 고르면 그 변수에도 써서 그 변수를 보여 주는 글자와 조건이 따라갑니다. 그릴 때 `applyControls`가 값대로 레이어를 고칩니다(글자, `knob` 위치, `fill` 폭, `on`/`check` 보이기, 선택된 탭의 모양을 다른 탭에 빌려주기, 탭 패널 하나만 보이기). 켜짐 · 선택 변형이 있는 인스턴스는 변형을 바꿉니다. 실행기는 입력란 위에 실제 `<input>`을, 드롭다운 아래에 목록을 띄우고, 슬라이더는 끄는 동안 값을 따라갑니다. 끌기는 스크롤 프레임을 손가락처럼 움직이고, 빠른 끌기는 밀기 트리거입니다.

### 검사 (`checks.js`)

아래 패널의 검사 탭: 작은 글자, 낮은 명암비, 빈 글자, 숨긴 레이어, 기본 이름, 빈 프레임, 빠진 그림, 화면 밖 레이어, 끊긴 연결, 갈 수 없는 화면을 오류 · 경고 · 참고로 찾습니다.

### 넘기기 (`inspect.js`)

레이어의 속성 목록, CSS · SwiftUI · Jetpack Compose · Tailwind 코드, 두 레이어 사이 거리, 글자 명암비, 내보낼 자산.

### 가져오기 (`kiwi.js`, `import-fig.js`, `svgimport.js`)

- `kiwi.js`: `.fig` 파일은 ZIP(`canvas.fig`, `meta.json`, `images/…`)이거나 맨 캔버스입니다. 캔버스는 8바이트 머리 · 버전 · 길이가 붙은 덩어리들이고, 덩어리는 deflate(raw) 또는 zstd로 압축되어 있습니다. 덩어리 0은 kiwi 이진 스키마, 덩어리 1은 그 스키마로 쓴 메시지(노드 변경 목록)입니다. 스키마를 읽어 디코더를 만들고 메시지를 풉니다(ZIP · deflate는 브라우저 `DecompressionStream`, zstd는 `vendor/zstd.js`).
- `import-fig.js`: 노드 목록(부모 GUID와 위치 문자열로 정렬)을 문서로 바꿉니다. 페이지, 프레임, 그룹, 섹션, 도형, 벡터(벡터 네트워크 또는 채우기 기하), 서식 있는 텍스트, 컴포넌트 · 세트 · 인스턴스(덮어쓰기 · 속성 값), 그림, 그라디언트, 효과, 레이아웃 그리드, 자동 레이아웃, 제약 조건, 내보내기 설정, 프로토타입 연결 · 흐름, 스타일, 변수(컬렉션 · 모드 · 별칭)를 옮깁니다. 대응이 없는 것은 뺍니다.
- `svgimport.js`: SVG를 편집 가능한 레이어로. 변환이 없는 사각형 · 타원 · 선은 도형으로, 나머지는 벡터 경로로, 그룹은 그룹, 텍스트는 텍스트, 그라디언트는 그라디언트 칠로.

## 편집기 (`src/editor/`)

![편집 창: 메뉴 막대 · 도구 모음, 왼쪽 도구 · 삽입과 레이어, 캔버스, 오른쪽 속성 패널, 아래 목록 패널, 상태 표시줄과 그것을 처리하는 모듈](docs/images/architecture-editor.svg)

- **문서와 실행 취소** (`document.js`, `domain/history.js`): 열린 파일 하나 = 문서 + 실행 취소 기록(스냅샷, 300단계) + 저장 위치 + 페이지별 확대 · 스크롤. 모든 변경은 `apply()`(core의 `change(label, fn)`)를 거쳐 한 단계로 기록되고, 열 때 자동 레이아웃을 한 번 맞춥니다(`settle`).
- **캔버스** (`canvas.js`): 현재 페이지를 그리고 포인터 동작을 모두 처리합니다 — 선택(클릭 · Shift · 깊이 선택 · 상자), 스마트 안내선으로 옮기기, 크기 · 회전, 도형 · 프레임 · 섹션 · 슬라이스 · 텍스트 그리기, 펜 · 연필, 점 편집, 모서리 반지름 손잡이, 프로토타입 연결 끌기, 댓글, 눈금자 · 안내선 · 격자, 확대 · 이동. 그림은 SVG 한 장(내용)과 겹친 SVG(선택 · 손잡이 · 치수)로 나뉘어, 손잡이만 바뀔 때 내용을 다시 그리지 않습니다.
- **연산과 패널** (`ops.js`, `actions.js`, `panels.js`): 연산은 한 단계 변경이고, 패널 컨트롤은 `data-set="필드 경로"`(값) · `data-act="동작"`(단추)로 `actions.js`에 갑니다. 값은 선택한 레이어에(인스턴스 안이면 덮어쓰기로), 페이지 · 스타일 · 변수 · 컴포넌트에 들어갑니다. 숫자 칸은 계산식(`evalNumber`)을 받습니다.
- **왼쪽 패널** (`insertpanel.js`): [도구 · 삽입] 탭은 도구 타일(선택 · 화면 · 도형 · 그리기 · 글자 · 편집), 컴포넌트, 최근 항목, 에셋 14분류(검색 · 접기 · 끌어 놓기)를, [레이어] 탭은 페이지와 레이어 나무를 보여 줍니다. 타일은 종류마다 한 크기와 한 줄 개수(`TOOL_COLUMNS` · `ASSET_COLUMNS`: 아이콘 6, 그림 4, 이름 붙은 기기 3)이고 모든 묶음이 줄을 꽉 채웁니다(`insertpanel.test.js`가 확인). 개수가 바뀌는 컴포넌트 · 최근 항목 · 검색 결과만 `fitGrids`가 마지막 줄을 넓혀 채웁니다.
- **아래 패널** (`bottompanel.js`): 변수 · 스타일 · 컴포넌트 · 프로토타입 · 검사 · 찾기 · 코드 · 내보내기 · 기록 목록. 바꾸는 일은 오른쪽 패널이 맡고, 행을 누르면 그 레이어나 오른쪽 탭으로 갑니다.
- **그룹 편집** (`canvas.js`): 그룹 · 프레임을 두 번 누르면 그 안을 편집하며 캔버스 위에 브레드크럼이 보입니다(Esc로 나옴). 오른쪽 패널의 그룹 내용 칸은 자식 모두의 칠 · 선 · 글자를 한꺼번에 바꿉니다.
- **문맥 메뉴** (`app.js`): 캔버스 · 레이어(하나/여럿) · 도구 타일 · 에셋 · 왼쪽 · 오른쪽 · 아래 패널마다 다른 항목을 같은 `menu` 팝업으로 보여 줍니다.
- **프로토타입 실행기** (`player.js`): 페이지의 프레임을 기기 틀 안의 화면으로 보여 주고 상호작용과 컨트롤을 실행합니다.

## 팝업

- **데스크톱**: 팝업은 `open_popup`으로 만드는 OS 창(label `popup-<kind>`, `POPUP_KINDS`에 있는 것만)이며 메인 창에 소유됩니다. 메인 창이 없어지면(`Destroyed` → `exit(0)`) 함께 닫힙니다. 각 팝업은 `POPUPS` 표의 고정 크기이고 내용이 스크롤 없이 들어갑니다(긴 내용은 탭이나 쪽으로 나눔). 그린 뒤 `popup_ready`/`place_popup`으로 보여 빈 창이 깜빡이지 않습니다.
- **웹과 튜토리얼 중**: 같은 페이지를 `index.html?popup=<kind>` 프레임으로 메인 창 안에 띄웁니다(`PopupHost.useFrames`). 튜토리얼은 화면 녹화에 팝업이 찍히도록 데스크톱에서도 프레임을 씁니다(`popups.inline`).
- 매개변수는 모든 창이 공유하는 `localStorage`의 `myappdesigner.popup.<kind>`로 넘기고, 팝업은 `result` · `action`(열린 채로 메인 창에 요청: 찾기, 라이브러리, 그림 내보내기 미리 보기 …) · `ready` · `place` · `close` · `hide` · `drag` 메시지로 답합니다.
- **메뉴**는 `menu` 팝업 하나를 재사용합니다(미리 만들어 두고 숨겼다가 다시 씀). 하위 메뉴는 같은 팝업 안의 패널입니다. 테마 목록(`theme`)과 색 고르기(`color`)는 포커스를 잃으면 닫히는 드롭다운 팝업입니다.
- 설정 팝업이 설정을 바꾸면 `localStorage`의 `storage` 이벤트로 메인 창이 다시 적용합니다.

## 문서 창

사용 설명서 · 튜토리얼 문서는 각자의 창에서 열립니다(`src/viewer.js`, 순수 함수는 `src/domain/helpdocs.js`).

- **데스크톱**: `open_doc_window`(lib.rs, `DOC_KINDS`)가 `doc-guide` · `doc-tutorial` 보통 창(시스템 제목 표시줄, 크기 조절)을 만들고, 이미 있으면 앞으로 가져옵니다. 위치 · 크기는 `window-state.doc-<kind>.json`에 기억합니다.
- **문서**: `docs/<문서>(.en).html`을 프레임에 띄우고 앱 테마 색을 넣습니다. 장 목록, 한국어/English, 찾기(`Ctrl+F`), 인쇄, 브라우저로 열기.
- **웹**: `index.html?viewer=<kind>&lang=<ko|en>`을 이름 붙은 새 탭으로 엽니다.

## 플랫폼 경계

`src/platform/native.js`만 플랫폼을 압니다.

| 기능 | 데스크톱 (Rust 명령) | 웹 |
|---|---|---|
| 파일 열기/저장 | `read_text_file`, `write_text_file`, `read_base64_file`, `write_base64_file` (1 MiB 청크 진행률 `io-progress`, 임시 파일에 쓰고 rename), `paths_exist` | File System Access(핸들은 IndexedDB), 없으면 `<input>` · 내려받기 |
| 대화 상자 | `tauri-plugin-dialog` | 브라우저 파일 선택 |
| 배경 이미지 | `import_background`로 데이터 폴더에 복사, asset 프로토콜(`allow_background`, `remove_background`) | IndexedDB |
| 글꼴 목록 | `list_fonts` | `queryLocalFonts`(허락될 때), 아니면 후보 글꼴 검사 |
| 클립보드 | `clipboard_write`, `clipboard_read` | `navigator.clipboard` |
| 문서 · 링크 열기 | `open_document`, `open_external`, `open_doc_window` | 새 탭 |
| 시작 파일 | `startup_files`(명령줄의 `.mapd` · `.mapdt` · `.fig` · `.svg`) | 없음 |
| 인쇄 | `print_window`(OS 인쇄 창), `list_printers` · `print_direct`(Windows: 고른 프린터로 바로) | `window.print` |
| 언어 · 정보 | `set_language`(백엔드 메시지 `tr!`), `app_info` | 빌드 상수 |

Rust 메시지는 모두 `tr!("한국어", "English")`로 두 언어를 가집니다. WebView2는 같은 프로필의 모든 웹뷰가 같은 인자를 써야 하므로 `BROWSER_ARGS` 상수 하나를 쓰고, 창을 만드는 명령은 async입니다(동기 명령은 Windows에서 교착).

### 창

메인 창은 첫 화면을 그린 뒤 보입니다. 제목은 `MyAppDesigner v<버전>`이고, 도구 모음이 다 보이는 폭보다 좁아지지 않게 `window_min_size`로 최소 크기를 갱신합니다. 위치 · 크기 · 최대화는 `window_state.rs`가 설정 폴더의 `window-state.json`에 저장합니다(프로세스마다 다른 임시 파일에 쓰고 rename, 보이지 않는 위치는 버림).

### 심각한 오류

Rust 패닉 훅이 메시지 · 위치 · 백트레이스를 데이터 폴더의 `crash.log`에 덧붙이고 `fatal-error` 이벤트로 메인 창에 보내면 오류 팝업이 보여 줍니다. JS 오류는 `showError`가 같은 팝업으로 보냅니다.

## 여러 실행

여러 복사본이 함께 실행됩니다. `instance.rs`는 다른 복사본이 돌고 있는지만 알려 줍니다(사용자별 폴더의 `<pid>.lock` OS 파일 잠금).

- 첫 복사본만 지난 세션을 되살리고 저장합니다(`restoreSession` · `persistSession`). 페이지는 `instance_info`(`{ first, others }`)로 묻습니다.
- 나중 복사본의 창은 복사본 수 × 32 px만큼 비켜 열리고 최대화하지 않습니다.
- 모든 복사본이 같은 WebView2 프로필을 써서 localStorage(설정, 최근 파일, 라이브러리)가 공유되고 `storage` 이벤트로 반영됩니다. 최근 파일 · 폴더는 더하기 전에 저장소에서 다시 읽습니다(`files.js` `rememberRecent`).

## 설치 프로그램 훅

`src-tauri/windows/hooks.nsh`(UTF-8 BOM 유지 — 아니면 NSIS가 한국어를 ANSI로 읽음):

| 훅 | 하는 일 |
|---|---|
| `MumGuiInit` (`MUI_CUSTOMFUNCTION_GUIINIT`) | 첫 페이지 전. 이전 설치가 있으면 "이전 프로그램을 완전히 삭제하고 다시 설치할까요?"(예/아니오), 이전 설치나 사용자 데이터가 있으면 "사용자 데이터를 삭제할까요?"(예/아니오/취소), 실행 중인 복사본을 Restart Manager로 세어 닫은 뒤 `MumRemoveOld` |
| **바로 가기** 페이지 | `MUI_PAGE_STARTMENU`를 감싸 바탕 화면 · 시작 메뉴 체크 상자 페이지를 넣음. `MUI_PAGE_FINISH`도 감싸 두 번째 바탕 화면 체크 상자를 뺌 |
| `MumRemoveOld` · `MumRemoveOldShortcuts` | 이전 설치를 제자리에서 조용히 제거(`/UPDATE`, 데이터 유지)하고 폴더 · 바로 가기 삭제 |
| `NSIS_HOOK_PREINSTALL` | 조용한 설치에서 묻지 않고 이전 설치 제거 |
| `NSIS_HOOK_POSTINSTALL` | 예를 골랐으면 데이터 폴더 삭제, 아니면 `install-reset` 표시를 써서 다음 실행에 설정만 기본값으로. 설치 언어를 `install-language`로 넘김. `MyAppDesigner.Design` · `MyAppDesigner.Template`의 `DefaultIcon`, 바로 가기, 시작 메뉴의 사용 설명서 바로 가기 |
| `NSIS_HOOK_PREUNINSTALL` · `POSTUNINSTALL` | 시작 메뉴 폴더를 기억했다가 바로 가기와 빈 폴더 삭제 |

훅 안의 `Function`은 자기 `!define /IfNDef MUM_*`과 `Var`만 씁니다(템플릿 변수보다 먼저 포함되므로). `test/installer/hooks-test.nsi`가 가짜 설치본으로 같은 함수를 조용히 돌립니다(`cargo xtask test --installer`).

`tauri.conf.json`: 현재 사용자 설치, 언어 선택(Korean/English), `.mapd`/`.mapdt` 파일 연결, 리소스(문서 아이콘, `docs/`, `samples/`). Linux deb/rpm은 `linux/myappdesigner.xml` MIME과 문서 아이콘, macOS는 `Info.plist`가 문서 타입과 아이콘을 등록합니다.

## 화면 전환과 팝업 효과

`src/ui/transition.js`: 3D 효과(`TRANSITION_MOVES`) + 무작위 · 없음, 속도 곡선, 원근, 속도 단계. 시작 화면 ↔ 디자인 화면은 두 화면을 3D 무대에 올려 CSS 변환으로 바꿉니다. 데스크톱 팝업은 투명 OS 창이라 효과를 창 자체(페이지 전체)에 주고, 닫을 때 거꾸로 돌린 뒤 숨깁니다. 웹과 튜토리얼에서는 호스트 페이지가 프레임에 겁니다.

## 빌드와 도구

![빌드와 시험: cargo xtask 하나가 개발 실행 · 웹 빌드 · 설치 파일 · 문서 · 아이콘 · 예제 · 튜토리얼 · 시험을 맡고, 시험은 헤드리스 브라우저와 host.rs로 돎](docs/images/architecture-build.svg)

빌드와 시험에 필요한 것은 **Rust**뿐입니다(설치 파일을 만들 때는 Tauri CLI와 각 OS의 Tauri 준비물). Node.js · npm은 필요 없습니다.

| 명령 | 하는 일 |
|---|---|
| `cargo xtask start` | 빈 포트에 소스를 그대로 내보내는 서버를 띄우고 `cargo tauri dev`(새로 고침하면 고친 코드 반영) |
| `cargo xtask serve [--dist] [--open]` | 소스 또는 `dist/`를 브라우저로 |
| `cargo xtask web` | `dist/`: `index.html`, `src/`, 아이콘, `docs/`의 HTML과 그림, `buildinfo.js` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | `cargo tauri build` 후 설치 파일을 `release/`와 루트에 복사 |
| `cargo xtask docs` | `docs.rs`: 의존성 없는 Markdown → HTML 변환기(목차, 밝은/어두운 색) |
| `cargo xtask icons` | `pictures.rs`: `assets/*.svg`를 resvg로 그려 앱 · 문서 아이콘과 설치 프로그램 그림 |
| `cargo xtask samples` | 작업 페이지가 `SAMPLE_PROJECTS` · `TEMPLATES`로 `samples/`를 다시 만듦(낡은 파일은 지움) |
| `cargo xtask tutorial <docs\|video\|check>` | 디버그 앱으로 튜토리얼을 돌려 `docs/tutorial/images/NN-<id>.jpg` · `README*.md`, 또는 ffmpeg 동영상(프로젝트 폴더의 `MyAppDesigner-Tutorial.mp4`, 프로그램에는 들어가지 않음) |
| `cargo xtask clean [--all] [--dry-run]` | 산출물 지우기 |

시험 · 예제 · 튜토리얼은 JavaScript 작업으로, `runner.rs`가 헤드리스 Edge/Chrome에서 `xtask/page/runner.html?job=…`을 열어 돌립니다. 페이지는 `host.rs`의 `/__host/` 호출(127.0.0.1, xtask가 도는 동안만)로 파일 · 프로그램 · 포트를 쓰고, `xtask/page/node/*`가 그 위에 `node:fs` · `node:test` 같은 이름을 주어 시험 파일을 그대로 씁니다.

## 저장소

`.gitignore`가 `dist/`, `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/`, `release/`와 루트의 설치 파일, `test-results/`, `*.log`, 편집 도구의 `.claude/`를 뺍니다. 아키텍처 그림(`docs/images/architecture-*.svg`)은 커밋합니다. 잠금 파일(`src-tauri/Cargo.lock`, `xtask/Cargo.lock`)은 커밋합니다.

## 테스트

`cargo xtask test`(`xtask/src/test/`)가 분류별로 실행하고 `test-results/results.json` · `report.txt`에 씁니다. `--quick`은 js · package · rust만, `--only` / `--skip`으로 분류를 고르고, `--filter 글자`, `--installer`. 출력은 모두 영어이고 색 · 정렬된 표 · 실패 이유 한 줄, 건너뜀은 회색입니다.

| 분류 | 내용 |
|---|---|
| JS 단위 (`js`) | `test/unit/*.test.js` — `design-controls`(실행기 컨트롤), `design-core`(레이어 · 기하 · 레이아웃 · 텍스트 · 칠 · 불리언 · 편집), `design-system`(컴포넌트 · 변형 · 스타일 · 변수 · 라이브러리), `design-prototype`(상호작용 · 실행기 상태 · 조건 · 검사 코드), `design-io`(`.mapd` 왕복 · `.fig` 가져오기 — `figfile.js`가 kiwi 스키마 · 메시지 · ZIP을 직접 써서 시험용 `.fig`를 만듦 · SVG · 예제 · 템플릿), 번역 키, 아이콘, 바로 가기 키, 설정, 테마, 시작 페이지 배치, 툴팁, 화면 전환, 그림 인코딩, 도움말 문서 |
| 패키징 · 아이콘 · 문서 (`package`) | `test/static/` — 아이콘, 파일 형식 등록, 설치 언어 · 훅 · 재설치, 여러 실행, 문서(HTML · 링크 · 그림 · README 빌드 명령 · 한/영 장 구성 · 단축키 표 · 튜토리얼 단계 수와 그림 번호), 이름 검사(`names.test.js`: 흉내 낸 제품의 이름과 이전 프로그램의 낱말이 없음) |
| Rust 단위 (`rust`) | `cargo test` — 파일 입출력 · 진행률, 글꼴, 창 위치, 여러 실행, xtask(서버 · 문서 · 보고) |
| E2E 웹 (`web`) | 웹 빌드를 헤드리스 Edge/Chrome으로 조작 (`test/e2e/web.harness.mjs`, `web.suite.mjs`, CDP 포인터 이벤트) |
| E2E 데스크톱 (`desktop`) | 실제 앱을 띄워 메뉴 · 도구 모음 · 팝업 · 캔버스 · 레이어 · 패널 · 프로토타입 · 파일 · 인쇄 · 설정을 조작 (`test/e2e/harness.mjs`, `desktop.suite.mjs`, WebView2 CDP + Win32) |
| 튜토리얼 (`tutorial`) | 모든 단계가 오류 없이 대상 요소를 표시하는지 |
| 설치 프로그램 (`installer`) | `--installer`일 때 설치 파일 빌드 · 검사, 훅을 가짜 설치본에 실행 |

### E2E 훅

| 훅 | 쓰임 |
|---|---|
| `window.__myappdesigner` | 메인 창: `state`, `t`, `commands`, `run(id)`, `popups`, `app`, `menus`, `actions`(새 디자인 · 열기 · 저장 · 선택 · 레이어 만들기 · 편집 연산 · 탭 · 패널 · 프로토타입 실행 · 튜토리얼 …), `components(doc)`, `tutorial()`, `player()`, `screenChange()` |
| `window.__myappdesignerPopup` | 팝업 창: `kind`, `state`, `render`, `close` … |
| `window.__myappdesignerViewer` | 문서 창: `kind`, `state`, `runFind`, `goChapter`, `switchLanguage`, `setFontSize`, `chapters()` |
| `window.__myappdesignerPrintHook` | 있으면 OS 인쇄 대신 인쇄 레이아웃을 넘겨받음 |
| `globalThis.__MYAPPDESIGNER_NO_WELCOME`, URL `?nowelcome` | 첫 실행 환영 창 생략 |

### 환경 변수 (Rust)

| 변수 | 효과 |
|---|---|
| `MYAPPDESIGNER_MULTI` | 다른 복사본을 세지 않음(언제나 첫 복사본처럼) — E2E와 `cargo xtask start` |
| `MYAPPDESIGNER_LOCK_DIR` | 복사본 잠금 파일 폴더 |
| `MYAPPDESIGNER_CONFIG_DIR` | 창 위치 파일 폴더(사용자 것을 건드리지 않게) |
| `MYAPPDESIGNER_DATA_DIR` | 데이터 폴더(배경 이미지, crash.log) |
| `MYAPPDESIGNER_IO_DELAY_MS` | 파일 청크마다 지연 — 진행 팝업 확인용 |
| `MYAPPDESIGNER_TEST_COMMANDS` | 시험용 명령 허용(심각한 오류 팝업 확인) |
| `MYAPPDESIGNER_OPEN_LOG` · `MYAPPDESIGNER_NO_OPEN` | 문서 · 링크를 여는 대신 기록 / 열지 않음 |

WebView2의 CDP 포트와 사용자 데이터 폴더는 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, `WEBVIEW2_USER_DATA_FOLDER`로 시험마다 따로 잡아 사용자의 설정 · 최근 기록을 건드리지 않습니다.
