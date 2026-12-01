# MySpeechMaster 1.0.0

PowerPoint 와 Keynote 의 기능을 한데 모은 프레젠테이션 프로그램입니다. 슬라이드뿐 아니라
**포스터(가로·세로)**, **연하장·초대장 같은 카드**, **편지·안내문·증명서** 도 만듭니다.
Windows · macOS · Linux 데스크톱(Tauri 2)과 웹 브라우저에서 같은 화면으로 동작합니다.
문서는 **`.spch`** 파일로 저장합니다(이전 버전의 `.myspeech` 도 그대로 열림).

![시작 화면](doc/images/ko/start-page.jpg)

![주 화면](doc/images/ko/main-window.jpg)

## 주요 기능

| 영역 | 내용 |
|---|---|
| 화면 | 시작 화면(옮기고 크기를 바꾸는 카드, 움직이는 배경 30장면), **문서 탭**(한 창에 여러 문서, `+` 새 탭, `< >`, 다시 열기), 탐색기(슬라이드·개요·선택 창 + 이미지 라이브러리), 작업 창(서식·애니메이션·슬라이드·문서·AI·검토), 선택한 개체의 속성 바로 표시 |
| 텍스트 | 글꼴·단락·탭·눈금자 들여쓰기·텍스트 상자 옵션·대/소문자·문자 간격·형광펜·글꼴 바꾸기·글머리 기호, **텍스트 효과와 WordArt**(스타일 20, 변환 33), 도형 스타일 42, 그림자·네온·반사·3차원, **수식 편집기**(LaTeX, 구조 갤러리, OMML 로 PowerPoint 저장)와 **잉크 수식**(AI 인식) |
| 도형·그림 | 도형 115종, 도형 병합·점 편집·분리, 스포이트·서식 복사기, **그림 서식 창**(수정·색·꾸밈 효과 22·투명도·그림 스타일 32), 배경 제거·인스턴트 알파, 자르기·마스크, 그림 압축, SVG 로 저장, 사진 앨범, 스크린샷 |
| 이미지 라이브러리 | 직접 그린 그림 648개(22분류, 이모티콘 120), 한/영 검색, 즐겨찾기·최근, 끌어 놓기, 편집 가능한 도형으로 삽입 |
| 표·차트·SmartArt | 표(병합·행/열), 차트 8종(데이터 편집, PowerPoint 에 엑셀 데이터 포함), SmartArt 8종, 아이콘 192개 |
| 미디어 | 동영상·오디오(트리밍·페이드·책갈피·캡션·포스터 프레임), 오디오 녹음, 화면 녹화, 라이브 카메라(카메오), **3D 모델**(glb·gltf·obj·stl·fbx, 애니메이션), 슬라이드 쇼 녹화(내레이션·잉크·시간), 사운드트랙 |
| 애니메이션 | 나타내기·강조·끝내기·이동 경로, 애니메이션 창(시간 막대·트리거), 효과 옵션, 애니메이션 복사, 전환(WebGL 포함), **모핑(매직 무브) — 개체·단어·문자 단위**, 확대/축소(Zoom), 실행 설정·실행 단추, 동적 배경 |
| 발표 | 전체 화면 쇼, 발표자 보기, 펜·형광펜·레이저, 사용자 지정 쇼, 읽기용 보기, 실시간 자막(번역), **온라인 프레젠테이션(Keynote Live)**과 휴대폰 리모컨, 예행 연습, **코치와 함께 리허설** |
| 검토 | 맞춤법(영어·한국어 오프라인 사전), 문법·문체, 33개 언어 교정 언어·번역, 동의어 사전, 스마트 조회, 단어 개수, 받아쓰기, 소리 내어 읽기, **접근성 검사**(고치기 단추), 읽기 순서, 대체 텍스트, **디자인 아이디어** |
| 공동 작업 | 메모(@언급·답글·해결), **버전 기록**(보기·복원·비교), 같은 DB 로 **동시 편집**(자동 병합·충돌 창), 비교(적용/취소), 암호·쓰기 암호·최종본·읽기 전용, 문서 검사, 호환성 검사, 문서 속성 |
| 파일 | `.spch`(기본), PowerPoint `.pptx` `.ppsx` `.potx`(암호 포함) 열기·저장, `.odp` 열기·저장, `.ppt` 열기, Word·개요에서 만들기, PDF·PNG·JPEG·HTML·**MP4/WebM 동영상·움직이는 GIF·빌드 단계별 이미지**·개요 내보내기, 자동 저장·복구 |
| 인쇄 | 독립 인쇄 창: 프린터 선택, 슬라이드·노트·유인물(1~9)·개요, 미리 보기, 바로 인쇄, PDF |
| DB | 라이브러리 저장·공유: **SQLite3(기본)**, MySQL, MariaDB, PostgreSQL, MS SQL Server — 비공개/보기/편집 공유, **파일로 저장할 때 DB에도 저장**(설정, 기본 꺼짐) |
| AI | **로컬 Ollama(기본)**, OpenAI 호환 서버, Claude — 주제로 프레젠테이션 만들기, 다시 쓰기·줄이기·늘리기·맞춤법·번역, 발표자 노트, 요약, 제목 제안, 퀴즈, 슬라이드 정리·추가, 대화 |
| 기타 | 한국어/영어(국기 버튼), 프로그램 테마 40종 + **사용자 테마**(세 가지 색), 템플릿 40·예제 40, 사용 설명서·튜토리얼(그림 포함) |

