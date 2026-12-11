# MyYOLOWorks

Windows · macOS · Linux · 웹에서 쓰는 UML 모델링 프로그램입니다. StarUML처럼 **모델 기반**으로 UML 2 다이어그램 15종과 ER · 순서도 · 데이터 흐름 · SysML · BPMN · C4 · 마인드맵 · 와이어프레임 · 클라우드 · 네트워크 · 간트 차트 · WBS · 타임라인 · ArchiMate · 사용자 스토리 맵 · 고객 여정 지도 · JSON · YAML · EBNF · 정규식 다이어그램을 그리고, 요구사항을 추적하고, 모델을 검증하고, BPMN 프로세스를 시뮬레이션하고, 코드를 만들고(코드 생성), 거꾸로 소스 코드를 모델로 읽어 들입니다(역공학). 빌드 도구 없이 브라우저에서 바로 도는 JavaScript(ES 모듈) UI와 Tauri 2(Rust) 백엔드로 만들었고, 빌드·시험·문서 생성은 모두 Rust(`cargo xtask`)로 합니다. **Node.js는 필요 없습니다.**

![아이콘](assets/icon-256.png)

- 버전: 1.0.2
- 사용법: [UsersGuide.md](UsersGuide.md) (English: [UsersGuide.en.md](UsersGuide.en.md))
- 구조: [ARCHITECTURE.md](ARCHITECTURE.md)
- 튜토리얼 문서: [docs/tutorial/README.md](docs/tutorial/README.md). 튜토리얼 동영상은 `cargo xtask tutorial video`로 `docs/video/MyYOLOWorks-Tutorial.mp4`(+ 장 목록 `MyYOLOWorks-Tutorial.json`)를 만듭니다. 동영상과 장 목록은 저장소에 함께 들어 있습니다. 앱에서는 시작 화면의 **사용 설명서 · 튜토리얼 문서 · 튜토리얼 동영상** 단추가 각각 별도의 창을 엽니다.

## 주요 기능

### 모델과 다이어그램

- **모델과 뷰를 나눔** — 요소는 모델에 한 번만 있고, 여러 다이어그램에 뷰로 나타납니다. 뷰만 지우기 / 모델에서 지우기
- **모델 탐색기** — 프로젝트 › 모델 › 패키지 › 요소 트리, 검색, 끌어서 옮기기, 탐색기에서 다이어그램으로 끌어 놓기
- **편집기** — 속성 · 구성원(속성·오퍼레이션·리터럴·매개변수) · 문서 · 스타일 탭에서 선택한 요소를 바로 편집
- **다이어그램 40종** — UML 15종(클래스 · 패키지 · 객체 · 복합 구조 · 컴포넌트 · 배치 · 프로파일 · 유스케이스 · 시퀀스 · 커뮤니케이션 · 타이밍 · 인터랙션 개요 · 정보 흐름 · 상태 머신 · 액티비티), ER, 순서도, 데이터 흐름, SysML 4종, BPMN, C4, 마인드맵, 와이어프레임, 클라우드(AWS · Azure · GCP) · 네트워크, 프로젝트(간트 차트 · WBS · 타임라인), ArchiMate 3, 애자일·UX(사용자 스토리 맵 · 고객 여정 지도), 데이터(JSON · YAML · EBNF · 정규식)
- **템플릿 25종**과 "온라인 쇼핑몰" 예제 프로젝트(다이어그램 40개, 한국어/영어)

### 그리기

- 다이어그램 종류마다 맞는 **도구 상자**, 요소 위의 **빠른 단추**와 **관련 요소 추가**(이웃 요소를 관계와 함께 만들기)
- **빠른 편집** — 요소를 두 번 눌러 `+name: Type`, `+op(a: int): void` 같은 한 줄 문법으로 이름·속성·오퍼레이션을 한꺼번에 고침
- 시퀀스 메시지 번호와 활성 막대 자동, 결합 프래그먼트 12종, 상태·전이의 트리거 [가드] / 효과, 액티비티 파티션, ER 까마귀발 표기
- **마인드맵** — MindManager처럼 `Tab` · `Enter`로 하위·다음 토픽, 자동 배치(맵 · 오른쪽 · 왼쪽 · 아래로 · 자유), 가지 접기(`Ctrl+.`), 모양 · 표식 · 우선순위 · 진행률 · 기한, 관계선 · 경계 · 떠 있는 토픽, **정렬 › 마인드맵** 메뉴, 오른쪽 패널의 **개요** 탭(들여쓴 토픽 목록, 텍스트·Markdown으로 복사, 들여쓴 글로 하위 토픽 추가)
- **사용자 스토리 맵**(활동 · 단계 · 스토리 카드의 MoSCoW 우선순위 · 스토리 포인트 · 상태, 릴리스 띠, 의존)과 **고객 여정 지도**(페르소나 · 여정 단계 · 행 · 터치포인트 · 카드 · 감정과 감정 곡선) — Visual Paradigm 방식
- 관계 끌기(허용되지 않는 관계는 막음), 선 모양(직각 · 직선 · 곡선), 꺾임점, 끝 레이블(역할·다중성)
- 잘라내기 · 복사 · 붙여넣기, 실행 취소/다시 실행, 맞춤·분배, 자동 레이아웃, 확대(`Ctrl+휠`)와 미니맵
- 위쪽·왼쪽 **눈금자**(다이어그램 좌표, 포인터 위치), 선 **격자**(5칸마다 진한 선, 확대·축소에 따라 커지고 작아지다가 임계점에서 5배 촘촘하게/성기게 다시 그림)
- **스텐실** — 왼쪽 패널 위의 **도구 | 스텐실** 단추로 바꿈. 도형 88개(기본 도형 · 별·폭발 · 화살표 · 기호 · 입체·사물 · 말풍선 — 모두 지금 **색 구성**의 색으로 그림), 이모티콘 320개(8묶음), 아이콘 240개(15묶음), **내 그림**(ICO · BMP · PNG · GIF · AVIF · WEBP · SVG 파일). 묶음마다 접고 열기, 모두 펼치기/접기, 이름(한국어·영어)으로 찾기, 누르면 화면 가운데에·끌면 놓은 자리에. 칸은 한 줄에 여덟 개씩 패널 폭을 꽉 채우고, 묶음마다 8의 배수라 빈 칸이 없습니다
- **입력 도구 13종** — 모든 다이어그램의 도구 상자에 말풍선 · 메모지 · 제목 · 목록 · 표 · 코드 블록 · 배지 · 인용 · 구분선 · 진행 막대 · 별점 · 이모티콘 · 도형. 모양·꼬리 방향·색·제목 수준·목록 모양·머리글 행/열·줄 번호·진행률·별 개수 같은 속성은 오른쪽 **속성** 패널에서 바꾸고 실행 취소됩니다

  ![스텐실 패널](docs/images/stencils-panel.png) ![입력 도구](docs/images/input-tools.png)

