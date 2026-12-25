# MySecurityChecker architecture

One engine, one page, three programs.

```
   src/ (JavaScript, the page) ── api(name, args) ──┐
        │ desktop: Tauri command                    │ browser: POST /api
        ▼                                           ▼
   src-tauri (desktop app)                 crates/secserver (web version)
        └──────────────┬────────────────────────────┘
                       ▼
              crates/seccore (the engine) ◀── crates/seccli (seccheck)
              scans · rules · standards · vulnerability data
              store (SQLite) · vault · reports · AI
```

The page asks for everything by name through one call. `crates/seccore/src/api.rs` answers, in the desktop app and behind the web server alike, so both behave the same.

## The engine (crates/seccore)

| Module | Role |
|---|---|
| `engine.rs` | The running engine: store, vault, news for the page, scans under way, the clock for automatic checks |
| `api.rs` | Every call of the page, by name |
| `project.rs` | Projects: new, open, save, earlier versions, going back; putting the open one aside during the tutorial and bringing it back, also after a sudden end; what may be read from a file made elsewhere |
| `scan/mod.rs` | One job per scan: progress, stopping, notes on what was not covered; checks a target before it is saved |
| `scan/host.rs`, `unix.rs`, `windows_more.rs`, `webserver.rs`, `dbconf.rs` | This computer (Windows, macOS, Linux), and the settings of its web servers and databases. Read only |
| `scan/network.rs`, `probes.rs`, `probes_more.rs`, `tls.rs` | Devices, open ports, what answers, and its encryption. No probe changes anything or guesses a password |
| `scan/watch.rs`, `rules/watch.txt` | Files compared with a remembered state (kept in `meta`, `files:<target>`) or a list of checksums, and with lists of known bad hashes and addresses |
| `scan/capture.rs` | Recorded traffic, `.pcap` and `.pcapng`: conversations put together from packets, then judged |
| `record.rs` | Records this computer's own traffic with the system's tool (pktmon, tcpdump). The program starts itself once more with administrator rights for the recording alone (`--record-traffic`, handled first in every `main`) and reads the file without them |
| `live.rs` | Folders watched all the time: the system says what moved, `scan/watch.rs` compares it with the known state |
| `relay.rs` | Browsing one permitted site through `check-<random>.localhost`: loopback only, answers only under that name, kept in memory; the sign-in goes to the vault, the pages to the target's `seeds` |
| `import.rs` | Findings from SARIF and CSV as a result of a target (`import.finding`) |
| `scan/usage.rs` | Whether the code loads a vulnerable library, and where |
| `scan/policy.rs` | Licences and libraries the project does not accept |
| `scan/apidoc.rs` | OpenAPI and Swagger descriptions: addresses for `web.rs` to read |
| `scan/web.rs`, `web_more.rs` | Pages, headers, cookies, exposed files; active tests with the owner's permission |
| `scan/netconf.rs`, `rules/device.txt` | Exported settings of routers, switches, firewalls and virtualization hosts found in a source folder |
| `scan/source.rs`, `ecosystems.rs`, `privacy.rs` | Libraries from lock files, secrets (also in the Git history), risky code and settings, personal data |
| `scan/database.rs`, `rules/db-questions.txt` | Inside a database, over an encrypted connection and read-only; what is asked is in the table |
| `scan/cloud.rs` | An AWS, Azure or Google Cloud account through its own command-line tool |
| `scan/image.rs` | The layers of a container image: packages, libraries, secrets, settings |
| `practice.rs` | The shop to practise a web check on: answers this computer only, and shows its weaknesses to the checker only |
| `catalog.rs`, `rules/*.toml`, `rules/*.txt` | The words, severity and patterns of every rule |
| `standards.rs`, `rules/standards/*.txt` | Every requirement and the rules that say something about it |
| `vulndb.rs`, `version.rs`, `cvss.rs` | Known vulnerabilities, comparing versions, scores |
| `update.rs` | Security updates: refreshes the downloaded data, finds what became known since the last check of each target, tells it once and checks again if the settings say so. Kept in the setting `updates` |
| `resultdb/` | The results database: `link.rs` speaks to SQLite, MySQL, MariaDB, PostgreSQL and SQL Server, `mod.rs` keeps the tables (`msc_*`), `trend.rs` works out what is new, solved or back, without a database or a clock |
| `store.rs`, `secrets.rs` | The database; keys encrypted with a key in the system's own store |
| `report.rs`, `sbom.rs` | HTML, Markdown, CSV, JSON, SARIF; the list of parts (CycloneDX) |
| `intel.rs` | What public services know about one hash, name or address; only on request, never about private addresses |
| `samples.rs`, `build.rs` | The examples of `samples/`, packed into the program and written to its data folder when opened |
| `ai.rs` | The optional AI connection |

