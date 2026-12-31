//! Installers, each made on its own system, and exactly one of a kind left in the project
//! folder.

use crate::{program, root, target, text_of, version, Done};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Whether a file in the project folder is an installer made here.
pub fn is_installer(name: &str) -> bool {
  name.starts_with("MyFileExplorer_") && [".exe", ".dmg", ".deb", ".tar.gz"].iter().any(|end| name.ends_with(end))
}

fn call(command: &mut Command) -> Done {
  let status = command.status().map_err(|e| format!("{}: {e}", command.get_program().to_string_lossy()))?;
  if status.success() { Ok(()) } else { Err(format!("{} failed", command.get_program().to_string_lossy())) }
}

pub fn run(args: &[&str]) -> Done {
  let here = match std::env::consts::OS {
    "windows" => "win",
    "macos" => "mac",
    _ => "linux",
  };
  if !args.is_empty() && args != [here] {
    return Err(format!("On this system: cargo xtask build {here}"));
  }
  let exe = program(true)?;
  let stage = target().join("installer");
  if stage.exists() {
    fs::remove_dir_all(&stage).map_err(text_of)?;
  }
  fs::create_dir_all(&stage).map_err(text_of)?;
  let made = match here {
    "win" => vec![windows(&exe, &stage)?],
    "mac" => vec![mac(&exe, &stage)?],
    _ => linux(&exe, &stage)?,
  };
  for item in fs::read_dir(root()).map_err(text_of)?.flatten().filter(|item| is_installer(&item.file_name().to_string_lossy())) {
    fs::remove_file(item.path()).map_err(text_of)?;
  }
  for file in made {
    let place = root().join(file.file_name().expect("a file"));
    fs::copy(&file, &place).map_err(text_of)?;
    println!("{}  {:.1} MB", place.display(), fs::metadata(&place).map_err(text_of)?.len() as f64 / 1048576.0);
  }
  Ok(())
}

/// The installer compiler: on the path, where it is usually installed, or where other build
/// tools keep a copy.
fn makensis() -> Done<PathBuf> {
  let from = |name: &str, rest: &str| std::env::var_os(name).map(|dir| PathBuf::from(dir).join(rest));
  let places = [from("MAKENSIS", ""), from("ProgramFiles(x86)", "NSIS/makensis.exe"), from("ProgramFiles", "NSIS/makensis.exe"), from("LOCALAPPDATA", "tauri/NSIS/makensis.exe")];
  if Command::new("makensis").arg("/VERSION").output().is_ok() {
    return Ok("makensis".into());
  }
  places.into_iter().flatten().find(|path| path.is_file()).ok_or_else(|| "makensis (NSIS 3) is needed; name it in MAKENSIS or put it on the path".into())
}

fn windows(exe: &Path, stage: &Path) -> Done<PathBuf> {
  let version = version()?;
  let out = stage.join(format!("MyFileExplorer_{version}_x64-setup.exe"));
  let define = |name: &str, value: &str| format!("/D{name}={value}");
  // Warnings end the build, so that none goes unseen.
  call(Command::new(makensis()?).args(["/V2", "/WX"]).args([define("VERSION", &version), define("PROGRAM", &exe.to_string_lossy()), define("ICON", &root().join("assets/icon.ico").to_string_lossy()), define("OUTPUT", &out.to_string_lossy())]).arg(root().join("installer/windows.nsi")))?;
  Ok(out)
}

/// A .deb is an `ar` file of two packed folders; `dpkg-deb` is on every system that installs one.
fn linux(exe: &Path, stage: &Path) -> Done<Vec<PathBuf>> {
  let version = version()?;
  let name = format!("MyFileExplorer_{version}_amd64");
  let whole = stage.join(&name);
  let write = |place: &str, bytes: &[u8]| {
    let path = whole.join(place);
    fs::create_dir_all(path.parent().expect("inside")).and_then(|()| fs::write(path, bytes)).map_err(text_of)
  };
  write("usr/bin/myfileexplorer", &fs::read(exe).map_err(text_of)?)?;
  write("usr/share/icons/hicolor/512x512/apps/myfileexplorer.png", &fs::read(root().join("assets/icon.png")).map_err(text_of)?)?;
  write("usr/share/applications/myfileexplorer.desktop", b"[Desktop Entry]\nType=Application\nName=MyFileExplorer\nComment=A file explorer that lives on the desktop as a widget.\nExec=myfileexplorer %f\nIcon=myfileexplorer\nCategories=Utility;FileManager;\nMimeType=inode/directory;\nTerminal=false\n")?;
  call(Command::new("chmod").arg("755").arg(whole.join("usr/bin/myfileexplorer")))?;
  let packed = stage.join(format!("{name}.tar.gz"));
  call(Command::new("tar").arg("-czf").arg(&packed).arg("-C").arg(&whole).arg("usr"))?;
  let control = format!("Package: myfileexplorer\nVersion: {version}\nArchitecture: amd64\nMaintainer: SHKWON\nSection: utils\nPriority: optional\nDepends: libc6, libx11-6, libx11-xcb1, libxcb1, libxcursor1, libxi6, libxkbcommon0, libxkbcommon-x11-0\nDescription: A file explorer that lives on the desktop as a widget.\n");
  write("DEBIAN/control", control.as_bytes())?;
  let deb = stage.join(format!("{name}.deb"));
  call(Command::new("dpkg-deb").args(["--root-owner-group", "--build"]).arg(&whole).arg(&deb))?;
  Ok(vec![deb, packed])
}

fn mac(exe: &Path, stage: &Path) -> Done<PathBuf> {
  let version = version()?;
  let folder = stage.join("disk");
  let inside = folder.join("MyFileExplorer.app/Contents");
  for dir in ["MacOS", "Resources"] {
    fs::create_dir_all(inside.join(dir)).map_err(text_of)?;
  }
  fs::copy(exe, inside.join("MacOS/myfileexplorer")).map_err(text_of)?;
  fs::copy(root().join("assets/icon.icns"), inside.join("Resources/icon.icns")).map_err(text_of)?;
  let entries = [("CFBundleName", "MyFileExplorer"), ("CFBundleIdentifier", "com.shkwon.myfileexplorer"), ("CFBundleExecutable", "myfileexplorer"), ("CFBundleIconFile", "icon"), ("CFBundlePackageType", "APPL"), ("CFBundleShortVersionString", &version), ("CFBundleVersion", &version)];
  let list: String = entries.iter().map(|(key, value)| format!("<key>{key}</key><string>{value}</string>\n")).collect();
  let text = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>\n{list}<key>LSUIElement</key><true/>\n<key>NSHighResolutionCapable</key><true/>\n</dict></plist>\n");
  fs::write(inside.join("Info.plist"), text).map_err(text_of)?;
  call(Command::new("codesign").args(["--force", "--sign", "-"]).arg(folder.join("MyFileExplorer.app")))?;
  call(Command::new("ln").args(["-s", "/Applications"]).arg(folder.join("Applications")))?;
  let out = stage.join(format!("MyFileExplorer_{version}_{}.dmg", std::env::consts::ARCH));
  call(Command::new("hdiutil").args(["create", "-volname", "MyFileExplorer", "-format", "UDZO", "-srcfolder"]).arg(&folder).arg(&out))?;
  Ok(out)
}