- **다이어그램 배경** — 다이어그램마다 자기 배경: 색 · 그림(채우기 · 맞추기 · 바둑판식 · 가운데 · 늘이기, 2560 px로 줄여 프로젝트에 저장) · 무늬 10가지(무늬 색 · 크기), 층마다 불투명도 0–100 %. 편집 화면 · 미니맵 · 그림/SVG/PDF 내보내기 · 인쇄 · 발표 · 문서에 똑같이 나오고 `.myuml` · `.mdj`에 저장

### 모델 도구

- **모델 검증** — 34개 규칙(이름 없음, 중복 이름, 순환 일반화, 다중성 형식, 시작 의사 상태, 기본 키, 중복 열·엔터티, 열 타입, 외래 키 타입, 관계의 외래 키, 날짜·문법, 충족·검증되지 않은 요구사항, 중복 요구사항 ID …), 결과에서 요소로 이동
- **BPMN 프로세스 시뮬레이션** — 토큰이 시퀀스 흐름을 따라 움직이는 애니메이션(재생 · 한 단계 · 처음부터 · 속도 0.5–4×), 게이트웨이 종류별 분기·합류, 교착과 끝나지 않는 반복 표시, **100회 분석**(완료 · 교착 · 반복 초과 횟수, 요소별 도달 비율, 도달하지 않는 요소·쓰이지 않는 흐름). 모델은 바꾸지 않음
- **문제 패널** — 다이어그램 아래(`Ctrl+J`)에서 모델을 백그라운드로 계속 검사해 오류·경고를 경로·종류·다이어그램과 함께 보여 주고, 누르면 그 요소로 이동하며 다이어그램의 뷰에 **!** 표시
- **요구사항 관리** — ID 자동 번호, 종류 · 상태 · 우선순위 · 난이도 · 안정성 · 위험 · 검증 방법 · 버전 · 작성자 · 단계, **요구사항 목록**(정렬 · 거르기 · 표에서 상태·우선순위 편집 · CSV), **추적 매트릭스**(행·열 요소 종류와 패키지, 관계 종류, 칸을 눌러 관계 만들기·지우기, 실행 취소, 관계 없는 행 표시, 복사 · CSV)
- **기준선과 비교** — 모델(또는 패키지) 스냅숏을 `.myuml` 안에 보관, 현재 모델·다른 파일과 비교(추가 · 삭제 · 변경 나무, 필드별 이전/현재), 요소 복원(실행 취소 가능), 기준선을 `.myuml`로 내보내기
- **문서 생성** — 템플릿 5종(전체 모델 · 요구사항 명세 · 설계 · 유스케이스 명세 · 데이터 사전), 구성 항목 선택, 한국어/영어, **Word (.docx)** · PDF · HTML
- **찾기** — 이름 · 문서 · 종류 · 타입으로 모델 전체 검색
- **코드 생성** — Java · C# · C++ · Python · TypeScript · Kotlin · PHP와 **SQL DDL**(MySQL/MariaDB · PostgreSQL · SQLite · SQL Server · Oracle), 미리 보기, 폴더 또는 ZIP
- **역공학** — Java · C# · C++ · Python · TypeScript · Kotlin · PHP 소스와 SQL DDL 파일·폴더를 읽어 클래스·인터페이스·열거형·관계와 클래스 다이어그램(SQL은 ER 다이어그램)을 만듦. C++는 `.h` · `.hpp` · `.hh` · `.hxx` · `.cpp` · `.cc` · `.cxx`의 네임스페이스·클래스·구조체·공용체·열거형·접근 구역·필드·메서드(순수 가상 → 추상)·생성자·기반 목록을 읽음
- **PlantUML 가져오기·내보내기** — 모든 UML 다이어그램(클래스 · 객체 · 패키지 · 프로파일 · 유스케이스 · 컴포넌트 · 배치 · 복합 구조 · 시퀀스 · 액티비티 새/옛 문법 · 상태 · 타이밍 · ER)과 `@startmindmap` · `@startgantt` · `@startwbs` · `@startchronology` · ArchiMate · `@startnwdiag` · `@startjson` · `@startyaml` · `@startebnf` · `@startregex` · `@startsalt`(와이어프레임), 전처리기(`!define` · `!$변수` · `!if`), 종류별 예제, 가져오기 경고 목록
- **Mermaid 가져오기·내보내기** — 클래스 · 시퀀스 · 순서도 · ER · 상태

