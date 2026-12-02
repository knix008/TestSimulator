# package macros — 사용 설명 / user guide notes

사용 설명서 34장에 들어갔습니다(doc/UsersGuide.md, doc/UsersGuide.en.md). The full text is chapter 34 of the User's Guide; it is repeated here for the docs merge.

## 34. 매크로 (개발 도구)

PowerPoint 의 **개발 도구** 탭과 같은 기능이 메뉴 막대의 **개발 도구** 메뉴에 있습니다. 매크로는 **VBA**(PowerPoint 와 같은 언어의 하위 집합)나 **JavaScript** 로 쓰고, 둘 다 같은 PowerPoint 개체 모델(`Application`, `ActivePresentation.Slides(i).Shapes(j).TextFrame.TextRange.Text`, `.Left/.Top/.Width/.Height`(포인트), `.Fill.ForeColor.RGB`, `Slides.Add`, `Shapes.AddShape/AddTextbox/AddPicture/AddLine/AddTable`, `SlideShowWindows(1).View` …)을 씁니다. 매크로는 문서(`.spch`, `.pptm`)에 함께 저장됩니다.

### 매크로 대화 상자 (Alt+F8)

**개발 도구 › 매크로…** 는 이 프레젠테이션의 매크로(인수 없는 공개 Sub 와 JavaScript 최상위 함수)를 나열합니다.

- **실행** — 고른 매크로를 실행합니다. 매크로가 바꾼 내용은 한 번의 **실행 취소**로 되돌릴 수 있습니다.
- **한 단계씩 코드 실행** — 매크로 편집기를 열고 첫 줄에서 멈춥니다.
- **편집** — 편집기에서 그 매크로가 있는 줄을 엽니다.
- **만들기** — 이름을 입력하고 **새 매크로 언어**(VBA / JavaScript)를 고른 뒤 누르면 빈 매크로를 만들고 편집기를 엽니다.
- **삭제** — 고른 매크로(프로시저)를 모듈에서 지웁니다.

### 매크로 편집기 (Alt+F11)

왼쪽은 모듈 목록(VBA·JavaScript), 가운데는 구문 색이 칠해지는 코드, 아래는 **직접 실행** 창과 **지역 변수** 창입니다.

- **실행(F5)** — 커서가 있는 매크로를 실행합니다. 멈춰 있을 때는 **계속** 입니다. **중지** 는 실행 중인 매크로를 바로 끝냅니다.
- **한 단계씩 코드 실행(F8)**, **프로시저 단위 실행(Shift+F8)**, **프로시저 나가기(Ctrl+Shift+F8)** — 멈춘 줄은 노란색으로 표시되고 지역 변수 창에 변수 값이 나옵니다.
- **중단점** — 줄 번호를 누르거나 **F9** 로 켜고 끕니다(빨간 점). **중단점 모두 지우기** 로 지웁니다. VBA 의 `Stop` 문도 중단점입니다.
- **직접 실행 창** — `? 식` 은 값을 출력하고 문장은 바로 실행합니다(멈춰 있으면 그 프로시저의 변수로). `Debug.Print` 와 JavaScript 의 `console.log` 도 여기에 나옵니다.
- **구문 검사** — 모듈을 컴파일해 오류 줄을 빨갛게 표시합니다. 실행 중 오류도 `Run-time error '9': … (Module1, 4줄)` 처럼 모듈과 줄을 알려 주고 그 줄을 표시합니다.
- **VBA 모듈 / 클래스 모듈 / JavaScript 모듈 / 모듈 이름 바꾸기 / 모듈 삭제**. JavaScript 에서도 멈춘 함수의 지역 변수가 지역 변수 창과 직접 실행 창에 보이고, 프로시저 단위 실행·나가기는 호출 깊이를 따릅니다.

