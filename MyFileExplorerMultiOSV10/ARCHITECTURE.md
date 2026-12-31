# Architecture

Rust does everything that touches files, windows or the system. The pages draw and ask. They
reach Rust only through the commands in `src-tauri/src/commands.rs`; the only Tauri
permission they have is listening to events.

| Where | What |
| --- | --- |
| `src-tauri/src/files/` | Listing, operations with undo, names, the search index. No Tauri types, so plain tests cover it. |
| `src-tauri/src/indexing.rs` | Runs the index for the program and answers searches. |
| `src-tauri/src/windows.rs` | Explorer windows, dialogs and the one shared menu window. |
| `src-tauri/src/settings.rs` | `settings.json` and `windows.json`. |
| `src-tauri/src/tray.rs`, `autostart.rs` | Tray icon; start with the system. |
| `src/explorer/` | The explorer page. `menu.html` and `popup.html` are the other two pages. |
| `src/core/`, `src/ui/` | Words, formats and themes; icons and the look. |
| `scripts/stage-web.js` | Copies `src` and the icon to `web-dist`, which the program embeds. |

## Search

**Index.** One index per fixed disk (`files/index.rs`). All names lie in one block of bytes, with
a small record each for the parent, flags and position: about 30 bytes per name altogether.
Full paths are put together only for hits.

**Finding.** `names.rs` picks the rarest piece of the query, and vector instructions (`memchr`)
run over the block for it. Only names that contain it are checked in full. Threads share the
block. The best 5,000 hits are kept; the first 100 are sent before sizes and dates of the rest
have been read.

**Staying current.** While the program runs, the system reports changes in folders and only those
are read again. After a start, the Windows change journal (`journal.rs`) names the folders
that changed since the index was saved. The journal has a fixed size, so after much activity it
no longer reaches back far enough; then, and on other systems, the folders' dates are compared
instead, which takes about as long as walking the folders. Searches work meanwhile.

**Without the index** (switched off, network drives, not read yet) `search.rs` walks the folders
with several threads and sends hits as they come.

Measured on 7.5 million names on two disks (24 threads or fewer, other programs running):

| | |
| --- | --- |
| First 100 hits | 6–66 ms; the most is for `a`, with 3.9 million matches |
| All listed hits, with sizes and dates | 57–198 ms |
| Ready after a restart, through the journal | 0.6 s |
| First reading of both disks | 265 s; searches cover what has been read so far |
| Saved index | 231 MB |

To measure again, by hand because it reads whole disks for minutes:

```sh
cd src-tauri
MFE_ROOTS='C:\;D:\' cargo test --release --lib whole_disk -- --ignored --nocapture
```

`MFE_ROOTS` takes folders, separated as in `PATH`. The index is written to a temporary folder.

## Where the program opens

`windows.json` holds each window's place, tabs and view, and `lastFolder`: the folder shown last
in any window. A new window opens there, and so does a stored window without tabs. If the folder
is gone, the page goes up to the nearest one that exists. If the whole disk is away, it says so
and keeps the place. The file is written 400 ms after the last change.

## Rules that are easy to break

- Building a window waits for the main thread, so commands that open one are `async`.
- The last window is hidden when closed, never destroyed; the program ends from the tray or menu.
- All windows must have the same WebView2 arguments, or the second one cannot be created.
- `MYFILEEXPLORER_CONFIG_DIR` gives a run its own settings, clipboard, index and web view data,
  and only then does `MYFILEEXPLORER_DEBUG_PORT` open a debugging port. Tests rely on both.
- The opposite of a file operation is one too (`files/undo.rs`), so undo and redo share `revert`.
- Deleting always goes through the trash or asks first; undo never overwrites.

## Tests

`npm test` runs three groups at once: `rust` (cargo), `pages` (words, icons, menus, source rules)
and `desktop` (the real program, driven through its web views on made-up files). The clipboard is
simulated there. A click on the real tray icon, and the built installer, have to be tried by hand.

## Installer

`src-tauri/windows/hooks.nsh` adds to Tauri's NSIS installer: the language question, removal of an
installed copy, the question about old settings (default: keep), and the shortcut checkboxes.
