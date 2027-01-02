# Code Editor Guide

The code editor is a window of its own for editing, building and running the logic code, which is kept apart from the screens (GUI), and the code made from the design. Open it with the code editor button of the main window's toolbar, **View > Code editor**, or Ctrl+E. It works alongside the main window and can be resized.

## 1. The Window

![The code editor window](images/editor-window.png)

| Part | Contents |
|---|---|
| Title bar | The project's name, build or run state, **User guide** (F1), **Settings**, **About**, the window buttons |
| Toolbar | Icon buttons (point at one for its name and key): new file, save, rename, delete / undo, redo / cut, copy, paste / find, replace, go to line / comment, indent, outdent, auto indent / spell checking, spelling dictionary / build (hammer), start debugging, run without debugging, stop, clean build (broom) / breakpoint / at the right end, fold or unfold the file list and the bottom panel |
| File list, left | **Logic (src/app)**: the files you write. **Generated code**: the files made from the design (a lock means read only) |
| Centre | The tabs of the open files, and the editing area |
| Status line | Save state and logic folder, line and column, characters selected, number of lines, kind of file, font size (smaller, bigger), **word wrap**, and at the right end the size grip (drag it to resize the window) |
| Bottom | **Build** (build output), **Program output** (`printf`), **Problems** (problems of the code) |
| Folding panels | The file list and the bottom panel fold and unfold with the button at the right of their title bar, or at the right end of the toolbar. Folded, only icons and titles show (the file list as a strip at the left, the bottom panel as its tab row). A build or run unfolds the bottom panel |

## 2. Logic Files and Automatic Saving

The logic lives in the `src/app/` folder. It is kept apart from the GUI: however much the screens change and the code is generated again, the app never overwrites or deletes it.

- What you type is saved automatically 0.4 s later. The logic is saved even when the GUI project is not. The status line shows when and where.
- A saved project keeps it in `src/app/` of the project folder.
- A project not saved yet (a sample too) keeps it in a folder of its own under `drafts` in the app's data folder, which goes to `src/app/` when the project is first saved. Draft folders never saved are cleared after a week.
- Manage files with **New file** (+), **Rename** and **Delete** (press twice). Subfolders work too, like `tools/util.c`. Every `.c` and `.cpp` file is built, except those in subfolders, so tests can live there.
- Logic files edited in another editor are read again when you come back to the app.

The logic includes only the generated `glue.h`, and exchanges values with the screens through the ViewModel's functions.

```c
#include "app.h"
#include "glue.h"

void app_init(void)   /* called once, after ui_init() */
{
    vm_main_set_speed(1200);
}
```

## 3. Editing

