# MySVGEditor

SVG 벡터 그림 편집기 — Windows, macOS, Linux (Tauri 2) 와 웹 브라우저에서 같은 화면으로 실행됩니다.
창 구성(메뉴 막대가 제목 줄, 도구 모음, 문서 탭, 접는 좌·우·아래 패널, 상태 표시줄)과 시작 화면(움직이는 배경 위의 카드 보드), 테마·언어·설정 창은 MyTextMaster 와 같고, 편집 기능은 Inkscape · Boxy SVG · SVG-Edit 같은 SVG 편집기를 참고했습니다.

## 기능

- **도구 23가지**: 도형 18종(삼각형·화살표·하트·구름·말풍선·원통 …)·호·부채꼴·표·연결선(개체를 따라감)·채우기 통, 선택·변형(이동·크기·회전·기울이기 핸들, 회전 중심), 노드 편집(꺾임·매끈·대칭·자동, 직선·곡선 구간, 추가·삭제·잇기·끊기·닫기), 사각형(둥근 모서리), 원·타원, 별·다각형(나중에도 고치는 꼭짓점·비율·둥글기), 나선, 직선, 펜(베지어), 연필(매끄럽게), 붓(서예), 글자, 그라데이션(캔버스 핸들), 스포이트, 스프레이, 지우개, 자, 확대/축소, 손
- **개체**: 그룹·풀기·그룹 안으로, 순서, 레이어 간 이동, 회전·뒤집기, 맞춤 6·분배 8(기준 7가지), 수치 변형, 잠금·숨김, 클립·마스크, 복제(use)·복제 풀기, 심볼로, 개체를 패턴으로, 링크, 찾기·바꾸기, 같은 것 선택, 선택 반전
- **경로**: 개체를 경로로, 선을 경로로, 합집합·차집합·교집합·배타·나누기·자르기(Rust 핵심), 합치기·쪼개기, 방향 뒤집기, 단순하게·매끄럽게·직선으로, 비트맵 추적(그림 → 색별 벡터)
- **채우기와 선**: 단색·선형/원형 그라데이션(정지점 편집, 각도·반지름, pad/reflect/repeat, 미리 만든 10가지)·패턴 8가지, 불투명도, 채우기 규칙, 두께·점선·끝·꺾임·뾰족 한계, 화살표 표시 8가지, 그리는 순서, 확대해도 두께 그대로
- **효과**: 혼합 모드 16, 필터 16(흐림·그림자·안쪽 그림자·빛·흑백·세피아·반전·채도·색조·밝기·대비·잡음·양각·거칠게·모자이크·외곽선)과 값 조절
- **글자**: 여러 줄, 설치된 글꼴, 크기·굵게·기울임·밑줄·취소선·정렬·자간·줄 간격, 경로 위 글자, 대소문자
- **캔버스**: 확대(1%~25600%)·이동, 눈금자, 끌어 만드는 안내선, 격자(굵은 선), 스냅(격자·안내선·개체·노드·페이지), 외곽선 보기. 도구 상자는 왼쪽 패널 맨 위, 색 팔레트는 오른쪽 패널 맨 위
- **패널**: 레이어(보이기·잠금·불투명도·혼합·합치기), 개체 트리, 심볼 90여 개(끌어다 놓기), 탐색기 · 속성, 맞춤·변형, XML 속성, 견본, 작업 내역 · SVG 소스(CodeMirror, 바로 적용, 오류 표시), 문제(id 겹침·깨진 참조 등), 로그
- **파일**: SVG·SVGZ 열기·저장(Inkscape SVG / 일반 SVG), 그림 열기·가져오기(끌어다 놓기·붙여넣기), 최적화된 SVG, PNG·JPEG·WebP·PDF 내보내기(범위·DPI·배경·품질), PNG 로 복사, **인쇄 창**(별도 창: 프린터 선택·매수·양면·컬러/흑백, 용지·사용자 지정 크기·방향·여백(네 방향 따로)·맞춤/실제 크기/배율·가운데·쪽 범위, 쪽마다 미리 보기, 인쇄를 누르면 고른 프린터로 바로 출력 — Windows 데스크톱; 그 밖에는 시스템 인쇄 창), 문서 속성(크기·단위·viewBox·페이지 색), 문서 정리, 바깥 변경 감지, 자동 저장, 지난 작업 다시 열기
- **화면**: 제목 표시줄 없는 창(제목 줄 오른쪽에 왼쪽·아래·오른쪽 패널 접기/펴기 단추, 각 패널에도 접기/펴기), 모든 숫자 입력은 − 값(단위) + / 슬라이더는 양 끝에 − +, 테마 40개 + 사용자 정의, 한국어/영어, 설정 즉시 적용, 오른쪽 아래 크기 조절 마커
- **시작 화면**: 서식 20가지, 예제 그림 32개(분류마다 8개, 미리 보기), 최근 파일·폴더, 움직이는 배경 24가지
- **사용 설명서**(`doc/`, 한·영): 별도 창, 차례 목록, 그림 26장(`cargo xtask guide-images` 가 실제 앱에서 찍음), 국기 단추로 언어 전환, 인쇄

