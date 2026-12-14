# MyOfficeWorks 1.0.0 — 발표 자료 만들기 (`apps/speech`)

MyOfficeWorks 의 **발표 자료 만들기** 기능입니다. PPTX 파일을 열고 저장하는 프레젠테이션 편집기입니다. 슬라이드뿐 아니라
**포스터(가로·세로)**, **연하장·초대장 같은 카드**, **편지·안내문·증명서** 도 만듭니다.
Windows · macOS · Linux 데스크톱(Tauri 2)과 웹 브라우저에서 같은 화면으로 동작합니다.
문서는 **`.spch`** 파일로 저장합니다(이전 버전의 `.myspeech` 도 그대로 열림).

MyOfficeWorks 안에서는 따로 시작 페이지가 없습니다. MyOfficeWorks 시작 화면에서 이 기능을 고르면 곧바로 새 프레젠테이션(또는 연 파일)이 열리고,
제목 줄의 **홈** 이나 마지막 프레젠테이션을 닫으면 MyOfficeWorks 시작 화면으로 돌아갑니다. 예제는 시작 화면의 **예제** 카드에서 엽니다.
테마·언어·시작 화면·팝업 창·화면 전환은 MyOfficeWorks 시작 화면의 **공통 설정** 에 있고, 이 기능의 설정 창에는 이 기능만의 항목만 있습니다.

![주 화면](doc/images/ko/main-window.jpg)

## 주요 기능

