# MyLauncher — 아키텍처 (v1.0.0)

MyEditor(MyEditorMultiOSV20)와 같은 네 층입니다. 렌더러(React) → 전송(데스크톱은 Tauri 가 띄운 Node 서비스의 HTTP `/api`, 웹은 같은 HTTP) → 호스트(`src-tauri/` + `host/` · `server/`) → core(Node, 두 호스트가 공유). core 가 다루는 바깥 세계는 GitHub(API · raw · codeload), 빌드 도구(내려받은 것과 시스템의 것), 빌드 프로세스, OS 의 설치 프로그램 · 레지스트리 · 패키지 관리자입니다.

```
MyLauncherMultiOSV10/
├ core/                 플랫폼 무관 (Node 전용, 두 호스트가 공유, 의존성 없음)
│  ├ util.js            OS 이름, 설정 · 복사 설치 폴더, 프로세스 실행(줄 단위 로그 · 취소 · 프로세스 트리 종료), 내려받기(진행률), 셸 인용
│  ├ archive.js         zip(stored/deflate, zip64) · tar(.gz) 해제 — 경로 탈출 거부, strip · prefix(큰 저장소 tarball 에서 한 폴더만 씀)
│  ├ github.js          주소 해석, 브랜치 head(ETag), 재귀 트리(한 번에 전체), raw 파일, Git 희소 체크아웃 / tarball 받기, 5xx 재시도
│  ├ detect.js          트리에서 프로그램 찾기(표지 파일, 가장 위 폴더 우선), 메타데이터(이름 · 버전 · identifier · OS), 빌드 방법(recipe)
│  ├ tools.js           빌드 도구 목록: 감지(관리형 / 시스템 / 없음 / 낮은 버전) · 설치(포터블 압축 · 공급자 설치 프로그램 · 패키지 관리자) · 빌드 환경 PATH
│  ├ osinstall.js       설치 파일 실행(대화형 / 조용히), 복사 설치 + 바로가기, 설치 감지(Windows 레지스트리 · /Applications · dpkg/rpm), 제거, 실행, 사용자 데이터 폴더(추천 · 안전 검사 · 삭제)
│  ├ jobs.js            작업 대기열(한 번에 하나), 단계 · 진행률 · 사용자 단계, 로그(롱폴 + logs/<id>.log), 취소
│  ├ events.js          UI 알림 롱폴(apps · sources · jobs · tools 새로 고침은 200ms 로 묶음, new-apps · updates · installed …)
│  ├ store.js           session.json(화면 설정) · registry.json(저장소 · 앱 · 설치 기록)
│  ├ manager.js         저장소 스캔 → 앱, 설치 파이프라인, 제거, 업데이트 판단, 스케줄러, 설치 항목 소유 정리
│  └ api.js             메서드 테이블 call(name, args) — 두 호스트의 공통 계약
├ src-tauri/            Tauri 2 셸 (Rust): 창을 먼저 띄우고 Node 서비스를 병렬 기동, host_info 로 포트 · 토큰 전달
├ host/desktop.js       데스크톱 Node 서비스: 127.0.0.1 임의 포트, Bearer 토큰, MLA_READY 핸드셰이크
├ server/server.js      웹 호스트: dist/ + /api (루프백 기본, 다른 인터페이스는 --token 필수)
├ src/                  React UI (Vite)
│  ├ App.jsx            상태 · 이벤트 롱폴 · 메뉴 · 단축키 · 실행 취소 · 패널 배치 · 알림
│  ├ PopupWindow.jsx    별도 창(설정 · 정보), settings:patch 로 창 간 동기화
│  ├ components/        MenuBar · Toolbar · Sidebar · AppViews(카탈로그 · 설치됨 · 업데이트) · PropertiesPanel · JobsPanel · StatusBar · AppIcon · ContextMenu · PanelRail · Icons
│  ├ dialogs/           Dialogs(저장소 추가 · 제거 확인 · 정보 · 알림) · SettingsDialog(일반 · 업데이트 · 빌드 도구 · 저장소 · 테마)
│  ├ lib/               backend(전송 스위치) · tauri-host(창 · 메뉴 · 팝업) · i18n · iconcolors · start-cache(지난 화면을 먼저 보여 줌, IndexedDB) · print-pages(설명서를 쪽으로 나눔) · settings-defaults
│  ├ themes.js          40 테마 (MyEditor 와 같음)
│  └ styles-base.css · styles.css   MyEditor 공용 크롬 + MyLauncher 화면
├ scripts/              dev(빈 포트) · free-port · generate-icons · sync-tauri-icons · stage-tauri-sidecar · platform-build · build-info · clean
└ test/                 npm test (영어 출력, 컬러 요약 표, test/last-report.txt)
```

## 1. 프로그램 찾기 (모노레포의 새 프로그램 포함)

