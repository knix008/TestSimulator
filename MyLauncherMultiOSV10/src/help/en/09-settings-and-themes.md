# Settings and themes

**Settings** (<kbd>Ctrl</kbd>+<kbd>,</kbd>) opens in a window of its own, as tall as the chosen tab needs.

| Button | Does |
|---|---|
| OK | Saves the changes and closes |
| Cancel (<kbd>Esc</kbd>, ✕) | Drops the changes; a theme, language or background shown meanwhile goes back |
| Reset to defaults | Puts the settings of every tab back to their first values, saved only with **OK**. The language, GitHub token, your themes and the repositories stay |

Installing tools and adding or removing repositories happen at once; Cancel does not undo them.

## General

![General settings](images/settings-general.png)
*Figure: Settings › General*

| Item | Contents |
|---|---|
| Language | 한국어 / English (as the flag button on the toolbar) |
| Work folder | Where sources are fetched and built. Empty: `work/` in the settings folder |
| Keep the source after a build | Later builds fetch only what changed and reuse the build output |
| Folder for copied programs | Where programs without an installer go |
| GitHub token | Private repositories, a higher request limit. Kept in this computer's settings file only |

## Start screen

![Start screen settings](images/settings-start.png)
*Figure: Settings › Start screen*

| Item | Contents |
|---|---|
| Show the start screen at start | Off: the program list opens right away |
| Ask on the start screen whether to open the user's guide | Turns the question back on after Don't ask again; it is asked the next time the start screen opens |
| Open the user's guide now | Opens this guide (as <kbd>F1</kbd>) |
| Background | 20 scenes, transparency · overall speed (type a number in the box right of a slider too), reset |
| Random · Random each time | Another scene now; another one each time the start screen opens |
| Change by itself | Another scene every 5 to 3600 seconds while the start screen shows, at random or in turn |

## Updates · build tools · repositories

See [Updates](07-updates.md), [Build tools](06-build-tools.md) and [Repositories and new programs](03-repositories.md).

![Repositories](images/settings-sources.png)
*Figure: Settings › Repositories*

## Themes

20 dark and 20 light themes; a click on a card shows it, **OK** keeps it. The theme button on the toolbar steps to the next one; its ▾ opens the list.

![Themes](images/settings-theme.png)
*Figure: Settings › Theme — editing a custom theme*

### Custom themes

1. Pick the theme to start from and press **New theme**. A theme with its colours is made and applied.
2. Set the **name** and **dark / light** (which side of the theme list it goes to).
3. Change any of the 15 colours (background, panel, bars, hover, selection, borders, text, accent, folder, danger …) with the colour box or as `#rrggbb`. Every window follows at once.
4. **Delete** removes it.

Custom themes appear in the theme list with ★.
