# Text package — user guide notes (KO / EN)

## 수식 / Equations

**KO** — 삽입 › 수식(또는 서식 패널의 수식 섹션)에서 수식 편집기가 열립니다. 위쪽 구조 단추(분수·첨자·근호·적분·큰 연산자·괄호·함수·악센트·극한 및 로그·연산자·행렬·기본 제공 수식)를 누르면 갤러리가 열리고, 고른 구조가 LaTeX 입력란의 커서 위치에 들어갑니다(빈 칸 `{}` 안으로 커서가 이동). 아래 기호 팔레트(기본 수학, 그리스 문자, 문자 모양 기호, 연산자, 화살표, 관계, 기하)로 기호를 넣습니다. 미리 보기는 입력하는 대로 바뀌며, 크기·색·스타일(전문가=디스플레이 / 인라인)·맞춤을 고를 수 있습니다. 슬라이드의 수식을 두 번 클릭하면 다시 편집합니다. 수식을 선택하면 서식 패널에 LaTeX 입력란, 구조 단추, 크기·색·스타일이 나옵니다(수식 리본). 기본 제공 수식: 원의 넓이, 이항 정리, 합 확장, 푸리에 급수, 피타고라스 정리, 근의 공식, 테일러 확장, 삼각 항등식 1·2. PowerPoint로 저장할 때 수식은 Office Math(OMML)로 바뀝니다.

**EN** — Insert › Equation (or the equation section of the Format panel) opens the equation editor. The structure buttons at the top (Fraction, Script, Radical, Integral, Large Operator, Bracket, Function, Accent, Limit and Log, Operator, Matrix, Built-in Equations) open galleries; the picked structure goes into the LaTeX box at the caret (the caret moves into the first empty `{}`). The symbol palette below (Basic Math, Greek, Letter-like, Operators, Arrows, Relations, Geometry) inserts symbols. The preview follows your typing; choose the size, colour, style (Professional = display / Inline) and alignment. Double-click an equation on the slide to edit it again. With an equation selected, the Format panel shows its LaTeX, the structure buttons, size, colour and style (the Equation ribbon). Built-ins: area of a circle, binomial theorem, expansion of a sum, Fourier series, Pythagorean theorem, quadratic formula, Taylor expansion, trig identities 1 and 2. Saved to PowerPoint, equations become Office Math (OMML).

## 잉크 수식 / Ink Equation

**KO** — 삽입 › 잉크 수식(또는 수식 편집기의 [잉크 수식…])에서 마우스·펜으로 수식을 쓰고 [인식]을 누르면, 설정 › AI의 공급자가 그림을 읽어 LaTeX로 바꿉니다. Ollama는 그림을 읽는 모델(llava, llama3.2-vision, qwen2.5vl, gemma3 등)이 필요합니다. 설정된 모델이 그림을 못 읽으면 설치된 다른 비전 모델을 대신 쓰고, 하나도 없으면 무엇을 설치해야 하는지 알려 줍니다. Claude는 그대로 사용할 수 있습니다. 결과는 고친 뒤 [삽입]합니다.

**EN** — Insert › Ink Equation (or Ink Equation… in the equation editor): write the equation with the mouse or a pen and press Recognize; the provider in Settings › AI reads the picture into LaTeX. Ollama needs a model that can read images (llava, llama3.2-vision, qwen2.5vl, gemma3 …). When the chosen model cannot, another installed vision model is used; when none is installed you are told what to install. Claude works as it is. Correct the result if needed and press Insert.

## 텍스트 효과·WordArt·도형 스타일 / Text effects, WordArt, Shape Styles

**KO** — 서식 패널의 [도형 스타일](42가지: 7색 × 색 윤곽선·색 채우기·밝은 채우기·미세·보통·강한 효과)과 [효과](그림자: 바깥쪽 9·안쪽 9·원근감 5, 네온, 부드러운 가장자리, 반사 9가지, 3차원 서식: 입체 효과 12가지·깊이·윤곽선·재질·조명·각도, 3차원 회전: 평행·오블리크·원근감 프리셋과 X/Y/Z·원근)을 사용합니다. 텍스트가 있으면 [텍스트 효과]에 WordArt 스타일 20가지, 텍스트 채우기(단색·그라데이션·그림·없음), 텍스트 윤곽선, 그림자, 네온, 반사, 입체 효과, 3차원 회전, 변환(원호·원·단추·물결·팽창·수축·기울기·갈매기형·삼각형·캔·곡선·줄이기·계단식·고리·정지 등 33가지, [정도] 슬라이더)이 있습니다. 변환은 글자마다 경로를 따라 휘어지며, 편집할 때는 일반 텍스트로 보입니다. 서식 › 텍스트 효과로 바로 이동합니다.

