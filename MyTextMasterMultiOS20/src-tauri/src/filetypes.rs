//! The file types of the program in Windows, each with an icon of its own (icons/filetypes/*.ico next
//! to the program; the table icons/filetypes.json is made from src/domain/filetypes.js). Per user, in
//! HKCU\Software, so no administrator rights are needed:
//!   Classes\MyTextMaster.<type>                 name, icon and command of a type
//!   Classes\.<ext>\OpenWithProgids              offers the program under "Open with" for every extension
//!   Classes\.<ext>  (default)                   opens the extension with the program: see Claim
//!   MyTextMaster\Capabilities                   the list for Windows Settings › Default apps
//! The installer runs the program with --register-files <ko|en> and --unregister-files; Settings ›
//! General › File icons takes over the text types (and gives them back). What a user chose in Windows
//! itself (UserChoice) always goes first, and is never touched.
use serde::{Deserialize, Serialize};

/// When Windows opens an extension with this program (see filetypes.js).
#[derive(Debug, Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Claim {
    Always,
    Switch,
    Free,
    Never,
}

#[derive(Debug, Deserialize)]
pub struct FileType {
    pub id: String,
    pub ko: String,
    pub en: String,
    pub ext: Vec<(String, Claim)>,
}

#[derive(Debug, Serialize, PartialEq, Default)]
pub struct Status {
    pub available: bool,
    /// Every text type is opened by this program, as far as the program can decide it.
    pub enabled: bool,
    /// Extensions the user gave to another program in Windows.
    pub blocked: Vec<String>,
}

