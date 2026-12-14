# 검토·언어 교정 (package proof) / Review and proofing

## 맞춤법 검사 / Spelling (F7)

**한국어.** 입력하는 동안 영어 맞춤법이 틀린 단어에 빨간 물결 밑줄이 그어집니다(내장 Hunspell en_US 사전, 오프라인).
밑줄 친 단어를 오른쪽 클릭하면 추천 단어, 모두 바꾸기, 모두 무시, 사전에 추가가 나옵니다. **검토 › 맞춤법 검사**(F7)를
누르면 오른쪽 패널의 **검토** 탭에 맞춤법 창이 열려 문서 전체(표·그룹·발표자 노트 포함)를 차례로 보여 줍니다:
추천 단어를 고르고 **바꾸기 / 모두 바꾸기 / 한 번 무시 / 모두 무시 / 사전에 추가 / 다음**. 창 아래의 **AI 검사**는
문법·문체(파란 물결 밑줄)와 **한국어 맞춤법·띄어쓰기**를 AI(설정 › AI)로 검사합니다 — 한국어는 공개 오프라인 사전이
없어 AI로 검사합니다. 사용자 사전과 검사 옵션(대문자·숫자 단어 무시, 노트 검사, 기본 교정 언어, 입력할 때 검사)은
**설정 › 언어 교정**에 있습니다.

**English.** While you type, misspelled English words get a red wavy underline (built-in Hunspell en_US dictionary,
offline). Right-click an underlined word for suggestions, Change All, Ignore All and Add to Dictionary. **Review ›
Spelling** (F7) opens the Spelling pane in the **Review** tab of the right panel and walks the whole deck (tables, groups
and speaker notes too): pick a suggestion and **Change / Change All / Ignore Once / Ignore All / Add to Dictionary /
Next**. The **AI checks** at the bottom find grammar and style problems (blue wavy underline) and check **Korean spelling
and spacing** with the AI of Settings › AI — there is no bundled open Korean dictionary, so Korean is checked by the AI.
The custom dictionary and the options (ignore UPPERCASE / words with numbers, check notes, default proofing language,
check as you type) are in **Settings › Proofing**.

## 언어 / Language

**한국어.** **검토 › 언어 › 교정 언어 설정…** 은 선택한 텍스트(편집 중이면 선택 영역)의 교정 언어를 국기와 함께
33개 언어 중에서 고르고, "맞춤법 및 문법 검사 안 함"을 지정합니다. **모든 텍스트의 언어 변경…** 은 문서의 모든
텍스트에 한 언어를 지정합니다. 교정 언어는 PPTX 파일의 `lang` / `noProof` 로 저장됩니다.

**English.** **Review › Language › Set Proofing Language…** marks the selected text (or the selection while editing)
with one of 33 languages, shown with flags, and can turn off "check spelling and grammar". **Change Language of All
Text…** marks every text of the deck. The language is saved as the PPTX `lang` / `noProof`.

## 번역 / Translate

**한국어.** **검토 › 번역 › 번역…** (또는 프레젠테이션 전체 번역) 에서 대상 언어(국기 목록, 33개)와 범위(선택 영역 /
현재 슬라이드 / 전체)를 고르면 AI가 번역합니다. 굵게·기울임·색 같은 서식과 단락 서식은 유지되고 번역된 텍스트의
교정 언어가 바뀝니다. 발표자 노트도 함께 번역할 수 있고, 한 번에 실행 취소됩니다.

**English.** **Review › Translate › Translate…** (or Translate Presentation…) translates the selection, the current
slide or the whole deck into any of 33 languages (flag list) with the AI. Bold, italic, colour and paragraph
formatting are kept, the proofing language of the translated text changes, speaker notes can be included, and one Undo
reverts it.

## 동의어 사전·스마트 조회·정의 / Thesaurus, Smart Lookup, Define

**한국어.** 단어를 선택하고 **Shift+F7**(검토 › 동의어 사전)을 누르면 뜻별 동의어와 반의어가 나오고, 클릭하면 선택한
단어를 바꿉니다(오른쪽 클릭: 그 단어로 다시 찾기). **스마트 조회**는 설명·핵심 사실·관련 주제를, **정의**는 사전
뜻풀이를 보여 주며 노트나 새 슬라이드로 넣을 수 있습니다. 모두 AI가 필요하며, AI에 연결할 수 없으면 그 이유를
알려 줍니다.

