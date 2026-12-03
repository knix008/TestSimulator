# Closed limits (package limits)

## 새 창에서 편집 / Editing in a New Window

**한국어** — **보기 › 창 › 새 창** 은 같은 문서를 편집하는 두 번째 창("문서 이름 : 2")을 엽니다. 메뉴·도구 모음·패널이 모두 있는 편집 창이며, 어느 창에서 고쳐도 다른 창에 바로 나타납니다. 실행 취소·다시 실행은 두 창이 한 기록을 함께 쓰고, 현재 슬라이드·선택·확대/축소·보기는 창마다 따로입니다. 새 창의 저장은 기본 창의 문서를 저장합니다. 기본 창을 닫으면 새 창도 닫히고, 저장하지 않은 변경은 기본 창에서 한 번만 묻습니다. 서로 다른 슬라이드를 두 창에서 동시에 고쳐도 둘 다 남습니다.

**English** — **View › Window › New Window** opens a second window that edits the same document ("document : 2"). It is the whole editor; an edit in either window shows in the other at once. Undo / Redo is one history for both windows; current slide, selection, zoom and view are per window. Save in the new window saves the main window's document. Closing the main window closes the new windows (unsaved changes are asked about once, in the main window). Edits made at the same time on different slides in two windows both survive.

## XPS / OpenXPS 벡터 내보내기 / Vector XPS / OpenXPS

**한국어** — **파일 › 내보내기 › XPS 문서 / OpenXPS 문서** 는 슬라이드마다 벡터 페이지를 만듭니다. 도형·선·표·차트·아이콘은 경로(단색·그라데이션 채우기, 점선), 글자는 선택·검색되는 글리프, 그림은 이미지 리소스가 됩니다. 쓰인 글꼴은 XPS 규격대로 난독화한 .odttf 로 포함됩니다(사용권이 제한된 글꼴은 포함하지 않고 그 글자는 그림으로). 동영상·3D·무늬 채우기·그림자·화살촉처럼 벡터 형태가 없는 부분만 그림으로 들어갑니다. Windows 의 XPS 뷰어로 열 수 있습니다.

**English** — **File › Export › XPS Document / OpenXPS Document** writes a vector page per slide: shapes, lines, tables, charts and icons as paths (solid / gradient fills, dashes), text as selectable, searchable glyphs, pictures as image resources. The fonts used are embedded as obfuscated .odttf parts (XPS specification); fonts with a Restricted License are not embedded and their text becomes a picture. Only parts without a vector form (video, 3-D, pattern fills, shadows, arrowheads) are pictures. The file opens in Windows' XPS Viewer.

## 다이어그램 그래픽 보조자 / 다이어그램 그래픽 assistant

**한국어** — 계층 구조 다이어그램 그래픽에서 **서식 › 다이어그램 그래픽 디자인 › 보조자 추가** 로 넣은 보조자는 부모 바로 아래 줄, 부모 연결선 옆(첫 보조자는 왼쪽)에 놓이고, 부모의 다른 하위 도형은 한 줄 아래로 내려갑니다. PPTX 파일로 저장하면 조직도 레이아웃의 진짜 보조자 노드(asst)가 되어 다른 프로그램에서도 보조자로 다뤄집니다.

**English** — In a hierarchy Diagram Graphic, an assistant added with **Format › Diagram Graphic Design › Add Assistant** sits one row below its parent, beside the parent's connector (the first one on the left), with the parent's other children one row lower. Saved as PPTX it is a real assistant node (asst) of the Organization Chart layout, so other programs treat it as an assistant too.

## 붙여넣기 옵션 › 포함 / Paste Options › Embed

**한국어** — 개체를 붙여 넣은 뒤 **붙여넣기 옵션 › 포함** 을 고르면 *포함된 프레젠테이션 개체* 가 됩니다. 개체 크기의 슬라이드 한 장짜리 프레젠테이션(.pptx)을 품고 그 슬라이드 그림을 보여 줍니다. 두 번 누르거나 오른쪽 단추 메뉴 › **새 탭에서 프레젠테이션 열기** 로 그 프레젠테이션을 새 탭에서 엽니다. PPTX 파일로 저장하면 OOXML 포함된 프레젠테이션이 됩니다.

**English** — After pasting objects, **Paste Options › Embed** makes an *embedded presentation object*: it holds a one-slide presentation (.pptx) the size of the objects and shows that slide's picture. Double-click it, or right-click › **Open Presentation in a New Tab**, to open that presentation in a new tab. Saved as PPTX it is a standard OOXML embedded presentation.