pub fn types() -> Vec<FileType> {
    serde_json::from_str(include_str!("../icons/filetypes.json")).expect("icons/filetypes.json")
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::io;
    use std::path::Path;
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER};
    use winreg::RegKey;

    const APP: &str = "MyTextMaster";
    const BACKUP: &str = "MyTextMaster_backup";

    fn progid(id: &str) -> String {
        format!("{APP}.{id}")
    }
    fn ours(progid: &str) -> bool {
        progid.to_ascii_lowercase().starts_with("mytextmaster.")
    }

    /// The registry below one key (HKCU\Software; a scratch key in the tests).
    pub struct Registry {
        pub root: RegKey,
        /// Whether another program opens an extension.
        pub taken: fn(&str) -> bool,
    }

    impl Registry {
        pub fn user() -> io::Result<Registry> {
            fn taken(ext: &str) -> bool {
                RegKey::predef(HKEY_CLASSES_ROOT).open_subkey(format!(".{ext}")).and_then(|k| k.get_value::<String, _>("")).is_ok_and(|v| !v.is_empty() && !ours(&v))
            }
            Ok(Registry { root: RegKey::predef(HKEY_CURRENT_USER).create_subkey("Software")?.0, taken })
        }

        fn key(&self, path: &str) -> io::Result<RegKey> {
            Ok(self.root.create_subkey(path)?.0)
        }

        fn owner(&self, ext: &str) -> String {
            self.root.open_subkey(format!("Classes\\.{ext}")).and_then(|k| k.get_value("")).unwrap_or_default()
        }

        fn claim(&self, ext: &str, id: &str) -> io::Result<()> {
            let owner = self.owner(ext);
            let key = self.key(&format!("Classes\\.{ext}"))?;
            if !owner.is_empty() && !ours(&owner) {
                key.set_value(BACKUP, &owner)?;
            }
            key.set_value("", &progid(id))
        }

        fn release(&self, ext: &str) -> io::Result<()> {
            if !ours(&self.owner(ext)) {
                return Ok(());
            }
            let key = self.key(&format!("Classes\\.{ext}"))?;
            // (The installer up to 1.0.2 kept what was there under another name.)
            let old: Option<String> = [BACKUP, "MyTextMaster.Markdown_backup"].iter().filter_map(|name| key.get_value::<String, _>(name).ok()).find(|v| !v.is_empty() && !ours(v));
            match old {
                Some(old) => key.set_value("", &old)?,
                None => key.delete_value("")?,
            }
            for name in [BACKUP, "MyTextMaster.Markdown_backup"] {
                let _ = key.delete_value(name);
            }
            Ok(())
        }

        pub fn register(&self, exe: &Path, korean: bool) -> io::Result<()> {
            let icons = exe.with_file_name("filetypes");
            let exe = exe.display();
            let capabilities = self.key(&format!("{APP}\\Capabilities"))?;
            capabilities.set_value("ApplicationName", &APP)?;
            capabilities.set_value("ApplicationDescription", &if korean { "Markdown, HTML, 텍스트 편집기" } else { "Markdown, HTML and text editor" })?;
            let listed = self.key(&format!("{APP}\\Capabilities\\FileAssociations"))?;
            self.key("RegisteredApplications")?.set_value(APP, &format!("Software\\{APP}\\Capabilities"))?;
            for kind in types() {
                let id = progid(&kind.id);
                let key = self.key(&format!("Classes\\{id}"))?;
                key.set_value("", if korean { &kind.ko } else { &kind.en })?;
                key.create_subkey("DefaultIcon")?.0.set_value("", &icons.join(format!("{}.ico", kind.id)).display().to_string())?;
                key.create_subkey("shell\\open\\command")?.0.set_value("", &format!("\"{exe}\" \"%1\""))?;
                for (ext, claim) in &kind.ext {
                    self.key(&format!("Classes\\.{ext}\\OpenWithProgids"))?.set_value(&id, &"")?;
                    listed.set_value(format!(".{ext}"), &id)?;
                    let free = matches!(claim, Claim::Switch | Claim::Free) && !(self.taken)(ext);
                    if *claim == Claim::Always || free {
                        self.claim(ext, &kind.id)?;
                    }
                }
            }
            Ok(())
        }

        pub fn unregister(&self) -> io::Result<()> {
            for kind in types() {
                let id = progid(&kind.id);
                for (ext, _) in &kind.ext {
                    self.release(ext)?;
                    if let Ok(key) = self.root.open_subkey_with_flags(format!("Classes\\.{ext}\\OpenWithProgids"), winreg::enums::KEY_ALL_ACCESS) {
                        let _ = key.delete_value(&id);
                    }
                }
                let _ = self.root.delete_subkey_all(format!("Classes\\{id}"));
            }
            let _ = self.key("RegisteredApplications")?.delete_value(APP);
            let _ = self.root.delete_subkey_all(format!("{APP}\\Capabilities"));
            let _ = self.root.delete_subkey(APP); // (only when nothing else is in it)
            Ok(())
        }

        /// The switch of the settings: the text types of other programs too, or only what nobody else opens.
        pub fn set(&self, exe: &Path, korean: bool, on: bool) -> io::Result<()> {
            for kind in types() {
                for (ext, claim) in &kind.ext {
                    match (claim, on) {
                        (Claim::Switch, true) => self.claim(ext, &kind.id)?,
                        (Claim::Switch, false) => self.release(ext)?,
                        _ => {}
                    }
                }
            }
            self.register(exe, korean)
        }

        pub fn status(&self) -> Status {
            let kinds = types();
            let mut text = kinds.iter().flat_map(|k| &k.ext).filter(|(_, claim)| *claim == Claim::Switch).map(|(ext, _)| ext);
            let choice = |ext: &str| -> Option<String> {
                self.root.open_subkey(format!("Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.{ext}\\UserChoice")).and_then(|k| k.get_value("ProgId")).ok()
            };
            let blocked = text.clone().filter(|ext| choice(ext).is_some_and(|id| !ours(&id))).cloned().collect();
            Status { available: true, enabled: text.all(|ext| ours(&self.owner(ext))), blocked }
        }
    }

    /// Explorer reads the icons of the types again.
    pub fn announce() {
        use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
    }
}

pub fn status() -> Status {
    #[cfg(windows)]
    return imp::Registry::user().map(|r| r.status()).unwrap_or_default();
    #[cfg(not(windows))]
    Status::default()
}

pub fn set(on: bool, korean: bool) -> Result<Status, String> {
    #[cfg(windows)]
    {
        let registry = imp::Registry::user().map_err(|e| e.to_string())?;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        registry.set(&exe, korean, on).map_err(|e| e.to_string())?;
        imp::announce();
        Ok(registry.status())
    }
    #[cfg(not(windows))]
    {
        let _ = (on, korean);
        Err("File icons are set up on Windows".into())
    }
}

/// --register-files <ko|en> / --unregister-files (the installer): true when it was one of them.
pub fn run_option(args: &[String]) -> bool {
    let Some(option) = args.first().filter(|a| *a == "--register-files" || *a == "--unregister-files") else { return false };
    #[cfg(windows)]
    {
        let done = imp::Registry::user().and_then(|registry| {
            if option == "--register-files" { registry.register(&std::env::current_exe()?, args.get(1).is_some_and(|l| l == "ko")) } else { registry.unregister() }
        });
        imp::announce();
        if done.is_err() {
            std::process::exit(1);
        }
    }
    let _ = option;
    true
}