**English.** Select a word and press **Shift+F7** (Review › Thesaurus) for synonyms by meaning and antonyms; click one
to replace the word (right-click: look that word up). **Smart Lookup** gives an explanation, key facts and related
topics, **Define** a dictionary entry; both can go to the notes or a new slide. They need the AI; without it a message
says why.

## 단어 개수·통계 / Word Count & Statistics

**한국어.** **검토 › 단어 개수·통계** 는 슬라이드·숨긴 슬라이드·단어·글자(공백 포함/제외)·단락·노트 단어·구역·그림·
차트·표·미디어·도형·한국어 어절 수, 예상 발표 시간, 슬라이드별 표(클릭하면 이동)를 보여 줍니다.

**English.** **Review › Word Count & Statistics** shows slides, hidden slides, words, characters (with / without
spaces), paragraphs, notes words, sections, pictures, charts, tables, media, shapes and Korean words, an estimated
speaking time and a per-slide table (click a row to go there).

## 받아쓰기 / Dictate

**한국어.** **검토 › 받아쓰기** 를 누르면 편집 중인 텍스트 상자(없으면 선택한 상자나 새 상자)에 말한 내용이
입력됩니다. 위쪽 막대에서 언어(국기)를 바꾸고 중지합니다. "마침표 / 쉼표 / 물음표 / 줄 바꿈"(영어: period, comma,
question mark, new line) 같은 명령을 씁니다. 브라우저 음성 인식(Web Speech API)을 쓰며, 데스크톱(WebView2)처럼 음성
인식 서비스가 없으면 안내가 나옵니다 — **설정 › 언어 교정 › 음성 인식 엔진**을 Whisper로 바꾸고 OpenAI 호환
`/audio/transcriptions` 서버 URL·키·모델을 지정하면 그 서버로 인식합니다.

**English.** **Review › Dictate** types what you say into the text box being edited (or the selected box, or a new
one). The bar at the top changes the language (flags) and stops. Say "period, comma, question mark, new line" for
punctuation. It uses the browser's Web Speech API; where no speech service exists (e.g. the desktop WebView2) a message
explains it — switch **Settings › Proofing › Speech recognition engine** to Whisper and set an OpenAI-compatible
`/audio/transcriptions` server (URL, key, model) to use that instead.

## 소리 내어 읽기 / Read Aloud

**한국어.** **검토 › 소리 내어 읽기**(Ctrl+Alt+Space)는 선택한 개체나 현재 슬라이드를 읽기 순서대로 읽고, 읽는
단어를 슬라이드에 강조합니다. **소리 내어 읽기 설정** 창에서 언어(국기)·음성·속도, 여기서부터 끝까지 읽기,
일시 정지·이전/다음 단락을 고릅니다.

**English.** **Review › Read Aloud** (Ctrl+Alt+Space) reads the selected objects or the current slide in reading order
and highlights the word being read. **Read Aloud Options** chooses the language (flags), voice and speed, reads from
here to the end, pauses and skips paragraphs.

## 접근성 검사·읽기 순서·대체 텍스트 / Accessibility, Reading Order, Alt Text

**한국어.** **검토 › 접근성 검사** 는 아래 패널의 **검사** 탭에 오류·경고·팁을 보여 줍니다: 대체 텍스트 없음, 슬라이드
제목 없음·중복, 낮은 글자 대비(WCAG 비율), 읽기 순서, 표 머리글 행 없음, 병합된 셀, 작은 글자, 자막 없는 동영상,
슬라이드 밖 개체, 넘치는 텍스트. 항목마다 **고치기** 단추(자동 설명, 설명 추가, 장식용으로 표시, 제목 추가, 대비 높은
색, 배치 순서로 정하기, 머리글 행, 셀 분할, 글자 크게, 자막 삽입 등)가 있습니다. **읽기 순서** 창에서는 행을 끌거나
화살표로 화면 읽기 순서를 바꿉니다 — 쌓기 순서(앞/뒤)는 바뀌지 않습니다. **대체 텍스트** 창에서는 설명을 쓰거나
장식용으로 표시하고, 차트·표는 자동 설명을, 그 밖은 AI 설명을 쓸 수 있습니다.

