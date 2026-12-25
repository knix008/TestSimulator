# MySecurityChecker

MySecurityChecker finds security problems in a computer, a network, a web site, source code, a database, a cloud account or a container image, explains how to fix them, and reads the result against 32 regulations and standards. Targets, results and the rules to use are kept together in project files (`.msec`). It runs on Windows, macOS and Linux as a desktop app, in a browser as a small web server, and on the command line. The checking engine is written in Rust; there is no Node.js anywhere.

> Check only what is yours or what you have permission to test. An ordinary check only reads; active tests run only when they are turned on for a target.

## What it does

- **Projects:** one `.msec` file for the targets, their results, judgements, notes and the chosen rules and standards. Earlier versions are kept, and unsaved work survives a sudden end.
- **Seven kinds of target:** this computer, a network, a web site, a folder with source code and its libraries, a database, a cloud account, and a container image.
- **The code of a finding** opens in a window of its own at the right line, with an explanation, and can be repaired and saved there.
- **A tutorial inside the program** (F11) that checks the practice shop and points at each feature. A window offers it when the program starts; it can be switched off there and in the settings.
- **A practice shop** with weaknesses put in on purpose. It opens on this computer only, for learning how to check a web site.
- **618 rules**, each with an explanation, a remedy and the standards it touches, in Korean and English. Each project chooses which ones it uses; the settings say what new projects start with.
- **20 examples** on the start page (and in `samples/`), one click each: every one says what must be found, and the tests hold it to that.
- **Files and threats:** tells which files of a folder changed (remembered state or a list of checksums), compares files and recorded traffic (`.pcap`, `.pcapng`) with lists of malicious hashes and addresses, and finds clear-text passwords and old encryption in the recordings.
- **Watching files all the time:** a change in a watched folder is told within seconds while the program is open.
- **Recording this computer's own traffic** for a set time, with administrator rights the system asks for, and looking through it.
- **Browsing your own site through the program:** see, change and resend requests, and check the pages behind the sign-in. Only for targets marked as permitted, on this computer only.
- **Importing findings** of penetration tests and other tools (SARIF, CSV) next to its own.
- **Fewer false alarms:** injections are tried twice, a vulnerable library is weighed by whether the code loads it, and a service from a Linux distribution by the fact that its version alone says little.
- **Threat lookup** of one hash, domain or IP address with public services, only on request.
- **Parts and licences:** a list of parts (SBOM, CycloneDX) can be written and read, and unwanted licences and libraries are reported.
- **API descriptions** (OpenAPI, Swagger): their reading addresses are checked, and those that should need a sign-in but do not are reported.
- **Settings of network devices, firewalls and virtualization hosts**, read from their exported text in a source folder.
- **Known vulnerabilities** of libraries (OSV) and of programs and services (NVD), online or from downloaded data, with CVSS, EPSS and the list of what is being exploited.
- **32 standards:** Korean (ISMS-P, the 14 areas of the critical infrastructure checks, personal data, electronic finance, software weaknesses), web (OWASP, CWE Top 25) and international (ISO/IEC 27001, NIST, CIS, PCI DSS, SOC 2, HIPAA, GDPR, IEC 62443). What no program can judge is listed for people.
- **Follow-up:** status and notes that carry over to the next check, comparison of two checks, automatic checks at an interval of your own.
- **Security updates:** looks for new vulnerability data at a chosen interval, tells which targets are concerned by what became known since their last check, and checks them again, on request or by itself.
- **Trend:** results can be stored in a database (SQLite, MySQL, MariaDB, PostgreSQL, SQL Server). Charts of the defects over time, any two dates compared, a goal, and an owner and a due date for each defect.
- **Reports:** HTML, Markdown, CSV, JSON, SARIF and SBOM (CycloneDX), and printing from a print window.
- **AI is optional.** Every check works without it. With a connection, including one on your own computer, it explains findings, weighs false alarms, summarizes and reviews code.

The user's guide is [USERSGUIDE.md](USERSGUIDE.md). How the parts fit together is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Limits

