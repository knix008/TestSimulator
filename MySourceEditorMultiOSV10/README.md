# MySourceEditor

소스 코드 편집기이자 코드 브라우저 — Source Insight의 코드 탐색과 UltraEdit의 편집 기능을 한 프로그램에.
Windows · macOS · Linux 데스크톱(Tauri)과 웹 브라우저에서 같은 화면으로 동작하며, 코드를 읽는 핵심은 Rust입니다.

A source code editor and code browser — Source Insight's code browsing and UltraEdit's editing in one program, on
Windows, macOS and Linux (Tauri) and in the browser, with a Rust core.

![MySourceEditor](doc/images/ko/guide-overview.webp)

## 주요 기능

**코드 탐색 (Source Insight)** — Source Insight 프로젝트(.siproj·.PR·파일 목록) 가져오기, 개요 막대. 폴더를 프로젝트로 열면 약 50개 언어의 심볼(함수·메서드·선언·클래스·구조체·열거형·인터페이스·트레이트·네임스페이스·매크로·typedef·변수·상수·필드·속성…)이 데이터베이스에 들어갑니다. 심볼 창, 정의로 이동(F12·Ctrl+클릭), 참조(Shift+F12), 관계 창(호출자·피호출·참조·클래스 계층), 컨텍스트 창, 프로젝트 심볼 찾기(Ctrl+T), 스마트 이름 바꾸기, 뒤로/앞으로, 심볼 종류별 색, 프로젝트 심볼 자동 완성과 호버 카드.

**편집 (UltraEdit)** — 문법 색 7가지 구성, 사용자 언어(UltraEdit 워드 파일 .uew), 바뀐 줄 표시, 여러 커서, 열(블록) 모드, 덮어쓰기, 줄 복제·삭제·이동·합치기, 주석, 접기, 책갈피, 창 나누기, 헥사 모드, 클립보드 기록, 날짜·시간, 클립·템플릿.

**찾기** — 대소문자·단어·정규식·선택 영역, 모두 표시·목록·선택, 파일에서 찾기·바꾸기(프로젝트·폴더·열린 문서, 각 파일의 인코딩 유지, `.bak`), 이동.

**텍스트 도구** — 정렬(숫자·자연·길이·열 기준·중복 제거), 대소문자(camel·snake·kebab…), 공백·탭, 줄 번호, 하드 랩, Base64·URL·HTML·JSON·C 이스케이프, JSON·XML 정리, 다시 들여쓰기, 열 편집, CSV↔탭, 단어 세기, 문자표, 체크섬.

**원격·버전 관리** — FTP·FTPS·SFTP 계정 관리자(서버 파일을 바로 열고 저장, 올리기, 폴더·이름·지우기, SSH 호스트 키 확인), 아래 패널의 SSH·Telnet 콘솔, Git(상태·HEAD와 비교·기록·줄별 작성자·스테이지·커밋·풀·푸시). 데스크톱.

**파일** — 파일 암호화(AES-256), 저장한 내용·백업과 비교, 인코딩 자동 감지(BOM·UTF-16·UTF-8·EUC-KR/Windows-125x 등 29가지), 변환과 다시 읽기, 줄 끝 CRLF·LF·CR, 안전한 저장과 백업, 바뀐 파일 감지, 이진 파일 헥사 보기, 비교(문서·파일·폴더), 매크로, JavaScript 스크립트, 사용자 도구(컴파일러 실행과 출력), HTML·Markdown 미리보기, 색 있는 인쇄와 HTML 내보내기.

## 시작하기

```bash
npm run setup       # node_modules, Rust wasm32 대상, public/srccore.wasm, 설명서
npm start           # 데스크톱 앱 (Tauri, 디버그)
npm run dev         # 웹 판 (Vite)
npm test            # 단위 · 텍스트 · Rust · 웹 E2E · 튜토리얼   (--desktop: 데스크톱 E2E 포함)
npm run build:win   # Windows 설치 파일 (build:mac · build:linux · build:all)
```

필요한 것: Node 22+, Rust (rustup, `wasm32-unknown-unknown`), Windows는 WebView2, Linux는 WebKitGTK 4.1.

## 문서

- [사용 설명서](doc/UsersGuide.md) · [User's Guide](doc/UsersGuide.en.md)
- [튜토리얼](doc/Tutorial.md) · [Tutorial](doc/Tutorial.en.md)
- [구조 (개발자용)](ARCHITECTURE.md)

## 라이선스

MIT © SHKWON