## 전환 효과와 PPTX / Transitions and PPTX

**한국어** — PPTX 형식에 없는 전환은 PPTX 파일로 저장할 때 가장 가까운 PPTX 전환이 됩니다(애너그램 → 변형(문자), 조리개 → 원, 피벗 → 쐐기, 개체 큐브 → 회전, 페이지 넘기기 → 페이지 말아 넘기기, 물방울 → 잔물결, 반사 → 갤러리 …). 이 앱에서 다시 열면 원래 전환 그대로입니다. 다른 프로그램에서 만든 PPTX 파일의 회전·상자·궤도·관람차·플라이스루·잘라내기·임의 막대·빗살·임의 전환도 각자 그대로 읽힙니다.

**English** — Transitions the PPTX format lacks become the closest PPTX transition when saved (Anagram → Transform by characters, Iris → Circle, Pivot → Wedge, Object Cube → Rotate, Page Flip → Page Curl, Droplet → Ripple, Reflection → Gallery …); this app reopens them exactly. Rotate, Box, Orbit, Ferris Wheel, Fly Through, Cut, Random Bars, Comb and Random from PPTX files made elsewhere are read as themselves too.

## 끌어 놓은 글꼴 / Dropped fonts

**한국어** — 글꼴 파일(.ttf/.otf)을 끌어 놓으면 이 창에서 바로 쓸 수 있고, 문서에도 포함되어 다른 컴퓨터에서 열어도 그 글꼴로 보입니다(**글꼴 포함** 을 켜고 PPTX 파일로 저장하면 PPTX 파일에도 들어감). 사용권이 포함을 막은 글꼴은 이 창에서만 쓰입니다.

**English** — A dropped font file (.ttf / .otf) can be used in the window at once and is also kept in the document, so the deck shows in it on other computers (with **Embed fonts** on it also goes into PPTX files). Fonts whose licence forbids embedding are used in this window only.

## 97-2003 형식(.ppt)의 애니메이션과 전환 / Animations and transitions in .ppt files

**한국어** — 97-2003 형식 파일(.ppt)을 열면 슬라이드 전환(효과·방향·속도·클릭/시간 후 넘기기)과 애니메이션(2002 이후 형식의 나타내기·강조·끝내기 효과, 함께/다음에/클릭할 때, 지연·재생 시간, 트리거, 그보다 오래된 파일의 나타내기 효과)이 함께 들어옵니다. **다른 이름으로 저장 › 97-2003 형식(.ppt)** 도 전환과 애니메이션을 저장해 다른 프로그램에서도 그대로 재생됩니다. 97-2003 형식에 없는 새 전환은 가장 가까운 옛 전환으로, 재생 시간은 느림/보통/빠름으로 저장되며 이동 경로·미디어 동작 애니메이션은 저장되지 않습니다.

**English** — Opening a 97-2003 format file (.ppt) brings its slide transitions (effect, direction, speed, advance on click / after a time) and animations (2002-format entrance, emphasis and exit effects, With / After / On Click, delays and durations, triggers; the entrance builds of older files) along. **Save As › 97-2003 format (.ppt)** writes transitions and animations too, and other programs play them. Transitions newer than the 97-2003 format become the closest older one with a slow / medium / fast speed; motion-path and media-action animations are not saved in that format.

## 남은 제한과 이유 / Limits that remain, and why

**한국어** — **연필 잉크** 는 PPTX 파일에 펜으로 저장됩니다. 연필 효과(`inkEffects="pencil"`)가 든 잉크를 그리다가 꺼지는 프로그램이 있기 때문이며, 은하·무지개 같은 다른 효과 잉크는 그대로 저장됩니다. **슬라이드 수 필드** 는 PPTX 형식에 그런 필드가 없어 텍스트로 저장되며 이 앱에서 다시 열면 필드로 돌아옵니다. **스케치 선** 은 스케치 선 스타일을 아는 프로그램에서만 스케치로 보이고, 모르는 프로그램에서는 보통 선으로 보입니다.

**English** — **Pencil ink** is saved to PPTX files as pen, because some programs close while drawing ink with the pencil effect (`inkEffects="pencil"`); galaxy / rainbow and other effect inks are kept. The **Slide Count field** is saved as text because the PPTX format has no such field; reopened in this app it is a field again. **Sketched lines** show sketched only in programs that know the sketched line style; others show plain lines.