### Projects

- What is open lives in the working file `work.db` in the program's data folder, and every change is written there at once. Nothing is lost when the program ends without saving.
- Saving writes a clean copy to the `.msec` file, a SQLite database with a mark of its own in the head. The file that was there before goes to the `backups` folder; the latest 20 of each project are kept.
- Keys in the `meta` table that begin with `~` (the path, unsaved, made elsewhere) belong to this computer and are not written to the file.
- Passwords and headers stay in the vault, tied to the project and to the address they are meant for. A file that names another address does not get them.
- A file saved on another computer is marked as foreign: its scheduled checks wait until the user allows them.
- The rules a project leaves out (`rulesOff`) are not reported, and count as "not checked" in the standards. Its `standards` limit what is judged; none means all.
- Scan numbers begin again in each project, so the page rebuilds its screens when another one is opened.

### Looking up vulnerabilities

- **Libraries** go to OSV by ecosystem, name and version, or are compared with a downloaded set.
- **Programs and services** go to NVD by their exact CPE name, or are compared with the downloaded NVD set. The engine then reads the "affected" part of each record itself: the version range, the edition and the system must fit. Records that mean "every version there ever was" are kept only when they are at most two years old, and count as merely possible. Answers are kept for three days.
- The exploitation list and EPSS are added at the end. Something that is being exploited is at least high.

### Adding an example

Put its files in `samples/<id>/` and describe it in `samples/samples.toml`: names in both languages, options, and the rules it must (`expect`) and must not (`absent`) find. `cargo test -p seccore --test scans example` checks that it does. Nothing in it may be real: use reserved names and addresses (`.example`, `192.0.2.0/24`). The files are kept byte for byte (`samples/.gitattributes`), because one example compares checksums.

### Adding a rule

1. Add it to `rules/catalog.toml` or to one of the plain tables `rules/*.txt` (one rule a line: words in both languages, severity, CWE), or to `code.toml`, `config.toml` or `secrets.toml` when a pattern is enough.
2. Link it to requirements in `rules/standards/*.txt`. Each line is `code|Korean|English|rules`; a rule name may end in `*`. A requirement with no rule is listed for people. A line beginning with `#` is a heading of the original, and the last field may give its importance.
3. The tests check that every rule speaks both languages and that every link leads to a rule.

## The page (src)

Plain ES modules, loaded as they are.

| File | Role |
|---|---|
| `app.js` | State, commands, menus, toolbar, the seven screens |
| `context.js` | What the screens share: the engine's state, the open scan, settings |
| `sec/` | The screens: overview, findings, standards, lists (assets, rules, data), details, targets, the trend and its charts (`trend.js`, `charts.js`), news of the updates (`updates.js`) |
| `dialogs/`, `dialogwindow.js` | Dialogs: inside the page in a browser, windows of their own on the desktop |
| `print.js`, `printpage.js`, `ui/printwindow.js` | Print jobs and the print window |
| `codewindow.js`, `ui/codeeditor.js`, `ui/highlight.js` | The code of a finding in a window of its own, one for each file: a text field over coloured lines. The engine (`code.rs`) reads and writes the file, inside the checked folder only |
| `ui/columns.js` | The heads of every list: sorting, widths, fitting, their menu. Kept in the settings under `lists` |
| `ui/tutorial.js` | The tutorial inside the program: its steps, the card and the frame. It works on an example while the open project is put aside; dialogs open in the page meanwhile (`inPage` in `ui/winbridge.js`) |
| `ui/textfind.js`, `ui/textmenu.js`, `contextmenus.js` | Finding words in a panel, the menu of text fields, and the menu of every other place |
| `ui/` | Dialogs, menus, start page, movements, themes |
| `platform/` | Files and windows: Tauri or the browser |

Text in two languages is written where it is used, as `L('한국어', 'English')`, or in `i18n/` when it is shared. The engine words the findings itself, so they are fetched again when the language changes.

## Security of the program itself

- What is scanned is untrusted. It is shown as text, never as markup, and the page's content policy allows only its own scripts.
- Text sent to an AI has recognized secrets masked, and its answer is only shown, never run.
- A target on the internet cannot be saved without the confirmation that it may be tested; active tests need it as well. The engine checks this, not only the page.
- The web version is for one person. It listens on `127.0.0.1` unless told otherwise, keeps the password as an Argon2 hash, slows down wrong attempts, and accepts calls only with its session cookie and its own header.

## The project tool (xtask)

A workspace of its own, so that building it does not touch the programs. `tauri.conf.json` names the folder in which `cargo xtask web` runs: without it the Tauri CLI takes `test/sample-app`, which has a `package.json`, for the page's folder.
