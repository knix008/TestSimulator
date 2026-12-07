# MyOpenCAD

Windows · macOS · Linux · 웹에서 쓰는 **파라메트릭 3D CAD** 프로그램입니다. 스케치에 구속을 걸어 형상 특징을 쌓는 부품 설계, 코드로 모델을 쓰는 CSG 스크립트, 2D 도면·기술 도면, 메시·점 구름, 어셈블리, 건축 BIM, CAM, FEM 해석까지 한 문서에서 다룹니다. JavaScript(Vite) UI, OpenCASCADE 커널(replicad, WebAssembly), three.js 3D 보기, Tauri 2(Rust) 데스크톱 셸로 만들었습니다.

## 주요 기능

### 모델링

- **문서 모델** — 모든 치수가 속성이고 수식(`=Box.Length * 2`, 단위, 함수, 스프레드시트 별칭)으로 묶입니다. 바꾸면 의존 그래프를 따라 다시 계산되며, 실행 취소·다시 실행과 모델 트리가 있습니다.
- **파트** — 기본 입체 16종, 불리언, 돌출·회전·대칭·모깎기·모따기·로프트·스윕·오프셋·두께·룰드 곡면·형상 검사.
- **스케처** — 선·호·원·타원·B-스플라인·직사각형·다각형·홈, 일치·수평·수직·평행·접선·대칭 등 기하 구속과 거리·반지름·각도 치수 구속, 자유도 표시, 과잉·충돌 구속 찾기.
- **파트 디자인** — 바디, 패드·포켓·회전·홈·구멍(나사 규격)·로프트·파이프·나선·모깎기·모따기·구배·두께, 선형·원형 패턴·대칭·다중 변환, 데이텀 평면·선·점, 바인더.
- **CSG 스크립트** — SCAD 언어 해석기(모듈·함수·`for`·`let`·리스트 컴프리헨션·`import`·`surface`·`text`·`linear_extrude`·`rotate_extrude`·`hull`·`minkowski`), 커스터마이저 슬라이더, `.scad`·`.csg` 열기·저장.
- **스프레드시트** — 셀 수식과 별칭으로 모델 치수를 정합니다.
- **곡면** — 채우기·단면·직선 곡면, 면 늘이기·꿰매기·자르기, 이음 곡선.
- **드래프트** — 작업 평면 위의 2D 도형·주석·치수·해치, 배열, 레이어.

### 설계 도구

- **어셈블리** — 고정·회전·원통·슬라이더·볼·평면·거리·평행·수직·각도 조인트와 솔버, 조인트 움직이기, 분해도, 부품 목록, 간섭 검사.
- **기술 도면** — 투상도 그룹(제1각·제3각), 단면도·상세도, 모델을 따라가는 치수, 풍선·지시선·중심선·해치·표면 거칠기·용접·데이텀 기호, 표제란, SVG·DXF·PDF·인쇄.
- **건축 BIM** — 벽·창·문·기둥·보·슬래브·지붕·계단·난간·공간·층·축선, 단면 평면, 수량표, IFC2X3·IFC4 읽기·쓰기.
- **CAM** — 소재·공구·가공(면·윤곽·포켓·적응 황삭·드릴·나선·나사 밀링·각인·3D 곡면·등고선), 드레스업, 가공 시뮬레이션, 시간 추정, G-code.
- **FEM** — 사면체 메시, 구속·하중, 정적·고유 진동수·정상 열 해석, 결과 색 지도와 변형 표시, CSV.
- **재료 · 검사 · 역설계 · 로봇** — 재료 라이브러리와 질량 계산, 편차 분석과 관성·단면 특성, 점 구름·메시에 평면·원기둥·구·원뿔·B-스플라인 맞추기, 6축 로봇의 역기구학과 궤적.
- **메시 · 점 구름** — 메시 만들기·줄이기·부드럽게·구멍 메우기·불리언·분석, 점 구름 가져오기·내보내기·격자.

### 화면과 사용 편의

- 워크벤치마다 바뀌는 2줄 도구 모음(창을 좁혀도 잘리지 않음), 모든 명령에 서로 다른 컬러 아이콘, 모델 트리·속성 편집기·작업 패널·보고서·콘솔.
- 3D 보기: 회전·이동·확대, 표준 보기·뷰 큐브, 음영·모서리·와이어·숨은선 표시, 면·모서리·꼭짓점 고르기, 거리·각도·질량 특성 측정.
- 시작 화면(새로 만들기·최근 파일·예제 84개·움직이는 배경 24가지: 회전하는 와이어프레임·설계 도면·가공 경로·메시 물결 등), 따라 하기 둘러보기(F11), 테마, 한국어/영어(국기 단추), 설정 창.
- 어디를 오른쪽 단추로 누르든 그 자리에 맞는 우클릭 메뉴(3D 뷰·트리·문서 탭·속성·보고서·글자 칸·스프레드시트·도면·시작 화면 타일·설명서 창·팝업 창). 메뉴 항목마다 그림이 다릅니다.
- 사용 설명서·튜토리얼은 별도 문서 창에서 열리고, 인쇄는 3D 보기·도면 페이지·문서 모두 프로그램의 독립 인쇄 창(프린터·용지·여백·미리보기)을 씁니다.