VBA 하위 집합: `Sub`/`Function`(Optional, ByVal/ByRef, ParamArray), `Dim/Set/Const/Static/ReDim Preserve/Enum`, `If…ElseIf…Else`(한 줄 If 포함), `For…Next`, `For Each`, `Do…Loop While/Until`, `While…Wend`, `Select Case`(목록·`To`·`Is`), `With`, `Exit`, `On Error Resume Next / GoTo 레이블 / GoTo 0`, `Resume`, `GoTo`, `GoSub`/`Return`, `Mid` 문, `LSet`/`RSet`, **클래스 모듈**(`New`, `Class_Initialize`/`Class_Terminate`, `Me`, `Property Get/Let/Set` — 표준 모듈에서도), **사용자 정의 형식**(`Type`, Type 배열·중첩), `Debug.Print`, 주석, 줄 연속(` _`), `:`; 문자열·숫자·날짜 함수(Len, Left, Mid, Right, InStr, Replace, Split, Join, UCase, Trim, Format, CStr, CInt, CDbl, Val, Round, Now, Date, DateAdd, DateDiff, RGB …), `MsgBox`/`InputBox`, `Collection`, `CreateObject("Scripting.Dictionary")`, `VBScript.RegExp`. 지원하지 않는 문장(파일 입출력 `Open`, `Declare`, `Implements`, `Event` 등)은 줄 번호와 함께 컴파일 오류가 됩니다.

JavaScript 매크로: 최상위 함수가 매크로이며 컬렉션을 함수처럼 부릅니다(`ActivePresentation.Slides(1).Shapes('Title 1')`). `MsgBox`/`InputBox` 는 `await` 로 기다립니다. `RGB`, `Debug.Print`, `console.log`, `msoShapeOval` 같은 상수를 그대로 씁니다.

### 매크로 기록

**개발 도구 › 매크로 기록…** 에서 이름·언어(VBA/JavaScript)·설명을 정하고 **기록 시작** 을 누릅니다. 상태 표시줄에 빨간 **매크로 기록 중 · 중지** 단추가 나타나며, 그 사이 한 편집(슬라이드 추가·삭제·이동, 도형 추가·삭제·이동·크기·이름·채우기·선·텍스트, 노트, 전환, 숨기기, 배경)이 개체 모델 코드로 기록됩니다. 개체 모델로 쓸 수 없는 편집은 `Application.RunCommand "명령"` 이나 주석으로 남습니다. 단추(또는 **개발 도구 › 기록 중지**)를 누르면 매크로가 모듈에 들어갑니다.

### 매크로 보안

**개발 도구 › 매크로 보안…** (보안 센터)

- **알림이 포함된 모든 매크로 사용 안 함**(기본) — 매크로가 든 문서를 열면 편집 영역 위에 **보안 경고 · 매크로를 사용할 수 없도록 설정했습니다 · [콘텐츠 사용]** 표시줄이 나옵니다. **콘텐츠 사용** 을 누르면 매크로를 쓸 수 있고 그 문서는 **신뢰할 수 있는 문서** 가 되어 다음에는 묻지 않습니다(**개발 도구 › 콘텐츠 사용** 도 같음).
- **알림 없이 모든 매크로 사용 안 함** / **모든 매크로 사용(권장 안 함)**.
- **실행 시간 제한**(기본 30초) — 넘으면 매크로를 중지합니다. 대화 상자를 기다리는 시간과 중단점에서 멈춘 시간은 세지 않습니다. **신뢰할 수 있는 문서 › 모두 지우기**.
- 매크로는 **격리된 작업자(Web Worker)** 에서 개체 모델만 사용합니다. 파일·네트워크·화면(DOM)·저장소에 접근할 수 없고(`fetch`, `import`, `Open`, `Shell`, `CreateObject("Scripting.FileSystemObject")` 등은 오류), `Application.RunCommand` 도 파일·DB·네트워크 명령은 거부합니다. 직접 만든 매크로는 바로 실행됩니다.

### 슬라이드 쇼에서 매크로 실행

도형을 고르고 **실행 설정** 의 **마우스 클릭** 또는 **마우스 오버** 탭에서 **매크로 실행** 을 고르고 매크로를 고릅니다. 슬라이드 쇼에서 그 도형을 누르면(가리키면) 매크로가 실행됩니다(보안 규칙 적용). 매크로 안에서 `SlideShowWindows(1).View.Next / Previous / GotoSlide n / Exit`, `.CurrentShowPosition` 으로 쇼를 움직일 수 있고, 매크로가 바꾼 슬라이드는 쇼에 바로 반영됩니다.

### 매크로 사용 파일 (.pptm / .ppsm / .potm)