| 영역 | 내용 |
|---|---|
| 화면 | **시작 안내 창**(도움말 › 시작 안내 창으로 열기 — 튜토리얼·예제·설명서 안내), **문서 탭**(한 창에 여러 문서, `+` 새 탭, `< >`, 다시 열기), 탐색기(슬라이드·개요·선택 창 + 이미지 라이브러리), 작업 창(서식·애니메이션·슬라이드·문서·AI·검토), 선택한 개체의 속성 바로 표시, **그리기·디자인** 메뉴, 회색조/흑백 보기, 새 창 |
| 텍스트 | 글꼴·단락·탭·눈금자 들여쓰기·텍스트 상자 옵션·대/소문자·문자 간격·형광펜·글꼴 바꾸기·글머리 기호, **텍스트 효과와 아트 텍스트**(스타일 20, 변환 33), 도형 스타일 42, 그림자·네온·반사·3차원, **수식 편집기**(LaTeX·UnicodeMath, 텍스트 안 수식, PPTX 에는 OOXML 수식으로 저장)와 **잉크 수식**(AI 인식), 서식 유지 **개요 편집기**, 서식 있는 발표자 노트, 붙여넣기 옵션, 자동 고침·자동 맞춤 옵션, 스타일 창, 날짜·슬라이드 번호 필드, 유니코드 기호 |
| 도형·그림 | OOXML 기본 도형 전체와 **도형 라이브러리**(300+), 내 도형, **채우기와 선**(그라데이션·질감·패턴·스케치 선)과 **색 팝업**(다른 색·색상환), SVG 그래픽 다시 칠하기, **그리기 탭**(펜·연필·형광펜, 잉크를 도형/텍스트/수식으로), 도형 병합·점 편집·분리, 스포이트·서식 복사기, **그림 서식 창**(수정·색·꾸밈 효과 22·투명도·그림 스타일 32), 배경 제거·색 지우개, 자르기·마스크, 그림 압축, SVG 로 저장, 사진 앨범, 스크린샷, 이미지 조정·이미지 갤러리, TIFF·HEIC·PSD·EMF·RAW 등 그림 형식, **끌어 놓기**(놓은 자리·놓기 메뉴)와 첨부 파일 개체 |
| 이미지 라이브러리 | 직접 그린 그림 648개(22분류, 이모티콘 120, 한 줄 8개 작은 타일), 한/영 검색, 즐겨찾기·최근, 끌어 놓기, 편집 가능한 도형으로 삽입 |
| 표·차트·다이어그램 | **표**: 표 스타일 82(OOXML 기본 74 + 추가 8), 테두리·표 그리기·지우개, 셀 서식·효과, 스마트 표(수식·데이터 형식·정렬·조건부 강조), 스프레드시트(XLSX) 개체·표로 붙여넣기. **차트**: 18범주 61종(지도·트리맵·폭포·상자 수염 등), 차트 디자인·요소·서식, 스프레드시트 데이터 편집(수식), .crtx 서식 파일, PPTX 에 차트 데이터(XLSX) 포함. **다이어그램 그래픽** 8종·다이어그램 그래픽 디자인·다이어그램 그래픽으로 변환, 아이콘 192개, 하이퍼링크(현재 문서·전자 메일·화면 설명) |
| 미디어 | 동영상·오디오(트리밍·페이드·책갈피·캡션·포스터 프레임), 오디오 녹음, 화면 녹화, 라이브 카메라, **3D 모델**(glb·gltf·obj·stl·fbx, 애니메이션), 슬라이드 쇼 녹화(내레이션·잉크·시간·텔레프롬프터·카메라 배경), 사운드트랙, **온라인 비디오**, 비디오 서식·미디어 압축 |
| 애니메이션 | 나타내기·강조·끝내기·이동 경로, 애니메이션 창(시간 막대·트리거), 효과 옵션, 애니메이션 복사, 전환(WebGL 포함), **변형 전환 — 개체·단어·문자 단위**, 확대/축소(Zoom), 실행 설정·실행 단추, 동적 배경 |
| 발표 | 전체 화면 쇼, 발표자 보기, 펜·형광펜·레이저, 사용자 지정 쇼, 읽기용 보기, 실시간 자막(번역), **온라인 프레젠테이션**과 휴대폰 리모컨, 예행 연습, **코치와 함께 리허설**, 발표자 보기 사용자 지정·디스플레이 바꾸기, 링크로만 이동·종료 암호 |
| 검토 | 맞춤법(영어·한국어 오프라인 사전), 문법·문체, 33개 언어 교정 언어·번역, 동의어 사전, 스마트 조회, 단어 개수, 받아쓰기, 소리 내어 읽기, **접근성 검사**(고치기 단추), 읽기 순서, 대체 텍스트, **디자인 제안** |
| 공동 작업 | 메모(@언급·답글·해결), **버전 기록**(보기·복원·비교), 같은 DB 로 **동시 편집**(자동 병합·충돌 창), 비교(적용/취소), 암호·쓰기 암호·최종본·읽기 전용, 문서 검사, 호환성 검사, 문서 속성 |
| 파일 | `.spch`(기본), PPTX `.pptx` `.ppsx` `.potx`(암호 포함) 열기·저장, `.odp` 열기·저장, `.ppt` 열기·저장, DOCX 문서·개요에서 만들기, PDF(옵션)·PNG·JPEG·GIF·TIFF·BMP·SVG·EMF·HTML·XPS·RTF·**MP4/WebM 동영상·움직이는 GIF·빌드 단계별 이미지**·개요 내보내기, DOCX 문서 유인물, 프레젠테이션 패키지, 글꼴 포함, **디자인 탭**(변형·색·글꼴·효과·배경 스타일·.thmx), 자동 저장·복구 |
| 인쇄 | 독립 인쇄 창: 프린터·매수·한 부씩·양면, 범위(사용자 지정·재구성한 쇼), 슬라이드·노트·유인물(1~9)·개요, 용지당 페이지, 컬러·회색조·흑백, 용지·여백·배율, 머리글/바닥글·워터마크, 실시간 미리 보기, 바로 인쇄, PDF, 설정을 문서에 저장 |
| DB | 라이브러리 저장·공유: **SQLite3(기본)**, MySQL, MariaDB, PostgreSQL, SQL Server — 비공개/보기/편집 공유, **파일로 저장할 때 DB에도 저장**(설정, 기본 꺼짐) |
| AI | **로컬 AI 서버(기본)**, OpenAI 호환 서버, Claude — 주제로 프레젠테이션 만들기, 다시 쓰기·줄이기·늘리기·맞춤법·번역, 발표자 노트, 요약, 제목 제안, 퀴즈, 슬라이드 정리·추가, 대화 |
| 매크로 | **개발 도구** 메뉴: 매크로 대화 상자, 매크로 편집기(구문 색·중단점·한 단계씩·직접 실행 창), 매크로 기록, 매크로 보안(보안 경고 표시줄·신뢰 문서·샌드박스·시간 제한), **BASIC 매크로 해석기**와 **JavaScript** 매크로(표준 프레젠테이션 개체 모델), 실행 설정 › 매크로 실행, `.pptm` `.ppsm` `.potm` 열기·저장(vbaProject.bin) |
| 기타 | 한국어/영어(국기 버튼)와 프로그램 테마 — 둘 다 MyOfficeWorks 공통 설정을 바꾸는 단축 단추(네 기능 모두에 적용), 템플릿 40·예제 40, 사용 설명서·튜토리얼(그림 포함) |