## 빠른 시작

필요: Node.js 20+, Rust 1.80+ (stable), 각 OS의 Tauri 준비물(Windows: WebView2·MSVC, Linux: webkit2gtk-4.1, macOS: Xcode CLT).

```bash
npm install
npm start            # 데스크톱 앱 (tauri dev)
npm run dev          # 웹 개발 서버 http://localhost:5612
```

## 빌드

```bash
npm run build:win    # Windows NSIS 설치 파일  → release/MyOpenCAD-Setup-<버전>.exe (+ 프로젝트 루트에 사본)
npm run build:mac    # macOS .app + .dmg       → release/
npm run build:linux  # .deb · .rpm · .AppImage → release/
npm run build:all    # 지금 OS에서 만들 수 있는 전부
npm run build:web    # 웹 빌드 → dist/ (아무 정적 웹 서버에 올리면 됨)
npm run build:docs   # doc/*.md → docs/*.html, public/docs/ (그림 포함)
npm run build:icons  # 앱·문서 아이콘과 설치 프로그램 그림 다시 만들기
npm run doc:images   # 사용 설명서·튜토리얼 화면 그림 다시 찍기 (doc/images/{ko,en})
npm run clean        # 빌드·시험 산출물 지우기
npm run clean:all    # 위 + src-tauri/target/ · release/ · 루트 설치 파일 사본 · node_modules/
```

Tauri는 교차 빌드를 하지 않으므로 각 OS 설치 파일은 그 OS에서 만듭니다. 설치 파일에는 사용 설명서와 튜토리얼(HTML, 한국어·영어, 그림 포함)이 함께 들어갑니다.

### Windows 설치 프로그램

- 설치 시작 시 **한국어/영어**를 고릅니다.
- 설치는 **하나만** 있습니다. 이전 설치가 있으면 첫 화면 전에 **"이전 프로그램을 완전히 삭제하고 다시 설치할까요?"** 라고 묻고, **예**면 이전 프로그램과 바로가기를 지운 뒤 새로 설치합니다(실행 중인 창은 닫기 전에 묻습니다). **아니오**면 설치를 그만둡니다.
- 이어서 **이전 사용자 데이터(설정, 최근 파일·폴더, 열린 문서 목록, 배경 그림, 튜토리얼 기록, 창 위치)를 삭제할지** 묻습니다. **아니오**면 데이터는 두고 설정만 기본값으로 되돌립니다.
- **바로가기** 페이지에서 바탕 화면·시작 메뉴 바로가기를 고릅니다.
- `.myocad`(문서, "MYOCAD" 문서 아이콘)와 `.myocadt`(템플릿, "MYOCADT")를 각자의 아이콘으로 등록합니다.

## 테스트

```bash
npm test                         # 전체 (설치 파일 빌드 제외)
npm test -- --quick              # JS + 패키징 + Rust 단위 테스트만 (창·브라우저 없이)
npm test -- --only js,rust       # 골라서 (--skip desktop 으로 빼기도 가능)
npm test -- --installer          # 설치 파일 빌드·검사까지
```

외부 해석 프로그램 확인(선택, 내려받은 프로그램을 실제로 실행): 설정 › 패키지가 설치한 것과 같은 배치의 폴더(Windows: `solver-inp/ccx.exe`, `solver-sif/bin/ElmerSolver.exe`, `solver-bdf/mystran.exe`, `solver-z88/z88r.exe`; Linux·macOS: `solver-inp/bin/ccx`, `solver-sif/ElmerSolver`, `solver-bdf/bin/mystran`, `solver-z88/z88r`)를 주면 정적·고유 진동수·열(유입·대류)·정전기 데크를 풀어 내장 해석과 비교합니다. 다른 OS 빌드의 압축 풀기는 `cargo test -- --ignored real_downloads`(`MYOPENCAD_PKG_DOWNLOADS`)로, 창 프로그램 해석기는 `--ignored a_window_program_solver`(`MYOPENCAD_GUI_SOLVER*`)로 확인합니다.

```bash
npm run verify:solvers -- <패키지 폴더>
```

분류: **JS 단위 · 패키징/아이콘/문서 · Rust 단위 · E2E 웹 · E2E 데스크톱 GUI · 튜토리얼 · 설치 프로그램**.