### 파일과 연동

- `.myuml` 프로젝트(예전 `.muml`도 열림), `.mumlt` 템플릿, `.mfj` 모델 조각(UTF-8 JSON), 저장은 임시 파일에 쓴 뒤 바꿔치기, 자동 저장(데스크톱)
- **StarUML** `.mdj` 열기·저장
- **XMI 2.x** — Enterprise Architect · MagicDraw · Papyrus XMI 열기(`.xmi` · `.xml` · `.uml`, 다이어그램 위치 포함), Enterprise Architect용 XMI 2.5(다이어그램 포함)와 모델만 있는 XMI 2.5 내보내기
- 내보내기 — 그림(PNG · JPEG · WebP · BMP · TIFF · SVG, 배율 1~3배, 투명 배경), 모든 다이어그램을 그림 ZIP으로, PDF(모든 다이어그램), **HTML 문서** · **Markdown 문서**(모델 전체의 설명서)
- **데이터베이스에 저장·열기**(데스크톱) — SQLite · MariaDB · MySQL · PostgreSQL · SQL Server(MSSQL). 설정 › 데이터베이스에서 연결하면 저장(Ctrl+S)이 파일과 DB에 함께 저장
- **한 번에 프로젝트 하나** — 프로젝트 이름은 제목 표시줄(프로그램 이름·버전 옆, 고정 폭, 길면 …), 다이어그램 위 한 줄에는 **다이어그램마다 탭 하나**만(넘치면 ‹ ›). 끝의 **+** 는 **새 다이어그램 창**(묶음·설명 카드·검색)을 열어 고른 다이어그램 하나만 추가하고, 빈 새 프로젝트도 이 창에서 첫 다이어그램을 고름. 새로 만들기·열기·최근 파일·끌어다 놓기·DB 열기는 지금 프로젝트를 대신하고, 저장하지 않은 변경이 있으면 먼저 물음(끝낼 때도)
- 최근 파일·폴더, **끌어다 놓기**
- **인쇄** — 미리 보기, 다이어그램 범위, 용지·방향·여백, 한 장에 맞추기

### 화면과 사용 편의

- **테마** — 다크 20 · 라이트 20 · 사용자 정의 · 시스템 설정, **다이어그램 색 구성** 4가지(클래식 · 파스텔 · 청사진 · 어두운). 테마를 바꾸면 다이어그램 배경·색도 새 테마를 따릅니다
- **한국어/영어** — 툴바의 국기 버튼, 백엔드 메시지까지 전환
- **시작 페이지** — 옮기고 크기를 바꾸는 카드 보드: 바로 가기, 템플릿, 최근 파일·폴더, **예제 프로젝트 40개**, 테마 40가지, **화면 전환 효과**(16가지·속도·팝업 효과), **움직이는 배경 24가지**(모두 다이어그램)
- **컬러 아이콘·빠른 툴팁** — 모든 아이콘이 고유한 색을 갖고, 설명은 약 0.1초 만에 뜹니다
- **메뉴** — 한 메뉴 안에 같은 아이콘이 두 번 나오지 않음(같은 아이콘을 쓰는 순서도 기호·게이트웨이·위젯 등은 도형을 작게 그려 보여 줌, 색 구성은 색 견본). 긴 이름은 메뉴를 넓히지 않고 두 줄로 나뉨(넘치면 …, 전체는 툴팁)
- **다이어그램 아이콘** — UML 외 모든 다이어그램에 기본 아이콘 240개(15묶음 × 16)와 내 아이콘을 넣습니다. 아이콘 창은 묶음마다 한 줄에 16개씩 두 단으로 모두 한 화면에 보여 줍니다

  ![아이콘 창](docs/images/icon-window.png)
- **색 구성 40가지** — 다이어그램에 밝은 20 · 어두운 20가지 색 구성
- **바로 인쇄** — 탭 없는 인쇄 창, 프린터 선택, Windows 에서는 시스템 인쇄 창 없이 출력
- **튜토리얼** — 실제 프로그램을 움직이며 71단계로 모든 기능을 보여 줌(자동 재생, 장 고르기)
- **문서 창** — 시작 화면의 **사용 설명서 · 튜토리얼 문서 · 튜토리얼 동영상** 단추(그리고 도움말 메뉴)가 각자의 OS 창을 엶: 장으로 이동, 한국어/English, 문서에서 찾기(`Ctrl+F`), 인쇄, 브라우저로 열기, 테마 색; 동영상은 재생 속도(0.5–2×) · 전체 화면 · 장 표시와 장 목록. 문서마다 창 하나(다시 고르면 그 창이 앞으로), 위치·크기 기억, 주 창과 함께 닫힘. 웹에서는 새 탭
- **3D 화면 전환과 팝업 효과** — 시작 화면 ↔ 편집 화면이 바뀔 때와 팝업 창이 뜨고 닫힐 때 카드 뒤집기 · 큐브 · 회전목마 · 문 열기 · 책장 넘기기 · 접기 · 줌 같은 3D 효과 14가지(+ 무작위 · 없음). 팝업 효과는 창 안의 내용이 아니라 **창 자체**에 적용됩니다. 설정 › **화면 전환** · **팝업 창** 탭에서 효과 · 속도(아주 느리게 ~ 아주 빠르게, 또는 ms) · 속도 곡선 · 원근을 고르고, 팝업마다 따로 정할 수 있으며 미리 보기가 있습니다

  ![화면 전환](docs/images/screen-change.png)

