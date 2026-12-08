# 구조

MyWorkspace는 Vite로 묶는 브라우저 화면과 Tauri 2 데스크톱 껍질입니다. 이슈의 규칙과 필터는 `src/domain` 에 있고, 화면은 그 결과를 그리기만 합니다. 테스트는 Node로 도메인을 직접 불러옵니다.

![전체 구조: 화면, 데스크톱 껍질, 데이터 서비스, 데이터베이스](docs/architecture/overview.svg)

## 화면

| 경로 | 역할 |
| --- | --- |
| `src/main.js` | 설정, 언어, 테마를 적용한 뒤 앱을 시작합니다. |
| `src/app.js` | 작업 공간, 실행 취소, 저장, 메뉴 동작, 끌어서 놓기. |
| `src/ui` | 메뉴 막대, 도구 막대, 왼쪽 탐색, 각 화면, 오른쪽 속성. |
| `src/themes.js` | 라이트 20종, 다크 20종, 시스템, 사용자 정의 색. |
| `src/platform` | 데스크톱이면 Tauri 명령, 아니면 브라우저 저장소. |

화면은 HTML 글로 그려 넣습니다. 넣는 곳에 입력 중인 칸이 있으면 `src/ui/morph.js` 의 `setHtml` 이 `innerHTML` 대신 옛 요소를 새 모양으로 고칩니다(같은 태그와 id면 그대로 두고 속성과 자식만 바꿈). 그래서 입력하는 대로 걸러 다시 그리는 검색칸에서도 한글 조합 중인 글자가 깨지지 않습니다. `guardComposition` 은 조합 중에 눌린 Enter·Esc 같은 키가 프로그램 처리기에 닿지 않게 막습니다(글자만 마무리). 다시 그린 뒤 검색칸에 포커스와 커서를 다시 주는 코드는, 칸이 같은 요소로 남아 있으면 아무것도 하지 않습니다(커서를 옮기면 조합이 끊깁니다).

대화방 창(`chat.html`, `src/talk/main.js`)의 설정은 `src/talk/talksettings.js`(이 컴퓨터의 `myworkspace-talk-settings`), 설정 창은 `chat.html?tool=settings` 이며 데스크톱에서는 `open_tool_window` 의 `talk-settings` 종류(480×600 고정)로 열립니다. 대화방 창은 `storage` 이벤트로 바뀐 설정을 바로 따릅니다. 대화 저장은 `src/talk/archive.js`(텍스트, 파일 이름 정리, ZIP)이고, 전체 대화는 `GET /api/chat/messages?room=&all=1` 로 받습니다.

대화방 나가기는 `POST /api/chat/leave`(`server/chat.mjs` 의 `leaveRoom`)입니다. 나간 사람의 `chat_members` 줄만 지우고, 남은 사람이 있으면 `kind = 'left'` 메시지(본문=나간 사람 이름, 봉인)를 남깁니다. 남은 사람이 없으면 그 방의 `chat_checks`·`chat_files`·`chat_messages`·`chat_rooms` 를 지웁니다. 알림 방은 나갈 수 없습니다. 상대가 모두 나간 개인 대화는 `roomOf` 가 `alone: true` 와 나간 사람 이름으로 된 제목을 주고, 창은 입력칸을 끕니다. `findDirect` 는 두 사람이 모두 남은 방만 찾으므로 같은 사람과 다시 대화하면 새 방이 생깁니다. 나간 줄의 글은 `archive.js` 의 `leftText` 하나가 창과 저장 파일에 함께 씁니다.

아래 패널(`src/ui/bottom.js`)의 줄은 모두 동작이 있는 단추입니다. 활동·알림은 이슈를(`open-issue`, `mark-read`, `open-inbox`), 의견은 `open-issue-comment`(그 의견으로 스크롤하고 `.flash`), 링크한 문서는 `open-link`, 과제 파일은 `view-project-file` 로 파일 보기 모달(`src/ui/fileview.js`, `modal.kind = 'file-view'`)을 엽니다. 파일 보기는 데이터 URL 을 그대로 써서 그림·텍스트(UTF-8, 200 KB까지)·PDF 를 보여 주고, 그 밖의 형식은 정보와 내려받기만 둡니다. 모달 배경은 누름으로 닫히지 않으므로 두 번 누름도 안전합니다. 교차 계획(`plansView`)의 줄은 일정 계획기의 `planner-open` 을 그대로 써서 에픽은 이슈, 버전은 그 과제의 릴리스 화면을 엽니다.

