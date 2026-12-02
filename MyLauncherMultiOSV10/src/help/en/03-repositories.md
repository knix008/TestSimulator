# Repositories and new programs

## Adding a repository

Press **Repository** (<kbd>Ctrl</kbd>+<kbd>N</kbd>) and enter an address.

![Add repository](images/add-source.png)
*Figure: the address is read as owner, repository, branch and folder*

| Address | Means |
|---|---|
| `https://github.com/owner/repo` | The whole repository (default branch) |
| `https://github.com/owner/repo/tree/dev` | The `dev` branch |
| `https://github.com/owner/repo/tree/main/apps/MyApp` | Only that folder's programs |
| `owner/repo` | Short form |

Leave the branch empty for the repository's default branch.

## How programs are found

MyLauncher reads the repository's file list in one request (nothing is downloaded) and takes a folder with one of these files as a program:

| File | Kind |
|---|---|
| `src-tauri/tauri.conf.json` | Tauri |
| `package.json` (electron, electron-builder) | Electron |
| `package.json` (`build:win` · `build:linux` · `build:mac` scripts) | npm scripts |
| `*.sln`, `*.csproj` | .NET |
| `Cargo.toml` | Rust |
| `go.mod` | Go |
| `CMakeLists.txt` | CMake |
| `pyproject.toml` (+ a PyInstaller `.spec`) | Python |

- The top-most folder is the program; packages inside it are not listed again.
- `node_modules`, `dist`, `target`, `tests`, `samples`, `docs` … are skipped.
- Name, version and identifier come from `tauri.conf.json`, `package.json`, `.csproj`, `Cargo.toml`; the icon from files such as `assets/icon.svg` or `src-tauri/icons/128x128.png`.
- WinForms / WPF programs are Windows-only; on other OSes turn on **View › Show programs that do not run on this OS**.

## New programs

When a new program folder is pushed to the repository, the next check adds it with a **New** badge and a notice. They are gathered under **New programs**.

![New programs notice](images/new-apps.png)
*Figure: a notice about new programs*

- Picking a program marks it as seen; **File › Mark all new programs as seen** clears them all.
- A program whose folder was deleted stays when it is installed ("Gone from the repository"), otherwise it leaves the list.

## Managing repositories

Right-click a repository in the left panel, or use **Settings › Repositories**, to scan again or remove. Removing a repository leaves installed programs installed.

> GitHub allows 60 anonymous API requests an hour. Public repositories are checked mostly without the API (the branch head through Git, the change dates from the commit feeds), so a check without a token rarely touches that limit; only reading the file list after a change uses it, and Git takes over when it is used up. For private repositories add a GitHub token in **Settings › General**.