- PowerPoint 의 `.pptm`, `.ppsm`, `.potm` 을 열면 `vbaProject.bin` 의 VBA 모듈 소스(MS-OVBA 압축)를 꺼내 편집기에 보여 주고 VBA 하위 집합으로 실행할 수 있습니다. 한국어 코드 페이지(949) 등도 그대로 읽습니다.
- **개발 도구 › 매크로 사용 프레젠테이션(.pptm)으로 저장…** 또는 **다른 형식으로 저장** 의 **.pptm/.ppsm/.potm**. VBA 모듈을 고치지 않았으면 원래 `vbaProject.bin` 을 그대로 쓰고, 고치거나 새로 만들었으면 새 VBA 프로젝트를 만들어 넣습니다(PowerPoint 가 열 때 다시 컴파일하며 그대로 실행됨). JavaScript 모듈은 PowerPoint 가 무시하는 MySpeechMaster 확장 데이터로 들어가 다시 열면 돌아옵니다.
- 매크로가 있는 문서를 `.pptx` 처럼 매크로 없는 형식으로 저장하면 PowerPoint 처럼 **"다음 기능은 매크로 없는 프레젠테이션에 저장할 수 없습니다: VB 프로젝트와 매크로"** 라고 묻습니다. **.pptm 으로 저장** 또는 **매크로 없이 저장**(매크로가 빠짐)을 고릅니다.
- 클래스 모듈은 PowerPoint 와 같이 `New` 로 만들어 실행되며, 마지막 참조를 `Nothing` 으로 놓거나 매크로가 끝나면 `Class_Terminate` 가 실행됩니다. 편집기의 **클래스 모듈** 단추로 만듭니다.

## 34. Macros (Developer)

The **Developer** menu of the menu bar holds what PowerPoint's Developer tab offers. Macros are written in **VBA** (a subset of PowerPoint's language) or **JavaScript**; both use the same PowerPoint object model (`Application`, `ActivePresentation.Slides(i).Shapes(j).TextFrame.TextRange.Text`, `.Left/.Top/.Width/.Height` in points, `.Fill.ForeColor.RGB`, `Slides.Add`, `Shapes.AddShape/AddTextbox/AddPicture/AddLine/AddTable`, `SlideShowWindows(1).View` …). Macros are saved in the document (`.spch`, `.pptm`).

### The Macros dialog (Alt+F8)

**Developer › Macros…** lists the macros of the presentation (public Subs without arguments and top-level JavaScript functions).

- **Run** — runs the selected macro. Everything a run changes is undone with one **Undo**.
- **Step Into** — opens the macro editor paused on the first statement.
- **Edit** — opens the editor at the macro.
- **Create** — type a name, pick the **New macro language** (VBA / JavaScript) and click it: an empty macro is created and the editor opens.
- **Delete** — removes the selected procedure from its module.

### The macro editor (Alt+F11)

Modules (VBA and JavaScript) on the left, the code with syntax colours in the middle, the **Immediate** and **Locals** windows below.

