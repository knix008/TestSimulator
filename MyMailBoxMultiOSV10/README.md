# MyMailBox

Windows, macOS, Linux와 웹에서 쓰는 메일 프로그램입니다. 메일, 일정, 연락처, 할 일, 메모를 한 창에서 다룹니다. 엔진은 Rust, 화면은 묶음 도구 없는 JavaScript 모듈이며 빌드에 Node.js가 필요 없습니다.

![메일 화면](doc/images/ko/mail.png)

## 기능

- **계정**: IMAP, POP3, SMTP. 서비스별 미리 설정, 서버 자동 찾기, 앱 암호와 OAuth 로그인, 별칭
- **메일**: 대화 묶기, 중요·기타, 플래그, 범주, 고정, 다시 알림, 규칙, 빠른 단계, 검색 폴더, 정크 거르기, 추적 그림 차단
- **쓰기**: 서식, 첨부, 서명, 서식 파일, 보내기 취소, 예약, 자동 회신
- **일정**: 일·주·월·목록, 반복, 모임 초대와 응답, 미리 알림, CalDAV, 인터넷 캘린더 구독
- **연락처·할 일·메모**: 그룹, CardDAV, vCard·CSV, 단계와 기한
- **인쇄**: 프린터 선택, 페이지 설정, 미리 보기가 있는 별도 창
- 사용 설명서와 따라 하기(별도 창), 한국어·영어, 테마 40가지

## 설치 파일 만들기

Rust가 필요합니다. 설치 파일은 `cargo install tauri-cli --version "^2"`도 필요합니다.

| 대상 | 명령 | 만들 수 있는 곳 |
|---|---|---|
| Windows 설치 파일 | `build-win.cmd` | Windows |
| macOS `.dmg` | `./build-mac.sh` | macOS |
| Linux `.deb` · `.rpm` · `.AppImage` | `./build-linux.sh` | Linux |
| 웹 버전 (실행 파일 하나) | `build-web.cmd` · `./build-web.sh` | 각 운영 체제 |

결과는 `release/`와 이 폴더에 놓입니다.

## 개발

| 명령 | 하는 일 |
|---|---|
| `run.cmd` · `./run.sh` | 데스크톱 앱 (화면은 소스에서 바로) |
| `run-web.cmd` · `./run-web.sh` | 웹 버전 |
| `test.cmd` · `./test.sh` | 모든 시험과 요약 |
| `cargo xtask shots` | 설명서 그림 다시 찍기 |
| `clean.cmd` · `./clean.sh` | 빌드 결과 지우기 |

## 웹 버전

```
mymailbox-web --port 8420
```

한 사람이 쓰는 서버입니다. 처음 실행하면 창에 나온 설정 코드로 암호를 정합니다. 다른 기기에서 접속하려면 `--host 0.0.0.0`으로 실행하고 앞에 HTTPS 프록시를 두세요.

## 지원하지 않는 것

Exchange 전용 연결(EWS·MAPI), S/MIME·PGP. 예약 보내기, 자동 회신, 규칙은 프로그램이 켜져 있을 때 동작합니다.

자세한 내용은 [사용 설명서](USERSGUIDE.md)와 [구조 설명](ARCHITECTURE.md)에 있습니다.
