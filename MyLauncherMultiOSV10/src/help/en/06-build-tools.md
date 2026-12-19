# Build tools

Building needs tools. MyLauncher **downloads and installs the missing ones itself**, and you manage them in **Settings › Build tools**.

![Build tools](images/settings-tools.png)
*Figure: Settings › Build tools*

## The tools

| Tool | For | Installed by |
|---|---|---|
| Git | Fetching sources (a tarball without it) | Windows: MinGit download · Linux: package manager · macOS: Command Line Tools |
| Node.js | Tauri · Electron · npm | Latest LTS download |
| Rust (rustup) | Tauri · Rust | rustup, stable toolchain |
| Visual C++ Build Tools | Rust · CMake on Windows | Microsoft's installer (administrator) |
| WebView2 Runtime | Tauri on Windows | Microsoft's installer |
| .NET SDK | .NET | dotnet-install (the project's .NET version) |
| Go · CMake | Go · CMake | Latest stable download |
| Python | Python | Windows: download · others: package manager |
| WebKitGTK and friends | Tauri on Linux | apt · dnf · pacman · zypper (password) |
| Xcode Command Line Tools | macOS | Its installer window |

## States

| State | Means |
|---|---|
| MyLauncher | Downloaded into MyLauncher's tools folder |
| System | Already installed on this computer |
| Missing | Not found — installed at the next build, or press **Install** |
| Too old | Older than the project needs (e.g. a .NET 8 SDK for a net10.0 project) |

## Managing

- **Install**: installs a missing tool; the download shows its size and percentage in the progress window. **Install missing** installs every one that is missing.
- **Reinstall**: for a tool that does not work.
  - A *MyLauncher* tool is downloaded again and replaced. When that fails or is cancelled, the previous one comes back.
  - A *System* tool MyLauncher can download itself (Node.js · Rust · Go …) stays as it is; a copy goes into the tools folder.
  - The others (Visual C++ Build Tools · WebView2 · Linux packages · macOS Command Line Tools) are reinstalled (repaired) by their installer or the package manager.
- **Reinstall all**: after one question, one after another. System tools you installed yourself (Node.js, Go …) are left out.
- **Delete**: removes only what MyLauncher downloaded; system tools are left alone.
- **Check again**: after installing a tool elsewhere. On Windows the PATH an installer changed is read again too.
- **Download and install missing build tools automatically**: on, the first step of a build installs what is missing; off, the build stops and names them.
- **Use the tools MyLauncher downloaded before the system ones**: which one to use when both exist.

Tools marked **Admin** show the administrator prompt while installing; allow it to go on.

The tools folder is `tools/` in the settings folder; the folder button opens it.