## 실행·빌드·테스트

사용자가 설치하는 MyOfficeWorks 설치 파일은 MyOfficeWorks 맨 위 폴더에서 `npm run build:win`(`build:mac`, `build:linux`)으로 만듭니다.
아래 명령은 이 폴더(`apps/speech`)에서 실행하며, `build:win`·`build:mac`·`build:linux` 는 이 기능만 따로 묶은 시험용 패키지
(`src-tauri/tauri.conf.json` 의 제품 이름 `MySpeechMaster`)를 만듭니다.

```bash
npm install                 # Tauri CLI
npm run web                 # 웹 판: http://127.0.0.1:5280/
npm start                   # 데스크톱 개발 실행 (Rust 빌드)
npm test                    # js · static · rust · web(E2E) · features 테스트
npm test -- js static       # 일부 분류만 (MSM_E2E_ONLY=<정규식> 으로 웹 케이스 거르기)
npm run build:win           # Windows 설치 파일 (NSIS) → 프로젝트 루트로 복사
npm run build:mac           # macOS .dmg
npm run build:linux         # Linux .deb / AppImage
npm run build:web           # 웹 서버에 올릴 정적 파일
npm run build:wasm          # Rust 코어 → src/wasm/myspeech_core.wasm
npm run docs:images         # 설명서 그림 다시 찍기 (doc/images/{ko,en}, 헤드리스 브라우저)
npm run docs:sync           # doc/ → src/help/ (앱의 도움말 창)
npm run samples             # 예제 파일 다시 만들기 → samples/ (헤드리스 브라우저)
```

## Linux·macOS 빌드와 확인

이 절의 명령과 결과 파일 이름은 이 폴더에서 이 기능만 따로 빌드할 때의 것입니다. Windows 에서는 Linux·macOS 설치 파일을 만들 수 없습니다(교차 빌드 안 됨). 각 OS 에서 저장소를 **git 으로 받아**
빌드하십시오. 폴더를 통째로 복사하면 Windows 의 `src-tauri/frontend-extra/assets` 연결(junction)이 함께 넘어가
`build.rs` 가 멈춥니다 — 복사했다면 `src-tauri/frontend-extra/` 를 지우고 빌드하십시오.

공통 준비물: Rust(rustup, stable 1.77 이상), Node.js 20 이상(빌드 중 `build.rs` 가 `node` 를 부릅니다),
그리고 코어를 WebAssembly 로 다시 만드는 `wasm32-unknown-unknown` 타깃.

### Linux (Ubuntu 22.04+ / Debian 12+)

```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev \
  libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh     # rustup (이미 있으면 생략)
source "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
# Node 20+ (예: nvm install 20, 또는 NodeSource 패키지)
npm ci
npm run build:linux
```

* 결과: `src-tauri/target/release/bundle/deb/MySpeechMaster_1.0.0_amd64.deb`,
  `src-tauri/target/release/bundle/appimage/MySpeechMaster_1.0.0_amd64.AppImage` (둘 다 프로젝트 루트로도 복사됨).
* RPM(Fedora 등)이 필요하면 `rpm` 패키지를 설치한 뒤 `npx tauri build --bundles rpm` (설정은 이미 들어 있음).
* 설치: `sudo apt install ./MySpeechMaster_1.0.0_amd64.deb` — `.spch` MIME 형식(`/usr/share/mime/packages/myspeechmaster-spch.xml`)과
  문서 아이콘이 같이 설치되고, `.spch .myspeech .pptx .ppsx .potx .pptm .ppsm .potm .odp .otp .ppt .pps .pot` 가 "다른 프로그램으로 열기"에
  등록됩니다(`src-tauri/tauri.linux.conf.json`). AppImage 는 `chmod +x` 후 바로 실행(파일 연결 없음).

### macOS (12 Monterey 이상 권장, 최소 10.15)

```bash
xcode-select --install                                   # macOS 명령줄 개발 도구
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
rustup target add wasm32-unknown-unknown aarch64-apple-darwin x86_64-apple-darwin
npm ci
npm run build:mac                 # 지금 컴퓨터의 CPU 용 .dmg
npm run build:mac:universal       # ARM64 + x86_64 하나로 (--target universal-apple-darwin)
```

