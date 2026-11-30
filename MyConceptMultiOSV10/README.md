# MyConcept

An all-in-one workspace in the style of Notion — notes, documents, wikis and databases — for **Windows, macOS, Linux** (Tauri 2) and the **web**. The window follows the MyUMLMaker shell: menu bar with window buttons, icon toolbar, sidebar, tabs, right panel, status bar, a card-board start page, OS popup windows, 40 themes, Korean and English.

![MyConcept](doc/images/en/window.png)

## Features

| Notion feature | MyConcept |
|---|---|
| Pages and sub-pages | Nested pages in a sidebar tree (Favorites, Workspace, Private), drag to reorder or nest, tabs, back/forward, breadcrumbs |
| Block editor | Text, headings, to-dos, bulleted/numbered/toggle lists, toggle headings, quote, callout, divider, code (31 languages, highlighting), block and inline equations (TeX → MathML), simple tables, 2–4 columns, image/video/audio/file, web bookmark, embed, page links, table of contents, breadcrumb, button, synced block |
| Editing | `/` command menu, Markdown shortcuts, inline formatting as you type, `@` mentions (pages, people, dates), `[[` page links, `:` emoji, selection toolbar with colours, block handle menu, drag & drop (also into columns), multi-block selection, paste of HTML/Markdown, workspace-wide undo/redo |
| Databases | Inline, full-page and linked databases; 21 property types (select, status, date, person, files, formula, relation, rollup, unique ID, …); table, board, list, gallery, calendar, timeline and chart views; filters (and/or), sorts, groups, calculations; row templates; CSV import/merge/export |
| Formulas | Expression language with `prop()`, 80+ functions, method calls, `let`/`lets`, list functions |
| Pages | Icons (emoji or picture), covers, full width, small text, fonts, lock, favorites, trash, duplicate, move, page history (versions), backlinks, page and block comments |
| Templates | 18 built-in templates (to-do board, projects & tasks, meeting notes, roadmap, reading list, journal, wiki, budget, CRM, bug tracker …) and `.mctpl` page templates |
| Search | Quick find (`Ctrl+P`) over titles and contents; find in page (`Ctrl+F`) |
| Import / export | Markdown, HTML, text, CSV, Notion/Markdown ZIP, `.myconcept`; export as Markdown, HTML, text, CSV, ZIP with sub-pages and files, PDF through the print window |
| Storage | One workspace file (`Documents/MyConcept/workspace.myconcept`), automatic saving, timed backups, damaged-file protection; IndexedDB on the web |
| Printing | Print window with printer, paper, margins, header/footer and preview; direct printing on Windows |

## Quick start

```
npm install          # dependencies (Node 20+; Rust for the desktop app)
npm start            # desktop app in development (tauri dev, Vite on :1530)
npm run dev          # web app in the browser (Vite)
npm test             # tests
npm run build:web    # web build in dist/
npm run build:win    # Windows installer   (also build:mac, build:linux, build:all)
npm run clean        # remove build output, installers, test results and caches (-- --dry-run to list only)
npm run clean:all    # the same plus node_modules/ (run npm install afterwards)
```

Installers are collected in `release/` and copied to the project root. Other scripts: `npm run build:docs` (doc/*.md → docs/*.html), `npm run docs:images` (documentation pictures), `npm run build:icons` (icons from assets/*.svg).

## Documentation

- [User's guide](doc/UsersGuide.en.md) · [사용 설명서](doc/UsersGuide.md)
- [Tutorial](doc/Tutorial.en.md) · [튜토리얼](doc/Tutorial.md)
- Tutorial video (silent, captioned): [English](doc/video/MyConcept-Tutorial.en.mp4) · [한국어](doc/video/MyConcept-Tutorial.ko.mp4) — rebuild with `npm run tutorial:video`
- [Architecture (Korean)](ARCHITECTURE.md)

## Project layout

```
src/
  main.js          one bundle for every window: main app, popups, document viewer
  app.js           main window: shell, commands, menus, workspace load/save, import/export
  popup.js         popup windows (settings, search, emoji, cover, templates, history, print …)
  viewer.js        user's guide / tutorial document windows
  domain/          pure logic (Node-testable): workspace, blocks, richtext, database, formula,
                   markdown/CSV/HTML, math, code highlighting, templates, emoji, dates, settings
  ui/              editor, editor menus, block rendering, caret, popovers, sidebar, database views,
                   start page, tutorial
  platform/        Tauri/web bridges (files, dialogs, popups, IndexedDB)
  export/ print/   ZIP write/read, print layout
  i18n/            ko/en dictionaries (shell+editor, db, popups)
src-tauri/         Rust: windows, popups, files and backups, printing, fonts, window state
doc/               user's guide and tutorial (ko/en) with pictures
scripts/           start, build, test, docs, icons, doc pictures
test/              unit and end-to-end tests
```

© SHKWON (knix008@naver.com)