- **Run (F5)** — runs the macro around the cursor; while paused it reads **Continue**. **Stop** ends a running macro at once.
- **Step Into (F8)**, **Step Over (Shift+F8)**, **Step Out (Ctrl+Shift+F8)** — the paused line is yellow and Locals shows the variables.
- **Breakpoints** — click a line number or press **F9** (red dot); **Clear All Breakpoints**. The VBA `Stop` statement is a breakpoint too.
- **Immediate window** — `? expression` prints a value, a statement runs at once (in the paused procedure's scope while paused). `Debug.Print` and JavaScript `console.log` print here.
- **Compile** — checks the module and marks the line of an error. Run-time errors name the module and line (`Run-time error '9': … (Module1, line 4)`) and the line is marked.
- **VBA Module / Class Module / JavaScript Module / Rename Module / Delete Module**. In JavaScript too, the paused function's locals appear in Locals and the Immediate window, and Step Over / Step Out follow the call depth.

The VBA subset: `Sub`/`Function` (Optional, ByVal/ByRef, ParamArray), `Dim/Set/Const/Static/ReDim Preserve/Enum`, `If…ElseIf…Else` (single-line If too), `For…Next`, `For Each`, `Do…Loop While/Until`, `While…Wend`, `Select Case` (lists, `To`, `Is`), `With`, `Exit`, `On Error Resume Next / GoTo label / GoTo 0`, `Resume`, `GoTo`, `GoSub`/`Return`, the `Mid` statement, `LSet`/`RSet`, **class modules** (`New`, `Class_Initialize`/`Class_Terminate`, `Me`, `Property Get/Let/Set` — in standard modules too), **user-defined Types** (`Type`, arrays of Types, nested Types), `Debug.Print`, comments, line continuation (` _`), `:`; string, number and date functions (Len, Left, Mid, Right, InStr, Replace, Split, Join, UCase, Trim, Format, CStr, CInt, CDbl, Val, Round, Now, Date, DateAdd, DateDiff, RGB …), `MsgBox`/`InputBox`, `Collection`, `CreateObject("Scripting.Dictionary")`, `VBScript.RegExp`. Unsupported statements (file I/O `Open`, `Declare`, `Implements`, `Event` …) are compile errors with their line number.

JavaScript macros: top-level functions are macros and collections are called like functions (`ActivePresentation.Slides(1).Shapes('Title 1')`). `MsgBox`/`InputBox` are awaited. `RGB`, `Debug.Print`, `console.log` and constants such as `msoShapeOval` are available.

### Record Macro

**Developer › Record Macro…** — choose a name, the language (VBA / JavaScript) and a description, then **Start Recording**. A red **Recording macro · Stop** button appears in the status bar; your edits (slides added / deleted / moved, shapes added / deleted / moved / resized / renamed, fill, line, text, notes, transitions, hidden slides, backgrounds) are recorded as object-model code. Edits the object model cannot express are recorded as `Application.RunCommand "command"` or as a comment. Click the button (or **Developer › Stop Recording**) and the macro goes into a module.

### Macro security

**Developer › Macro Security…** (Trust Center)

- **Disable all macros with notification** (default) — a document with macros opens with the message bar **SECURITY WARNING · Macros have been disabled · [Enable Content]** above the slide. **Enable Content** enables them and makes the document a **trusted document**, so it is not asked again (also **Developer › Enable Content**).
- **Disable all macros without notification** / **Enable all macros (not recommended)**.
- **Time limit** (30 s by default) — a macro running longer is stopped; time spent in dialogs or paused at a breakpoint does not count. **Trusted documents › Clear All**.
- Macros run in an **isolated worker (Web Worker)** with only the object model: no files, network, page (DOM) or storage (`fetch`, `import`, `Open`, `Shell`, `CreateObject("Scripting.FileSystemObject")` … fail), and `Application.RunCommand` refuses file, database and network commands. Macros you write yourself run at once.

### Running macros in the slide show

Select a shape, open **Action Settings**, choose **Run macro** on the **Mouse Click** or **Mouse Over** tab and pick the macro. Clicking (pointing at) the shape in the slide show runs it, under the security rules. A macro can drive the show with `SlideShowWindows(1).View.Next / Previous / GotoSlide n / Exit` and `.CurrentShowPosition`; slides it changes update in the running show.

### Macro-enabled files (.pptm / .ppsm / .potm)

- Opening a PowerPoint `.pptm`, `.ppsm` or `.potm` extracts the VBA module sources from `vbaProject.bin` (MS-OVBA compression) into the editor, where they run with the VBA subset. Code pages such as Korean (949) are read correctly.
- **Developer › Save as Macro-Enabled Presentation (.pptm)…**, or **.pptm / .ppsm / .potm** in **Save As Other Format**. When the VBA modules were not changed the original `vbaProject.bin` is written back unchanged; edited or new modules produce a new VBA project (PowerPoint recompiles it on open and runs it). JavaScript modules are stored as MySpeechMaster extension data that PowerPoint ignores and come back when the file is opened here.
- Saving a deck with macros in a macro-free format such as `.pptx` asks, like PowerPoint, **"The following cannot be saved in a macro-free presentation: VB project and macros"** — **Save as .pptm** or **Save without Macros** (the macros are removed from that file).
- Class modules run as in PowerPoint (`New`); `Class_Terminate` runs when the last reference is set to `Nothing` or when the macro ends. Create one with the editor's **Class Module** button.