**EN** — In the Format panel use Shape Styles (42: 7 colours × colored outline, colored fill, light fill, subtle, moderate, intense effect) and Effects (shadow: 9 outer, 9 inner, 5 perspective; glow; soft edges; 9 reflections; 3-D Format: 12 bevels, depth, contour, material, lighting, angle; 3-D Rotation: parallel / oblique / perspective presets plus X/Y/Z and perspective). With text, Text Effects offers 20 WordArt styles, text fill (solid / gradient / picture / none), text outline, shadow, glow, reflection, bevel, 3-D rotation and Transform (33 warps: arch, circle, button, waves, inflate, deflate, slant, chevron, triangle, can, curve, fade, cascade, ring, stop …, with an Amount slider). Transformed text bends glyph by glyph along the path; while you edit it shows as plain text. Format › Text Effects jumps there.

## 단락·탭·눈금자·텍스트 상자 / Paragraph, tabs, ruler, text box

**KO** — 서식 › 단락…: 맞춤, 텍스트 앞 들여쓰기, 첫 줄/내어쓰기, 단락 앞·뒤 간격, 줄 간격(1줄·1.5줄·2줄·고정·배수). [탭…]에서 왼쪽·가운데·오른쪽·소수점 탭과 기본 탭 간격을 정합니다. 텍스트를 편집하는 동안 가로 눈금자에 첫 줄 들여쓰기(▽)·내어쓰기(△)·왼쪽 들여쓰기(▭) 표식과 탭이 보이며 끌어서 바꿉니다. 눈금자 아래쪽을 클릭하면 눈금자 모서리에서 고른 종류의 탭이 생기고, 탭을 눈금자 밖으로 끌면 지워집니다. 단락 중간에서 Tab은 탭 문자를, 단락 맨 앞에서는 들여쓰기를 합니다. 서식 › 텍스트 상자 옵션…: 세로 맞춤, 텍스트 방향(가로·90°·270°·스택형·동아시아 세로), 자동 맞춤(안 함·넘치면 축소·도형 크기 조정), 안쪽 여백, 단 개수·간격, 도형의 텍스트 배치.

**EN** — Format › Paragraph…: alignment, indent before text, first line / hanging, spacing before / after, line spacing (single, 1.5 lines, double, exactly, multiple). Tabs… sets left, center, right and decimal tab stops and the default spacing. While editing text the horizontal ruler shows the first-line indent (▽), hanging indent (△) and left indent (▭) markers and the tab stops — drag them. Click the lower half of the ruler to add a tab of the kind chosen in the ruler corner; drag a tab off the ruler to remove it. Tab inside a paragraph types a tab, at its start it indents. Format › Text Box Options…: vertical alignment, text direction (horizontal, 90°, 270°, stacked, East Asian vertical), autofit (do not autofit, shrink on overflow, resize shape to fit), internal margins, columns (number and spacing), wrap text in shape.

## 글꼴·대/소문자·문자 간격·형광펜·글꼴 바꾸기·글머리 기호 / Font, case, spacing, highlight, replace fonts, bullets

**KO** — 서식 › 글꼴…: 글꼴·스타일·크기·색, 밑줄 종류(실선·이중·굵은·점선·파선·물결)와 밑줄 색, 취소선/이중 취소선, 위·아래 첨자와 오프셋, 작은 대문자/모두 대문자, [문자 간격] 탭(넓게·좁게, pt). 서식 › 대/소문자 바꾸기(문장의 첫 글자·소문자·대문자·단어마다·전환), 문자 간격(매우 좁게 … 매우 넓게), 형광펜 색(15색·없음·스포이트). 서식 › 글꼴 바꾸기…로 문서 전체의 한 글꼴을 다른 글꼴로 바꿉니다. 서식 › 글머리 기호 및 번호 매기기…: 글머리 기호/번호 갤러리, 크기(%), 색, 사용자 지정 문자, 그림 글머리 기호, 시작 번호.

**EN** — Format › Font…: font, style, size, colour, underline style (single, double, heavy, dotted, dashed, wavy) and colour, strikethrough / double strikethrough, superscript / subscript with offset, small caps / all caps, and a Character Spacing tab (expanded / condensed by pt). Format › Change Case (sentence, lowercase, UPPERCASE, Capitalize Each Word, tOGGLE), Character Spacing (very tight … very loose), Text Highlight Color (15 colours, none, eyedropper). Format › Replace Fonts… replaces one font with another in the whole document. Format › Bullets and Numbering…: bullet / number galleries, size (%), colour, custom character, picture bullets, start at.

