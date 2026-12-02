# collab — 버전 기록 · 공동 작업 · 메모 · 비교 · 보호 · 문서 검사 / Version History, Co-authoring, Comments, Compare, Protection, Inspect

## 버전 기록 / Version History

**한국어** — **파일 › 정보 › 버전 기록** 또는 **검토 › 버전 기록** 을 누르면 아래 패널의 **버전 기록** 탭이
열립니다. 라이브러리(DB)에 저장한 프레젠테이션은 저장할 때마다 개정(작성자·시각·크기)이 남고, 파일이나
저장하지 않은 문서는 저장할 때와 자동 저장 간격(설정 › 일반 › 자동 저장)마다 버전이 남습니다(데스크톱: 앱
데이터 폴더, 웹: 브라우저 저장소, 문서마다 30개). 줄마다 **보기**(읽기 전용 창에서 슬라이드를 넘겨 봄),
**복원**(지금 내용은 「복원 전」 버전으로 남고, 실행 취소 가능), **사본 저장**, **현재와 비교**(검토 › 비교와 같은
수정 내용 창) 단추가 있습니다. **지금 버전 저장** 으로 언제든 버전을 남길 수 있습니다.

**English** — **File › Info › Version History** (or **Review › Version History**) opens the **Version History**
tab of the bottom panel. A presentation stored in the library (database) keeps every save as a revision
(author, time, size); a file or an unsaved document keeps a version on every save and every autosave
interval (Settings › General › Autosave; desktop: the app data folder, web: browser storage, 30 per
document). Each row has **Open** (a read-only viewer window with slide thumbnails), **Restore** (the
current state is kept as a "Before restore" version, and Undo works), **Save a Copy** and **Compare with
Current** (the Revisions pane of Review › Compare). **Save Version Now** keeps one at any time.

## 공동 작업 / Co-authoring

**한국어** — 라이브러리에 저장하고 **파일 › 공유** 에서 「모두 편집 가능」으로 공유하면, 같은 DB(SQLite 파일·
MySQL·MariaDB·PostgreSQL·SQL Server, 웹은 같은 브라우저의 탭)를 쓰는 사람이 함께 편집할 수 있습니다. 함께 연
사람은 메뉴 막대 오른쪽에 색 원(이니셜)으로 보이고(누르면 그 사람이 있는 슬라이드로 이동), 슬라이드 축소판과
캔버스에도 「○○ 님이 편집 중」 표시가 나옵니다. 변경 내용은 몇 초마다 자동 저장되고 상대 창에 합쳐집니다
(**검토 › 공동 작업 자동 저장** 으로 끄고 켬, **검토 › 지금 동기화**). 서로 다른 곳을 고치면 그대로 합쳐지고,
같은 개체의 같은 속성을 둘 다 고쳤을 때만 **변경 내용 충돌** 창이 떠서 곳마다 「내 변경 유지 / 상대 변경 사용」을
고릅니다(표는 셀마다, 그룹은 안의 개체마다 따로 합칩니다). 다른 탭으로 옮겨도 함께 편집 중으로 표시됩니다. 저장자 이름은 설정 › DB 의 「사용자 이름」입니다.

**English** — Save to the library and share it as "Everyone can edit" (**File › Share**): everyone using the
same database (SQLite file, MySQL, MariaDB, PostgreSQL, SQL Server; on the web, tabs of the same browser)
can edit together. Co-authors appear as coloured initials at the right of the menu bar (click one to go
to their slide), on the slide thumbnails, and as an "X is editing" frame around the object they work on.
Changes are saved automatically every few seconds and merged into the other windows (**Review ›
Co-authoring AutoSave** turns this off, **Review › Sync Now** pulls at once). Changes to different things
merge silently; only when both changed the same property of the same object does the **Conflicting
Changes** window ask, per change, "Keep mine / Use theirs" (tables merge cell by cell, groups object by object). Switching to another tab does not make you leave. Your name is Settings › Database › User name.

## 메모 / Comments

**한국어** — 개체를 고르고 **검토 › 메모**(삽입 › 메모, 우클릭 › 메모)를 누르면 그 개체에 붙은 메모가, 아무것도
고르지 않으면 슬라이드 위치에 붙은 메모가 생깁니다. 아래 패널 **메모** 탭에서 `@` 를 치면 라이브러리 사용자와
문서의 메모 작성자가 제안되어 언급할 수 있습니다(목록에 없는 이름도 `@이름` 으로 적으면 됨). 스레드마다 답글,
**해결 / 다시 열기**, 편집, 삭제가 있고, 위쪽 막대에서 이전·다음 메모, 범위(이 슬라이드 / 모든 슬라이드),
필터(모든·열린·해결된·내 메모·나를 언급), 메모 **표시** 켜고 끄기, **삭제**(이 메모 / 이 슬라이드 / 문서 전체)를
고릅니다. 캔버스의 메모 표시를 끌어 옮길 수 있습니다.