* 결과: `src-tauri/target/release/bundle/dmg/MySpeechMaster_1.0.0_aarch64.dmg`
  (유니버설: `src-tauri/target/universal-apple-darwin/release/bundle/dmg/MySpeechMaster_1.0.0_universal.dmg`), 프로젝트 루트로도 복사.
* 번들 설정: `src-tauri/tauri.macos.conf.json`(최소 버전·hardened runtime·엔타이틀먼트·파일 연결, `.spch` 는
  `com.shkwon.myspeechmaster.spch` UTI 로 내보냄), `src-tauri/Info.plist`(카메라·마이크·로컬 네트워크 사용 설명 — 번들 Info.plist 에
  합쳐짐), `src-tauri/macos/entitlements.plist`(camera, audio-input, network client/server).
* **서명·공증**: 서명 없이 만든 앱은 다른 macOS 컴퓨터에서 "손상됨"으로 막힙니다. 배포하려면 Developer ID 인증서를 키체인에 넣고
  `APPLE_SIGNING_IDENTITY="Developer ID Application: 이름 (TEAMID)"` 와 공증용 `APPLE_ID` · `APPLE_PASSWORD`(앱 암호) · `APPLE_TEAM_ID`
  (또는 `APPLE_API_ISSUER` · `APPLE_API_KEY` · `APPLE_API_KEY_PATH`)를 환경 변수로 준 뒤 빌드하면 Tauri 가 서명·공증·스테이플까지 합니다.
  자기 컴퓨터에서만 시험할 때는 `APPLE_SIGNING_IDENTITY=-` (애드혹 서명 — 엔타이틀먼트가 들어가 카메라·마이크가 동작)로 빌드하고,
  내려받은 파일이면 `xattr -cr /Applications/MySpeechMaster.app` 으로 격리 속성을 지우십시오.
* **권한 확인 창**: 라이브 비디오·녹음·쇼 녹화·받아쓰기를 처음 쓸 때 macOS 가 카메라/마이크 허용을 묻습니다(거절했다면
  시스템 설정 › 개인정보 보호 및 보안 › 카메라/마이크 에서 켬). 온라인 프레젠테이션을 처음 시작하면 방화벽이 "들어오는 연결 허용"을 묻습니다 — 허용해야
  같은 네트워크의 기기가 접속합니다.

### 설치 후 확인할 것 (Linux·macOS 공통)

1. **파일**: 새 문서 → 저장(`.spch`) → 닫고 파일 관리자에서 더블클릭으로 다시 열기. 열려 있는 상태에서 다른 `.spch`
   를 더블클릭해도 탭으로 열리는지(macOS).
2. **PPTX**: `.pptx` 열기·편집·`.pptx` 로 내보내기 후 다시 열기, `.odp` · `.ppt` 열기, 암호 걸린 `.pptx`.
3. **인쇄**: 파일 › 인쇄 → 인쇄 — Windows 와 달리 프린터 목록·양면·매수는 **OS 인쇄 창**에서 고릅니다(인쇄 대화 상자는 열린 채로 남음).
   "PDF 로 내보내기"는 슬라이드 그림(150 dpi)으로 만든 PDF 입니다(Windows 는 WebView2 벡터 PDF).
4. **음성 인식**: 실시간 자막·받아쓰기의 WinRT 음성 인식은 Windows 전용입니다. 설정 › 언어 교정에서 Whisper 엔진과 주소
   (OpenAI 호환 `…/v1/audio/transcriptions`, 예: 로컬 `faster-whisper-server` 나 `whisper.cpp` 서버)와 키·모델을 넣고 자막이 나오는지 확인.
5. **온라인 프레젠테이션 / 리모컨**: 온라인 프레젠테이션… → 온라인 프레젠테이션 시작 → 표시된 `http://<내 IP>:8730…` 주소를 같은 LAN 의 휴대폰·다른 PC 브라우저에서 열기,
   `/remote?pin=…` 리모컨으로 넘기기. 접속이 안 되면 방화벽(macOS 방화벽, Linux `ufw allow 8730:8760/tcp`)을 확인.
6. **카메라·마이크**: 라이브 비디오, 오디오 녹음, 슬라이드 쇼 녹화. Linux 는 WebKitGTK 가 GStreamer 로 장치를 열므로
   `gstreamer1.0-plugins-good` · `gstreamer1.0-pipewire`(또는 `-pulseaudio`)가 필요할 수 있습니다.
