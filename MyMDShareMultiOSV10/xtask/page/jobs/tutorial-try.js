// "Try it": what to do yourself after each tutorial step, for the tutorial documents
// (doc/Tutorial.md, doc/Tutorial.en.md) that `cargo xtask tutorial docs` writes. Menu and button
// names are the program's own (src/i18n); test/static/docs.test.js checks that every step has both.
export const TRY = {
  welcome: {
    ko: '시작 화면의 **튜토리얼 시작**을 누르거나 `F11`을 눌러 튜토리얼을 엽니다. 튜토리얼은 메모리에만 있는 예제 보관함을 쓰므로 마음껏 눌러 봐도 됩니다.',
    en: 'Press **Start the tutorial** on the start page, or `F11`. The tutorial uses a sample vault kept only in memory, so click around freely.',
  },
  home: {
    ko: '제목 줄 왼쪽의 **시작** 단추를 눌러 시작 화면을 열고, 한 번 더 눌러 노트로 돌아옵니다 (`Ctrl+Shift+H`).',
    en: 'Press **Start** at the left of the title bar to open the start page, and press it again to go back to your notes (`Ctrl+Shift+H`).',
  },
  startActions: {
    ko: '**바로 가기** 카드의 **보관함 열기**(`Ctrl+Shift+O`)로 노트가 든 폴더를 열거나, **새 보관함**으로 빈 보관함을 만들어 봅니다.',
    en: 'In the **Quick actions** card, use **Open vault** (`Ctrl+Shift+O`) to open a folder of notes, or **New vault** to make an empty one.',
  },
  samples: {
    ko: '**예제 보관함** 카드에서 **기능 둘러보기**를 누릅니다. 이 튜토리얼과 같은 노트들이 열립니다. 다른 예제도 하나 열어 보세요.',
    en: 'In the **Sample vaults** card press **Feature tour**: the notes of this tutorial open. Open another sample too.',
  },
  recent: {
    ko: '보관함을 하나 열었다가 **시작** 단추로 돌아와, **최근 항목** 카드에 그 보관함과 노트가 생겼는지 보고 눌러서 다시 엽니다.',
    en: 'Open a vault, come back with the **Start** button and check that it and its notes appear in the **Recent** card; click one to open it again.',
  },
  background: {
    ko: '**움직이는 배경** 카드에서 배경을 고르고 **자동 변경**을 바꿔 봅니다. `Ctrl+Shift+B`는 배경을 바로 바꿉니다.',
    en: 'In the **Moving background** card choose a background and change **Auto change**. `Ctrl+Shift+B` changes the background at once.',
  },
  vault: {
    ko: '예제 보관함에서 **시작하기** 노트를 엽니다. 왼쪽 패널(파일, 검색), 가운데 노트, 오른쪽 패널(백링크, 개요)을 차례로 살펴봅니다.',
    en: 'In the sample vault open the **Start here** note. Look at the left panel (files, search), the note in the middle and the right panel (backlinks, outline).',
  },
  files: {
    ko: '파일 목록에서 노트를 골라 `F2`로 이름을 바꾸고, 다른 폴더로 끌어다 놓습니다. 오른쪽 클릭 메뉴에서 **복제**도 해 봅니다. 이름을 바꿔도 그 노트를 가리키는 링크는 함께 고쳐집니다.',
    en: 'In the file list pick a note, rename it with `F2` and drag it into another folder. Try **Duplicate** in its right-click menu. Links to a renamed note are updated with it.',
  },
  manageVaults: {
    ko: '**파일 › 보관함 › 보관함 관리…**를 열어 목록에서 다른 보관함을 고르고 **열기**를 누릅니다.',
    en: 'Open **File › Vault › Manage vaults…**, choose another vault in the list and open it.',
  },
  quickSwitcher: {
    ko: '`Ctrl+O`를 누르고 노트 이름의 일부(예: "링크")를 칩니다. 화살표로 고르고 `Enter`로 엽니다. 없는 이름은 `Shift+Enter`로 새 노트가 됩니다.',
    en: 'Press `Ctrl+O` and type part of a note name (for example "link"). Choose with the arrow keys and open with `Enter`. A name that does not exist becomes a new note with `Shift+Enter`.',
  },
  palette: {
    ko: '`Ctrl+P`를 누르고 "그래프"를 쳐서 **그래프 보기**를 실행합니다. 단축키가 있는 명령은 오른쪽에 키가 보입니다.',
    en: 'Press `Ctrl+P`, type "graph" and run **Open graph view**. Commands with a shortcut show their keys on the right.',
  },
  newNote: {
    ko: '`Ctrl+N`으로 새 노트를 만들고, 선택된 제목 자리에 "첫 노트"라고 쓴 뒤 `Enter`를 누릅니다.',
    en: 'Make a new note with `Ctrl+N`, type "My first note" over the selected title and press `Enter`.',
  },
  livePreview: {
    ko: '새 노트에 `# 제목`과 `**굵게**`를 써 보고, 커서를 다른 줄로 옮겨 마크다운 기호가 숨고 서식만 남는 것을 확인합니다.',
    en: 'Type `# Heading` and `**bold**` in your note, then move the cursor to another line: the Markdown marks hide and only the formatting stays.',
  },
  formatToolbar: {
    ko: '낱말을 선택하고 Markdown 막대의 `**` 단추를 누른 뒤 `Ctrl+I`도 눌러 봅니다. 막대의 `- [ ]` 단추로 할 일 목록을 만들고 `Ctrl+L`로 체크합니다.',
    en: 'Select a word and press the `**` button on the Markdown bar, then `Ctrl+I`. Make a to-do list with the bar\'s `- [ ]` button and tick an item with `Ctrl+L`.',
  },
  slash: {
    ko: '빈 줄에서 `/`를 치고 **표**를 골라 넣습니다. 이어서 `[[`를 치고 목록에서 다른 노트를 골라 링크를 겁니다.',
    en: 'On an empty line type `/` and choose **Table**. Then type `[[` and pick another note from the list to link it.',
  },
  insertMenu: {
    ko: 'Markdown 막대 끝의 **…** 단추(또는 **삽입 › 블록**)에서 **콜아웃**과 **수식 블록**을 넣어 봅니다.',
    en: 'Use the **…** button at the end of the Markdown bar (or **Insert › Blocks**) to add a **Callout** and a **Math block**.',
  },
  reading: {
    ko: '**수식과 다이어그램** 노트를 열고 `Ctrl+E`로 읽기 보기로 바꿔 수식과 다이어그램을 봅니다. `Ctrl+E`를 다시 누르면 편집으로 돌아옵니다.',
    en: 'Open the **Math and diagrams** note and switch to the reading view with `Ctrl+E` to see the math and diagrams drawn. `Ctrl+E` again goes back to editing.',
  },
  source: {
    ko: '**보기 › 원본 모드**를 켜서 마크다운 원문 그대로 보고, 같은 명령으로 다시 실시간 미리 보기로 돌아옵니다.',
    en: 'Turn on **View › Source mode** to see the plain Markdown, and choose it again to go back to live preview.',
  },
  find: {
    ko: '`Ctrl+F`로 노트 안에서 낱말을 찾고, `Ctrl+H`로 다른 낱말로 바꿔 봅니다. 보관함 전체에서 찾으려면 `Ctrl+Shift+F`입니다.',
    en: 'Find a word in the note with `Ctrl+F` and replace it with `Ctrl+H`. `Ctrl+Shift+F` searches the whole vault.',
  },
  multiCursor: {
    ko: '목록 몇 줄에서 `Ctrl+Alt+Down`으로 커서를 더하고 글자를 쳐 봅니다. 낱말 위에서 `Ctrl+D`를 두어 번 눌러 같은 낱말을 함께 고르고 고쳐 보세요. `Esc`로 커서가 하나로 돌아옵니다.',
    en: 'On a few list lines add cursors with `Ctrl+Alt+Down` and type. On a word press `Ctrl+D` a couple of times to pick the same word again and change them together. `Esc` goes back to one cursor.',
  },
  wikilinks: {
    ko: '노트에 `[[시작하기]]`를 쓰고 `Ctrl`을 누른 채 클릭해 따라갑니다 (읽기 보기에서는 그냥 클릭). `![[시작하기]]`로 그 노트를 끼워 넣어 봅니다.',
    en: 'Type `[[Start here]]` in a note and follow it with `Ctrl`+click (a plain click in the reading view). Embed the note with `![[Start here]]`.',
  },
  backlinks: {
    ko: '오른쪽 패널의 **백링크**에서 이 노트를 가리키는 노트를 눌러 엽니다. **연결되지 않은 언급**을 펼쳐 **링크로**를 누르면 그 글이 링크가 됩니다.',
    en: 'In the **Backlinks** pane of the right panel click a note that links here. Open **Unlinked mentions** and press **Link** to turn a mention into a link.',
  },
  outgoing: {
    ko: '**나가는 링크**에서 흐린 글씨(아직 없는 노트)를 눌러 그 이름으로 노트를 만듭니다.',
    en: 'In **Outgoing links** click a dimmed name (a note that does not exist yet) to create it.',
  },
  graph: {
    ko: '`Ctrl+G`로 그래프를 열고 점 하나를 끌어 봅니다. 휠로 확대하고, 점에 마우스를 올려 이웃을 강조한 뒤 눌러서 그 노트를 엽니다.',
    en: 'Open the graph with `Ctrl+G` and drag a dot. Zoom with the wheel, hover a dot to highlight its neighbours and click it to open the note.',
  },
  graphSettings: {
    ko: '**도구 › 그래프 설정…**의 **그룹**에 검색어(예: `path:Templates`)와 색을 넣어 점에 색을 칠하고, 힘 값을 바꿔 그래프 모양을 바꿔 봅니다.',
    en: 'In **Tools › Graph settings…** add a **Groups** entry with a search (for example `path:Templates`) and a colour, and change the forces to reshape the graph.',
  },
  localGraph: {
    ko: '오른쪽 패널에서 **로컬 그래프**를 열고 **깊이**를 2로 올려 이웃의 이웃까지 봅니다.',
    en: 'Open **Local graph** in the right panel and raise **Depth** to 2 to see the neighbours of the neighbours.',
  },
  tags: {
    ko: '왼쪽 패널의 **태그**에서 태그를 누르면 그 태그로 검색됩니다. 노트에 `#새태그`를 써서 목록에 더해 봅니다.',
    en: 'Click a tag in the **Tags** pane of the left panel to search for it. Type `#newtag` in a note and see it join the list.',
  },
  search: {
    ko: '`Ctrl+Shift+F`로 검색을 열고 낱말을 칩니다. 이어서 `tag:`, `path:`, `"정확한 문구"`, `-뺄말`을 붙여 결과를 좁혀 봅니다.',
    en: 'Open the search with `Ctrl+Shift+F` and type a word. Narrow the results with `tag:`, `path:`, `"an exact phrase"` and `-word`.',
  },
  bookmarks: {
    ko: '노트를 열고 도구 모음의 **북마크 추가/빼기**를 누른 뒤, 왼쪽 패널의 **북마크**에서 그 노트를 엽니다.',
    en: 'Open a note, press **Bookmark / unbookmark** on the toolbar, then open it from the **Bookmarks** pane in the left panel.',
  },
  properties: {
    ko: '오른쪽 패널의 **속성**에서 **속성 추가**를 눌러 이름과 값을 넣습니다. 노트 맨 위에 YAML 머리말로 저장됩니다.',
    en: 'In the **Properties** pane press **Add property** and give it a name and a value. It is saved as YAML front matter at the top of the note.',
  },
  pictures: {
    ko: '**시작하기**의 그림 모서리를 끌어 크기를 바꾸고, 그림을 다른 줄로 끌어 옮깁니다. 아래 **크기를 바꾼 표**의 열 경계를 끌어 봅니다.',
    en: 'In **Start here** drag the picture\'s corner to size it and drag the picture to another line. Then drag a column border of **A sized table** below.',
  },
  bases: {
    ko: '**노트 목록** 베이스를 열고 **목록** 보기로 바꾼 뒤, 표 보기에서 열 제목을 눌러 정렬하고 **열 고르기**로 열을 더합니다.',
    en: 'Open the **Note list** base, switch to the **List** view, then sort by a column header in the table view and add a column with **Columns**.',
  },
  inspector: {
    ko: '**서식 모음**의 표 안 한 칸에 커서를 두고 오른쪽 **요소 속성**에서 칸 내용과 열 정렬을 바꾼 뒤 **아래에 행**을 누릅니다. 제목에 커서를 두면 수준(H1–H6)을 바꿀 수 있습니다.',
    en: 'Put the caret in a table cell of **Formatting** and change the cell and the column alignment in the **Inspector**, then press **Row below**. On a heading you can change its level (H1–H6).',
  },
  outline: {
    ko: '제목이 여러 개인 노트(예: **서식 모음**)를 열고 **개요**에서 제목을 눌러 그 자리로 갑니다.',
    en: 'Open a note with several headings (for example **Formatting**) and click a heading in **Outline** to jump there.',
  },
  split: {
    ko: '**보기 › 오른쪽으로 나누기**로 화면을 나누고 오른쪽에 다른 노트를 엽니다. 탭을 끌어 반대쪽으로 옮겨 봅니다.',
    en: 'Split the view with **View › Split right** and open another note on the right. Drag a tab to the other side.',
  },
  canvas: {
    ko: '도구 모음의 **새 캔버스**를 누르고, 빈 곳을 오른쪽 클릭해 카드와 노트를 넣습니다. 카드 가장자리의 점을 끌어 다른 카드와 잇습니다.',
    en: 'Press **New canvas** on the toolbar and right-click an empty spot to add a card and a note. Drag the dot on a card\'s edge to another card to connect them.',
  },
  tabs: {
    ko: '파일 목록에서 노트를 `Ctrl`+클릭해 새 탭으로 열고 `Ctrl+Tab`으로 오갑니다. 탭을 오른쪽 클릭해 **탭 고정**을 해 봅니다.',
    en: 'Open notes in new tabs with `Ctrl`+click in the file list and move between them with `Ctrl+Tab`. Right-click a tab and choose **Pin tab**.',
  },
  stackedTabs: {
    ko: '탭을 오른쪽 클릭해 **탭 쌓기**를 고르고 옆으로 넘겨 봅니다. 다른 탭을 오른쪽 클릭해 **다른 탭과 연결…**을 해 보고, **새 창으로 옮기기**로 탭을 창 하나로 떼어 냅니다.',
    en: 'Right-click a tab, choose **Stack tabs** and scroll sideways. Right-click another tab for **Link with another tab…**, and use **Move to new window** to give a tab a window of its own.',
  },
  daily: {
    ko: '`Alt+D`로 오늘의 일일 노트를 엽니다. **이동 › 일일 노트**에서 이전과 다음 날짜로 옮겨 다닙니다.',
    en: 'Open today\'s daily note with `Alt+D`. Move to the previous and next days with **Go › Daily notes**.',
  },
  templates: {
    ko: '노트에서 `Alt+T`를 눌러 템플릿을 고릅니다. `{{date}}`와 `{{title}}`이 오늘 날짜와 노트 제목으로 바뀐 것을 확인합니다.',
    en: 'In a note press `Alt+T` and choose a template. Check that `{{date}}` and `{{title}}` became today\'s date and the note\'s title.',
  },
  recovery: {
    ko: '노트를 몇 번 고친 뒤 **도구 › 파일 복구…**에서 그 노트를 골라 예전 사본을 미리 보고 **이 사본으로 되돌리기**를 누릅니다.',
    en: 'Change a note a few times, then choose it in **Tools › File recovery…**, preview an older copy and press **Restore this copy**.',
  },
  workspaces: {
    ko: '화면을 나누고 패널을 바꾼 뒤 **도구 › 작업 공간 저장…**으로 이름을 붙여 저장합니다. 배치를 바꿨다가 **도구 › 작업 공간**에서 다시 불러옵니다.',
    en: 'Split the view, change the panels and save the layout under a name with **Tools › Save workspace…**. Change the layout, then load it again from **Tools › Workspaces**.',
  },
  slides: {
    ko: '`---` 줄로 나뉜 **슬라이드 예제** 노트를 열고 `F5`를 누릅니다. 화살표나 `Space`로 넘기고 `Esc`로 끝냅니다.',
    en: 'Open the **Slides example** note, whose parts are separated by `---` lines, and press `F5`. Move on with the arrow keys or `Space`, stop with `Esc`.',
  },
  sortData: {
    ko: '**서식 모음** 노트의 표 안에서 오른쪽 단추를 누르고 **데이터 정렬**에서 **"가격" 열로 정렬 · 내림차순**을 고릅니다. 행이 비싼 것부터 놓이고, `Ctrl+Z` 한 번으로 되돌아옵니다. 목록 안에서는 줄을 가나다순·숫자순으로 정렬합니다.',
    en: 'Right-click inside the table of the **Formatting** note and choose **Sort data › Sort by "Price" · Descending**. The rows go most expensive first, and one `Ctrl+Z` brings them back. Inside a list the same menu sorts the lines A to Z or by number.',
  },
  chartWindow: {
    ko: '표 안을 누르고 `Ctrl+Alt+C`(또는 **도구 › 선택 영역으로 차트 그리기**)를 누릅니다. 차트 창에서 모양을 꺾은선·원형으로 바꾸고 **데이터**에서 계열을 끄거나 값을 고칩니다. 행 두 개만 골라 다시 누르면 차트 창이 하나 더 열립니다.',
    en: 'Click inside the table and press `Ctrl+Alt+C` (or **Tools › Chart from selection**). In the chart window switch the form to a line or a pie, and under **Data** turn a series off or change a value. Select just two rows and press it again: another chart window opens.',
  },
  export: {
    ko: '**파일 › 내보내기 › 웹 사이트로 공유…**에서 보관함 전체를 고르고 내보낼 폴더를 정합니다. 만들어진 `index.html`을 브라우저로 열어 링크와 검색이 되는지 봅니다.',
    en: 'In **File › Export › Share as a web site…** choose the whole vault and a folder. Open the `index.html` it makes in a browser and try the links and the search.',
  },
  print: {
    ko: '**파일 › 인쇄…**(또는 도구 모음의 인쇄 단추)를 열어 종이 크기·여백(직접 입력)·머리글과 바닥글·쪽 번호를 바꾸며 미리 보기를 확인합니다. **인쇄**는 고른 프린터로 바로 보냅니다.',
    en: 'Open **File › Print…** (or the toolbar Print button) and change the paper size, margins (custom too), header and footer and page numbers while watching the preview. **Print** sends it straight to the chosen printer.',
  },
  theme: {
    ko: '툴바 오른쪽의 주사위 단추로 테마를 바꿔 보고, 옆의 화살표로 테마 목록을 열어 마음에 드는 테마를 고릅니다.',
    en: 'Change the theme with the dice button at the right of the toolbar, and open the theme list with the arrow beside it to choose one.',
  },
  language: {
    ko: '툴바의 국기 단추(`Ctrl+Shift+L`)로 영어로 바꿨다가 다시 한국어로 돌아옵니다.',
    en: 'Switch to Korean with the flag button on the toolbar (`Ctrl+Shift+L`) and back to English.',
  },
  panels: {
    ko: '`Ctrl+Shift+1`과 `Ctrl+Shift+2`로 왼쪽과 오른쪽 패널을 접었다 폅니다. 패널 경계를 끌어 넓이를 바꿉니다.',
    en: 'Collapse and expand the left and right panels with `Ctrl+Shift+1` and `Ctrl+Shift+2`. Drag a panel edge to change its width.',
  },
  bottomPanel: {
    ko: '`Ctrl+Shift+3`으로 아래쪽 패널을 열고 **할 일**에서 체크박스 하나를 눌러 봅니다. 노트의 `- [ ]`가 `- [x]`로 바뀝니다. **없는 링크**에서 이름을 누르면 그 노트가 만들어집니다.',
    en: 'Open the bottom panel with `Ctrl+Shift+3` and tick a box under **Tasks**: the note\'s `- [ ]` becomes `- [x]`. Click a name under **Unresolved links** to create that note.',
  },
  settings: {
    ko: '`Ctrl+,`로 설정을 열고 **편집기**에서 줄 번호를 켜 봅니다. 바꾼 설정은 바로 적용됩니다.',
    en: 'Open the settings with `Ctrl+,` and turn on line numbers under **Editor**. Changes apply at once.',
  },
  plugins: {
    ko: '**도구 › 핵심 플러그인…**에서 **슬라이드**를 끄고 **도구** 메뉴에서 사라진 것을 확인한 뒤 다시 켭니다.',
    en: 'In **Tools › Core plugins…** turn **Slides** off, check that it left the **Tools** menu, and turn it on again.',
  },
  hotkeys: {
    ko: '**도구 › 단축키…**에서 명령을 이름으로 찾아 새 키를 눌러 바꿉니다. 다른 명령과 겹치면 표시됩니다.',
    en: 'In **Tools › Hotkeys…** find a command by name and press a new key for it. A key used by another command is marked.',
  },
  about: {
    ko: '`F1`이나 툴바의 ⓘ 단추로 정보 창을 열어 버전과 빌드 정보를 봅니다.',
    en: 'Open the About window with `F1` or the ⓘ toolbar button to see the version and build.',
  },
  tutorialDoc: {
    ko: '**도움말 › 튜토리얼 문서**와 **도움말 › 사용 설명서**를 열어 봅니다. 위쪽에서 장으로 바로 가고, 문서 안을 찾고, 인쇄할 수 있습니다.',
    en: 'Open **Help › Tutorial document** and **Help › User\'s guide**. At the top you can jump to a chapter, search the document and print it.',
  },
  finish: {
    ko: '시작 화면의 **새 보관함**으로 내 보관함을 만들고 첫 노트를 써 보세요. 궁금한 기능은 `Ctrl+P` 명령 팔레트에서 이름으로 찾을 수 있습니다.',
    en: 'Make your own vault with **New vault** on the start page and write your first note. Any feature can be found by name in the `Ctrl+P` command palette.',
  },
};