- **설정** — 일반 · 시작 화면 · 테마 · 글꼴 · 배경 · 화면 전환 · 팝업 창 · 다이어그램 · 데이터베이스 · 최근 기록 · 단축키, 다음 실행에 다시 쓰임
- 접을 수 있는 패널, 상태 표시줄, **메뉴와 팝업은 독립 창**(메인 창과 함께 닫힘, ▸ 하위 메뉴는 포인터를 올리면 그 줄 옆에 열리고 `→` · `Enter`로 열고 `←` · `Esc`로 닫음), 오류 팝업(내용 복사), 심각한 오류는 `crash.log`
- **여러 개 동시 실행** — 실행할 때마다 창이 하나씩 열림(다른 창과 겹치지 않게 비켜 열리고, 지난 세션 복원은 첫 창만), 타이틀 바에 `MyYOLOWorks v1.0.2`, 창 위치·크기 기억, 프레젠테이션 모드

## 빠른 시작

필요: **Rust 1.80+** (stable), 설치 파일을 만들 때는 **Tauri CLI**(`cargo install tauri-cli`), 각 OS의 Tauri 준비물(Windows: WebView2·MSVC, Linux: webkit2gtk-4.1, macOS: Xcode CLT). Node.js · npm은 쓰지 않습니다.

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
| `clean.cmd` · `clean.sh` | 빌드·시험 산출물과 Rust 빌드 폴더를 모두 지움 (Rust 없이도 동작) |

## 빌드

```bash
cargo xtask build win      # Windows NSIS 설치 파일  → release/MyYOLOWorks-Setup-1.0.2.exe (+ 프로젝트 루트에 사본)
cargo xtask build mac      # macOS .app + .dmg       → release/
cargo xtask build linux    # .deb · .rpm · .AppImage → release/
cargo xtask build all      # 지금 OS에서 만들 수 있는 전부
cargo xtask build web      # 웹 빌드 → dist/ (아무 정적 웹 서버에 올리면 됨)
cargo xtask docs           # UsersGuide*.md · docs/tutorial/README*.md → docs/*.html
cargo xtask icons          # assets/*.svg → 앱·문서 아이콘과 설치 프로그램 그림
cargo xtask samples        # samples/ 예제 다시 만들기
cargo xtask clean          # 빌드·시험 산출물 지우기: dist/ · src-tauri/gen/ · test-results/ · 루트 *.log
cargo xtask clean --all    # 위 + src-tauri/target/ · release/ · 루트 설치 파일 사본
```

`clean`에 `--dry-run`을 붙이면 지우지 않고 지울 목록만 보여 줍니다. 파일이 사용 중이라 못 지우면 앱·개발 서버·시험을 닫고 다시 실행합니다.

Tauri는 교차 빌드를 하지 않으므로 각 OS 설치 파일은 그 OS에서 만듭니다. 설치 파일은 `release/`에 만들어지고 프로젝트 루트에도 사본이 놓입니다. 설치 파일에는 사용 설명서(HTML, 한국어·영어)와 그 그림(`docs/images/`), 튜토리얼 문서와 그림, 튜토리얼 동영상(`docs/video/`, 만들어 두었을 때), 예제가 함께 들어갑니다. `docs/video/` 폴더는 동영상이 없어도 저장소에 있으므로(`.gitkeep`) 새로 받은 소스도 그대로 빌드됩니다.

### Windows 설치 프로그램

- 설치 시작 시 **한국어/영어**를 고릅니다.
- 설치는 **하나만** 있습니다. 이전 설치(현재 사용자용·컴퓨터 전체용, 어느 버전이든)가 있으면 첫 화면 전에 **"이전 프로그램을 완전히 삭제하고 다시 설치할까요?"** 라고 먼저 묻습니다. **예**: 이전 프로그램과 그 바탕 화면·시작 메뉴 바로가기를 지운 뒤 새로 설치합니다(실행 중인 MyYOLOWorks 창을 모두 닫고 — 몇 개든, 닫기 전에 묻습니다 — 이전 제거 프로그램을 조용히 실행하고 폴더를 지움). **아니오**: 아무것도 바꾸지 않고 설치를 그만둡니다.
- 이전 설치나 사용자 데이터가 있으면 이어서 **"이전에 사용하던 사용자 데이터(설정, 최근 파일·폴더, 열린 프로젝트 목록, 데이터베이스 연결, 배경 그림, 튜토리얼 기록, 창 위치)를 삭제할까요?"** 라고 설치 언어로 묻습니다. **예**: `%APPDATA%\com.shkwon.myyoloworks`와 `%LOCALAPPDATA%\com.shkwon.myyoloworks`(WebView2 프로필)를 지웁니다. **아니오**: 사용자 데이터는 그대로 두고 **설정만 기본값으로** 되돌립니다(설치 후 첫 실행 때 한 번). **취소**: 아무것도 바꾸지 않고 설치를 그만둡니다. 조용한 설치(`/S`)는 묻지 않고 이전 설치를 지우며 데이터를 둡니다.
- **바로가기** 페이지에서 **바탕 화면에 바로가기 만들기**와 **시작 메뉴에 바로가기 만들기 (사용 설명서 포함)**를 고릅니다(둘 다 처음에 켜짐). 시작 메뉴 바로가기를 끄면 시작 메뉴 폴더 페이지는 건너뜁니다.
- `.myuml`(프로젝트, "MYUML" 문서 아이콘 `src-tauri/icons/project.ico`)과 `.mumlt`(템플릿)를 **각자의 문서 아이콘**으로 등록합니다. 파일을 두 번 클릭하면 MyYOLOWorks에서 열립니다.
- 사용 설명서와 튜토리얼 문서를 설치 폴더의 `docs`에, 튜토리얼 동영상과 장 목록을 `docs/video`에, 예제를 `samples`에 넣습니다.
- 현재 사용자용 설치(관리자 권한 불필요). macOS는 .dmg, Linux deb/rpm은 MIME 형식과 문서 아이콘을 등록합니다.