**English.** **Review › Check Accessibility** lists errors, warnings and tips in the **Check** tab of the bottom panel:
missing alt text, missing / duplicate slide titles, low text contrast (WCAG ratio), reading order, tables without a
header row, merged cells, small text, videos without captions, objects off the slide and overflowing text. Each row has
**Fix** buttons (describe automatically, add a description, mark as decorative, add a title, use a high-contrast colour,
order by layout, header row, unmerge, enlarge, insert captions …). The **Reading Order** pane reorders what screen
readers read by dragging rows or with the arrows — the stacking order does not change. The **Alt Text** pane writes a
description or marks an object decorative; charts and tables can be described automatically, other objects with the AI.

## 디자인 제안 / 디자인 제안

**한국어.** **검토 › 디자인 제안**(서식·AI 메뉴, 개체 오른쪽 클릭에도 있음)는 현재 슬라이드의 제목·글머리 기호·그림·
차트/표/미디어를 분석해 테마 색으로 8개 이상의 배치(강조선, 왼쪽 패널, 위쪽 띠, 카드, 번호 목록, 갈매기형 단계,
타임라인, 어두운 배경, 그림 왼쪽/오른쪽/전체 배경/원형 등)를 미리 보기로 보여 줍니다. 클릭하면 적용되고 실행 취소할 수
있습니다. 오프라인에서 동작하며 **AI로 순위 정하기** 는 선택 사항입니다. 그림을 넣으면 자동으로 열립니다(끌 수 있음).

**English.** **Review › Design Suggestions** (also in the Format and AI menus and on the object right-click menu) analyses the
current slide's title, bullets, pictures and charts / tables / media and shows at least 8 layouts in the deck's theme
colours as live thumbnails (accent line, side panel, top band, cards, numbered list, chevron process, timeline, dark,
picture left / right / full bleed / circle …). A click applies one; Undo reverts it. It works offline; **Rank with AI** is
optional. It opens by itself when a picture is inserted (can be turned off).

## 코치와 함께 리허설 / Rehearse with Coach

**한국어.** **슬라이드 쇼 › 코치와 함께 리허설**(검토 메뉴에도 있음)에서 말하는 언어를 고르고 시작하면 슬라이드 쇼
동안 음성을 인식해 화면 구석에 속도와 군말 수를 보여 주고, 쇼를 마치면 보고서를 엽니다: 시간, 속도(분당 단어,
100~165가 적당), 단어 수, 군말("음", "um", "basically" …), 반복 표현, 슬라이드 글 그대로 읽기, 포용적 언어 제안,
슬라이드별 시간·속도, 전사 내용, **AI 코칭 팁**. 슬라이드별 시간은 예행 연습처럼 저장할 수 있습니다.

**English.** **Slide Show › Rehearse with Coach** (also in the Review menu): choose the speaking language and start. While
you present, speech recognition shows your pace and filler count in a corner, and when the show ends a report opens:
time, pace (words per minute, 100–165 is comfortable), words, filler words ("um", "basically", "음" …), repetitive
language, reading the slide text aloud, inclusive-language suggestions, time and pace per slide, the transcript and **AI
coaching tips**. The slide timings can be kept as with Rehearse Timings.

## DOCX 문서·개요에서 만들기 / New from DOCX Document or Outline

