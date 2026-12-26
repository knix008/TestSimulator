# User's guide

This page is enough to start. Every tool is explained in the full guide:

| | English | 한국어 |
|---|---|---|
| Tutorial | [doc/Tutorial.en.md](doc/Tutorial.en.md) | [doc/Tutorial.md](doc/Tutorial.md) |
| Full guide | [doc/UsersGuide.en.md](doc/UsersGuide.en.md) | [doc/UsersGuide.md](doc/UsersGuide.md) |
| Video | [MyDraftCAD-Tutorial.en.mp4](MyDraftCAD-Tutorial.en.mp4) | [MyDraftCAD-Tutorial.mp4](MyDraftCAD-Tutorial.mp4) |

The program shows the same documents under `Help`.

## Starting

- **Desktop:** run the installer, for example `MyDraftCAD-Setup-1.0.0.exe`, and open MyDraftCAD. A double click on an `.mdc` file opens that drawing.
- **Browser:** run the web version, for example `MyDraftCAD-Web-1.0.0-win.exe`, and open the address it prints. `--lan` lets other computers of your network in.
- **From the sources:** `run` or `run-web` in this folder.

On the first start a window offers the tutorial: ten steps from an empty sheet to a bearing plate with dimensions. You find it later under `Help → Start the tutorial`.

## Design with AI

Add an AI under `Settings → AI models`: Ollama on this computer, or an online service with a key. Then write what you want into the card **Design with AI** on the start page, or press `F6` in a drawing or a model. What you write and what is drawn goes to the AI you chose.

## A drawing in five minutes

1. Press **Empty drawing** on the start page.
2. Type `rec; 0,0; 160,100` and `Enter`, then `k`: a rectangle.
3. Type `cc; radius=20; 80,50` and `Enter`, then `k`: a hole in its middle.
4. Choose **Horizontal dimension**, click the two lower corners and a place below them.
5. Press `F4` to see the paper, and choose sheet and scale in `File → Paper and scale`.
6. Save with `Ctrl+S`, print with `Ctrl+P`.

Click any line to see its properties, drag it to move it, and press `Esc` to stop whatever you are doing.