## 테스트

```bash
cargo xtask test                         # 전체 (설치 파일 빌드 제외)
cargo xtask test --quick                 # JS + 기능 비교 + 패키징 + Rust 단위 테스트만 (창·브라우저 없이)
cargo xtask test --only js,rust          # 골라서 (--skip desktop 으로 빼기도 가능)
cargo xtask test --only conformance      # StarUML · Enterprise Architect · PlantUML 기능 비교만
cargo xtask test --only web --filter 스텐실   # 이름에 글자가 들어간 시험만
cargo xtask test --installer             # 설치 파일 빌드·검사까지
```

분류: **JS 단위 · 기능 비교 (StarUML · Enterprise Architect · PlantUML) · 패키징/아이콘/문서 · Rust 단위 · DB 통합 · E2E 웹 · E2E 데스크톱 GUI · 튜토리얼 · 설치 프로그램**.

- 출력은 모두 영어입니다. 실행 중에는 테스트마다 ✔/✖/○와 실행 시간이 색으로 표시되고, 끝나면 분류별 결과 표와 요약표가 세로로 줄을 맞춰 나오며, 실패하면 이유를 한 줄로 보여 줍니다.
- 결과는 `test-results/results.json`에도 저장됩니다.
- DB 통합 테스트는 `test/db.local.json`(`.gitignore`로 제외, 비밀번호가 들어갈 수 있음)의 MariaDB/MySQL · SQL Server("mssql") 서버를 쓰고(없으면 건너뜀), PostgreSQL은 주소가 없으면 임시 서버를 띄웁니다.
- E2E는 실제 앱(데스크톱: WebView2, 웹: 헤드리스 Edge/Chrome)을 CDP로 조작하며, 사용자의 설정·창 위치·데이터는 건드리지 않습니다(전용 폴더 사용).
- 기능 비교(`conformance`, `test/conformance/*.test.js`)는 StarUML · Enterprise Architect · PlantUML의 기능 점검표로, 기능 하나가 테스트 하나입니다. `cargo xtask test --only conformance`로 따로 돌립니다.
  - `staruml.test.js`: StarUML의 모든 다이어그램 종류(UML 15종, ERD, 순서도, DFD, SysML 4종, BPMN, C4, 마인드맵, 와이어프레임, AWS · Azure · GCP)와 도구 상자, 모든 도구가 그리기·잇기·렌더링되는지에 더해, 다이어그램마다 사용자가 그리듯이(`createNode` / `createEdge`) 작은 다이어그램을 그려 SVG에 그 표기(이름, «스테레오타입», 다중성, 가드, 화살촉·마름모·점선)가 있는지 확인합니다. 빠른 편집 파서, 모델 탐색기 이동·순서·삭제, 서식 옵션(속성 숨기기, 스테레오타입 표시 방식, 가시성, 줄 바꿈, 선 모양), 자동 레이아웃, 모델 조각, 언어별 코드 생성과 역공학, HTML · Markdown 문서, 검증 규칙도 하나씩 확인합니다.
  - `enterprise-architect.test.js`: 구현한 Enterprise Architect 기능의 점검표 — UML 2.5 · SysML · BPMN · ArchiMate 3(계층별 요소와 관계 11종) · 데이터 모델링 · 간트/WBS/타임라인 · 네트워크, 요구사항 속성과 자동 ID · 요구사항 목록 · 관계 매트릭스(칸에서 만들기/지우기, CSV) · 충족 검증 규칙, 기준선 · 모델 비교 · 복원, 문서 템플릿과 Word · PDF · HTML, EA 형식 XMI(다이어그램 위치 포함)와 MagicDraw · Papyrus XMI, 언어별 코드 생성 · 역공학 · DDL 방언, DB 저장(도메인 쪽), 모델 검색. 아직 없는 기능이 생기면 `todo`로 표시해 "건너뜀 — TODO"로 보여 줍니다(지금은 없음 — Kotlin · PHP 역공학도 구현됨).
  - `plantuml.test.js`: PlantUML 언어 점검표 — 다이어그램 종류별(클래스, 객체, 유스케이스, 시퀀스, 액티비티 새 문법·옛 문법, 상태, 컴포넌트, 배치, 타이밍, ER, 마인드맵, WBS, 간트, 연대표, ArchiMate, nwdiag, JSON, YAML, EBNF, 정규식, Salt)과 전처리기 · skinparam/테마 · 제목. 공식 문서 형태의 예문을 가져와 요소와 관계를 확인하고, 렌더링하고, 다시 내보낸 뒤 가져와도 같은지 봅니다.
- 문서 검사(`test/static/docs.test.js`)는 HTML 문서와 그 안의 링크·그림, README의 빌드 명령, 단축키 표, 튜토리얼 단계 수를 확인합니다.

## 튜토리얼 문서와 동영상