- **An undo history for each file:** switching tabs keeps each file's undo and redo.
- **Completion:** typing suggests ViewModel functions (`vm_`), binding library functions (`mv_`) and C words. Choose with the arrow keys and press Enter. Ctrl+Space opens it at any time.
- **Find and replace:** Ctrl+F, Ctrl+H, with match case, by word and regular expressions.
- **Go to line:** Ctrl+G.
- **Comments, indenting:** Ctrl+/ comments lines in and out; Ctrl+] and Ctrl+[ indent and outdent.
- **The Tab key types spaces:** Tab puts spaces up to the next tab stop, never a tab character. With several lines selected it indents them with spaces; Shift+Tab outdents.
- **Auto indent:** the auto indent button of the toolbar (Shift+Alt+F) indents the selected lines again as C says, or the whole file when nothing is selected. Tabs in front of lines become spaces, and lines of only blanks are emptied.
- **Tab width:** 2 to 8 spaces, in the editor's **Settings** (Preferences > General > Code editor). A change applies to the open files at once.
- **Also:** matching brackets, brackets closed as you type, code folding, several selections (Alt+drag), the same word highlighted.
- **Problems shown:** a line using a ViewModel name the design does not have, or with a build error, is marked beside its number; point at the mark to read it.

## 4. Spell Checking

The spelling button of the toolbar turns it on and off. Only the words of comments and strings are checked, never the code or names (`motor_speed`, `camelCase`). A word the dictionaries do not know gets a wavy underline.

![Spell checking and the right-click menu](images/editor-spelling.png)

- **Correcting:** right-click an underlined word: the corrections come first in the menu. Press one to use it.
- **Add to my dictionary:** **Add to my dictionary** in the same menu: that word is not marked again.
- **Dictionaries:** Korean (Hunspell Korean) and English (Hunspell en_US) come with the app. The spelling dictionary button of the toolbar, or **Spelling dictionary** in the right-click menu, chooses the dictionaries, adds and removes words of your own, and imports a word list (.txt, one word a line, or a Hunspell .dic).

![The spelling dictionary](images/editor-dictionary.png)

The spelling settings and your own words are kept in the app's settings, for every project.

## 5. Editing Generated Code

Edits of the generated files that hold the design go into the design, so they survive the next generation. A project with a folder is saved automatically too, and undo in the main window takes the edits back.

| File | What you edit |
|---|---|
| `src/ui/screens/ui_<screen>.c` | Widgets and their properties |
| `src/ui/ui.c` | The theme colours |
| `src/main.c` | The screen size |
| `config/lv_conf.h` | LVGL settings |
| `src/ui/ui_bindings.c` | The `mv_bind` lines: the bindings of widgets to ViewModels (direction, converter, format) |
| `src/glue/vm_<name>.c` | The `mv_prop_init_*` lines: the name, type, initial value and range of each ViewModel property |

The binding library (`lib/mvvm/`), `glue.h`, `glue.c`, the ViewModel headers, `ui.h`, the event files and `CMakeLists.txt` are made from other files, so they are read only; the status line says where to change them.

## 6. Building and Running

| Button | Key | What it does |
|---|---|---|
| **Build** | Ctrl+B | Saves everything, even what was just typed, and only builds with gcc. |
| **Start debugging** | F5 | Saves, builds for debugging and runs it in a window of its own. It stops at the breakpoints ([7. Debugging](#7-debugging)). |
| **Run without debugging** | Ctrl+F5 | Saves, builds and runs it in a window of its own (native run). |
| **Stop** | Shift+F5 | Stops the build or the program. |
| **Clean build** | | Deletes the native build of this LVGL version; the next build compiles LVGL again too. |

In the build output, an error with a file and a line goes to that line when pressed. What the program prints with `printf` shows in the **Program output** tab. The main window's run window (F5) uses the built-in engine and does not run the logic, so run the logic from this window.

## 7. Debugging

Runs the program line by line, with its variables, registers and memory in view. It can stop in and step into the generated code and LVGL's own source too, not only the logic files.

![A program stopped at a breakpoint](images/editor-debug.png)

1. Press left of a line number, or F9, to set a breakpoint (a red dot).
2. Press **Start debugging** (F5). The program is built separately for debugging and runs in a window of its own. The first time takes longer, as LVGL is built too. If there is no debugger yet, it is downloaded first (Windows, about 11 MB).
3. When the program stops at the breakpoint, a yellow arrow marks the line that runs next.
4. Go on with the debug toolbar or the keys. At the right of the toolbar is why and where the program has stopped, or that it is running.

The code cannot be edited while debugging. Closing the editor window ends debugging too.

### The Debug Toolbar

| Button | Key | What it does |
|---|---|---|
| **Continue** | F5 | Runs to the next breakpoint. |
| **Break all** | Ctrl+Alt+Pause | Stops the running program where it is. |
| **Stop debugging** | Shift+F5 | Ends the program. |
| **Restart** | Ctrl+Shift+F5 | Runs it again from the start. |
| **Show next statement** | Alt+Num * | Goes back to the line it has stopped at. |
| **Step into** | F11 | Runs one line, and goes into the function it calls. |
| **Step over** | F10 | Runs one line, and the functions it calls as a whole. |
| **Step out** | Shift+F11 | Runs the rest of the function and stops where it was called. |
| **Run to cursor** | Ctrl+F10 | Runs to the line of the cursor. |
| **Set next statement** | Ctrl+Shift+F10 | Moves the line that runs next, in the same function, without running anything. |
| **Step by instruction** | | When on, F10 and F11 run one machine instruction at a time. |
| **Hexadecimal display** | | Shows the values in hexadecimal. |
| **Delete all breakpoints** | Ctrl+Shift+F9 | Removes every breakpoint. |

When nothing is being debugged, F10 or F11 starts and stops at the first line of `main`, and Ctrl+F10 starts and stops at the line of the cursor.

### Lower Left Panel: Values

- **Locals:** the variables and arguments of the function. Structures, arrays and pointers open up. Values that changed since the last stop are red.
- **Watch:** expressions to keep an eye on, such as `motor.speed * 2`. They are kept for each project.
- **Registers:** general (with the flags), segment, floating point and vector registers.
- **Memory:** what is at an address or an expression (`&motor`, `$sp`), in hexadecimal and as text.
- **Disassembly:** the source lines with their machine instructions.

![Registers](images/editor-registers.png)

Double-click a value to change it. Right-click a value to copy it, add it to the watch list, view it in memory, or **break when the value changes**. The value of a variable also shows when the mouse is over it in the code.

### Lower Right Panel: Places

- **Call stack:** the functions that led here. Press one to go to its call; the locals become those of that function.
- **Breakpoints:** turns breakpoints on and off and deletes them. The gear button sets a condition (`i > 10`), a hit count (stops from that hit on) and a message (written instead of stopping). Type a function's name (`lv_label_set_text`) in the box at the top to stop when it is called.
- **Threads:** the program's threads. Press one to see its call stack.
- **Immediate:** works out an expression (`motor.speed`), changes a value (`motor.speed = 10`) or calls a function (`vm_motor_get_target()`). With `>` in front it is a GDB command.

### Installing, Reinstalling and Deleting the Debugger

On Windows, use **Debugger** under **Settings > Downloads**: **Download** installs it ahead of time, **Reinstall** replaces a damaged one, and **Delete** removes it. Building and running still work without it, and it is downloaded again when debugging starts. On Linux and macOS the system's `gdb` is used.

## 8. Right-Click Menus

- **Code:** on an underlined word, its corrections and add to my dictionary; then undo, redo, cut, copy, paste, delete, select all, comment, indent, outdent, auto indent, find, replace, go to line, spelling dictionary, spell checking on or off, build, run, stop. On a `vm_` name, open that ViewModel's file.
- **File list and tabs:** open, rename, delete, new file, copy path.

## 9. Keyboard Shortcuts

| Key | What it does |
|---|---|
| Ctrl+S | Save |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+A | Cut, copy, paste, select all |
| Ctrl+F, Ctrl+H, Ctrl+G | Find, replace, go to line |
| Ctrl+/, Ctrl+], Ctrl+[ | Comment, indent, outdent |
| Tab, Shift+Tab | Spaces (indent, with several lines), outdent |
| Shift+Alt+F | Auto indent |
| Ctrl+Space | Open completion |
| Ctrl+B, Ctrl+F5, Shift+F5 | Build, run without debugging, stop |
| F5 | Start debugging, continue |
| F9, Ctrl+Shift+F9 | Toggle breakpoint, delete all breakpoints |
| F10, F11, Shift+F11 | Step over, step into, step out |
| Ctrl+F10, Ctrl+Shift+F10 | Run to cursor, set next statement |
| Ctrl+Shift+F5, Ctrl+Alt+Pause | Restart, break all |
| F1 | This guide |

Esc closes the search panel or the completion list, never the editor window.

## 10. Troubleshooting

- **A logic file is not saved:** if the status line shows an error, check that the folder can be written to. A sample opened straight from the installation folder cannot be saved there; open samples from the start screen's sample list.
- **The build says a ViewModel function is missing:** if a ViewModel or a property was renamed, the Problems tab gives the new name. Rename it in the logic too.
- **An edit of generated code shows an error:** check the line number in the status line. The design takes the edit only once the error is fixed.
- **A breakpoint shows as a dotted ring:** the debugger cannot stop at that line. The Breakpoints tab says why. Set it on a line that runs, not on a comment or an empty line.
- **The debugger does not start:** use **Reinstall** for the debugger under **Settings > Downloads**.
