# Shortcuts · web version · troubleshooting

## Shortcuts

| Keys | Does |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>N</kbd> | Add a repository |
| <kbd>F5</kbd> | Check for updates |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Settings |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Find a program |
| <kbd>F1</kbd> | User's guide |
| <kbd>Enter</kbd> | Run the chosen (installed) program |
| <kbd>Delete</kbd> | Uninstall the chosen program |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Undo / redo a program setting |
| <kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>Alt</kbd>+<kbd>→</kbd> | (Guide) previous / next chapter |
| <kbd>Ctrl</kbd>+<kbd>P</kbd> | (Guide) open the print window · (print window) print |

## Printing the guide

**Print the guide** in the guide's window opens the print window.

![The print window](images/print-window.png)
*Figure: the print window*

- **Printer**: printer, copies, colour / greys, both sides
- **Page**: paper (A3 · A4 · A5 · B5 · Letter · Legal), direction, text size, the four margins
- **What to print**: language, pages (`1-3, 5`), header, page numbers, contents page, pictures, chapters
- **Preview**: the very pages that are printed; pages left out are faint. <kbd>Ctrl</kbd>+wheel zooms

On Windows it prints straight to the chosen printer and can save a PDF. On Linux, macOS and the web, **Print** opens the system's print dialog, where the printer and the copies are chosen.

## Web version

`npm run web` starts a server; the same window runs in a browser. Builds and installations happen on the **computer the server runs on**.

- By default only this computer (`127.0.0.1`) can connect.
- To use it from another computer pass a token too, e.g. `--host 0.0.0.0 --token secret` (without a token the server refuses another address).
- Settings, About and the user's guide open as browser windows of their own.

## Troubleshooting

| Symptom | Check |
|---|---|
| Scan failed — "rate limit" | GitHub's request limit. Wait a while or add a token in Settings › General |
| Build failed | Read the end of the log in the jobs panel. The project may need files made before the build; set a build command in Properties › Build |
| "produced no installer" | Give an output pattern (e.g. `release/*.exe`) |
| A tool did not install | Allow the administrator prompt, check the internet connection; Settings › Build tools installs it again |
| Installed but not under Installed | It was installed under another name. The record is kept; installing again fixes it |

Settings folder: Windows `%APPDATA%\MyLauncher`, macOS `~/Library/Application Support/MyLauncher`, Linux `~/.config/mylauncher`. Job logs are in its `logs/`.