#[cfg(all(test, windows))]
mod tests {
    use super::imp::Registry;
    use super::*;
    use std::path::Path;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    // A scratch key, not the real HKCU\Software: no file of the user opens differently after the test.
    const ROOT: &str = "Software\\MyTextMasterFileTypesTest";

    #[test]
    fn types_are_registered_taken_over_and_given_back() {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let _ = hkcu.delete_subkey_all(ROOT);
        let root = hkcu.create_subkey(ROOT).unwrap().0;
        let value = |path: &str, name: &str| root.open_subkey(path).and_then(|k| k.get_value::<String, _>(name)).unwrap_or_default();
        for (ext, owner) in [("txt", "Other.Text"), ("csv", "Other.Sheet"), ("md", "Other.Md")] {
            root.create_subkey(format!("Classes\\.{ext}")).unwrap().0.set_value("", &owner).unwrap();
        }
        root.create_subkey("Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.json\\UserChoice").unwrap().0.set_value("ProgId", &"Other.Json").unwrap();
        let registry = Registry { root: hkcu.create_subkey(ROOT).unwrap().0, taken: |ext| ["txt", "csv", "json", "png", "bat"].contains(&ext) };
        let exe = Path::new(r"C:\Apps\MyTextMaster\MyTextMaster.exe");

        registry.register(exe, true).unwrap();
        assert_eq!(value("Classes\\MyTextMaster.python", ""), "Python 코드");
        assert_eq!(value("Classes\\MyTextMaster.python\\DefaultIcon", ""), r"C:\Apps\MyTextMaster\filetypes\python.ico");
        assert_eq!(value("Classes\\MyTextMaster.python\\shell\\open\\command", ""), r#""C:\Apps\MyTextMaster\MyTextMaster.exe" "%1""#);
        // Free ones and the program's own; not those of others.
        for (ext, owner) in [("py", "MyTextMaster.python"), ("md", "MyTextMaster.markdown"), ("mtsession", "MyTextMaster.session"), ("txt", "Other.Text"), ("csv", "Other.Sheet"), ("json", ""), ("png", ""), ("bat", "")] {
            assert_eq!(value(&format!("Classes\\.{ext}"), ""), owner, "{ext}");
        }
        assert!(root.open_subkey("Classes\\.png\\OpenWithProgids").unwrap().get_raw_value("MyTextMaster.image").is_ok());
        assert_eq!(value("MyTextMaster\\Capabilities\\FileAssociations", ".txt"), "MyTextMaster.text");
        assert_eq!(registry.status(), Status { available: true, enabled: false, blocked: vec!["json".into()] });

        registry.set(exe, false, true).unwrap();
        assert!(registry.status().enabled);
        assert_eq!(value("Classes\\MyTextMaster.python", ""), "Python source");
        for (ext, owner) in [("txt", "MyTextMaster.text"), ("json", "MyTextMaster.json"), ("csv", "Other.Sheet"), ("bat", "")] {
            assert_eq!(value(&format!("Classes\\.{ext}"), ""), owner, "{ext}");
        }
        // Twice: what was there first is still known.
        registry.set(exe, false, true).unwrap();
        registry.set(exe, false, false).unwrap();
        assert!(!registry.status().enabled);
        assert_eq!((value("Classes\\.txt", ""), value("Classes\\.py", "")), ("Other.Text".into(), "MyTextMaster.python".into()));

        registry.unregister().unwrap();
        for (ext, owner) in [("txt", "Other.Text"), ("md", "Other.Md"), ("csv", "Other.Sheet"), ("py", ""), ("mtsession", "")] {
            assert_eq!(value(&format!("Classes\\.{ext}"), ""), owner, "{ext}");
        }
        assert!(root.open_subkey("Classes\\MyTextMaster.python").is_err() && root.open_subkey("MyTextMaster").is_err());
        assert!(root.open_subkey("Classes\\.png\\OpenWithProgids").unwrap().get_raw_value("MyTextMaster.image").is_err());
        hkcu.delete_subkey_all(ROOT).unwrap();
    }

    #[test]
    fn every_type_has_its_icon() {
        for kind in types() {
            let path = format!("{}/icons/filetypes/{}.ico", env!("CARGO_MANIFEST_DIR"), kind.id);
            let bytes = std::fs::read(&path).unwrap_or_else(|_| panic!("{path} (npm run build:icons)"));
            assert_eq!((&bytes[..4], bytes[4]), (&[0u8, 0, 1, 0][..], 9), "{path}");
        }
    }

    #[test]
    fn only_the_two_options_end_the_program() {
        assert!(!run_option(&[]) && !run_option(&["C:\\a.txt".into()]));
    }
}
