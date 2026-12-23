# 구조

```
crates/mailcore    엔진: 저장, 받기, 보내기, 일정, 연락처, 규칙
crates/mailserver  웹 버전: 엔진 + HTTP 서버 + 묶어 넣은 화면
crates/mailtest    시험용 IMAP · POP3 · SMTP · CalDAV 서버
src-tauri          데스크톱 앱: 엔진 + 창, 메뉴 창, 트레이, 인쇄
src                화면 (묶지 않은 JavaScript 모듈), 두 버전이 함께 씀
xtask              빌드 · 시험 도구 (cargo xtask)
doc                사용 설명서와 따라 하기 (프로그램 안에서 읽음)
test               화면 점검과 설명서 그림 장면
```

## 엔진과 화면

화면은 `api(method, args)` 하나로 엔진을 부릅니다. 데스크톱에서는 Tauri 명령 `core_call`, 웹에서는 `POST /api`로 갑니다. 두 경로 모두 `mailcore::api::call`에 닿으므로 기능이 같습니다.

엔진에서 일어난 일은 소식(news)으로 돌아옵니다. 데스크톱은 `core-news` 이벤트, 웹은 긴 대기 요청을 씁니다. 화면은 소식에 든 종류(`mail`, `folders`, `calendar` …)만 다시 읽습니다.

오류는 `코드|자세한 말` 형태입니다. `src/core.js`가 두 언어의 문장으로 바꿉니다.

## 엔진 (mailcore)

| 파일 | 맡은 일 |
|---|---|
| `store.rs` | SQLite 저장소와 전체 글 검색 |
| `sync.rs`, `imap.rs`, `pop3.rs` | 받기. 계정마다 스레드 하나, IMAP IDLE |
| `outbox.rs`, `smtp.rs` | 보낼 편지함. 보낸 뒤 생긴 오류로 두 번 보내지 않음 |
| `actions.rs` | 이동·삭제·표시. 먼저 이 컴퓨터에 적용하고 서버에 차례로 전함 |
| `rules.rs` | 규칙, 정크 점수, 자동 회신 |
| `pim.rs`, `ical.rs`, `vcard.rs`, `dav.rs` | 일정, 연락처, 할 일과 서버 맞추기 |
| `discover.rs`, `oauth.rs`, `secrets.rs` | 서버 찾기, 로그인, 암호 보관소 |
| `web.rs` | 메일 HTML 정리 |

`e.store()`는 잠금을 돌려줍니다. 한 문장에서 두 번 부르거나 쥔 채로 엔진 함수를 부르면 멈춥니다.

## 화면 (src)

- `app.js`: 창 껍데기, 명령 표, 메뉴, 도구 모음, 실행 취소
- `mail/`, `calendar/`, `pim/`: 각 화면. 모두 `{ commands, load, show, news, settingsChanged }`를 가짐
- `dialogs/`: 대화상자. `open.js`가 이름과 크기를 정함. 데스크톱은 창, 웹은 페이지 위의 층
- `ui/`: 시작 화면, 테마, 인쇄 창, 메뉴 등
- `satellite.js`: 따로 열린 창이 주 창에 일을 부탁하는 길

`main.js`가 `?view=`와 창 표시를 보고 어떤 창을 그릴지 정합니다.

## 안전

- 메일 HTML은 엔진에서 정리하고, 스크립트가 꺼진 `iframe`에 `img-src data:` 정책으로 보여 줍니다. 인터넷 그림은 사용자가 허락할 때만 엔진이 받아 옵니다.
- 암호와 토큰은 AES-256-GCM으로 암호화해 저장소에 두고, 열쇠는 운영 체제의 자격 증명 보관소에 둡니다. 보관소가 없는 서버에서는 소유자만 읽을 수 있는 열쇠 파일을 씁니다.
- 암호화하지 않은 연결로는 암호를 보내지 않습니다.
- 웹 버전은 `X-MyMailBox` 머리글, SameSite 쿠키, Host 확인으로 다른 사이트의 요청을 막고, 로그인 실패가 이어지면 기다리게 합니다.

## 시험

`cargo xtask test`는 Rust 시험(실제 프로토콜을 말하는 시험 서버 사용), 헤드리스 브라우저의 화면 점검, 실제 데스크톱 앱 점검을 차례로 돌립니다. 데스크톱 점검은 임시 프로필을 써서 사용자의 메일을 건드리지 않습니다.