**English** — Select an object and choose **Review › Comment** (also Insert › Comment and the context menu): the
comment is anchored to that object; with nothing selected it is anchored to a point on the slide. In the
**Comments** tab of the bottom panel, typing `@` suggests library users and comment authors (any other
`@name` works too). Each thread has replies, **Resolve / Reopen**, edit and delete; the bar above has
previous / next comment, scope (this slide / all slides), filter (all, open, resolved, mine, mentioning
me), **Markers** on / off and **Delete** (this comment / all on the slide / all in the document). Comment
markers on the canvas can be dragged.

## 비교 / Compare

**한국어** — **검토 › 비교…** 로 다른 `.myspeech` 나 `.pptx` 를 고르면 아래 패널에 **수정 내용** 탭이 열려
슬라이드 추가·삭제·이동, 개체 추가·삭제·이동/크기, 텍스트·서식 변경, 노트·레이아웃·배경·전환·애니메이션, 테마·
슬라이드 크기 변경을 보여 줍니다(캔버스에는 파란 번호 표시). 줄마다 **적용 / 취소**, 위쪽에서 **모두 적용 / 모두
취소**, 이전·다음 변경, **검토 끝내기** 를 누릅니다. 적용은 실행 취소할 수 있습니다.

**English** — **Review › Compare…** opens another `.myspeech` or `.pptx`; the **Revisions** tab lists inserted /
deleted / moved slides, inserted / deleted / moved or resized objects, text and formatting changes, notes,
layout, background, transition, animation, theme and slide-size changes (blue numbered markers on the
canvas). Each row has **Accept / Reject**; the bar has **Accept All / Reject All**, previous / next change
and **End Review**. Accepting can be undone.

## 프레젠테이션 보호 / Protect Presentation

**한국어** — **파일 › 정보 › 프레젠테이션 보호**(또는 파일 › 정보 › 정보 창):
* **암호 설정** — 저장한 `.myspeech` 를 AES-256(PBKDF2 250 000회)으로 암호화합니다. 열 때 암호를 묻습니다. 암호를
  잊으면 열 수 없습니다. 같은 창에서 「암호 제거」. 라이브러리(DB)에 저장할 때도 암호화되고(목록에는 흐린 축소판),
  라이브러리에서 열 때 암호를 묻습니다. 함께 편집하는 사람도 같은 암호가 필요합니다.
* **쓰기 암호** — 암호 없이 열면 읽기 전용(노란 막대의 「암호 입력」으로 풀기).
* **최종본으로 표시** — 빨간 막대가 뜨고 편집이 막힙니다. 「편집」을 누르면 최종본 표시가 풀립니다.
* **항상 읽기 전용으로 열기** — 열 때 읽기 전용, 막대의 「편집」으로 편집.
PowerPoint 파일(.pptx)의 암호는 PowerPoint 저장 대화 상자 쪽에서 다룹니다.

**English** — **File › Info › Protect Presentation** (or the File › Info window):
* **Encrypt with Password** — the saved `.myspeech` is encrypted with AES-256 (PBKDF2, 250 000 rounds); opening
  asks for the password. A lost password cannot be recovered. "Remove Password" in the same window. Saving to the
  library (database) stores the deck encrypted too (the list shows a blurred thumbnail); opening it from the
  library asks for the password, and co-authors need the same password.
* **Password to Modify** — without it the presentation opens read-only ("Enter Password" on the yellow bar).
* **Mark as Final** — a red bar appears and editing is blocked; **Edit Anyway** removes the mark.
* **Always Open Read-Only** — opens read-only; **Edit Anyway** on the bar enables editing.
PowerPoint (.pptx) passwords are handled by the PowerPoint save options.

## 문서 검사 · 호환성 검사 / Inspect Document, Check Compatibility

**한국어** — **파일 › 정보 › 문서 검사** 는 메모, 문서 속성·개인 정보, 발표자 노트, 숨긴 슬라이드, 슬라이드 밖
콘텐츠, 숨긴 개체, 사용자 지정 데이터, 녹음·녹화·잉크를 찾아 항목마다 **모두 제거** 할 수 있습니다(실행 취소 가능).
**호환성 검사** 는 PowerPoint(.pptx)로 저장할 때 바뀌거나 없어지는 기능(아이콘, 일부 그림 필터, PowerPoint 에
없는 애니메이션, 새 전환, 메모 답글·해결 상태, 쓰기 암호 …)을 슬라이드 번호와 함께 보여 줍니다.

**English** — **File › Info › Inspect Document** finds comments, document properties and personal information,
speaker notes, hidden slides, off-slide content, invisible objects, custom data, and recordings / ink, with
**Remove All** per category (undoable). **Check Compatibility** lists what changes or is lost when saving as
PowerPoint (.pptx) — icons, some picture filters, animation effects PowerPoint lacks, newer transitions,
comment replies / resolved state, the password to modify … — with slide numbers.

