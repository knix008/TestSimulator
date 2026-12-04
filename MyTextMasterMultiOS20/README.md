# MyTextMaster

Markdown · HTML · 텍스트 편집기 — Windows, macOS, Linux (Tauri 2) 와 웹 브라우저에서 같은 화면으로 실행됩니다.
스타일과 시작 화면(움직이는 배경 위의 카드 보드)은 MyUMLMaker 와 같고, 편집 기능은 Notepad++ · TextMate, 파일 보기는 CommandCenter, CSV 표는 Excel 을 참고했습니다.

![편집 화면](doc/images/ko/window.webp)

| 시작 화면 | CSV 표 (Excel 처럼) |
| --- | --- |
| ![시작 화면](doc/images/ko/start.webp) | ![CSV 표](doc/images/ko/csv-grid.webp) |
| **WYSIWYG** | **맞춤법 검사** |
| ![WYSIWYG](doc/images/ko/wysiwyg.webp) | ![맞춤법](doc/images/ko/spelling.webp) |

## 기능

- **편집**: 탭, 구문 강조(100여 개 언어, 메뉴로 선택), 줄 번호·접기·괄호 짝·여러 커서·사각 선택, 단어 자동 완성과 스니펫(Markdown·HTML), 찾기·바꾸기(정규식), **파일에서 찾기·바꾸기**, 줄로 이동, **책갈피**(책갈피 줄 잘라내기·복사·바꾸기·지우기·뒤집기), **스타일로 표시**(5색), **열 편집기**(글자·번호 열), **편집기 나누기**(같은/다른 문서), **두 문서 비교**(저장된 파일과도), **함수 목록**(코드 19종), **사용자 정의 언어**, **플러그인**(격리된 worker), **실행**(변수·출력 로그), **파일 감시**(tail -f), 들여쓰기 안내선·바뀐 줄 표시, **매크로** 녹화·실행·이름 붙여 저장, 읽기 전용, 자동 줄 바꿈(도구 모음·보기 메뉴), **미니맵**(세로 스크롤 막대 왼쪽, 문서 전체·제목 이름, 눌러서 이동), **열 경계선**(80열 기본, 설정에서 열 수·켜기/끄기)
- **Markdown / HTML**: 실시간 미리 보기(도구 모음 켜기/끄기, 미리 보기의 닫기 단추)와 문단 단위 스크롤 맞추기, **WYSIWYG**(보이는 대로 편집 → Markdown 으로 저장, Markdown 요소 막대), 서식 명령이 문서 종류에 맞춰 기호/태그를 넣음, 표·링크·그림·코드 블록·각주
- **CSV / TSV 표**: Excel 처럼 열 문자·행 번호·이름 상자·수식 입력줄, 수식(함수 170여 개 — 여러 조건 SUMIFS·XLOOKUP·통계·날짜·재무 포함, `$` 참조, 범위, 함수 목록), 복사·붙여 넣기(Excel 과 호환, 값만·행/열 바꿈), 채우기·채우기 핸들, 자동 합계, 행·열 삽입·삭제(수식 주소 이동)·숨기기, 정렬, 필터, 찾기·**찾아 바꾸기**(`Ctrl+H`), 첫 열 고정, 중복된 행 제거, 텍스트 나누기, 수식을 값으로, 날짜·시간 넣기, 머리글 행, 열 너비, 선택 영역의 평균·개수·최소·최대·합계. 서식(색·병합·차트)은 CSV 에 남지 않으므로 넣지 않음. 행·열 제한 없음(1,048,576 × 16,384), 보이는 칸만 그려 큰 파일도 빠름. 고친 내용은 CSV 글로 바로 반영(실행 취소·저장 공유)
- **그림을 글자처럼**: 편집기 줄 안에 그림 표시, 끌어다 놓기·붙여넣기로 삽입(저장된 문서는 `images/` 로 복사)
- **뷰어**(메인 창 탭): 그림(맞춤·확대·회전·복사·PNG/JPEG/WebP/BMP 저장), 동영상, 오디오, PDF, **헥사 편집기**(덮어쓰기/삽입, 실행 취소, 오프셋 이동, 바이트 찾기, 값 표시)
- **맞춤법**: 영어·한국어 Hunspell 사전(데스크톱은 Rust 안의 Hunspell 엔진 — 한국어 조사·어미까지 검사, 화면 메모리 약 200 MB 절약), 도구 모음·보기 메뉴의 자동 검사(F7), 다음/이전 오류(F8), 추천 단어·문서 전체 바꾸기·모두 무시, 오른쪽 단추로 사전에 추가·빼기, **선택한 단어를 사전에 추가**, 설정에서 추가한 단어 보기·삭제, **사용자 사전**(가져오기·내보내기)
- **이모티콘**: 왼쪽 패널 아래 분류별 이모지·특수 문자 목록, 누르면 바로 입력, 최근 사용, 유니코드 코드 표시
- **Notepad++ 도구**: 모두 찾기(문서·열린 문서 → 찾기 결과 탭), 수준별 접기(Alt+1…8), 줄 숨기기(Alt+H), 다른 보기로 복제·이동, 텍스트 방향 RTL/LTR, 세션 저장·불러오기(.mtsession), 프로젝트 패널(.mtproj), 클립보드 기록, 문자 코드표(0–255), 문자 집합 34가지로 다시 열기·변환(Rust), 바로 가기 키 편집기
- **플러그인 개발**: 인터페이스 v2(문맥·결과·바로 가기 키·onOpen/onSave·저장소), 템플릿으로 새 플러그인, 지금 문서를 플러그인으로 설치, 파일에서 다시 불러오기, [플러그인 개발 안내](doc/PluginGuide.md)
- **Windows 탐색기 오른쪽 단추 메뉴**: "MyTextMaster로 편집" / "MyTextMaster에서 폴더 열기" (설치 시 등록, 설정에서 켜고 끄기, 제거 시 삭제)
- **패널마다 다른 오른쪽 단추 메뉴**: 편집기·탐색기(파일/폴더/빈 곳)·개요·구조·문제·로그·책갈피·검색 결과·정보·미리 보기·탭 줄
- **메모리**: WebView2 프로세스 통합(GPU·네트워크를 브라우저 프로세스 안으로, 창마다 렌더러 하나), 맞춤법·문서 비교는 Rust
- **패널**: 왼쪽(탐색기 — 늘 보이는 드라이브·폴더 단추와 폴더 트리, 펼치고 접어도 자리 유지 / 개요 / 열린 문서), 오른쪽(정보 — **줄 카운터**·통계·파일 정보·해시 / **구조** — Markdown 제목 나무와 블록 / 책갈피 / 파일에서 찾기), 아래(**문제 · 로그** 탭). 제목 줄에 접기 단추, 맨 위 줄(최소화 단추 왼쪽)에 켜기/끄기
- **도구**: 대소문자, 줄 정렬·중복 제거·공백 정리·합치기·번호, 탭↔공백, Base64·URL·HTML 인코드, 해시, HTML 정리, 문서 통계, Markdown·HTML·JSON 문제 검사
- **내보내기·인쇄**: HTML · Markdown · PDF · DOCX · 일반 텍스트로 내보내기, 인쇄 창(프린터·매수·인쇄 범위·한 부씩·용지·방향·여백·배율·한 장에 쪽 수·색·양면·배경·머리글/바닥글, 미리 보기) — **인쇄** 는 고른 프린터로 바로 인쇄
- **파일**: UTF-8 / BOM / UTF-16 / EUC-KR, LF / CRLF, 안전한 저장, 바깥 변경 감지, 자동 저장, 지난 문서 다시 열기
- **화면**: 제목 표시줄 없는 창(메뉴 줄이 제목 줄), 테마 40개(밝은 20·어두운 20) + 사용자 정의 + 시스템 설정, 한국어/영어, 설정 즉시 적용·기본값 복원, 오른쪽 아래 점 모양 크기 조절 마커
- **시작 화면**: 고정된 프로그램 이름 카드, 서식 10개, 예제 30개(종류마다 10개), 최근 파일·폴더, 움직이는 배경 24개(속도·불투명도 0–100), 옮기고 크기 바꾸는 카드
- **사용 설명서**(`doc/`, 한·영, 장마다 화면 그림): 별도 창에서 차례·글자 크기·언어 전환(국기 단추)·인쇄

