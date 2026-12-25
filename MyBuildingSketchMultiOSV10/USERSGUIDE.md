# User's guide

This page is enough to start. Every tool is explained in the full guide:

| | English | 한국어 |
|---|---|---|
| Tutorial | [doc/Tutorial.en.md](doc/Tutorial.en.md) | [doc/Tutorial.md](doc/Tutorial.md) |
| Full guide | [doc/UsersGuide.en.md](doc/UsersGuide.en.md) | [doc/UsersGuide.md](doc/UsersGuide.md) |
| Video | [MyBuildingSketch-Tutorial.en.mp4](MyBuildingSketch-Tutorial.en.mp4) | [MyBuildingSketch-Tutorial.mp4](MyBuildingSketch-Tutorial.mp4) |

The program shows the same documents under `Help`.

## Starting

- **Desktop:** run the installer, for example `MyBuildingSketch-Setup-1.0.0.exe`, and open MyBuildingSketch. A double click on an `.mbs` file opens that building.
- **Browser:** run the web version, for example `MyBuildingSketch-Web-1.0.0-win.exe`, and open the address it prints. `--lan` lets other computers of your network in.
- **From the sources:** `run` or `run-web` in this folder.

On the first start a window offers the tutorial: ten steps from an empty sheet to a small furnished house. You find it later under `Help → Tutorial`.

## A building in five minutes

1. Press **New**.
2. Choose **Box walls** and click two opposite corners.
3. Add doors and windows by clicking on the walls.
4. Choose **Floor**, click the corners and press `Enter`. Do the same with **Roof**.
5. Press **Find rooms**, then **3D**.
6. Save with `Ctrl+S`.

Or press **Design with AI** and write what you want: `A six-storey office with a glass curtain wall, one basement and a roof garden`. This works without an AI connection too.

## Moving around

| To | Do |
|---|---|
| move an element | drag it |
| move the plan | drag empty space |
| turn the 3D view | drag empty space with the left button |
| move the 3D view | drag with the right button |
| zoom | turn the wheel |
| see everything | press `Home` |
| see what can be done with an element | click it with the right button |
| fold a panel, or open it again | press the red button in its title, or a blue button at the right end of the window's title bar |
| change the size of a panel | drag the bar beside it |

## Keys

| Key | Does | Key | Does |
|---|---|---|---|
| `W` | wall | `1` `2` `3` | plan, 3D, both |
| `B` | box walls | `Enter` | close an outline |
| `D` | door | `Esc` | stop drawing |
| `N` | window | `Del` | delete |
| `F` | floor | `Ctrl+Z` / `Ctrl+Y` | undo / redo |
| `R` | roof | `Ctrl+S` | save |
| `S` | stair | `Ctrl+P` | print |
| `M` | dimension | `F1` | all shortcuts |

## Connecting an AI model

1. Open **Settings** and the AI tab.
2. Press **Add a model**, choose the service and enter its key if it needs one.
3. Press **Test** and choose a model from the list.
4. Press **Save**, then choose the model in the drop-down beside **Design with AI**. It lists only models that are set up.

Ollama runs on your own computer and nothing leaves it. With any other service your words, and the parts of the model needed to answer them, are sent to that service. Keys are stored on this computer without encryption.

## Files

- `.mbs` keeps everything.
- IFC carries buildings to and from other programs. RVT and RFA cannot be opened; export IFC there first.
- DXF carries plans; glTF, OBJ and STL carry the shape; CSV carries schedules; BCF carries issues.

## Before you rely on a number

The **Problems** tab in the lower panel lists everything the checks and analyses find. An empty list means that nothing was found, not that a building is approved.

- **Structure** is a 3D finite element analysis after the Korean standards KDS 41 and KDS 14. Floors are rigid in their plane and materials stay elastic, with reduced stiffness for cracked concrete. Enter the soil from your site report; until then it is assumed.
- Timber members and steel decks are not checked for strength. They are listed as not checked.
- **Energy** follows every room through 8,760 hours. Load an EPW file of your place for measured weather; without one the hours are made from its climate.

Have a licensed engineer confirm anything that will be built.