## 도형 병합·점 편집·분리 / Merge Shapes, Edit Points, Break Apart

**KO** — 도형을 두 개 이상 선택하고 서식(또는 정렬) › 도형 병합에서 통합·결합·조각·교차·빼기를 고릅니다. 결과는 자유형이며 첫 번째로 고른 도형의 서식(과 텍스트)을 따릅니다. 빼기는 첫 도형에서 나머지를 뺍니다. 서식 › 점 편집: 점을 끌고, 선을 클릭해 점을 추가하고, Ctrl+클릭으로 지웁니다. 점을 오른쪽 클릭하면 부드러운 점·직선 점·꼭짓점, 점 추가/삭제, 경로 열기/닫기가 있습니다. Esc로 끝냅니다. 서식 › 자유형으로 변환, 분리(Keynote)로 여러 부분으로 된 도형을 각각의 도형으로 나눕니다.

**EN** — Select two or more shapes and choose Format (or Arrange) › Merge Shapes › Union, Combine, Fragment, Intersect or Subtract. The result is a freeform with the formatting (and text) of the first shape picked; Subtract removes the others from the first one. Format › Edit Points: drag points, click a segment to add a point, Ctrl+click a point to delete it; right-click a point for smooth / straight / corner point, add / delete point and open / close path; Esc ends. Format › Convert to Freeform, and Break Apart (Keynote) splits a shape made of several parts into separate shapes.

## 스포이트·서식 복사기 / Eyedropper, Format Painter

**KO** — 모든 색 단추의 팝업에 [스포이트]가 있어 화면의 어떤 색이든 고릅니다(지원하지 않는 환경에서는 슬라이드를 클릭해 색을 고릅니다, Esc 취소). 서식 › 스포이트에서 채우기·윤곽선·글자 색에 바로 씁니다. 도구 모음의 서식 복사기: 한 번 누르면 한 번 적용, 두 번 누르면 Esc를 누를 때까지 계속 적용합니다. 도형을 클릭하면 도형 서식과 텍스트 서식이, 편집 중인 텍스트를 선택하면 그 텍스트에 글자 서식이 적용됩니다.

**EN** — Every colour button's pop-up has an Eyedropper that picks any colour on screen (where the system has no eyedropper you click the slide instead; Esc cancels). Format › Eyedropper applies it to the fill, line or text colour. Format Painter on the toolbar: click to apply once, double-click to keep applying until Esc. Click an object to copy its shape and text formatting; select text being edited to apply the character formatting to it.

## 선택 창·대체 텍스트·크기 및 위치·정렬 / Selection Pane, Alt Text, Size and Position, Arrange

**KO** — 왼쪽 패널의 [선택] 탭(보기 › 선택 창, Alt+F10)에 슬라이드의 개체가 앞쪽부터 나열됩니다. 클릭으로 선택(Ctrl/Shift로 추가), 두 번 클릭으로 이름 바꾸기, 눈 단추로 표시/숨기기, 자물쇠로 잠금, 끌어서 쌓는 순서 변경, 그룹은 펼칠 수 있는 트리, [모두 표시]/[모두 숨기기]. 정렬 › 대체 텍스트 편집…: 설명과 [장식용으로 표시]. 정렬 › 크기 및 위치…: 높이·너비·회전·배율(%)·가로 세로 비율 고정·원래 그림 크기에 비례·위치(왼쪽 위/가운데 기준). 정렬 › 각도 지정 회전…, 맞춤 › 슬라이드에 맞춤 / 선택한 개체 맞춤, 잠금 / 잠금 해제(Keynote).

**EN** — The Selection tab of the left panel (View › Selection Pane, Alt+F10) lists the slide's objects front first: click to select (Ctrl / Shift add), double-click to rename, the eye shows / hides, the lock locks, drag rows to change the stacking order, groups are an expandable tree, Show All / Hide All. Arrange › Edit Alt Text…: a description and Mark as decorative. Arrange › Size and Position…: height, width, rotation, scale (%), lock aspect ratio, relative to the original picture size, position from the top-left corner or the centre. Arrange › Rotate by Degrees…, Align › Align to Slide / Align Selected Objects, Lock / Unlock (Keynote).