## 실행·빌드·테스트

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
npm run docs:images         # 설명서 그림 다시 찍기 (doc/images/{ko,en}, 헤드리스 Edge)
npm run docs:sync           # doc/ → src/help/ (앱의 도움말 창)
```

## 구조

* `core/` — Rust 코어(`myspeech-core`): `.spch` 묶기·풀기, PowerPoint·OpenDocument 가져오기·내보내기(암호 포함). 데스크톱에서는 네이티브로,
  웹에서는 WebAssembly(`src/wasm/myspeech_core.wasm`, `npm run build:wasm`)로 같은 코드가 동작합니다.
* `src-tauri/` — Tauri 셸: 창(메인·메뉴 오버레이·대화 상자 창·청중·발표자), 파일·복구·글꼴·모니터, 인쇄·PDF(WebView2), DB(sqlx + tiberius), AI 프록시, 화면 캡처, 음성 인식, 온라인 프레젠테이션 서버.
* `src/` — 화면(번들러 없는 ES 모듈): `js/core`(모델·실행 취소·문자열·세션), `js/render`(렌더러·도형·차트·아이콘·텍스트 효과), `js/editor`(캔버스·패널·메뉴·대화 상자·탭·시작 화면), `js/show`(쇼 엔진·발표자 보기), `js/io`(파일·인쇄·내보내기), `js/media`(미디어·3D·녹화·동영상 내보내기), `js/pictures`(그림 서식), `js/imglib`(이미지 라이브러리), `js/proof`(검토·언어·음성·접근성·디자이너·코치), `js/db`(라이브러리·공동 작업·버전·보호), `js/ai`, `js/content`(테마·템플릿·예제).
* `assets/` — 프로젝트 루트의 공용 자산: 앱 아이콘(`icon.svg` `icon.png` `icon.ico`), `.spch` 문서 아이콘(`document.svg`), 맞춤법·동의어 사전(`dict/`, 사용권 파일 포함 — 한국어 사전은 GPL-3.0).
* `doc/` — 사용 설명서·튜토리얼(한국어 `UsersGuide.md` `Tutorial.md`, 영어 `UsersGuide.en.md` `Tutorial.en.md`, 그림 `doc/images/{ko,en}`). 앱의 도움말 창은 이 문서를 보여 줍니다.
* `tests/` — `unit/`(Node), `static/`(문자열·아이콘·id·파일·문서 그림 검사), `e2e/`(헤드리스 브라우저).

자세한 설계는 [Architecture.md](Architecture.md), 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md) / [doc/Tutorial.md](doc/Tutorial.md) 를 보십시오.

© 2026 SHKWON