```bash
cargo xtask tutorial docs    # 튜토리얼 단계마다 화면을 캡처 → docs/tutorial/README.md (+ README.en.md), docs/tutorial/images/, 이어서 HTML
cargo xtask tutorial video   # 튜토리얼 자동 재생을 녹화 → docs/video/MyYOLOWorks-Tutorial.mp4 + .json (ffmpeg 필요, 결과는 저장소에 커밋)
cargo xtask tutorial check   # 튜토리얼 단계를 실제 앱에서 끝까지 돌려 보기만
cargo xtask docs             # 마크다운 → docs/UsersGuide.html · UsersGuide.en.html · Tutorial.html · Tutorial.en.html
```

그림은 `docs/tutorial/images/NN-<단계 id>.jpg`(NN = 튜토리얼 단계 순서)로 저장되고, 사용 설명서도 이 그림을 씁니다. 스텐실 · 입력 도구 · 아이콘 창 · 화면 전환 · 설정 그림은 `docs/images/`에 있고 E2E 시험이 실제 창에서 다시 찍습니다. 앱의 **사용 설명서** · **튜토리얼 문서**는 설치된 `docs/UsersGuide.html` · `docs/Tutorial.html`(영어는 `.en.html`)을 별도의 문서 창에서 보여 줍니다. 웹 빌드(`cargo xtask web`)는 `docs/`의 HTML과 그림을 `dist/docs/`로 복사합니다.

### 튜토리얼 동영상

- `cargo xtask tutorial video`는 디버그 앱을 자기 프로필로 띄우고 튜토리얼을 자동 재생하며 주 창을 녹화합니다(팝업은 튜토리얼 동안 창 안의 프레임이라 함께 찍힙니다). 약 7분, 1440×900.
- 결과: `docs/video/MyYOLOWorks-Tutorial.mp4`(H.264 · yuv420p · faststart, 화면용 `-tune stillimage`, 기본 CRF 24 — 환경 변수 `CRF=21`로 바꿀 수 있음)와 `docs/video/MyYOLOWorks-Tutorial.json`(단계·장마다 시작 시각과 한국어·영어 제목 → 플레이어의 장 표시).
- ffmpeg는 PATH, `FFMPEG=경로`, 또는 Windows의 Chocolatey(`C:\ProgramData\chocolatey\bin\ffmpeg.exe`)에서 찾습니다.
- 데스크톱 앱의 동영상 창은 설치된(개발 중에는 소스 폴더의) 파일을 asset 프로토콜로 재생합니다. 웹 빌드에는 크기 때문에 기본으로 넣지 않으며, `cargo xtask web --with-video`로 만들면 웹에서도 재생됩니다. 동영상이 없으면 만드는 방법을 알려 줍니다.

## 저장소에 넣지 않는 것

`.gitignore`가 만든 결과물을 커밋에서 뺍니다. `src-tauri/Cargo.lock`과 `xtask/Cargo.lock`은 커밋합니다.

| 경로 | 이유 |
|---|---|
| `dist/` | `cargo xtask web` |
| `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/` | Rust · Tauri 빌드 |
| `release/`, 루트의 `MyYOLOWorks-*.exe` · `.msi` · `.dmg` · `.deb` · `.rpm` · `.AppImage` | 설치 파일 |
| `test-results/`, `*.log` | `cargo xtask test` 결과 |
| `test/db.local.json` | DB 통합 테스트 접속 정보 |

## 파일 형식

| 확장자 | 내용 |
|---|---|
| `.myuml` | 프로젝트 (UTF-8 JSON: `format`, `version`, `kind: "project"`, `project`). 예전 `.muml`도 열리고, 저장할 때 `.myuml` 이름을 물음 |
| `.mumlt` | 템플릿 (같은 형식, `kind: "template"` — 열면 새 프로젝트로 시작, 저장 시 새 이름을 물음) |
| `.mfj` | 모델 조각 — 모델의 일부를 내보내고 다른 프로젝트로 가져오기 |
| `.mdj` | StarUML 프로젝트 — 열기·저장 |
| `.xmi` · `.xml` · `.uml` | XMI 2.x (Enterprise Architect · MagicDraw · Papyrus) — 열기, `.xmi` 내보내기 |
| `.mmd` · `.puml` | Mermaid · PlantUML 텍스트 — 가져오기·내보내기 |
| `.docx` · `.pdf` · `.html` | 문서 생성 (도구 › 문서 생성…) |
| `.csv` | 요구사항 목록 · 추적 매트릭스 내보내기 |
| `.png` · `.jpg` · `.webp` · `.bmp` · `.tiff` · `.svg` · `.pdf` · `.html` · `.zip` | 내보내기 (`.zip`: Markdown 문서, 모든 다이어그램 그림) |

자세한 구조는 [ARCHITECTURE.md](ARCHITECTURE.md), 사용법은 [UsersGuide.md](UsersGuide.md)를 보세요.

## 제작

SHKWON (knix008@naver.com)

---

## English

**MyYOLOWorks** is a model-driven UML tool in the style of StarUML for Windows, macOS, Linux and the web (a plain JavaScript ES-module UI that needs no bundler, a Tauri 2/Rust backend; building, testing and the documents are all `cargo xtask`, in Rust — **no Node.js**).

