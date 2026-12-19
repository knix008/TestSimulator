# MyLauncher

GitHub 저장소에 올린 프로그램을 받아 **빌드 환경을 갖추고 → 빌드하고 → 이 OS 의 설치 파일로 설치**하는 프로그램 관리 도구입니다. 설치한 프로그램을 모아 보여 주고(더블클릭으로 실행), 저장소를 주기적으로 확인해 **새 프로그램**과 **업데이트**를 알려 주거나 자동으로 받아 빌드 · 설치하며, **사용자 데이터 삭제 여부를 프로그램마다** 정해 제거합니다.

- Windows · macOS · Linux 데스크톱(Tauri 2) + 웹 버전(같은 Node core 를 HTTP 로)
- 화면 구성과 스타일은 MyEditor(MyEditorMultiOSV20)와 같습니다 — 제목 표시줄 없는 창, 메뉴 바 + 아이콘 도구 모음, 접히는 왼쪽 · 오른쪽 · 아래 패널, 상태 표시줄과 크기 조절 손잡이, 테마 40종, 한국어 / English
- 버전 1.0.0

## 할 수 있는 일

| 기능 | 설명 |
|---|---|
| 저장소 등록 | `https://github.com/owner/repo` (또는 `…/tree/<branch>/<folder>` 로 한 폴더만). 저장소 안의 프로그램을 모두 찾아 목록에 올립니다 — Tauri · Electron · npm `build:<os>` 스크립트 · .NET · Rust · Go · CMake · Python(PyInstaller) |
| 새 프로그램 자동 등장 | 확인할 때마다 저장소 트리를 다시 읽어, 새로 생긴 폴더의 프로그램을 **새 프로그램**으로 목록에 추가하고 알립니다 |
| 빌드 환경 자동 구축 | 빌드에 필요한 도구(Node.js · Git · Rust · .NET SDK · Go · CMake · Python, Windows 의 VC++ Build Tools · WebView2, Linux 의 WebKitGTK 등)가 없으면 자동으로 내려받아 설치합니다. 설정 › 빌드 도구에서 상태 확인 · 설치 · 다시 설치(모두 한 번에도) · 삭제 |
| 빌드 · 설치 | 소스를 받아(Git 희소 체크아웃, 없으면 압축 파일) 빌드하고, 만들어진 설치 파일(.exe/.msi · .dmg/.pkg · .deb/.rpm/.AppImage)을 실행합니다. 설치 창이 뜨면 사용자가 진행합니다. 설치 파일이 없는 프로그램은 복사 설치 + 시작 메뉴 / .desktop 바로가기 |
| 설치됨 | 설치된 프로그램을 타일로 모아 보여 줍니다. 더블클릭 = 실행. MyLauncher 밖에서 설치된 것도 찾아 줍니다 |
| 업데이트 | 정해진 간격(기본 60분)으로 확인. 프로그램마다 끔 · 알림 · 자동 설치. 큰 아이콘 · 타일 · 목록 · 자세히로 보고 슬라이드 바로 크기 조절 |
| 보는 방식 | 모든 보기(모든 프로그램 · 새 프로그램 · 설치됨 · 업데이트 · 즐겨찾기 · 작업)를 큰 아이콘 · 타일 · 목록 · 자세히로 보고 크기를 조절. 보기마다 따로 기억 |
| 설명서 인쇄 | 별도의 인쇄 창: 프린터 · 매수 · 양면 · 용지 · 방향 · 여백 · 인쇄할 장과 쪽, 쪽 단위 미리 보기. Windows 는 고른 프린터로 바로 인쇄하고 PDF 로도 저장, 그 밖에는 시스템 인쇄 창 |
| 제거 | 프로그램의 제거 프로그램을 실행(또는 복사 설치 폴더 삭제). **사용자 데이터 삭제 여부는 프로그램마다** 설정하고, 제거할 때 다시 고를 수 있습니다. 데이터 폴더는 프로그램 전용 폴더만 지우며 홈 · AppData 자체 같은 경로는 거부합니다 |

## 실행