7. **창**: 메뉴 막대를 끌어 창 이동, 우하단 표시로 크기 변경, 메뉴·드롭다운이 창 밖으로 펼쳐지는지, 발표자 보기(두 모니터).
8. **DB 라이브러리**: 설정 › 데이터베이스 — 기본 SQLite(`~/Documents/MySpeechMaster/library.db`)에 저장·불러오기.

Windows 전용이라 Linux·macOS 에서는 동작하지 않는 것: WinRT 실시간 음성 인식(→ Whisper 주소), 프린터 직접 인쇄·양면·흑백 지정(→ OS 인쇄 창),
"사용 가능한 창" 스크린샷 목록(→ 브라우저 화면 선택 창), EMF/WMF 그림 변환.

### 서버 DB 4종을 Docker 로 직접 확인하기

`src-tauri/src/db.rs` 의 `server_databases_from_the_environment` 테스트는 환경 변수 `MYSPEECH_TEST_MYSQL` · `MYSPEECH_TEST_MARIADB` ·
`MYSPEECH_TEST_POSTGRES` · `MYSPEECH_TEST_MSSQL` 중 설정된 것마다 서버에 접속해 임시 DB(`myspeech_test_<시각>_<pid>`)를 만들고,
앱과 같은 코드로 저장(300 KB)·불러오기·목록·충돌·버전·접속자·공유·삭제를 해 본 뒤 DB 를 지웁니다. 값의 형식은
`host|port|user|password` 입니다(암호에 `|` 를 쓰지 마십시오). 계정에 DB 생성·삭제 권한이 있어야 합니다. 변수가 없으면 그 DB 는 건너뜁니다.

```bash
# MySQL 8 (3306), MariaDB 11 (3307), PostgreSQL 16 (5432), SQL Server 2022 (1433)
docker run -d --name msm-mysql    -e MYSQL_ROOT_PASSWORD=msmtest -p 3306:3306 mysql:8
docker run -d --name msm-mariadb  -e MARIADB_ROOT_PASSWORD=msmtest -p 3307:3306 mariadb:11
docker run -d --name msm-postgres -e POSTGRES_PASSWORD=msmtest -p 5432:5432 postgres:16
docker run -d --name msm-mssql    -e ACCEPT_EULA=Y -e 'MSSQL_SA_PASSWORD=Msm_Test_2026' -p 1433:1433 \
  mcr.microsoft.com/mssql/server:2022-latest
# 서버가 뜰 때까지 20~30초 기다린 뒤 (docker logs -f msm-mssql 에서 "ready for client connections")

export MYSPEECH_TEST_MYSQL='127.0.0.1|3306|root|msmtest'
export MYSPEECH_TEST_MARIADB='127.0.0.1|3307|root|msmtest'
export MYSPEECH_TEST_POSTGRES='127.0.0.1|5432|postgres|msmtest'
export MYSPEECH_TEST_MSSQL='127.0.0.1|1433|sa|Msm_Test_2026'
cd src-tauri
cargo test server_databases_from_the_environment -- --nocapture

# 정리
docker rm -f msm-mysql msm-mariadb msm-postgres msm-mssql
```

PowerShell 에서는 `$env:MYSPEECH_TEST_MYSQL = '127.0.0.1|3306|root|msmtest'` 처럼 설정합니다. 하나만 시험하려면 그 변수만 설정하십시오.
`npm test -- rust` 도 같은 변수를 그대로 읽습니다(설정돼 있으면 서버 DB 까지 시험). SQL Server 는 자체 서명 인증서를 그대로 믿고(`trust_cert`),
MySQL·MariaDB·PostgreSQL 은 TLS 를 가능하면 씁니다.

#### English summary

* **Linux (Ubuntu/Debian)**: `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`,
  install rustup + `rustup target add wasm32-unknown-unknown`, Node 20+, then `npm ci && npm run build:linux` →
  `.deb` and `.AppImage` under `src-tauri/target/release/bundle/` (copied to the project root). RPM: `npx tauri build --bundles rpm`.
* **macOS**: the command-line developer tools (`xcode-select --install`), rustup with `wasm32-unknown-unknown aarch64-apple-darwin x86_64-apple-darwin`, `npm ci`,
  `npm run build:mac` (host CPU) or `npm run build:mac:universal` (`--target universal-apple-darwin`). Sign/notarize with
  `APPLE_SIGNING_IDENTITY` + `APPLE_ID`/`APPLE_PASSWORD`/`APPLE_TEAM_ID` (or the `APPLE_API_*` key variables); for local tests use
  `APPLE_SIGNING_IDENTITY=-` and `xattr -cr` on the app. Camera/microphone/local-network prompts come from `src-tauri/Info.plist`;
  entitlements are in `src-tauri/macos/entitlements.plist`.