예제(`src/domain/examples.js`, `sample.js`, `quality-samples.js`)는 고른 언어로 만들어지고 `ws.language` 를 남깁니다. 회사·기본 팀 작업 공간과 관리자 계정의 이름도 그 값을 따릅니다(`teams.js` `madeName`, `store.js` `adminName`).

개발 서버 포트는 1480입니다. 웹 빌드의 기준 경로는 `./` 라서 `dist` 를 어느 폴더에서나 열 수 있습니다.

데이터 서비스는 `server/` 이고 포트는 1481입니다. 회사 안에서 다른 컴퓨터가 접속할 수 있도록 `0.0.0.0` 에서 받습니다. 화면은 로그인한 세션으로 작업 공간을 읽고 씁니다. 기본 엔진은 SQLite(`node:sqlite`)이며 MySQL과 MariaDB는 `mysql2`, PostgreSQL은 `pg`, SQL Server는 `mssql` 입니다. 저장할 때 개정 번호가 다르면 거절해서, 두 사람이 같은 문서를 덮어쓰지 않습니다. MyWorkspace Talk은 같은 데이터 서비스의 대화 표를 씁니다. 알림 확인은 사람마다 `chat_checks`에 남고, 세션은 `data/sessions.json`에 남아 두 프로그램이 같은 로그인을 씁니다. 설치본은 부팅 때 작업 창과 Talk 창을 함께 엽니다. 두 번째 실행은 이미 켜진 프로세스로 모이고, 트레이 아이콘은 하나이며, 창을 하나 닫으면 프로세스 전체가 끝납니다. 설치본은 작업 프로그램과 Talk을 함께 두고, `--talk` 로 Talk만 엽니다. 메일은 설정에 적은 외부 SMTP 서버로 나갑니다. 587은 STARTTLS, 465는 SSL이고, 계정 암호는 화면으로 다시 내려가지 않습니다. 같은 표에 지식 자료, 근무 달력, 승인, 웹훅, 메일 대기열, API 토큰, 계정, 이슈 색인을 남깁니다. 작업 공간 문서가 기준이고, 저장할 때마다 그 표도 다시 씁니다.

## 작업 공간

파일 형식은 `{ format: 'myworkspace', version: 1, kind: 'workspace' | 'project' }` 입니다. 확장자는 `.mwf` 입니다.

웹은 IndexedDB `myworkspace` 와, 크기가 작으면 `localStorage` 키 `myworkspace-workspace` 에 넣습니다. 데스크톱은 그에 더해 앱 데이터 폴더의 `workspace.mwf` 를 씁니다. 둘 다 있으면 `savedAt` 이 더 최근인 쪽을 엽니다. 파일 메뉴의 저장은 사용자가 고른 경로입니다.

설정(언어, 테마, 글자 크기, 최근 파일)은 `localStorage` 키 `myworkspace-settings` 입니다.

## 도메인

프로젝트 종류는 소프트웨어, 업무, 서비스입니다. 소프트웨어는 스크럼 보드와 칸반 보드를 갖고, 나머지는 칸반 보드만 갖습니다. 이슈 유형은 에픽, 스토리, 작업, 결함, 하위 작업, 개선, 새 기능, 장애, 서비스 요청입니다.

상태 전이는 이름 있는 전이 목록을 따릅니다. 프로젝트에서 허용하면 보드에서는 어떤 상태로든 옮길 수 있습니다. 완료로 들어가면 해결이 비어 있을 때 기본 해결을 채우고, 완료를 벗어나면 해결을 비웁니다.

역할은 관리자, 개발자, 테스터, 고객, 뷰어입니다. 화면에서는 보기, 편집, 책임자로 보입니다. 책임자는 항상 관리자 역할입니다. 보관된 프로젝트는 보기와 관리만 됩니다.

스프린트 보드에는 진행 중인 스프린트의 이슈만 나오고 에픽과 하위 작업은 빠집니다. 칸반에는 에픽과 하위 작업을 뺀 이슈가 상태별로 나뉩니다. 백로그로 떨어지면 스프린트가 비고, 할 일은 백로그 상태가 됩니다. 백로그에서 스프린트로 들어가면 백로그 상태는 할 일이 됩니다.