- **Model and views** — every element lives once in the model and appears as views on any number of diagrams; Model Explorer tree with search and drag and drop; an editor with properties, members, documentation and style.
- **40 diagram types** — 15 UML 2 diagrams (class, package, object, composite structure, component, deployment, profile, use case, sequence, communication, timing, interaction overview, information flow, state machine, activity), ER, flowchart, data flow, 4 SysML diagrams, BPMN, C4, mind map, wireframe, cloud (AWS, Azure, GCP) and network, project (Gantt chart, WBS, timeline), ArchiMate 3, agile & UX (user story map, customer journey map) and data (JSON, YAML, EBNF, regex); 25 templates and 40 sample projects (the Online Shop has one diagram of every kind).
- **Mind maps, story maps, journeys** — MindManager-style mind maps (`Tab` / `Enter` for subtopics and next topics, automatic layout, collapsing with `Ctrl+.`, shapes, markers, priority, progress, due dates, relationships, boundaries, floating topics, an **Arrange › Mind map** menu and an **Outline** tab in the right panel that lists the topics, copies them as text or Markdown and adds subtopics from indented text); Visual Paradigm-style user story maps (activities, steps, story cards with MoSCoW priority, story points and status, release bands, dependencies) and customer journey maps (persona, stages, rows, touchpoints, cards, emotions and an emotion curve).
- **Drawing** — per-diagram toolbox, quick buttons and "add related element", one-line **quick edit** (`+name: Type`, `+op(a: int): void`), automatic message numbers and activation bars, 12 combined fragments, crow's-foot ER notation, rectilinear/straight/curved lines, align and distribute, auto layout, undo/redo. Every diagram can have its own **background**: a colour, a picture (fill, fit, tile, centre, stretch; scaled down to 2560 px and kept in the project) or one of 10 patterns (ink colour, size), each layer with its own opacity (0–100 %), the same on the canvas, the minimap, picture/SVG/PDF export, printing, the presentation and documents, saved in `.myuml` and `.mdj`.
- **Model tools** — **BPMN process simulation** (tokens animated along the sequence flows with play, one step, from the start and 0.5–4× speed; gateway splits and joins, deadlocks and endless loops marked; **Analyse 100 runs** counts completed, deadlocked and too-long runs and marks how often each element was reached, the elements never reached and the flows never used; the model is not changed), validation (34 rules) and a **Problems panel** (`Ctrl+J`) that checks the model in the background and marks the views with problems, find, **code generation** (Java, C#, C++, Python, TypeScript, Kotlin, PHP, SQL DDL for five dialects), **reverse engineering** from Java, C#, C++ (`.h .hpp .hh .hxx .cpp .cc .cxx`), Python, TypeScript, Kotlin, PHP and SQL DDL, PlantUML import/export for every UML diagram plus Gantt, WBS, chronology, ArchiMate, nwdiag, JSON, YAML, EBNF, regex and Salt (with the preprocessor and an import warnings list), Mermaid import/export.
- **Requirements, baselines, documents** — requirement attributes with automatic ids, a requirements list (sort, filter, inline status and priority, CSV) and a traceability matrix (click a cell to create or delete a relationship, undoable, rows without links highlighted); baselines kept in the `.myuml` file, compared with the current model or another file, with restore; documents from 5 templates as Word (.docx), PDF or HTML.
- **One project at a time** — the project name is in the title bar (after the program name and version, fixed width, … when longer) and the one row above the canvas holds only one tab per diagram (‹ › when they overflow); its **+** opens the New diagram popup (groups, described cards, search) that adds just the chosen diagram, and a blank new project picks its first diagram there too; new / open / recent / drop / database open replace the current project after asking about unsaved changes. Rulers on the top and left edges, a line grid with a darker line every 5 steps that zooms with the diagram and is redrawn 5× finer or coarser past a threshold.
- **Files** — `.myuml` projects (old `.muml` files still open), `.mumlt` templates, `.mfj` model fragments, StarUML `.mdj` open and save, XMI 2.x open (Enterprise Architect, MagicDraw, Papyrus) and XMI 2.5 export (for Enterprise Architect with diagrams, or model only), picture (PNG, JPEG, WebP, BMP, TIFF, SVG) and PDF export, HTML and Markdown model documents, database storage (SQLite, MariaDB, MySQL, PostgreSQL, SQL Server), recent files and folders, drag and drop, printing with a preview.
- **Document windows** — the **User's guide · Tutorial document · Tutorial video** buttons of the start page (and the Help menu) open their own OS windows: chapter list, 한국어/English, find in page (`Ctrl+F`), print, open in browser, theme colours; the video player has speed (0.5–2×), full screen and chapter marks with a chapter list. One window per document (choosing it again brings it forward), size and place remembered, closed with the main window; a new tab on the web.
- **Stencils** — the **Tools | Stencils** switch at the top of the left panel: 88 shapes (basic, stars and bursts, block arrows, symbols, 3D and objects, callouts — all drawn in the diagram's **colour scheme**), 320 emoji in 8 groups, 240 icons in 15 groups and **My pictures** (ICO, BMP, PNG, GIF, AVIF, WEBP, SVG files); every group folds, Expand all / Collapse all, a search by Korean or English name; a click places in the middle, a drag where you drop. Eight equal cells fill each row, and every group is a multiple of eight, so no column is ever empty.
- **13 input tools** in every diagram's toolbox — callout, sticky note, heading, list, table, code block, badge, quote, divider, progress bar, rating, emoji, shape — with their fields (style, pointer, colour, heading level, list style, header row/column, line numbers, progress, stars …) in the **Properties** panel, undoable.
- **Diagram icons** — 150 built-in icons in 15 groups plus your own; the icon window shows them all at once, a row of ten per group in two columns.
- **Menus** — no icon appears twice in one menu (kinds that share an icon, such as flowchart symbols, gateways or widgets, show a small drawing of their shape; colour schemes show their colours), and a long name wraps to a second line instead of widening the menu (… past that, the whole name in the tooltip).
- **3D screen changes and popup effects** — 14 3D effects (card flip, cube, carousel, door, page turn, fold, zoom …, plus random and none) when the start page and the editor swap and when popup windows open and close; a popup's effect moves **the window itself**, not only its content. Settings › **Screen change** and **Popups** choose the effect, speed (very slow to very fast, or milliseconds), easing and depth, per popup if you like, with a preview.
- **UI** — 20 dark + 20 light + custom themes, 4 diagram colour schemes (changing the theme puts the diagram background and colours back on the new theme), Korean/English with a flag button, start page with a screen change effect card (16 effects) and 24 moving backgrounds (all of them diagrams), a 71-step tutorial, persisted settings, separate popup windows (▸ submenus open beside their row when the pointer rests on it; `→` / `Enter` open, `←` / `Esc` close), error popups; several copies may run at once (each start opens its own window, offset from the others; only the first restores the last session).

Needs Rust 1.80+ (stable), and for installers the Tauri CLI (`cargo install tauri-cli`) plus each OS's Tauri prerequisites. No Node.js or npm.

```bash
cargo xtask start                  # desktop app straight from the sources (reload to see an edit)
cargo xtask serve --open           # web app in your browser, on a free port (from 1450)
cargo xtask build win              # Windows installer → release/ and ./MyYOLOWorks-Setup-1.0.2.exe
cargo xtask build mac              # macOS .dmg
cargo xtask build linux            # .deb · .rpm · .AppImage
cargo xtask build all              # everything this OS can build
cargo xtask build web              # web build → dist/
cargo xtask test                   # all tests (--quick, --only js,rust, --skip desktop, --filter text, --installer)
cargo xtask test --only conformance   # StarUML, Enterprise Architect and PlantUML feature checklists
cargo xtask docs                   # the Markdown guides → docs/*.html
cargo xtask tutorial docs          # tutorial pictures and documents (tutorial video: the video, tutorial check: a dry run)
cargo xtask clean                  # build and test output (--all also the Rust build folders and installers, --dry-run lists)
```

Double-click scripts in the project folder do the same: `run.cmd` / `run.sh`, `run-web.cmd` / `run-web.sh`, `build-win.cmd`, `build-mac.sh`, `build-linux.sh`, `build-web.cmd` / `build-web.sh`, `build-all.cmd`, `test.cmd` / `test.sh` and `clean.cmd` / `clean.sh` (which needs no Rust). Test output is English, coloured, with an aligned summary table and a one-line reason for every failure.

The `conformance` test category (`test/conformance/`) is a feature checklist, one test per feature: `staruml.test.js` draws every StarUML diagram kind through the editing API and checks its notation in the SVG (names, «stereotypes», multiplicities, guards, arrowheads, diamonds, dashed lines) plus quick edit, Model Explorer operations, format options, auto layout, fragments, code generation and reverse engineering per language, documents and validation; `enterprise-architect.test.js` lists the Enterprise Architect features that are implemented (UML 2.5, SysML, BPMN, ArchiMate 3, data modelling, Gantt/WBS/timeline, network, requirements and the relationship matrix, baselines and model compare, document templates for Word/PDF/HTML, EA-flavoured XMI and MagicDraw/Papyrus XMI, code engineering, database storage, model search), with a missing feature marked `todo` (none at present: Kotlin and PHP reverse engineering are in); `plantuml.test.js` checks the PlantUML language per diagram kind with snippets in the form of the official documentation, importing, rendering, exporting and importing again.

The Windows installer asks for Korean or English and keeps a single installation. When a previous one (current-user or per-machine, any version) is found, it first asks "Remove the earlier program completely and install again?": Yes removes the old program and its desktop and Start menu shortcuts (after closing every running MyYOLOWorks window) and then installs, No stops. When there is a previous installation or user data, it then asks whether to delete the user data (settings, recent files and folders, open projects, database connection, background pictures, tutorial history, window position): Yes deletes `%APPDATA%\com.shkwon.myyoloworks` and `%LOCALAPPDATA%\com.shkwon.myyoloworks`, No keeps the data and only resets the settings at the next start, Cancel stops; a silent install (`/S`) removes the old installation without asking and keeps the data. A **Shortcuts** page chooses a desktop shortcut and a Start menu shortcut (both checked; without the Start menu shortcut the folder page is skipped). It registers `.myuml` (its own "MYUML" document icon) / `.mumlt` with their own icons and installs the user's guide with its pictures, the tutorial document and pictures, the tutorial video (`docs/video/`, when it has been made) and the samples.

**Tutorial video** — `cargo xtask tutorial video` runs the tutorial on auto play in the debug app and records the main window (popups are frames during the tutorial, so they are recorded too) into `docs/video/MyYOLOWorks-Tutorial.mp4` (H.264, yuv420p, faststart, `-tune stillimage`, CRF 24 by default, `CRF=…` to change; ffmpeg from PATH, `FFMPEG=…` or Chocolatey) and `docs/video/MyYOLOWorks-Tutorial.json` (start time and Korean/English title of every step and chapter, for the player's chapter marks). The desktop player plays the installed file (the source tree's in development) through the asset protocol; the web build gets it only with `cargo xtask web --with-video`. Without the video the player says how to make it. The video and its chapter list are committed with the project; a checkout without the video still builds (`docs/video/.gitkeep`).

`.gitignore` keeps build output out of the repository (`dist/`, `src-tauri/target/`, `xtask/target/`, `src-tauri/gen/`, `release/` and the root installers, `test-results/`, `test/db.local.json`). `src-tauri/Cargo.lock` and `xtask/Cargo.lock` stay committed.

User's guide: [UsersGuide.en.md](UsersGuide.en.md) · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

Author: SHKWON (knix008@naver.com)