* **After installing**: open/save `.spch` (also by double-click), PPTX/ODP/PPT round trips, printing (system print dialog; PDF export is a
  picture PDF), speech via a Whisper-compatible endpoint (WinRT speech is Windows-only), Present Online on the LAN (ports 8730–8760), camera/mic,
  window drag/resize and menus, the SQLite library.
* **Server databases**: start MySQL 8 / MariaDB 11 / PostgreSQL 16 / SQL Server 2022 with the `docker run` lines above, set
  `MYSPEECH_TEST_MYSQL|MARIADB|POSTGRES|MSSQL='host|port|user|password'`, then `cd src-tauri && cargo test server_databases_from_the_environment -- --nocapture`.

## 구조

* `core/` — Rust 코어(`myspeech-core`): `.spch` 묶기·풀기, PPTX·OpenDocument 가져오기·내보내기(암호 포함). 데스크톱에서는 네이티브로,
  웹에서는 WebAssembly(`src/wasm/myspeech_core.wasm`, `npm run build:wasm`)로 같은 코드가 동작합니다.
* `src-tauri/` — Tauri 셸: 창(메인·메뉴 오버레이·대화 상자 창·청중·발표자), 파일·복구·글꼴·모니터, 인쇄·PDF(WebView2), DB(sqlx + tiberius), AI 프록시, 화면 캡처, 음성 인식, 온라인 프레젠테이션 서버.
* `src/` — 화면(번들러 없는 ES 모듈): `js/core`(모델·실행 취소·문자열·세션), `js/render`(렌더러·도형·차트·아이콘·텍스트 효과), `js/editor`(캔버스·패널·메뉴·대화 상자·탭·단독 실행용 시작 페이지), `js/suite`(MyOfficeWorks 연결: 홈·기능 바꾸기·공통 테마와 언어·공통 설정 열기), `js/show`(쇼 엔진·발표자 보기), `js/io`(파일·인쇄·내보내기), `js/media`(미디어·3D·녹화·동영상 내보내기), `js/pictures`(그림 서식), `js/imglib`(이미지 라이브러리), `js/proof`(검토·언어·음성·접근성·디자인 제안·코치), `js/db`(라이브러리·공동 작업·버전·보호), `js/ai`, `js/content`(테마·템플릿·예제).
* `assets/` — 프로젝트 루트의 공용 자산: 앱 아이콘(`icon.svg` `icon.png` `icon.ico`), `.spch` 문서 아이콘(`document.svg`), 맞춤법·동의어 사전(`dict/`, 사용권 파일 포함 — 한국어 사전은 GPL-3.0).
* `samples/` — 프로젝트 루트의 예제 프레젠테이션 40종(실제 파일, 저장소에 포함): `<id>.ko.spch`·`<id>.en.spch`, 첫 슬라이드 미리보기 `thumbs/<id>.<ko|en>.png`,
  목록 `index.json`(범주·한/영 제목·설명·크기·슬라이드 수·파일 이름). 앱(도움말 › 예제 프레젠테이션)은 이 파일을 읽어 제목 없는 사본으로 엽니다.
  MyOfficeWorks 시작 화면의 **예제** 카드는 이 폴더가 아니라 MyOfficeWorks 맨 위 폴더의 `samples/speech`(20종)를 씁니다.
  `npm run samples` 가 `src/js/content/samples.js` 생성기로 다시 만듭니다. 웹 서버(`server.js`)는 `/samples` 로, 웹 빌드는 `dist-web/samples` 로,
  데스크톱 빌드는 `src-tauri/build.rs` 가 `frontend-extra/samples` 링크로 묶어 `./samples` 에 넣습니다(설치본에 포함).
* `doc/` — 사용 설명서·튜토리얼(한국어 `UsersGuide.md` `Tutorial.md`, 영어 `UsersGuide.en.md` `Tutorial.en.md`, 그림 `doc/images/{ko,en}`). 앱의 도움말 창은 이 문서를 보여 줍니다.
* `tests/` — `unit/`(Node), `static/`(문자열·아이콘·id·파일·문서 그림 검사), `e2e/`(헤드리스 브라우저).

자세한 설계는 [Architecture.md](Architecture.md), 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md) / [doc/Tutorial.md](doc/Tutorial.md) 를 보십시오.

© 2026 SHKWON