## 개발

```bash
npm install
npm start            # 데스크톱 (tauri dev)
npm run dev          # 웹 (http://localhost:1472)
npm test             # 단위 + Rust + GUI(헤드리스 Edge/Chrome) 검사
npm run samples      # src/domain/samples*.js → samples/
npm run doc:images   # 사용 설명서 그림 다시 만들기 → doc/images/{ko,en}/*.webp
npm run build:icons
npm run clean        # dist·src-tauri/target·gen·release·test-results·캐시·루트 설치 파일 삭제
npm run clean:all    # 위 + node_modules (다음에 npm install)
npm run clean -- --dry-run   # 지울 목록만 보기
```

`npm run doc:images` 는 웹 빌드를 헤드리스 Edge/Chrome 으로 띄워 설명서의 화면을 한국어·영어로 찍습니다. 일부만 다시 찍으려면 `node scripts/make-doc-images.mjs --no-build --only=csv-grid,start --lang=ko`.

## 설치 파일

```bash
npm run build:win      # MyTextMaster-Setup-<버전>.exe
npm run build:mac      # .dmg
npm run build:linux    # .deb / .rpm / .AppImage
npm run build:webapp   # MyTextMaster-Web-<버전>.zip
npm run build:all      # 이 OS 의 설치 파일 + 웹 앱
```

만든 파일은 `release/` 와 프로젝트 루트에 복사됩니다. Tauri 는 교차 빌드를 하지 않으므로 각 OS 의 설치 파일은 그 OS 에서 만듭니다.

## 구조

| 경로 | 내용 |
| --- | --- |
| `src/app.js` | 창(메뉴 막대·도구 모음·탭·상태 표시줄), 명령, 문서 관리, 패널 연결 |
| `src/editor/` | CodeMirror 편집기, 맞춤법(Web Worker), 책갈피, 스니펫, 줄 안의 그림 |
| `src/ui/` | 미리 보기, WYSIWYG, **CSV 표**(`sheet.js`), 헥사 편집기, 뷰어, 사용 설명서, 패널, 메뉴, 대화 상자, 시작 화면 |
| `src/domain/` | 문서 종류·인코딩, **CSV 읽기·쓰기**(`csv.js`), **수식**(`formula.js`), 텍스트 도구, 개요, 렌더링, HTML→Markdown, 문제 검사, 사용자 사전, 설정, 서식, 예제 |
| `src/platform/native.js` | 데스크톱(Tauri 명령) / 웹(File System Access API) |
| `src-tauri/` | Rust: 파일 읽기·쓰기(인코딩), 탐색기·파일에서 찾기·해시, 창 위치 기억, 창 끌기 |
| `doc/` | 사용 설명서 (한국어·영어)와 그림 `doc/images/{ko,en}/` |
| `scripts/` | 빌드, 예제, 아이콘, 설명서 그림(`make-doc-images.mjs`), 정리(`clean.mjs`) |
| `test/` | 단위 테스트, GUI 검사 |

© SHKWON (<knix008@naver.com>)
