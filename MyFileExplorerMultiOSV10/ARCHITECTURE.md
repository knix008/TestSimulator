# Architecture

One process, written in Rust. One thread owns every window; whatever may touch a disk runs on
another and answers with a closure that is run by the first (`App::work`).

| Where | What |
| --- | --- |
| `src/main.rs`, `app.rs` | Start; all windows, the clock, settings, and what is remembered. |
| `src/commands.rs` | What windows, menus and dialogs ask for, done. |
| `src/explorer/` | One explorer window: `view.rs` the files, `layout.rs` where each stands in every way of showing them, `bars.rs` everything around them, `search.rs` its search. |
| `src/dialogs.rs`, `menus.rs` | Dialogs and menus; each is a small window of its own. |
| `src/pane.rs`, `kit.rs`, `raster.rs`, `look.rs` | A window and its pixels; buttons, text and icons; the painter; colours and fonts. |
| `src/files/` | Listing, operations with undo, names, the search index. Knows nothing of windows. |
| `src/indexing.rs` | Runs the index for the program and answers searches. |
| `src/instance.rs`, `tray.rs`, `autostart.rs`, `system.rs` | One copy at a time; tray icon; start with the system; everything else the system does. |
| `src/remote.rs` | How tests drive the program. |
| `installer/windows.nsi` | The Windows installer. |
| `xtask/` | Tests, installers, pictures and the icon: `cargo xtask`. |

## Drawing, and why it is small

`egui` lays out each window and turns it into triangles; `raster.rs` paints those in software into
the window's own memory (`softbuffer`). There is no graphics device, no browser and no copy of the
fonts: the system's font files are mapped, not read. A window is drawn only when something in it
changed. Icons are small SVG texts, rendered once per size; large ones, and the images of pictures
beyond 16 MB, are kept only while they are in sight.

Memory on Windows, with 7.3 million indexed names. "Own" is what only this process uses (private
bytes); the rest is mapped files, which the system takes back whenever it needs room:

| Moment | Own | In use |
| --- | --- | --- |
| Started from the saved lists, one window | 12.5 MB | 31.5 MB |
| After searching all of them | 12.8 MB | 34.4 MB |
| With four windows | 20.1 MB | 40.9 MB |
| Just after every disk was read for the first time | 26.2 MB | 54.0 MB |

`cargo xtask memory` measures it again.

## Search

**Index.** One index per fixed disk (`files/index.rs`). All names lie in one block of bytes, with
a small record each for the parent, flags and position: about 30 bytes per name altogether. That
block is the saved file itself, mapped into memory; only what changed since it was written is
held besides. Full paths are put together only for hits.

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
MFE_ROOTS='C:\;D:\' cargo test --release whole_disk -- --ignored --nocapture
```

`MFE_ROOTS` takes folders, separated as in `PATH`. The index is written to a temporary folder.

## Where the program opens

`windows.json` holds each window's place, tabs and view, and `lastFolder`: the folder shown last
in any window. A new window opens there, and so does a stored window without tabs. If the folder
is gone, it goes up to the nearest one that exists. If the whole disk is away, it says so
and keeps the place. The file is written 400 ms after the last change.

## Rules that are easy to break

- Windows can only be made while the event loop is at hand, so they wait in `App::opening`.
- Never ask egui something inside one of its own closures (`data_mut`, `input`): it locks up.
- After changing what a window shows, mark it: `App::edit` gives the window and does so.
- The last window is hidden when closed, never destroyed; the program ends from the tray or menu.
- `MYFILEEXPLORER_CONFIG_DIR` gives a run its own settings, clipboard and index. Only then do
  `MYFILEEXPLORER_DEBUG_PORT` (tests drive it there) and `MYFILEEXPLORER_UNSEEN` (its windows
  never appear) mean anything.
- The opposite of a file operation is one too (`files/undo.rs`), so undo and redo share `revert`.
- Deleting always goes through the trash or asks first; undo never overwrites.

## Differences between systems

- macOS: windows are solid and square, because the drawing layer there cannot be transparent.
- Linux: files cannot be dragged out to other programs. Dropping them in works.
- macOS, Linux: files dropped from other programs go to the open folder, not to the one under the
  pointer, because the system does not say where that is.

## Tests

`cargo xtask test` runs all groups at once: `unit`, `project` (names, scripts and manuals agree)
and `desktop`, five copies of the real program driven on made-up files, unseen but for one. The
clipboard is simulated there. A click on the real tray icon, dragging to other programs, and the
built installer have to be tried by hand.

## Installer

`cargo xtask build win` compiles `installer/windows.nsi`. It asks for the language, removes an
installed copy first (earlier versions too), asks about old settings (default: keep), and offers
two shortcuts. It tells a running copy to end with `myfileexplorer.exe --quit`.