## 개발

Node.js 는 필요 없습니다. 빌드·실행·테스트는 모두 Rust 로 된 프로젝트 도구 `cargo xtask`(`xtask/`)가 합니다.
화면은 브라우저가 직접 읽는 ES 모듈(`src/`)이라 묶는 과정(번들러)이 없고, CodeMirror 만 `vendor/codemirror.js` 한 파일로 들어 있습니다.

처음 한 번:

```bash
rustup target add wasm32-unknown-unknown      # Rust 핵심이 웹 페이지 안에서 WebAssembly 로 돌아갑니다
cargo install tauri-cli --version "^2" --locked   # cargo tauri (데스크톱 실행·설치 파일)
```

```bash
cargo xtask start          # 데스크톱 (cargo tauri dev) — 다른 프로그램이 쓰지 않는 포트(1496부터)를 골라 씁니다. 페이지는 소스 그대로라 새로 고침(F5)하면 고친 내용이 바로 보입니다
cargo xtask serve          # 웹 (http://127.0.0.1:1496 부터 빈 포트) · --dist 면 빌드한 dist/
cargo xtask test           # 단위(헤드리스 브라우저) + Rust + GUI(헤드리스 Edge/Chrome, 실제 마우스·키 입력) + 데스크톱(Windows: 실제 앱·프린터 목록·PDF 로 인쇄) — 끝에 요약 표
cargo xtask test --only unit,rust   # 고른 범주만 (--skip desktop · --shots · --filter 이름)
cargo xtask guide-images   # 사용 설명서 그림 (웹 빌드를 만들어 찍습니다)
cargo xtask samples        # Rust 핵심의 예제 그림 → samples/*.svg
cargo xtask icons          # assets/icon.svg → 모든 아이콘과 설치 프로그램 그림 (resvg)
cargo xtask wasm           # Rust 핵심(crates/svgcore) → public/svgcore.wasm (start·serve·web·test 가 바뀌었을 때만 알아서 만듭니다)
cargo xtask web            # 웹 빌드 → dist/
cargo xtask clean          # 빌드·테스트 결과물(dist, release, test-results, src-tauri/gen, 루트의 설치 파일) 삭제
cargo xtask clean --all    # 위 + Rust 빌드 폴더(src-tauri/target, crates/*/target) — xtask/target 은 남음; 전부는 clean.cmd / clean.sh
```

## 설치 파일

### 빌드 스크립트

프로젝트 루트에 OS 별 빌드·정리 스크립트가 있습니다. 모두 아래의 `cargo xtask` 명령을 부르는 얇은 포장이고, 어느 폴더에서 실행해도 프로젝트 루트로 옮겨 가서 일합니다. 앞의 "처음 한 번" 준비(Rust, `wasm32-unknown-unknown`, Tauri CLI)가 필요합니다.

| 스크립트 | OS | 만드는 것 | 같은 명령 |
| --- | --- | --- | --- |
| `build-win.cmd` | Windows | `MySVGEditor-Setup-<버전>.exe` | `cargo xtask build win` |
| `build-mac.sh` | macOS | `.dmg` | `cargo xtask build mac` |
| `build-linux.sh` | Linux | `.deb` · `.rpm` · `.AppImage` | `cargo xtask build linux` |
| `build-web.cmd` / `build-web.sh` | Windows / macOS·Linux | `MySVGEditor-Web-<버전>.zip` | `cargo xtask build web` |
| `clean.cmd` / `clean.sh` | Windows / macOS·Linux | 소스만 남기고 모두 삭제 (Rust 빌드 폴더 포함) | `cargo xtask clean --all` + `xtask/target` |