## 정보 · 문서 속성 / Info, Properties

**한국어** — **파일 › 정보 › 정보** 창은 보호 상태, 검사, 버전 수, 속성 요약(슬라이드·단어·미디어 크기·만든/수정한
날짜·총 편집 시간)을 한눈에 보여 줍니다. **문서 속성** 은 요약(제목·주제·작성자·관리자·회사·범주·키워드·설명·
상태), **사용자 지정** 속성(텍스트·숫자·날짜·예/아니요), **통계**(슬라이드·숨긴 슬라이드·단어·단락·노트·메모·개체·
미디어 크기, 만든/수정한 날짜, 마지막 수정한 사람, 총 편집 시간) 탭으로 되어 있습니다.

**English** — **File › Info › Info** shows protection, inspection, the number of versions and a properties
summary (slides, words, media size, created / modified, total editing time). **Properties** has a
**Summary** tab (title, subject, author, manager, company, category, keywords, comments, status), **Custom**
properties (text, number, date, yes/no) and **Statistics** (slides, hidden slides, words, paragraphs, notes,
comments, objects, media size, created / modified, last modified by, total editing time).

## 파일 형식 .spch · 파일과 DB에 함께 저장 / The .spch file type, saving to a file and the database

**한국어** — MySpeechMaster 문서는 이제 **`.spch`** 파일로 저장되고, 탐색기에서 전용 문서 아이콘(접힌 모서리 종이 위
슬라이드 보드와 「SPCH」 표시)으로 보입니다. 이전 버전의 `.myspeech` 파일도 그대로 열리고 같은 이름으로 저장됩니다.
**저장(Ctrl+S)** 은 늘 파일에 씁니다(처음이면 다른 이름으로 저장). **설정 › 데이터베이스** 의 **「파일로 저장할 때 DB에도
저장」**(기본: 꺼짐)을 켜면 같은 저장이 라이브러리(DB)에도 저장합니다 — 처음엔 새 항목, 그다음엔 같은 항목을 고칩니다.
DB가 설정되지 않았거나 연결할 수 없으면 이 항목은 꺼진 채로 바꿀 수 없습니다. 이 항목이 꺼져 있으면 라이브러리에서 연
문서도 저장은 파일에만 합니다(처음엔 다른 이름으로 저장). 그러면 상태 표시줄에 DB 아이콘(!)이 보여 라이브러리 사본이 파일보다
오래되었음을 알리고, 누르면 라이브러리에 저장합니다. DB 저장이 실패해도 파일은 저장되고 경고만 보입니다. **파일 › 라이브러리에 저장** 은 그대로 있습니다. 공동 작업(함께 편집 표시·동기화·
자동 저장)도 이 항목이 켜져 있을 때만 동작하며, 꺼져 있으면 DB에 자동으로 쓰지 않습니다(검토 메뉴의 두 항목은 흐리게, 툴팁에 이유).

**English** — MySpeechMaster documents are now saved as **`.spch`** files and show their own document icon in the file
manager (a folded-corner page with the slide board and an "SPCH" label). Older `.myspeech` files still open and are saved
under their own name. **Save (Ctrl+S)** always writes the file (Save As the first time). With **Settings › Database ›
"Also save to the database when saving to a file"** (off by default) the same save also stores the deck in the library:
a new entry the first time, then the same entry is updated. The box is disabled when no database is set up or it cannot be
reached. With the box off, Save writes only the file even for a deck opened from the library (Save As the first time);
the status bar then shows a database icon (!) meaning the library copy is older than the file — click it to save to the
library. If the database part fails, the
file is still saved and a warning is shown. **File › Save to Library** stays as before. Co-authoring (presence, sync,
AutoSave) also runs only while the box is on; when it is off nothing is written to the database automatically (the two
Review menu items are greyed out with the reason as tooltip).

## 메모(개체에 붙는 쪽지) / Memos attached to objects

**한국어** — 개체를 오른쪽 단추로 눌러 **메모 추가 / 메모 보기 / 메모 삭제**, **검토 › 메모 추가**(`Ctrl+Alt+M`). 메모는 `.spch` 와
`.pptx`(도형에 붙은 최신 메모)에 저장됩니다. **메모 목록** 탭: 범위 이 슬라이드 / 모든 슬라이드 / 이 개체, 줄마다 개체 이름·슬라이드
번호·내용·작성자·시각, 그 자리 편집, 삭제, 이 개체 / 이 슬라이드 / 모든 메모 삭제(확인, 실행 취소 가능).

**English** — Right-click an object › **Add Memo / View Memos / Delete Memos**, **Review › Add Memo** (`Ctrl+Alt+M`). Memos are saved in
`.spch` and `.pptx` (modern comments anchored to the shape). **Memo List** tab: scope this slide / all slides / this object; each row
shows the object name, slide number, text, author and time; edit in place, delete, delete all of the object / slide / document
(with a question, undoable).