```
npm install
npm start          # 데스크톱 (Vite 를 빈 포트에 띄우고 tauri dev)
npm run dev        # 웹 버전 개발 (API 서버 + Vite, 둘 다 빈 포트)
npm run web        # 웹 버전 빌드 + 서버 (http://127.0.0.1:5290)
npm test           # 전체 테스트 (빌드 후 Core · Manager · Pipeline · Server/API · GUI(web) · UI code)
npm run test:unit  # 브라우저 없는 테스트만
npm run test:gui   # 웹 화면 테스트만 (헤드리스 Edge / Chrome)
```

설치 파일 만들기 (각 OS 에서):

```
npm run build:win     # NSIS 설치 파일 하나 (설치 언어 선택)
npm run build:linux   # deb + AppImage
npm run build:mac     # .app + .dmg
```

결과는 `src-tauri/target/release/bundle/` 에 만들어지고 프로젝트 루트로 복사됩니다. 설치된 앱은 Node.js 실행 파일을 함께 가지고 있어 따로 Node.js 가 필요 없습니다.

## 폴더

| 위치 | 내용 |
|---|---|
| 설정 폴더 | Windows `%APPDATA%\MyLauncher`, macOS `~/Library/Application Support/MyLauncher`, Linux `~/.config/mylauncher` (`MLA_USER_DATA` 로 바꿀 수 있음) — `session.json`(화면 설정) · `registry.json`(저장소 · 프로그램 · 설치 기록) · `tools/`(받은 빌드 도구) · `work/`(소스 · 빌드) · `logs/`(작업 로그) |
| 복사 설치 폴더 | Windows `%LOCALAPPDATA%\Programs\MyLauncher Apps`, macOS `~/Applications`, Linux `~/.local/share/mylauncher/apps` |

자세한 구조는 [Architecture.md](Architecture.md), 사용법은 앱의 **도움말 › 사용 설명서**(F1, 원문은 [src/help/](src/help/))를 보세요.

## 테스트

`npm test` 는 모든 스위트를 차례로 실행하며, 끝나는 테스트마다 한 줄(번호 · 상태 · 이름 · 시간)을 열을 맞춰 컬러로 보여 주고, 마지막에 분류 · 스위트별 요약 표(Tests · Pass · Fail · Skip · Time · Result), 건너뛴 테스트(회색, 이유), 실패(이유 한 줄)를 보여 줍니다. 같은 내용이 `test/last-report.txt` 에 저장됩니다. 네트워크 없이 돌도록 GitHub 는 가짜 저장소로 바꾸고(`MLA_NO_DEFAULT_SOURCE`, `MLA_TEST_SOURCE_DIR`), 시작 메뉴 바로가기도 만들지 않습니다(`MLA_NO_SHORTCUTS`).

| 분류 | 확인하는 것 |
|---|---|
| Core | 압축 해제(zip · tar.gz, 경로 탈출 거부), 저장소 주소, 프로그램 발견 · 빌드 방법, 데이터 경로 보호, 산출물 찾기, 작업 대기열, 설정 저장, 드롭다운 위치 |
| Manager | 새 프로그램 등장, 업데이트 감지, 자동 업데이트 작업, 프로그램별 설정, 폴더 주소, 설치 항목 소유, 기본 저장소 |
| Pipeline | 등록 → 빌드 → 설치 → 업데이트 → 실패 · 취소 → 데이터 포함 제거, API 오류, 빌드 도구 목록 |
| Server / API | 페이지 제공, 토큰 인증, 오류 응답, 비루프백 거부 |
| GUI (web) | 시작 화면 · 설명서 안내, 툴팁 · 클릭 정보, 메뉴 · 도구 모음 아이콘, 보기 · 목록 · 찾기, 속성 · 실행 취소, 설정 전체 탭, 테마 · 사용자 정의 테마 · 언어, 저장소 추가, 제거 확인, 진행률 창(실제 작업 · 취소), 사용 설명서 · 정보 창, 모든 버튼의 아이콘 · 잘림 검사 |
| GUI layout | 업데이트 보기 4가지(잘림 없음 · 크기 조절), 메뉴 마우스 올림, 패널 버튼 순서 · 하단 패널 위치, 아이콘 색, 패널 정렬, 도구 다시 설치 |
| UI code | 번역 키 일치, 세션 형식 · 설정 폴더 · 버전 일치, 메뉴 동작 처리, JSX import |