1. `headSha` — 브랜치 head 를 `application/vnd.github.sha` 로 묻습니다. ETag 가 같으면 304(요청 한도에 들어가지 않음)이고 아무 일도 하지 않습니다.
2. head 가 바뀌면 `git/trees/<sha>?recursive=1` 로 트리 전체를 한 번에 받습니다(이 저장소 기준 약 5만 항목, 17 MB, 잘리지 않음).
3. `discoverProjects` — 표지 파일: `src-tauri/tauri.conf.json` · `package.json` · `*.sln`/`*.csproj` · `Cargo.toml` · `go.mod` · `CMakeLists.txt` · `pyproject.toml`. 깊이 3까지, `node_modules` · `dist` · `target` · `tests` · `samples` · `sidecar` … 아래는 제외. **가장 위 폴더가 프로젝트**이고 그 안의 표지는 그 프로젝트의 일부입니다. 저장소 루트는 자기 프로그램(Tauri · 솔루션 · Cargo …)이 있거나 다른 프로젝트가 없을 때만 프로젝트입니다(모노레포 루트의 package.json 은 도구용).
4. 앱 id 는 `<source>/<folder>` 입니다. 처음 보는 id 는 **새 프로그램**(`isNew`, 첫 스캔은 제외)이 되고 `new-apps` 이벤트로 알립니다. 사라진 폴더는 `removed`(설치돼 있으면 남김).
5. 폴더의 **트리 SHA** 가 앱의 버전 지문입니다. 판정에는 문서 · 영상 · 시험을 뺀 부분의 해시 `codeSha` 를 씁니다(detect.js `programParts`): 설치할 때와 다르면 업데이트입니다. MyLauncher 밖에서 설치된 앱은 버전을 비교하고, 같으면 설치 시각(실행 파일 · 제거 프로그램 중 새 것)과 프로그램 부분의 마지막 커밋 시각을 비교합니다(manager.js `repoChange`). 설치 목록은 비동기로 읽고(osinstall.js `refreshInstalled`), 읽지 못하면 마지막으로 읽은 목록을 유지합니다.
6. `enrich` — 표지 파일 내용(raw, 요청 한도 없음)으로 이름 · 버전 · identifier · 지원 OS 를 읽고, 아이콘(assets/icon.svg, src-tauri/icons/128x128.png …)을 data URL 로 저장합니다. 둘 다 blob SHA 가 바뀐 것만 다시 받습니다. 목록 API 는 아이콘을 싣지 않고 `iconKey` 만 주며, 렌더러가 `apps.icons` 로 받아 캐시합니다.

## 2. 설치 파이프라인 (작업)

```
tools   recipe.tools 의 각 도구: managed/system 이면 통과, 없으면 자동 설치(설정이 켜져 있으면) — 관리자 권한이 필요한 것은 UAC / pkexec / osascript
source  work/<owner-repo>/<folder>/ — git clone --depth 1 --filter=blob:none --no-checkout + sparse-checkout(그 폴더만); 다음부터는 fetch + reset(빌드 결과물은 남아 증분 빌드)
        Git 이 없으면 codeload tarball 을 스트림으로 풀며 그 폴더만 씀
build   recipe.steps 를 프로젝트 폴더에서 셸로 실행(PATH 앞에 관리형 도구), 시작 시각 이후에 생긴 산출물만 찾음
install 설치 파일(사용자 단계 'installer' — 창에서 진행) 또는 복사 설치 + 바로가기
verify  설치 목록에서 다시 찾아(최대 45초) 기록: 방법 · 위치 · 실행 파일 · 버전 · 커밋 · 트리 SHA
```

빌드 방법(`detect.recipe`): Tauri = `npm ci` → `npm run build:<os>`(있으면) 또는 `tauri build --bundles nsis | deb,appimage | app,dmg`; Electron = `build:<os>` / `dist` / `electron-builder`; .NET = `dotnet publish -c Release -o .mylauncher-out`; Rust = `cargo build --release`; Go = `go build -o .mylauncher-out/ ./...`; CMake = configure + build; Python = PyInstaller spec. 프로그램마다 **빌드 명령**과 **결과 파일 패턴**을 직접 줄 수 있습니다.

## 3. 설치 감지와 소유

- 설치 목록은 뒤에서 읽고, 마지막 목록을 `inventory.json` 에 남깁니다. 다음 실행은 새 목록을 읽을 때까지 그것으로 답합니다(`inventoryState().stale`).
- Windows: Uninstall 레지스트리(HKCU, HKLM 64/32비트)를 `reg export` 로 한꺼번에 읽고(`reg query` 는 줄마다 콘솔을 거쳐, 바쁜 컴퓨터에서 몇 분이 걸립니다) 이름으로 맞춥니다. 실행 파일은 DisplayIcon → InstallLocation 의 exe → 제거 프로그램 옆 exe 순.
- macOS: `/Applications/<이름>.app`, `~/Applications`. Linux: 설치 때 기록한 패키지 이름(dpkg/rpm) 또는 앱 이름의 패키지.
- **한 설치 항목은 한 앱의 것**: 같은 제품명을 가진 여러 폴더(MyEditor V10 / V20)가 하나의 설치를 가리키면, MyLauncher 가 기록한 앱 → 설치된 버전과 버전이 같은 앱 → 폴더 번호가 큰 앱(…MultiOS…V30) → 최근에 바뀐 앱 순으로 하나만 갖습니다(`manager.detectAll`).