Windows — 명령 프롬프트(cmd)에서는 이름만, PowerShell 에서는 앞에 `.\` 를 붙입니다 (탐색기에서 두 번 눌러도 됩니다):

```bat
build-win.cmd          :: 설치 파일
build-web.cmd          :: 웹 앱 zip
clean.cmd              :: 소스만 남기고 모두 삭제 (다음 빌드는 처음부터 다시 컴파일)
```

```powershell
.\build-win.cmd
.\clean.cmd
```

macOS · Linux — 처음 한 번 실행 권한이 없으면 `chmod +x *.sh`:

```bash
./build-mac.sh         # macOS: .dmg
./build-linux.sh       # Linux: .deb / .rpm / .AppImage
./build-web.sh         # 웹 앱 zip
./clean.sh             # 소스만 남기고 모두 삭제
```

- 만든 파일은 `release/` 와 프로젝트 루트에 놓입니다.
- `clean` 이 지우는 것: `dist/`, `release/`, `test-results/`, `src-tauri/gen/`, 루트의 설치 파일·웹 zip, Rust 빌드 폴더(`src-tauri/target`, `xtask/target`, `crates/*/target` — 수 GB), `public/svgcore.wasm`. 지우고 나면 프로젝트는 소스만 남아 수 MB 입니다. Rust 없이 스크립트가 직접 지우므로 `cargo xtask clean --all` 이 못 지우는 `xtask/target`(그 명령이 실행 중인 폴더)도 지웁니다. 앱이나 빌드가 실행 중이면 그 폴더는 못 지우고 실패로 알려 줍니다.
- 실패하면 스크립트도 같은 종료 코드로 끝납니다 (`.cmd` 는 마지막 줄에 `Failed with exit code N.` 도 씁니다).
- `.gitattributes` 가 `.sh` 는 LF, `.cmd` 는 CRLF 줄 끝으로 지켜 줍니다 (Windows 에서 받은 `.sh` 가 macOS·Linux 에서 깨지지 않도록).

### cargo xtask 로 직접

```bash
cargo xtask build win      # MySVGEditor-Setup-<버전>.exe
cargo xtask build mac      # .dmg
cargo xtask build linux    # .deb / .rpm / .AppImage
cargo xtask build web      # MySVGEditor-Web-<버전>.zip (아무 웹 서버에 풀면 됩니다)
cargo xtask build all      # 이 OS 의 설치 파일 + 웹 앱
```

버전은 `src-tauri/Cargo.toml` 한 곳에 있습니다. 만든 파일은 `release/` 와 프로젝트 루트에 복사됩니다. Tauri 는 교차 빌드를 하지 않으므로 macOS·Linux 설치 파일은 그 OS 에서 만들거나, GitHub Actions 의 `MySVGEditor builds` 워크플로(`.github/workflows/mysvgeditor.yml`)가 세 OS 에서 모두 만듭니다.

## 구조

자세한 내용은 [ARCHITECTURE.md](ARCHITECTURE.md).

| 경로 | 내용 |
| --- | --- |
| `src/app.js` | 창(메뉴·도구 모음·도구 상자·옵션 막대·탭·팔레트·상태 표시줄), 명령, 문서, 실행 취소, 패널 연결 |
| `crates/svgcore/` | Rust 핵심: 경로 데이터·노드 편집, 행렬, 불리언 연산·곡선 맞춤·선→경로, 추적, SVG 정리·들여쓰기·문제 검사, 색, 도형 18종, 예제 그림 32개, Markdown(설명서), 그림 파일(PNG·BMP·GIF·TIFF·ICO)·PDF 쓰기 |
| `crates/svgwasm/` | 위 핵심을 페이지용 WebAssembly 로 (JSON 호출 + 드래그 중 쓰는 숫자 배열 인터페이스) |
| `src/editor/` | 그림 엔진의 화면 쪽: 문서 구조, 스타일, 개체 연산, 캔버스, 도구 — 계산은 `rustcore.js` 로 Rust 핵심을 부릅니다 |
| `src/ui/` | 패널, 속성 패널, 소스 편집기, 메뉴, 대화 상자, 시작 화면, 인쇄 창, 사용 설명서 |
| `src/domain/` | 설정, 문서 종류, 서식, 예제 그림 목록(그림은 Rust), 심볼 모음, 최근 항목 |
| `src/platform/tauriapi.js` | Tauri 가 창마다 넣어 주는 `window.__TAURI__` (npm 패키지 없이) |
| `vendor/` | CodeMirror 6 (ES 모듈 한 파일, MIT) |
| `build-*.cmd/.sh`, `clean.*` | 루트의 빌드·정리 스크립트 (Windows `.cmd`, macOS·Linux `.sh` — `.gitattributes` 가 `.sh` 를 LF 로 유지) |
| `xtask/` | 프로젝트 도구(Rust): 개발 서버, 웹 빌드, 설치 파일, 예제·아이콘·설명서 그림, 테스트 실행기와 GUI·데스크톱 검사 |
| `src/platform/native.js` | 데스크톱(Tauri 명령) / 웹(File System Access API) |
| `src-tauri/` | Rust(데스크톱): 파일, 탐색기, 내보내기(resvg·image·svg2pdf), 그림 가져오기·추적 디코딩, 메모리 설정, 창 |
| `doc/` | 사용 설명서 (한국어·영어) |
| `test/unit/` | JavaScript 단위 테스트 (헤드리스 브라우저 안에서; GUI·데스크톱 검사는 `xtask/src/test/`) |

© SHKWON (<knix008@naver.com>)