순위는 그 열 안에서만 `(순서 + 1) * 10` 입니다. 열마다 따로 정렬합니다.

장애와 서비스 요청의 기한은 우선순위에 따라 4, 8, 24, 72, 120시간입니다. 열려 있고 기한을 넘기면 `breached`, 기한 안에 닫히면 `met`, 기한을 넘겨 닫히면 `missed` 입니다.

이슈 고르기는 미리 준비된 조건입니다. `src/domain/issue-filter.js` 가 조건 객체(`{ type: ['bug'], state: ['open'], assignee: ['me'] }`)를 이슈에 맞춰 보고(`runFilter`), 고를 값은 입력된 이슈에서 모읍니다(`filterOptions`). 저장한 필터와 대기열은 `conditions` 로 저장합니다(조건이 없던 기본 필터와 대기열은 `upgradeConditions` 가 같은 id의 기본 조건을 줍니다). 페이지의 이슈 목록은 `type=bug; state=open` 한 줄로 남습니다(`filterToText`/`filterFromText`). 화면은 `src/ui/issuefilter.js` 입니다.

## 회사, 팀, 과제, 페이지

개념의 중심은 `src/domain/teams.js` 입니다. 회사 → 팀 → 과제이고, 정보는 페이지 공간에 둡니다.

![작업 공간 문서 안의 개념: 속함과 링크](docs/architecture/domain.svg)

- 팀(`ws.teams`)은 `{ id, key, name, description, leadId, members: [{ userId, role: 'lead' | 'member' }] }` 입니다. 팀은 관리자만 만들고 지우며, 이름과 구성원은 관리자와 팀장이 바꿉니다(`canManageTeam`). 예전의 그룹(`ws.groups`)은 처음 열 때 팀으로 옮기고, 팀이 하나도 없으면 모두가 든 "기본 팀"을 만듭니다(`ensureTeams`). 팀원 판단(`sharesTeam`)도 팀을 씁니다.
- 과제는 `teamId` 로 팀에 속합니다. 팀원이 자기 팀에 만들고, 하위 과제는 상위의 팀을 따릅니다.
- 관리 방법(`project.methods`)은 이슈 목록, 칸반, 스크럼, 로드맵, 릴리스, 서비스 대기열, 일정 계획, 요구 사항, 테스트입니다. 방법마다 화면이 정해져 있고(`METHODS[].views`), 왼쪽 탐색의 "이 과제"는 `projectViews(project)` 의 화면만 보입니다. 메뉴, 단축키, 버튼도 같은 규칙을 따릅니다: `app.js` 의 `goTo` → `viewBlocked`(관리자 화면, 꺼진 모듈, 과제가 쓰지 않는 화면)를 거치고, `paint` 는 과제에 없는 화면을 `landingView(project)`(보드 → 백로그 → 이슈 → 일정 …)로 바꿉니다(`hasView`). 방법이 없던 과제는 종류와 보드에서 채웁니다(`upgradeMethods`). 하나 이상은 남아야 합니다.
- 과제의 사람은 보기(viewer), 편집(developer), 책임자(administrator) 셋으로 다룹니다(`ACCESS`, `setProjectAccess`, `accessOf`). 기존 역할 표(`ROLE_PERMISSIONS`)는 그대로 쓰고, 화면은 이 세 단계만 보입니다. 과제 삭제는 편집과 별개이며 지금은 관리자만 합니다(`canDeleteProject`).
- 페이지 공간(`ws.spaces`)의 `scope` 는 `company`(모두)와 `team`(그 팀원)뿐입니다. 회사 공간과 팀마다 공간 하나는 늘 있습니다(`ensureSpaceScopes`).

## 문서와 과제의 분리

문서와 페이지는 과제에 속하지 않습니다(작업 공간과 과제는 서로 독립). 과제와 이슈는 링크를 갖고, 과제는 파일을 직접 가질 수 있습니다. 규칙은 `src/domain/links.js` 에 모여 있습니다.