- 실행 중에는 테스트마다 ✔/✖/○와 시간이 색으로 표시되고, 끝나면 분류별 결과 표와 요약표가 나옵니다(영어, 열 정렬). 결과는 `test-results/results.json`에도 저장됩니다.
- JS 단위 테스트는 실제 커널로 모양을 만들어 부피·면 수·치수를 확인합니다. FEM은 외팔보 처짐과 고유 진동수를 이론값과 비교합니다.
- E2E는 실제 앱(데스크톱: WebView2, 웹: 헤드리스 Edge/Chrome)을 CDP로 실제 마우스·키 입력으로 조작하며, 사용자의 설정·창 위치·데이터는 건드리지 않습니다(전용 폴더 사용). `MYOPENCAD_E2E_ONLY=<정규식>`으로 사례를 고릅니다.

## 문서

- `doc/UsersGuide.md` · `doc/UsersGuide.en.md` — 사용 설명서
- `doc/Tutorial.md` · `doc/Tutorial.en.md` — 튜토리얼 (받침판 하나를 처음부터 만들기)
- `doc/images/{ko,en}/` — 화면 그림(`npm run doc:images`)
- `ARCHITECTURE.md` — 코드 구조와 확장 방법

## 파일 형식

| 종류 | 형식 | 읽기 | 쓰기 |
| --- | --- | --- | --- |
| 문서 | `.myocad` (JSON), `.myocadt` 템플릿, FCStd | ✔ | ✔ |
| 입체 (B-rep) | STEP, IGES, BREP, XT | ✔ | ✔ |
| 메시 | STL, OBJ, OFF, PLY, AMF, 3MF, glTF, VRML, SMF | ✔ | ✔ |
| 스크립트 | SCAD, CSG | ✔ | ✔ |
| 2D 도면 | DXF, DWG, SVG | ✔ | ✔ |
| 점 구름 | ASC·XYZ·PTS, PCD, PLY | ✔ | ✔ |
| 건축 | IFC2X3, IFC4 | ✔ | ✔ |
| 가공 | G-code | | ✔ |
| 그림·인쇄 | PNG, PDF, SVG(도면) | | ✔ |

## 저장소에 넣지 않는 것

| 경로 | 이유 |
|---|---|
| `node_modules/` | `npm install` |
| `dist/` | `npm run build:web` |
| `src-tauri/target/`, `src-tauri/gen/` | Rust · Tauri 빌드 |
| `release/`, 루트의 `MyOpenCAD-*.exe` · `.msi` · `.dmg` · `.deb` · `.rpm` · `.AppImage` | 설치 파일 |
| `test-results/`, `*.log` | `npm test` 결과 |

## 제작

SHKWON (knix008@naver.com)

---

## English

**MyOpenCAD** is a **parametric 3D CAD** program for Windows, macOS, Linux and the web. It covers part design from constrained sketches and stacked features, models written as code in CSG scripts, 2D drafting and technical drawings, meshes and point clouds, assemblies, BIM, CAM and FEM analysis in one document. Built with a JavaScript (Vite) UI, the OpenCASCADE kernel (replicad, WebAssembly), a three.js 3D view and a Tauri 2 (Rust) desktop shell.

- **Modelling** — every dimension is a property bound by expressions (`=Box.Length * 2`, units, functions, spreadsheet aliases) and recomputed through the dependency graph; Part primitives and booleans; a Sketcher with geometric and dimensional constraints and degrees of freedom; Part Design bodies with pads, pockets, holes, lofts, pipes, patterns and datums; a SCAD-language CSG interpreter with a customizer; spreadsheets; surfaces; 2D drafting.
- **Design tools** — assemblies with ten joint kinds, a solver, animation, exploded views, BOM and interference checks; technical drawings with projection groups, sections, details, model-driven dimensions, annotations, title blocks and SVG/DXF/PDF output; BIM with walls, openings, roofs, stairs, spaces, schedules and IFC2X3/IFC4; CAM with toolpaths, dressups, simulation, cycle time and G-code; FEM static, frequency and thermal analysis; materials, inspection, reverse engineering and a 6-axis robot.
- **UI** — two toolbar rows per workbench that are never clipped, a distinct colour icon for every command, model tree, property editor, task panel, report and console; start page with 84 samples; guided tour (F11); themes; Korean/English with flag buttons; document windows for the user's guide and tutorial; every print goes through the program's own print window.

```bash
npm install
npm start              # desktop app (tauri dev)
npm run dev            # web dev server at http://localhost:5612
npm run build:win      # Windows installer → release/ and a copy in the project root
npm run build:mac      # macOS .dmg
npm run build:linux    # .deb · .rpm · .AppImage
npm run build:all      # everything this OS can build
npm run build:web      # web build → dist/
npm run build:docs     # doc/*.md → docs/*.html
npm run doc:images     # screen pictures of the user's guide and tutorial
npm test               # all tests (npm test -- --quick, --only js,rust, --installer)
```

The Windows installer asks for Korean or English and keeps a single installation: an earlier one is removed completely before installing (after asking), and it asks whether to delete the earlier user data.

User's guide: [doc/UsersGuide.en.md](doc/UsersGuide.en.md) · Tutorial: [doc/Tutorial.en.md](doc/Tutorial.en.md) · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

Author: SHKWON (knix008@naver.com)
