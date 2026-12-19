# Getting started

MyLauncher fetches programs from GitHub repositories, **sets up their build tools → builds them → installs them on this computer**. Installed programs are gathered in one place and run with a double-click; when a repository changes it tells you about **updates** or installs them itself. **New programs** pushed to a repository appear in the list by themselves.

![The MyLauncher window](images/main-window.png)
*Figure: the programs of a repository as cards*

## What it does

| Feature | Description | More |
|---|---|---|
| Repositories | Enter a GitHub address and every program in it is listed | [Repositories and new programs](03-repositories.md) |
| Build · install | Fetches the source, builds it and installs it with this OS's installer | [Install · build · run](04-install-build-run.md) |
| Progress | A progress window while installing, updating or setting up build tools | [Progress window and jobs](05-progress-and-jobs.md) |
| Build environment | Missing tools (Node.js, Rust, Git, .NET …) are downloaded and installed | [Build tools](06-build-tools.md) |
| Updates | Checked at an interval; you are told, or they are installed automatically | [Updates](07-updates.md) |
| Uninstall | Per program: whether the user data goes too | [Uninstalling and user data](08-uninstall-and-user-data.md) |

## The start screen

MyLauncher opens on the start screen: the ways to begin, what is new (new programs and updates), the installed programs for a quick start, the repositories, and the moving background. Each card takes a whole row by default; cards can be moved (the handle with four lines) and resized (the corner). **Start** on the menu bar shows and hides it; the check box at the top decides whether it shows at start. It opens with what it showed last time and looks for changes in the background (**Checking for changes…** at the top).

![The start screen](images/start.png)
*Figure: the start screen and its question about the guide*

While the start screen is up it asks once whether to open this guide. **Don't ask again** stops the question.

## First steps

1. Press **Repository** on the toolbar (or **File › Add repository…**, <kbd>Ctrl</kbd>+<kbd>N</kbd>).
2. Enter an address like `https://github.com/owner/repo` and press **Add**. A large repository takes about 30 seconds.
3. Its programs appear under **All programs**.
4. Pick one and press **Install**. The progress window shows the steps.
5. When an installer window appears, go through it.
6. Then run it from **Installed** with a double-click.

> Updates are checked while MyLauncher runs. Closing the window stops a running job, so MyLauncher asks first when one is running.