- `project.docLinks` / `issue.docLinks`: `[{ id, kind: 'doc' | 'page' | 'space', refId, by, at }]`. 링크는 원본을 가리키며, 지워도 원본은 남습니다(`linkToProject`, `unlinkFromProject` — 과제의 편집 권한, 링크하는 사람이 열 수 있어야 함).
- `project.files`: 과제가 직접 가진 파일(파일 하나 700KB, `attachProjectFile` — 첨부 권한, `removeProjectFile` — 올린 사람이나 삭제 권한).
- 문서(`ws.documents`)의 공유는 `private | team | company` 와 `teamId` 입니다(`documents.js`: `shareDocument`, `canSeeDocument`, `visibleDocuments(ws, userId)` — 열린 과제와 상관없음). 문서를 지우면 그 문서로 가는 링크도 지웁니다.
- 읽기 권한은 링크로도 생깁니다: 과제(또는 그 이슈)가 팀 문서·페이지·작업 공간을 링크하면 그 과제에 참여하는 사람이 읽습니다(`readableThroughProject`; `canSeeDocument`, `canReadPage`, `canSeeSpace` 가 씀). `private` 문서는 링크해도 만든 사람만 봅니다. 링크로 읽는 페이지는 읽기 전용이며, 함께 쓰기(`server/live.mjs`)도 쓰기는 작업 공간의 사람에게만 줍니다.
- 예전 데이터는 `separateFromProjects`(`ensureSpaceScopes` 끝에서 실행)가 옮깁니다: `scope: 'project'` 공간은 그 과제의 팀 공간(없으면 회사)이 되고 과제가 링크합니다. `visibility: 'project'` 문서는 그 팀 공유가 되고 과제가 링크하며, `workspace` 는 `company`, 문서의 `issueKey` 는 그 이슈의 링크가 됩니다. `projectId`/`issueKey` 필드는 지웁니다. 두 번 실행해도 같습니다.
- 과제를 지워도(`deleteProject`) 문서와 페이지는 남고 링크와 파일만 사라집니다.
- 화면: 문서 보관함(`extra.js` `documentsView` — 위치 탭: 전체, 내 문서, 회사, 팀마다; 새 문서는 템플릿 창 `docTemplatePicker`, 파일 올리기는 `templateId: 'file'` 문서), 과제의 문서와 파일(`src/ui/projectdocs.js` `projectDocsView`, 링크 창 `linkPicker`, 이슈 오른쪽 패널 `issueDocList`). 예제의 문서는 `src/domain/doc-samples.js` 입니다.
- 작업 공간 전체를 바꾸는 일(파일 열기, 예제, 빈 작업 공간, 튜토리얼)은 관리자만 합니다. 화면은 `mayReplaceWorkspace` 로 막고, 서버는 관리자가 아닌 저장이 기존 과제를 빼면 `permission` 으로 거절합니다(`repository.writeWorkspace`).

아래 패널(`src/ui/bottom.js`, `#bottom`)은 활동, 알림, 고른 이슈의 의견, 과제의 문서와 파일을 탭으로 보여 줍니다(`settings.showBottomPanel`, `bottomTab`, `bottomHeight`; Ctrl+Shift+3). 메뉴 막대 오른쪽, 최소화 단추 왼쪽에 패널 단추(왼쪽 · 아래 · 오른쪽)와 언어, 테마, 설정, 정보가 있습니다. 메뉴 글자는 줄을 바꾸지 않고, 자리가 모자라면 `fitMenubar` 가 아이콘과 버전을 숨깁니다(`#menubar.compact`). 창의 최소 폭(`MAIN_MIN_WIDTH`, 1160)은 그 compact 메뉴 막대(영어 1004px)와 창 단추 세 개(138px)에서 왔습니다.

화면은 `src/ui/teams.js`(팀 목록, 팀 화면, 관리 방법 선택)와, 저장하지 않고 그릴 때마다 붙이는 아이콘(`src/ui/autoicons.js`: 아이콘이 없는 칸 이름, 확인란, 제목에 낱말로 고른 아이콘)입니다. 설정, 과제 설정, 확장은 묶음 제목 아래 카드 격자(`.settings-grid`)로 보입니다.

## 페이지 블록과 데이터베이스

![페이지 본문이 저장되고 그려지고 다시 글이 되는 길](docs/architecture/page-blocks.svg)

페이지 본문은 언제나 Markdown 글(`page.body`)로 저장합니다. 블록은 줄 하나짜리 표시로 그 안에 남습니다.

