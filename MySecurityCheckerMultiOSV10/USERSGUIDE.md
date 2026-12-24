# MySecurityChecker — User's Guide

| | English | 한국어 |
|---|---|---|
| Step by step from the start | [doc/Tutorial.en.md](doc/Tutorial.en.md) | [doc/Tutorial.md](doc/Tutorial.md) |
| Every feature | [doc/UsersGuide.en.md](doc/UsersGuide.en.md) | [doc/UsersGuide.md](doc/UsersGuide.md) |

Inside the program, **Help › User's guide** (F1) and **Help › Tutorial** (Shift+F1) show them in a window of their own, where they can also be printed.

## In short

1. **Make a project** (Ctrl+N). It keeps everything in one `.msec` file; Ctrl+S saves it. Choose the rules and standards it uses there, or leave them all on.
2. **Add a target** (Insert): this computer, a network, a web site, a source folder, a database, a cloud account or a container image. Check only what is yours or what you may test.
3. **Check it** (F5). The bottom panel shows the progress.
4. **Read the result.** The Overview (Ctrl+1) says what to fix first; Findings (Ctrl+2) lists every problem with its remedy.
5. **Mark what you have looked at:** confirmed, false alarm, accepted or fixed. The marks carry over to the next check.
6. **Fix, check again and compare** (Ctrl+D).
7. **Read it against a standard** (Ctrl+3), and **save a report** (Ctrl+E) or print it (Ctrl+P).

## Keep in mind

- Automatic checks prove no certification or compliance, and finding nothing does not prove that you are safe.
- The 518 Korean critical infrastructure items match Notice 2025-62 in number, name and importance. The other standards were not compared item by item, so read their originals before you submit anything.
- A project file holds the weaknesses that were found, but no passwords. Give it only to those who need it.
- To practise, choose a web site as the target and click **Try the practice shop**. The Tutorial and the video `MySecurityChecker-Tutorial.en.mp4` show every step.
