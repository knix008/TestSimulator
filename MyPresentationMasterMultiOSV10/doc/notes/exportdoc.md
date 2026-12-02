# exportdoc — File › Export… (HTML, Word, PDF, Markdown, pictures)

The User's Guide chapter 25 ("The Export dialog") already carries these paragraphs; this note keeps them per feature.

## 내보내기 대화 상자 / The Export dialog

**KO** — **파일 › 내보내기 › 내보내기…**, 도구 모음의 **내보내기** 단추(인쇄 옆), 슬라이드 목록·여러 슬라이드 보기·슬라이드·개체의 바로 가기 메뉴가 같은 대화 상자를 엽니다. 왼쪽에서 형식(HTML, Word, PDF, Markdown, 그림)을 고르고 오른쪽에서 종류와 옵션을 정한 뒤 **내보내기**를 누릅니다. 데스크톱은 저장 대화 상자로, 웹은 다운로드로 저장합니다. 쓴 옵션은 다음에도 기억합니다.

**EN** — **File › Export › Export…**, the **Export** toolbar button (next to Print) and the context menus of the slide list, the slide sorter, the slide and every object open the same dialog. Pick a format on the left (HTML, Word, PDF, Markdown, Pictures), its type and options on the right, then **Export**. The desktop saves through the save dialog, the web build downloads. The options are remembered.

## 슬라이드 범위 / Slide range

**KO** — **모두**(숨긴 슬라이드는 *숨긴 슬라이드*를 켤 때만), **현재**, **선택**, **사용자 지정**. 사용자 지정은 `1-3, 5, 8-` 같은 페이지 범위를 입력하거나 미리 보기에 체크합니다(**모두 선택 / 선택 해제**). 둘은 서로 따라 바뀝니다. 잘못된 범위는 빨간 입력란과 도구 설명으로 알려 주고 **내보내기**를 끕니다. 범위는 모든 형식(HTML 문서·재생기, Word 문서·유인물, PDF 모든 종류, Markdown, 그림)에 적용됩니다.

**EN** — **All** (hidden slides only with *Hidden slides* ticked), **Current**, **Selected**, **Custom**. Custom takes a page range such as `1-3, 5, 8-` or ticks in the thumbnail picker (**Select All / Select None**); each follows the other. A bad range turns the field red, its tooltip names the bad part, and **Export** is off. The range applies to every format (HTML document and player, Word document and handouts, every PDF type, Markdown, pictures).

## HTML

**KO** — *문서*: 제목·단락·목록(수준)·링크·HTML 표(병합 셀)·MathML 수식·그림이 있는 반응형 페이지 하나, 목차와 발표자 메모 선택, 테마 색·글꼴, 어두운 화면·인쇄 CSS. 그림은 *포함*(data: URI, 파일 하나) 또는 *별도 파일*(`<이름>_files/`; 웹은 .zip). *슬라이드 그림만*은 슬라이드마다 그림 하나. *프레젠테이션 재생기*는 기존 슬라이드 쇼 페이지입니다.

**EN** — *Document*: one responsive page with headings, paragraphs, lists by level, links, HTML tables (merged cells), MathML equations and pictures; optional contents and speaker notes; theme colours and fonts, dark-scheme and print CSS. Pictures *Embedded* (data: URIs, one file) or *Separate files* (`<name>_files/`; web: a .zip). *Slide pictures only* puts one picture per slide. *Presentation player* is the slide-show page.

## Word

**KO** — *문서*: 슬라이드마다 제목 1(책갈피·목차 링크), 글머리 기호·번호 목록과 수준(numbering.xml), Word 표(머리글 행 반복, gridSpan/vMerge), 그림, Office 수식, "Speaker Notes" 스타일의 메모, 목차, 슬라이드마다 새 페이지, 용지·방향·여백. *유인물*: 다섯 가지 레이아웃(붙여넣기/연결).

**EN** — *Document*: Heading 1 per slide (bookmarked, linked from the contents), bullet / numbered lists with levels (numbering.xml), Word tables (repeated header row, gridSpan / vMerge), pictures, Office Math equations, notes in a "Speaker Notes" style, table of contents, a new page per slide, paper / orientation / margins. *Handouts*: the five layouts (paste / paste link).

## PDF

**KO** — *슬라이드*(책갈피, 구조 태그, PDF/A, 메모, 잉크, 품질), *문서*(HTML 문서 배치를 페이지로: 데스크톱은 인쇄 창의 PDF로 저장해 텍스트 선택 가능, 웹은 그림 PDF), *슬라이드 노트*, *유인물*(페이지당 1·2·3·4·6·9), *개요*.

**EN** — *Slides* (bookmarks, structure tags, PDF/A, comments, ink, quality), *Document* (the HTML document paginated: desktop through the print window's PDF, text selectable; web a picture PDF), *Notes pages*, *Handouts* (1, 2, 3, 4, 6, 9 per page), *Outline*.

## Markdown

**KO** — 슬라이드마다 `## 번호. 제목`, 목록과 수준, GFM 표, 링크(다른 슬라이드는 `#slide-N`), `$…$`/`$$…$$` 수식, 인용문 메모, 머리말. 그림: *포함* — *끝에 정의*(`![설명][img-…]` + 문서 끝 `[img-…]: data:…`) 또는 *본문 안* `![설명](data:…)`; *별도 파일* — `<이름>_images/`(데스크톱 폴더, 웹 .zip). 그림 형식 PNG/JPEG/SVG, 최대 너비, 해상도.

**EN** — `## N. Title` per slide, lists with levels, GFM tables, links (other slides as `#slide-N`), `$…$` / `$$…$$` equations, notes as block quotes, front matter. Pictures: *Embedded* — *Definitions at the end* (`![alt][img-…]` plus `[img-…]: data:…` at the end) or *Inline* `![alt](data:…)`; *Separate files* — `<name>_images/` (desktop folder, web .zip). Picture format PNG / JPEG / SVG, max. width, resolution.

## 그림 / Pictures

**KO** — 슬라이드마다 PNG·JPEG·SVG·GIF·TIFF·BMP·EMF 파일 하나. 웹은 한 장이면 파일, 여러 장이면 .zip; 데스크톱은 여러 장이면 폴더를 고릅니다.

**EN** — One PNG, JPEG, SVG, GIF, TIFF, BMP or EMF file per slide. Web: one file, or a .zip for several; desktop: a folder for several.