## 4. 사용자 데이터

- 추천: identifier · 제품명 · 이름으로 APPDATA / LOCALAPPDATA(Windows), Application Support · Caches · Preferences · WebKit(macOS), ~/.config · ~/.local/share · ~/.cache(Linux) 에서 **있는 폴더만**. 프로그램 설치 폴더(사용자별 설치는 %LOCALAPPDATA%\<이름>)는 제외.
- 프로그램마다 `removeUserData`(제거 시 삭제)와 직접 추가한 경로(`dataPaths`)를 가집니다. 새 프로그램의 기본값은 설정 › 업데이트.
- `isSafeDataPath`: 데이터 기준 폴더 **안쪽**만, 기준 폴더 자체 · 홈 · 바탕 화면 · 문서 · 시스템 경로는 거부합니다. 거부된 경로는 로그에 남습니다.

## 5. 빌드 도구 (core/tools.js)

| 도구 | 감지 | 자동 설치 |
|---|---|---|
| Git | 관리형 `tools/git/cmd` / PATH | Windows: MinGit zip(git-for-windows 최신 릴리스), Linux: 패키지 관리자, macOS: Command Line Tools |
| Node.js | `tools/node` / PATH | nodejs.org 최신 LTS zip / tar.gz |
| Rust | `tools/rust/cargo/bin` / PATH · ~/.cargo/bin | rustup-init `-y --profile minimal`, CARGO_HOME · RUSTUP_HOME 을 도구 폴더로 |
| VC++ Build Tools (Win) | vswhere | vs_BuildTools.exe `--passive --add VCTools` (관리자) |
| WebView2 (Win) | EdgeUpdate 레지스트리 | 부트스트래퍼 `/silent /install` |
| .NET SDK | `tools/dotnet` / PATH, `--list-sdks` 가 프로젝트의 netN.0 이상인지 | dotnet-install 스크립트 `-Channel N.0` |
| Go | `tools/go/bin` / PATH | go.dev 최신 안정판 |
| CMake | `tools/cmake/bin` / PATH | Kitware 최신 릴리스 |
| Python | Python 3 를 답하는 실행 파일(Store 스텁 제외) | Windows: nuget python 패키지 + ensurepip, 그 밖: 패키지 관리자 |
| WebKitGTK 등 (Linux) | `pkg-config webkit2gtk-4.1` | apt / dnf / pacman / zypper (pkexec) |
| Xcode CLT (macOS) | `xcode-select -p` | `xcode-select --install` 후 완료까지 대기 |

Windows 에서는 설치 프로그램이 바꾼 PATH 를 레지스트리(HKLM · HKCU Environment)에서 다시 읽어, MyLauncher 를 다시 시작하지 않아도 새 도구를 씁니다.

## 6. 데스크톱 셸 · 화면

- `lib.rs` 의 `boot()` 는 창을 먼저 만들어 보이고 Node 서비스는 별도 스레드에서 띄웁니다. 렌더러는 `invoke('host_info')` 로 포트 · 토큰을 받습니다(준비될 때까지 대기). 저장된 session.json 은 `window.__MLA_SESSION__` 으로 넘겨 첫 화면이 테마 · 언어를 갖고 그려집니다.
- 설정 · 정보는 Tauri 웹뷰 창(고정 크기, 설정은 닫으면 숨김만). 웹에서는 페이지 안 대화상자.
- 도구 모음: 모든 버튼이 아이콘 + 레이블. 창이 좁아지면 컨테이너 쿼리로 두 단계(부가 버튼 → 나머지) 레이블을 숨기고 아이콘은 남깁니다. 창 최소 폭은 메뉴 바와 900px.
- 메인 창을 닫으면 Node 서비스도 끝나므로 진행 중인 작업이 있으면 확인을 받습니다. 업데이트 확인은 MyLauncher 가 실행 중일 때 동작합니다.

## 7. 테스트

`npm test` — core(압축 · 주소 · 발견 · 빌드 방법 · 데이터 안전 · 산출물 · 작업 · 저장소), manager(가짜 GitHub 로 새 프로그램 · 업데이트 · 자동 업데이트 작업 · 프로그램별 설정 · 폴더 주소 · 설치 소유), ui(번역 키 · 세션 형식 · 설정 폴더 · 버전 일치 · 메뉴 동작 처리 · 빌드 결과 경로), JSX import.