- **No automatic check proves certification, compliance or conformity.** "Nothing found" means that nothing was seen where the program looks.
- **Only the Korean critical infrastructure items were compared with their original in full:** all 518 match the table of Notice 2025-62 in number, name and importance (`crates/seccore/tests/official-kr.txt`). Which rules judge an item is this project's own reading. Compare the other standards with their originals before you use a checklist for an audit.
- **It defends, it does not attack.** It has no exploits, takes no data out of a target, and does not intercept the traffic of others.
- **Recording with real administrator rights has not been tried.** The tests stand in for the system's tool, because nobody is there to answer its question.
- **Browsing a site through the program** does not pass on WebSockets, and a sign-in left to another site may not work.
- **Device settings were tried with made-up files only,** not with exports of real devices.
- **Cloud and Oracle checks were tried with simulated answers only.** There was no account or server to try them on.
- **Requirements about people, contracts, buildings and policies** cannot be judged by a program. They are only listed.
- **Updates bring vulnerability data, not rules.** New rules and standards come with a new version of the program.
- **Program vulnerabilities are judged by version.** A Linux distribution may have fixed a service without changing its version number.
- **Only a list of well-known programs is looked up in NVD** (`PRODUCTS` in `crates/seccore/src/vulndb.rs`).
- **macOS has not been tried, and Linux only in part.** The engine, the command line and the web version ran on Ubuntu; the desktop app has not been built there. For macOS the engine only passes a compile check. Installers have to be made on those systems.

## Requirements

- Rust (stable), from https://rustup.rs.
- The Tauri CLI for the desktop app, its tests and the installers: `cargo install tauri-cli`.
- The platform's WebView: WebView2 on Windows (part of Windows 11), WebKit on macOS, `libwebkit2gtk-4.1-dev` and the other Tauri prerequisites on Linux.
- Microsoft Edge or Google Chrome for the browser tests and the guide's pictures.

## Commands

Run every command from this folder. `cargo xtask` is the project's own tool, written in Rust in `xtask/`.

| Command | What it does |
|---|---|
| `cargo xtask start` | The desktop app, its page served from the sources (reload to see an edit) |
| `cargo xtask serve [server options]` | The web version, its page from the sources |
| `cargo xtask web` | The page of the desktop app → `dist/` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | Installers and the web program, in `release/` and copied to this folder |
| `cargo xtask icons` | `assets/icon.svg`, `assets/project.svg` → every icon and installer picture |
| `cargo xtask licenses` | The libraries and their licenses → `assets/licenses.json` |
| `cargo xtask shots [scene …]` | The pictures of the guides → `doc/images/` |
| `cargo xtask video [--lang ko\|en]` | The tutorial videos → `MySecurityChecker-Tutorial*.mp4` (needs ffmpeg) |
| `cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text] [--part 1/2]` | Every test, with a summary. `--part` takes a share of the browser checks, so that shares can run side by side |
| `cargo xtask clean [--all]` | Deletes what builds and tests leave behind |

The same jobs as scripts:

| Script | What it does |
|---|---|
| `run.cmd`, `run.sh` | The desktop app from the sources |
| `run-web.cmd`, `run-web.sh` | The web version from the sources |
| `test.cmd`, `test.sh` | Every test |
| `build-win.cmd` | `MySecurityChecker-Setup-<version>.exe` |
| `build-mac.sh` | `.dmg` (run on a Mac) |
| `build-linux.sh` | `.deb`, `.rpm` and `.AppImage` (run on Linux) |
| `build-web.cmd`, `build-web.sh` | `MySecurityChecker-Web-<version>-<os>`, one program with everything inside |
| `clean.cmd`, `clean.sh` | Back to the sources, without needing Rust |

The command line program is built with `cargo build --release -p seccli` (→ `target/release/seccheck`). `seccheck --help` lists its options.

## Tests

`cargo xtask test` runs three categories and writes `test-results/results.json` and `test-results/report.txt`.

- **rust**: unit tests and whole scans against things made for the purpose (a careless web site, open ports, a careless project), and a build without warnings.
- **gui**: the web version in a headless browser, driven by `test/checks.js`.
- **desktop** (Windows): the release app, with throw-away data, driven by the same checks; then its separate windows.

These tests ask nothing on the internet. One more test does, and is run by hand: `cargo test -p seccore --test scans -- --ignored`.

`test/sample-app` is a careless project on purpose. Its passwords and keys are made up.

## Layout

| Folder | Contents |
|---|---|
| `crates/seccore` | The engine: scans, rules, standards, vulnerability data, reports, AI, storage |
| `crates/seccli` | `seccheck`, the command line |
| `crates/secserver` | `mysecuritychecker-web`, the web version |
| `src-tauri` | The desktop app |
| `src` | The interface (plain JavaScript modules, no bundler) |
| `samples` | The 20 examples, built into the program (`samples.toml` says what each must show) |
| `doc` | The tutorial and the user's guide, in Korean and English |
| `test` | The interface checks, the scenes of the guides and the video, and the sample project |
| `xtask` | The project tool |