- 컨테이너 블록은 `src/domain/markdown.js` 의 `renderMarkdown` 이 표시 사이를 묶어 그립니다. 종류는 `[[toggle]] 제목`…`[[/toggle]]`(`<details>`), `[[columns]]`…`[[column]]`…`[[/columns]]`(`.columns` 안의 `.md-column`), `[[synced:ID]]`…`[[/synced]]` 입니다. 각 표시는 따로 한 줄에 있고, 코드 블록 안의 표시는 건드리지 않습니다. 편집 중에는 토글이 열린 채로 그려집니다(`{ editing: true }`).
- 편집기(`#page-doc`, contenteditable)의 HTML은 `src/domain/htmlmd.js` 의 `htmlToMarkdown` 이 같은 표시로 되돌립니다. 그리기와 되돌리기를 거쳐도 같은 글이 되는지 `test/unit/blocks.test.js` 가 봅니다.
- 다른 곳의 내용은 읽을 때 채웁니다. `wiki.expandPage` 가 `[[synced-ref:ID]]` 를 원본 동기화 블록의 지금 내용으로 바꾸고(원본을 볼 수 없으면 `[[synced-missing:ID]]`), `ui/database.js` 의 `embedDatabases` 가 `[[database:ID]]` 줄을 그 데이터베이스의 보기로 바꿉니다.
- 편집기 도구는 `ui/slash.js`(`/` 메뉴: 서식 막대와 같은 `formatPage` 명령), `ui/blockdrag.js`(편집기의 맨 위 자식 블록을 손잡이로 옮긴 뒤 `input` 을 보내 초안과 저장이 따라옴), `ui/pagelook.js`(`page.icon`, `page.cover`: 색 띠 이름 또는 페이지 그림 `file:ID`) 입니다. 새 줄은 `<p>` 로 만들어(`defaultParagraphSeparator`) 줄마다 블록이 됩니다.
- 데이터베이스는 `kind: 'table'` 페이지이고 내용은 `page.db = { props, records, views }` 입니다(`page.views` 는 조회 수라서 이름이 다릅니다). 규칙은 `src/domain/database.js`, 수식은 `src/domain/formula.js`(eval 없는 자체 해석기) 입니다. 롤업과 수식은 저장하지 않고 볼 때 계산하며(`valueOf`), 양쪽 관계는 상대 데이터베이스의 항목에도 씁니다. 예전 표 페이지의 열과 행은 `ensureDatabase` 가 처음 열 때 옮깁니다.