**한국어.** **파일 › DOCX 문서·개요에서 새 프레젠테이션…** 에서 .docx, .md, .txt 파일을 고르면 제목 스타일은 제목 슬라이드,
제목 1은 슬라이드 제목, 제목 2·3과 목록 단락은 글머리 기호 수준이 됩니다. 본문 단락은 발표자 노트·글머리 기호·제외 중에
고르고, 테마와 "새 프레젠테이션 / 현재 슬라이드 다음에 삽입"을 고릅니다(가져오기 메뉴의 "DOCX 문서·개요에서 슬라이드
삽입…" 도 같습니다).

**English.** **File › New from DOCX Document or Outline…** reads a .docx, .md or .txt file: the Title style becomes the title
slide, Heading 1 the slide titles, Heading 2 / 3 and list paragraphs bullet levels. Body paragraphs go to the speaker
notes, become bullets or are skipped; choose the theme and "new presentation / insert after the current slide" (Import
› Slides from DOCX or Outline… does the same).

## AI 슬라이드 정리·슬라이드 추가 / AI Organize slides, Add a slide about…

**한국어.** **AI › AI 슬라이드 정리** 는 AI가 제안한 구역과 순서를 미리 보기로 보여 주고 적용합니다(순서는 그대로 두고
구역만 넣을 수도 있음). **AI 슬라이드 추가: 주제…** 는 입력한 주제로 제목·글머리 기호·발표자 노트가 있는 슬라이드를 현재
슬라이드 다음에 만듭니다. 요약은 기존 **AI › 요약** 을 씁니다.

**English.** **AI › AI Organize Slides** previews the sections and order the AI suggests and applies them (or only the
sections). **AI Add a Slide About…** writes a slide with a title, bullets and speaker notes on the topic you type, after
the current slide. Summaries use the existing **AI › Summary**.

## 문법 검사 / Grammar checking

**한국어.** **보기 › 문법 검사**(검토 › 언어 메뉴에도 있음)로 문법 검사를 켜고 끕니다. 같은 설정이 **설정 › 언어 교정 ›
문법 및 문체** 에 있고, 그곳에서 입력할 때 파란 물결 밑줄 표시, 규칙(반복된 단어, a/an, 주어·동사 일치, 자주 틀리는 표현,
문장 첫 글자 대문자, 공백, 한국어 띄어쓰기, 장황한 표현, 수동태, 포용적 언어), AI 문법·문체 검사 사용, 편집 후 AI 자동
검사, AI 한국어 맞춤법 검사 사용을 고릅니다. 내장 규칙은 오프라인으로 동작합니다. 밑줄을 오른쪽 클릭하면 고친 표현,
한 번 무시, 이 규칙에서 모두 무시, 옵션이 나옵니다. 보기 메뉴에는 "입력할 때 맞춤법 검사" 토글도 있습니다.

**English.** **View › Check Grammar** (also in Review › Language) turns grammar checking on and off. The same setting is in
**Settings › Proofing › Grammar & style**, where you also choose blue wavy underlines while typing, the rules (repeated
words, a/an, subject–verb agreement, commonly confused words, sentence capitals, spaces, Korean spacing, wordiness,
passive voice, inclusive language), the AI grammar & style check, the automatic AI check after editing and the AI
Korean spelling check. The built-in rules work offline. Right-click an underline for the fix, Ignore Once, Ignore All
for This Rule and the options. The View menu also has the "Check Spelling as You Type" toggle.

## 오프라인 사전·데스크톱 음성 / Offline dictionaries, desktop speech

**한국어.** 한국어 맞춤법은 내장 hunspell-dict-ko 사전으로 오프라인에서 검사합니다(조사·어미·합성어 포함, 처음 한국어를
검사할 때 불러옵니다). 영어 동의어 사전은 내장 동의어 데이터(MyThes) 사전을 오프라인으로 쓰고, "AI에게 더 묻기" 로 AI 결과를
더할 수 있습니다(한국어 동의어는 AI). 데스크톱에서는 받아쓰기와 발표 코치가 Windows 음성 인식을 사용합니다 — 그
언어의 Windows 음성 인식 언어 팩이 없으면(예: 한국어) 설치 방법을 알려 줍니다. 데스크톱 발표 코치의 실시간 표시는 청중
창에 나타납니다.

**English.** Korean spelling is checked offline with the built-in hunspell-dict-ko dictionary (particles, endings and
compounds; loaded the first time Korean text is checked). The English thesaurus uses the built-in thesaurus data (MyThes) data
offline; "Ask the AI for more" adds AI results (Korean synonyms come from the AI). On the desktop, Dictate and the
Presenter Coach use Windows speech recognition — when the Windows speech language pack for the language is missing
(e.g. Korean) a message says how to install it. On the desktop the Coach's live feedback appears in the audience window.
