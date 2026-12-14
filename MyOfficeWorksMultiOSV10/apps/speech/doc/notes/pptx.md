# PPTX / OpenDocument 파일 형식 (package pptx)

## 열 수 있는 파일 · Files you can open

**한국어** — 파일 › 열기(Ctrl+O)에서 MyOfficeWorks 발표 자료 만들기 문서(.myspeech)뿐 아니라 PPTX 프레젠테이션(.pptx),
PPSX 쇼(.ppsx), POTX 서식 파일(.potx), 암호로 보호된 PPTX 파일, OpenDocument 프레젠테이션(.odp),
97-2003 형식 프레젠테이션(.ppt)을 열 수 있습니다. 파일은 확장자가 아니라 내용으로 구분하므로 이름이 바뀐
파일도 열립니다. 창으로 끌어다 놓아도 열립니다. 가져온 파일은 새 탭에 열리며, 저장(Ctrl+S)하면 원본을 덮어쓰지
않고 .myspeech로 저장할 위치를 묻습니다. .ppsx 파일은 열자마자 슬라이드 쇼가 시작되고, .potx 서식 파일은 제목 없는
새 프레젠테이션으로 열립니다. .ppt 파일은 슬라이드, 텍스트(크기·굵게·기울임·밑줄·색·글꼴·정렬·글머리 기호),
그림, 도형, 그룹, 자유형, 메모, 숨긴 슬라이드를 가져옵니다(최선의 변환 — 애니메이션은 가져오지 않습니다).

**English** — File › Open (Ctrl+O) opens MyOfficeWorks Presentations documents (.myspeech) and also PPTX presentations
(.pptx), PPSX shows (.ppsx), POTX templates (.potx), password-protected PPTX files, OpenDocument
presentations (.odp) and 97-2003 format presentations (.ppt). Files are recognised by their content, so a renamed
file still opens; dropping a file on the window works too. An imported file opens in a new tab; Save (Ctrl+S) asks
where to save it as .myspeech instead of overwriting the original. A .ppsx starts its slide show right away and a
.potx template opens as a new untitled presentation. A .ppt brings slides, text (size, bold, italic, underline,
colour, font, alignment, bullets), pictures, shapes, groups, freeforms, notes and hidden slides (best effort —
animations are not imported).

## 암호로 보호된 파일 · Password-protected files

**한국어** — 암호로 보호된 PPTX 파일을 열면 암호 창이 뜹니다. 틀린 암호를 넣으면 다시 묻습니다. 저장할 때는
파일 › **다른 형식으로 저장…** 또는 파일 › 내보내기 › **암호로 보호된 PPTX (.pptx)…** 에서 암호와 암호
확인을 입력하면 OOXML 표준 암호화(AES-256, SHA-512)로 암호화됩니다. 다른 프로그램에서도 같은 암호로 열 수
있습니다. 암호를 비워 두면 암호 없이 저장합니다. 정보 › 암호 설정으로 문서를 암호화해 두었다면 PPTX 형식으로
저장할 때도 그 암호가 쓰입니다. 잊어버린 암호는 복구할 수 없습니다.

**English** — Opening a password-protected PPTX file shows a password box; a wrong password asks again. To
save one, use File › **Save As Other Format…** or File › Export › **Password-Protected PPTX (.pptx)…**, type the
password twice and the file is encrypted with standard OOXML encryption (AES-256, SHA-512) — other programs open it with the
same password. Leave the password empty to save without one. A document protected with Info › Encrypt with Password
uses that password for PPTX saves too. A forgotten password cannot be recovered.

## 다른 형식으로 저장 · Save As Other Format

**한국어** — 파일 › 다른 형식으로 저장… 창에서 PPTX 프레젠테이션(.pptx), PPSX 쇼(.ppsx — 열면 바로
쇼 시작), POTX 서식 파일(.potx), OpenDocument 프레젠테이션(.odp) 가운데 하나를 고르고 저장을 누릅니다.
같은 형식은 파일 › 내보내기 하위 메뉴에도 있습니다. OpenDocument 형식에도 암호를 걸 수 있습니다(ODF 표준 암호화; 일부 프로그램은 암호 걸린 ODP를 열지 못합니다).
내보낸 PPTX 파일에는 메모, 구역, 숨긴 슬라이드, 메모 마스터·유인물 마스터, 사용자 지정 쇼, 슬라이드 번호
필드, 메모(댓글), 문서 속성이 들어가고, 차트에는 스프레드시트(XLSX) 데이터가 함께 들어 있어 다른 프로그램에서도 "데이터 편집"이
동작합니다. MyOfficeWorks 발표 자료 만들기로 다시 열면 모든 설정(효과, 3차원 서식, 그림 보정, 미디어 설정, 애니메이션, 전환 등)이
그대로 돌아옵니다.