- 그려지는 블록: 수식은 `domain/mathtex.js`(TeX → MathML, 라이브러리 없음), 코드 색은 `domain/syntax.js`(`highlight`, 늘 이스케이프), 다이어그램은 `domain/diagram.js`(```` ```diagram ```` 글 → SVG, 흐름도·순서도·원그래프)입니다. 북마크(`[[bookmark:주소 | 제목 | 설명 | 그림]]`), 토글 제목, 버튼은 `ui/richblocks.js` 가 편집기와 읽기 화면을 맡고, 모두 Markdown 한 줄이나 코드 블록으로 저장되어 되돌리기가 같은 글을 냅니다.
- 데이터베이스의 템플릿(`db.templates`), 차트·양식 보기(`view.chart`, `view.form`, 열린 양식은 `submitForm` 만 읽는 사람에게 허용), 하위 항목과 의존 관계(짝을 이루는 관계 속성 두 개), CSV는 `src/domain/database.js` 와 `src/domain/dbtools.js` 에 있습니다. 페이지에 넣은 데이터베이스의 필터와 정렬은 그 페이지에 따로 둡니다(`linkedView`).
- 페이지 잠금(`page.locked`, `wiki.lockPage`)은 서버의 `guardSave` 도 지킵니다. 이 페이지를 가리키는 페이지(`wiki.backlinks`)는 링크 칩 `[[page:ID]]`, 다른 페이지 넣기, 동기화 블록, 데이터베이스 표시를 거꾸로 찾고 읽을 수 있는 것만 돌려줍니다.

## 밖과 닿는 기능

![밖과 닿는 기능: 가져오기, AI 도우미, 자동화, 게시](docs/architecture/services.svg)

화면은 밖의 주소로 직접 요청하지 않습니다. 모두 데이터 서비스를 거칩니다.

- **가져오기와 북마크**: `server/linkpreview.mjs` 의 `readPublic` 이 주소의 모든 단계(리디렉션 포함)를 공개 주소인지 보고, 크기와 시간을 자릅니다. 북마크는 Open Graph만, 가져오기(`clipPage`)는 `src/domain/clip.js` 의 `clipArticle` 로 본문을 찾아(`<article>` → `<main>` → 글이 가장 많은 부모) 메뉴·광고를 빼고 `htmlmd.nodesToMarkdown` 으로 Markdown을 만듭니다.
- **AI 도우미**: 할 일과 프롬프트는 `src/domain/assist.js`(`ASSIST_TASKS`, `assistPrompt`, 질문에 맞는 페이지 고르기 `pagesForQuestion`), 보내기는 `server/assistant.mjs` 입니다. Claude는 공식 SDK(`@anthropic-ai/sdk`)로 `claude-opus-5-5` 를 부르고, 서버 쪽 대체 모델(`fallbacks: 'default'`)을 켭니다. 키가 없으면 SDK가 데이터 서비스 컴퓨터의 `ANTHROPIC_API_KEY` 나 `ant auth login` 로그인을 씁니다. Ollama는 `{주소}/api/chat` 입니다. 설정(`ws.assistant`)은 관리자 설정이고, `publicWorkspace` 가 키를 빼고 `hasKey` 만 보내며, `repository.mjs` 가 저장할 때 키를 되살립니다.
- **자동화**: `src/domain/dbauto.js` 의 `runAutomations` 가 `putRecord`·`updateRecord`·`duplicateRecord` 안에서 돕니다. 같은 mutate 안에서 끝나므로 되돌리기와 저장 검사를 그대로 거치고, 한 번 도는 동안의 변경은 다른 자동화를 부르지 않습니다(`running`). 웹훅은 `outbox` 에 쌓였다가 저장이 끝난 뒤 `/api/automation-hook` 으로 갑니다. 서비스는 그 주소가 어떤 자동화에 적혀 있는지 확인합니다.
- **게시**: `src/domain/publish.js` 가 공개된 페이지만 모아(`publicPages`) 스크립트 없는 HTML을 만들고, 데이터 서비스가 로그인 없이 `GET /p/주소이름` 으로 보냅니다.

## 데이터 서비스와 스키마

설치본은 데이터 서비스를 직접 띄웁니다. `npm run stage` (`scripts/stage-runtime.mjs`)가 `server/index.mjs`와 DB 드라이버를 esbuild로 `src-tauri/runtime/server.cjs` 하나로 묶고, 실행 중인 `node`를 옆에 복사합니다. `--check`는 빈 폴더에서 그 묶음을 띄워 `admin` 첫 로그인까지 확인합니다. `src-tauri/src/core.rs`는 시작할 때 `runtime/node server.cjs --data <앱 데이터>/data --parent-pid <pid>`를 실행하고, 출력은 `service.log`에 남깁니다. 1481 포트를 이미 다른 서비스가 쓰면 새 사본은 스스로 끝납니다.

처음 여는 데이터베이스에는 작업 공간이 없으므로, 서버가 연결할 때 관리자 계정(`admin`)을 만듭니다(`seedAdmin`). 다른 데이터베이스로 바꾸면 사람이 다르므로 세션을 모두 지우고 다시 로그인하게 합니다.

스키마는 `server/schema.mjs`에 있습니다. 버전은 `app_meta.schema_version`이고, 그 행이 없는 예전 데이터베이스는 버전 1로 봅니다. 연결할 때 `ensureSchema`가 없는 표를 만들고 남은 단계(`MIGRATIONS`)를 실행합니다. 프로그램보다 새 버전이면 손대지 않고 거절합니다. MySQL과 SQL Server는 길이 없는 텍스트에 키를 걸 수 없어서 키 열은 `VARCHAR(191)`/`NVARCHAR(191)`입니다. 서버에 데이터베이스가 없으면 "없으면 데이터베이스 만들기"로 `CREATE DATABASE`를 실행합니다. 관리자는 설정 → 데이터베이스 → 스키마에서 표 상태를 확인하고 만들기/올리기를 하거나, DBA에게 줄 SQL 스크립트(`GET /api/schema/sql?engine=`)를 받습니다.

### 서버의 권한 검사

데이터 서비스는 화면과 같은 규칙을 서버에서도 지킵니다(`server/guard.mjs`). 프로그램을 거치지 않고 데이터 서비스에 직접 요청해도 규칙은 그대로입니다.

![바꾸기와 저장의 흐름: mutate, 저장 검사, 함께 쓰기](docs/architecture/save-flow.svg)

함께 쓰는 페이지의 글은 `server/live.mjs` 가 따로 저장하고 개정 번호를 올립니다. 그때 이 컴퓨터의 저장이 진행 중이면 `refreshAfterLive` 가 그 저장이 끝난 뒤 다시 최신 사본을 받습니다. 그래야 다음 저장이 오래된 개정 번호로 거절되지 않습니다.

- `GET /api/workspace`는 사람마다 볼 수 있는 것만 보냅니다(`viewFor`). 보안 수준에 걸린 이슈와 그 하위 작업, 읽을 수 없는 페이지와 작업 공간, 남의 비공개 문서와 필터, 다른 사람의 알림, 그리고 관리자 전용인 API 키·웹훅·보낼 메일·SSO 비밀은 빠집니다.
- `PUT /api/workspace`는 저장된 작업 공간과 비교합니다(`guardSave`). 그 사람이 볼 수 없던 항목은 저장된 그대로 되돌려 놓고, 권한 없는 변경이 있으면 저장 전체를 거절합니다(403 `permission`). 이슈 필드마다 필요한 권한(상태는 `transition`, 담당은 `assign`, 의견은 `comment`, 작업 기록은 `work`, 그 밖은 `edit`), 이슈 추가는 `create`, 삭제는 `delete`, 과제 설정은 `admin`이 필요합니다(구성원과 팀은 팀 책임자도 바꿉니다). 페이지 내용은 편집할 수 있는 사람, 문서는 쓴 사람, 필터는 만든 사람, 작업 공간 설정은 만든 사람만 바꿉니다. 의견·좋아요·관찰은 읽는 사람도 남깁니다. 남의 사용자 기록과 회사 설정은 저장된 값으로 되돌립니다.
- 비교하기 전에 저장된 작업 공간을 프로그램이 여는 방식(`upgradeWorkspace`) 그대로 다듬고, 빈 값과 키 순서 차이는 같은 것으로 봅니다. 그래야 정상적인 저장이 거절되지 않습니다.
- 거절은 감사 기록에 `save-denied`로 남고, 프로그램은 서버의 사본을 다시 받아 화면을 맞춥니다.
- 관리자의 저장은 검사하지 않습니다. API 키(`/api/rest/*`)는 사람에 묶이지 않으므로 회사 전체가 볼 수 있는 것만 받습니다.

## 데스크톱

`src-tauri` 는 창, 파일 대화상자, 텍스트 읽기·쓰기, 자동 저장 경로, 설치 직후 언어와 설정 초기화를 담당합니다. 창 위치는 구성 폴더의 `window-state.json` 에 남습니다. 화면이 준비되면 창을 보여주고, 12초가 지나도 보이지 않으면 셸이 직접 보여 줍니다.

식별자는 `com.shkwon.myworkspace.multios` 입니다 (이전 이름 MyWorkForce 의 `com.shkwon.myworkforce` 폴더는 처음 시작할 때 옮겨집니다).

## 설명서

사용 설명서(`UsersGuide*.md`)와 튜토리얼 문서(`docs/Tutorial*.md`)의 그림은 본문 안, 설명하는 문단 바로 아래에 있습니다. 한 줄짜리 그림 줄 `![캡션](assets/guide/<id>.<ko|en>.jpg)`(docs 안에서는 `../assets/...`)을 `figures.js` 의 `extractFigures`/`placeFigures` 가 그 자리의 그림으로 바꿉니다. 같은 경로라 GitHub에서도 그림이 보입니다. 그림은 `npm run guide:shots`(`scripts/guide-shots.mjs`)가 쇼핑몰 예제로 찍습니다. `test/unit/guides.test.js` 는 모든 그림 줄의 파일이 그 언어로 있는지, 그림이 본문 사이에 놓이는지, 튜토리얼의 장마다 그림과 확인이 있는지 봅니다.