**English** — File › Save As Other Format… lets you pick PPTX Presentation (.pptx), PPSX Show (.ppsx —
opens straight into the show), POTX Template (.potx) or OpenDocument Presentation (.odp) and press Save. The
same formats are in the File › Export submenu. OpenDocument files can carry a password too (standard ODF encryption; some programs cannot open password-protected ODP files). Exported PPTX files
keep notes, sections, hidden slides, notes and handout masters, custom shows, the slide number field, comments and
document properties, and every chart carries its spreadsheet data so "Edit Data" works in other programs too. Opening the file
in MyOfficeWorks Presentations again brings every setting back exactly (effects, 3-D format, picture corrections, media
settings, animations, transitions …).

## PPTX 파일에서 가져오는 내용 · What comes in from PPTX files

**한국어** — 다이어그램 그래픽은 파일에 저장된 그림 모양(drawing 부분) 그대로 도형 그룹이 되어 각 상자를 편집할 수 있습니다.
차트는 저장된 값을 쓰고, 값이 없으면 함께 들어 있는 스프레드시트(XLSX) 데이터에서 읽습니다. 메모, 댓글(답글·해결 상태 포함),
구역, 숨긴 슬라이드, 사용자 지정 쇼, 머리글·바닥글(날짜, 슬라이드 번호, 바닥글), 슬라이드 크기, 수식, 텍스트
효과(네온, 그림자, 반사, 3차원), 아트 텍스트 변환, 세로 쓰기, 탭, 그림 보정·예술 효과, 동영상 트리밍·페이드·책갈피,
문서 속성도 가져옵니다.

**English** — A diagram graphic becomes a group of shapes exactly as the file's saved drawing part shows it, so every box stays editable. Charts
use their saved values and fall back to the embedded spreadsheet data. Notes, comments (with replies and resolved state),
sections, hidden slides, custom shows, header & footer (date, slide number, footer), slide size, equations, text
effects (glow, shadow, reflection, 3-D), Art Text transforms, vertical text, tabs, picture corrections and artistic
effects, video trim / fade / bookmarks and document properties come in as well.

## 다른 프로그램에서 그대로 보이는 것 · What other programs see

**한국어** — 내보낸 PPTX 파일에서는 애니메이션(나타내기·강조·끝내기·이동 경로, 트리거, 단락·단어·글자 단위,
차트 계열별 등장, 반복·되감기·부드럽게 시작/끝, 흐리게 하기), 미디어 재생·일시 중지, 녹음한 내레이션, 확대/축소(줌)
개체, 3D 모델, 다이어그램 그래픽(목록·프로세스·주기·계층), 최신 댓글(답글·해결 상태)이 표준 OOXML 기능으로 저장되어 다른 프로그램에서도 그대로 보입니다.

**English** — In exported PPTX files, animations (entrance, emphasis, exit, motion paths, triggers, by
paragraph / word / letter, chart builds by series, repeat, rewind, smooth start / end, dim after), media play /
pause, recorded narration, Zoom objects, 3-D models, Diagram Graphic (list, process, cycle, hierarchy) and modern
comments (replies, resolved state) are written as standard OOXML features, so other programs show them as their own.

## 알아 둘 점 · Good to know

**한국어** — 내보낸 PPTX 파일의 댓글은 최신 댓글 형식(modern comments)으로만 저장됩니다(답글·해결 상태·도형에
붙은 댓글 포함). 예전 형식을 함께 넣으면 최신 형식을 읽는 프로그램에서 같은 댓글이 두 번 보이기 때문입니다. 그래서
예전 형식만 읽는 프로그램에서는 이 댓글이 보이지 않습니다. 예전 형식의 댓글이 든 파일은 그대로 가져옵니다.
목록·프로세스·주기·계층 구조형 다이어그램 그래픽은 다른 프로그램에서도 다이어그램으로 열리고 상자를 추가하면 다시 배치됩니다.

**English** — Comments in exported PPTX files are written only in the modern comment format
(replies, resolved state and comments attached to a shape included), because also writing the old format made
programs that read the modern format show every comment twice. Programs that read only the old format therefore do not show these comments. Files with
old-style comments are still imported.
List, process, cycle and hierarchy diagram graphics open in other programs as diagrams too and are laid out again when boxes are added.
