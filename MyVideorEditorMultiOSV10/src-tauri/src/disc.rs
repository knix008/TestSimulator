//! Writing CDs, DVDs and Blu-ray discs, and making ISO images, with what the operating system has:
//!   Windows  IMAPI2 (PowerShell; every value travels in environment variables)
//!   macOS    hdiutil and drutil
//!   Linux    xorriso, or growisofs / wodim / genisoimage
use crate::ffmpeg::quiet;
use crate::tr;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Output;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    pub id: String,
    pub name: String,
    /// What is in it: "CD-R", "DVD+RW" … ("" = no writable disc)
    pub media: String,
    pub blank: bool,
    pub rewritable: bool,
    pub free: u64,
    pub total: u64,
    /// Sectors per second the disc can be written at.
    pub speeds: Vec<u32>,
}

#[cfg_attr(windows, allow(dead_code))]
fn run(program: &str, args: &[&std::ffi::OsStr]) -> Result<Output, String> {
    quiet(program).args(args).stdin(std::process::Stdio::null()).output().map_err(|_| tr!("{program} 프로그램이 필요합니다. 설치한 뒤 다시 하십시오.", "{program} is needed. Install it and try again."))
}

#[cfg_attr(windows, allow(dead_code))]
fn checked(output: Output) -> Result<String, String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let text = format!("{}\n{}", String::from_utf8_lossy(&output.stderr), String::from_utf8_lossy(&output.stdout));
    Err(text.lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n"))
}

/// A volume name every file system takes: letters, digits, spaces, _ and -, at most 16 characters (Joliet).
pub fn volume_name(label: &str) -> String {
    let name: String = label.chars().map(|c| if c.is_alphanumeric() || " _-".contains(c) { c } else { '_' }).take(16).collect();
    if name.trim().is_empty() {
        "DISC".into()
    } else {
        name.trim().into()
    }
}

// ───────────────────────── Windows

#[cfg(windows)]
mod system {
    use super::*;
    use std::ffi::OsStr;

    fn powershell(script: &str, envs: &[(&str, &OsStr)]) -> Result<String, String> {
        let full = format!("$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\ntry {{\n{script}\n}} catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}\n");
        let output = crate::speech::run_powershell(&full, envs).map_err(|e| e.to_string())?;
        if output.status.success() {
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
        }
    }

    /// Copies a COM stream into a file, and opens a file as a COM stream.
    const STREAMS: &str = r#"
Add-Type -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public static class DiscStream {
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateStreamOnFileEx(string file, uint mode, uint attributes, bool create, IStream template, out IStream stream);
  public static object Open(string file) { IStream s; SHCreateStreamOnFileEx(file, 0x20, 0x80, false, null, out s); return s; }
  public static void Save(object source, string file, long blocks, int size) {
    IStream s = (IStream)source; byte[] b = new byte[size * 64]; IntPtr n = Marshal.AllocHGlobal(8);
    try { using (FileStream f = File.Create(file)) { long left = blocks * size; while (left > 0) { int want = (int)Math.Min(b.Length, left); s.Read(b, want, n); int got = Marshal.ReadInt32(n); if (got == 0) break; f.Write(b, 0, got); left -= got; } } }
    finally { Marshal.FreeHGlobal(n); }
  }
}
'@
function New-Image($recorder) {
  $fs = New-Object -ComObject IMAPI2FS.MsftFileSystemImage
  if ($recorder) { $fs.ChooseImageDefaults($recorder) } else { $fs.FreeMediaBlocks = 0; $fs.FileSystemsToCreate = 7 }
  if ($env:MVE_VIDEO -eq '1') { $fs.FileSystemsToCreate = 5; $fs.UDFRevision = 0x102 }
  $fs.VolumeName = $env:MVE_LABEL
  foreach ($path in (Get-Content -LiteralPath $env:MVE_LIST -Encoding UTF8)) {
    if (-not $path) { continue }
    if (Test-Path -LiteralPath $path -PathType Container) { $fs.Root.AddTree($path, ($env:MVE_VIDEO -ne '1')) }
    else { $fs.Root.AddFile([IO.Path]::GetFileName($path), [DiscStream]::Open($path)) }
  }
  $fs.CreateResultImage()
}
function Get-Recorder {
  $r = New-Object -ComObject IMAPI2.MsftDiscRecorder2
  $r.InitializeDiscRecorder($env:MVE_DRIVE)
  $r
}
"#;

    pub fn drives() -> Result<Vec<Drive>, String> {
        let script = r#"
$names = @('', 'CD-ROM', 'CD-R', 'CD-RW', 'DVD-ROM', 'DVD-RAM', 'DVD+R', 'DVD+RW', 'DVD+R DL', 'DVD-R', 'DVD-RW', 'DVD-R DL', 'Disc', 'DVD+RW DL', 'HD DVD-ROM', 'HD DVD-R', 'HD DVD-RAM', 'BD-ROM', 'BD-R', 'BD-RE')
$master = New-Object -ComObject IMAPI2.MsftDiscMaster2
$list = @(foreach ($id in $master) {
  $r = New-Object -ComObject IMAPI2.MsftDiscRecorder2
  $r.InitializeDiscRecorder($id)
  $d = [ordered]@{ id = $id; name = "$(@($r.VolumePathNames) -join ' ') $($r.VendorId.Trim()) $($r.ProductId.Trim())".Trim(); media = ''; blank = $false; rewritable = $false; free = 0; total = 0; speeds = @() }
  try {
    $f = New-Object -ComObject IMAPI2.MsftDiscFormat2Data
    if ($f.IsCurrentMediaSupported($r)) {
      $f.Recorder = $r
      $type = [int]$f.CurrentPhysicalMediaType
      $d.media = $names[$type]; $d.blank = [bool]$f.MediaHeuristicallyBlank; $d.rewritable = (3, 5, 7, 10, 13, 16, 19) -contains $type
      $d.free = [int64]$f.FreeSectorsOnMedia * 2048; $d.total = [int64]$f.TotalSectorsOnMedia * 2048
      $d.speeds = @($f.SupportedWriteSpeeds | ForEach-Object { [int]$_ })
    }
  } catch { }
  [pscustomobject]$d
})
ConvertTo-Json -InputObject $list -Compress -Depth 4
"#;
        let text = powershell(script, &[])?;
        let list: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap_or_default();
        let s = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap_or("").to_string();
        Ok(list
            .iter()
            .map(|v| Drive {
                id: s(v, "id"),
                name: s(v, "name"),
                media: s(v, "media"),
                blank: v["blank"].as_bool().unwrap_or(false),
                rewritable: v["rewritable"].as_bool().unwrap_or(false),
                free: v["free"].as_u64().unwrap_or(0),
                total: v["total"].as_u64().unwrap_or(0),
                speeds: v["speeds"].as_array().map(|a| a.iter().filter_map(|n| n.as_u64()).map(|n| n as u32).collect()).unwrap_or_default(),
            })
            .filter(|d| !d.id.is_empty())
            .collect())
    }

    pub fn make_image(list: &Path, label: &str, video: bool, out: &Path) -> Result<(), String> {
        let script = format!("{STREAMS}\n$image = New-Image $null\n[DiscStream]::Save($image.ImageStream, $env:MVE_OUT, $image.TotalBlocks, $image.BlockSize)\n");
        powershell(&script, &[("MVE_LIST", list.as_os_str()), ("MVE_LABEL", label.as_ref()), ("MVE_VIDEO", flag(video)), ("MVE_OUT", out.as_os_str())]).map(|_| ())
    }

    const WRITER: &str = r#"
$r = Get-Recorder
$f = New-Object -ComObject IMAPI2.MsftDiscFormat2Data
$f.Recorder = $r
$f.ClientName = 'MyVideoEditor'
$f.ForceMediaToBeClosed = $true
$f.BurnVerificationLevel = if ($env:MVE_VERIFY -eq '1') { 2 } else { 0 }
if ($f.MediaHeuristicallyBlank -eq $false) { $f.ForceOverwrite = $true }
if ([int]$env:MVE_SPEED -gt 0) { $f.SetWriteSpeed([int]$env:MVE_SPEED, $false) }
"#;

    /// How a disc is written: the drive, sectors per second (0 = fastest), checked and ejected afterwards.
    fn burn(body: &str, drive: &str, list: &Path, label: &str, video: bool, how: super::How) -> Result<(), String> {
        let speed = how.speed.to_string();
        let script = format!("{STREAMS}{body}\nif ($env:MVE_EJECT -eq '1') {{ $r.EjectMedia() }}\n");
        powershell(&script, &[("MVE_DRIVE", drive.as_ref()), ("MVE_LIST", list.as_os_str()), ("MVE_LABEL", label.as_ref()), ("MVE_VIDEO", flag(video)), ("MVE_SPEED", speed.as_ref()), ("MVE_VERIFY", flag(how.verify)), ("MVE_EJECT", flag(how.eject))]).map(|_| ())
    }

    fn flag(on: bool) -> &'static OsStr {
        if on { "1" } else { "0" }.as_ref()
    }

    pub fn burn_files(drive: &str, list: &Path, label: &str, video: bool, how: super::How) -> Result<(), String> {
        burn(&format!("{WRITER}\n$image = New-Image $r\n$f.Write($image.ImageStream)"), drive, list, label, video, how)
    }

    pub fn burn_image(drive: &str, image: &Path, how: super::How) -> Result<(), String> {
        burn(&format!("{WRITER}\n$f.Write([DiscStream]::Open($env:MVE_LIST))"), drive, image, "", false, how)
    }

    /// `list` names raw 44.1 kHz 16-bit stereo files whose sizes are whole sectors (2352 bytes).
    pub fn burn_audio(drive: &str, list: &Path, how: super::How) -> Result<(), String> {
        let body = r#"
$r = Get-Recorder
$f = New-Object -ComObject IMAPI2.MsftDiscFormat2TrackAtOnce
$f.Recorder = $r
$f.ClientName = 'MyVideoEditor'
$f.PrepareMedia()
try { foreach ($path in (Get-Content -LiteralPath $env:MVE_LIST -Encoding UTF8)) { if ($path) { $f.AddAudioTrack([DiscStream]::Open($path)) } } } finally { $f.ReleaseMedia() }
"#;
        burn(body, drive, list, "", false, how)
    }

    pub fn erase(drive: &str, quick: bool) -> Result<(), String> {
        let script = format!("{STREAMS}\n$r = Get-Recorder\n$e = New-Object -ComObject IMAPI2.MsftDiscFormat2Erase\n$e.Recorder = $r\n$e.ClientName = 'MyVideoEditor'\n$e.FullErase = ($env:MVE_FULL -eq '1')\n$e.EraseMedia()\n");
        powershell(&script, &[("MVE_DRIVE", drive.as_ref()), ("MVE_FULL", flag(!quick))]).map(|_| ())
    }
}

// ───────────────────────── macOS

#[cfg(target_os = "macos")]
mod system {
    use super::*;
    use std::ffi::OsStr;

    pub fn drives() -> Result<Vec<Drive>, String> {
        let text = checked(run("drutil", &["status".as_ref()])?)?;
        Ok(super::parse_drutil(&text).into_iter().collect())
    }

    /// The listed files in one folder, as hdiutil takes a folder.
    fn staged(list: &Path) -> Result<PathBuf, String> {
        let dir = list.with_extension("staged");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        for path in std::fs::read_to_string(list).map_err(|e| e.to_string())?.lines().filter(|l| !l.is_empty()) {
            checked(run("cp", &["-R".as_ref(), path.as_ref(), dir.as_os_str()])?)?;
        }
        Ok(dir)
    }

    pub fn make_image(list: &Path, label: &str, video: bool, out: &Path) -> Result<(), String> {
        let dir = staged(list)?;
        let _ = std::fs::remove_file(out);
        let mut args: Vec<&OsStr> = ["makehybrid", "-iso", "-joliet", "-udf", "-default-volume-name"].into_iter().map(OsStr::new).collect();
        args.push(label.as_ref());
        if video {
            args.extend(["-udf-version", "1.0.2"].into_iter().map(OsStr::new));
        }
        args.extend([OsStr::new("-o"), out.as_os_str(), dir.as_os_str()]);
        let result = run("hdiutil", &args).and_then(checked);
        let _ = std::fs::remove_dir_all(&dir);
        result.map(|_| ())
    }

    pub fn burn_files(_drive: &str, list: &Path, label: &str, video: bool, how: super::How) -> Result<(), String> {
        let image = list.with_extension("iso");
        make_image(list, label, video, &image)?;
        let result = burn_image("", &image, how);
        let _ = std::fs::remove_file(&image);
        result
    }

    pub fn burn_image(_drive: &str, image: &Path, how: super::How) -> Result<(), String> {
        let args = [OsStr::new("burn"), OsStr::new(if how.verify { "-verifyburn" } else { "-noverifyburn" }), OsStr::new(if how.eject { "-eject" } else { "-noeject" }), image.as_os_str()];
        checked(run("hdiutil", &args)?).map(|_| ())
    }

    /// drutil takes sound files; the raw tracks get a WAV header first.
    pub fn burn_audio(_drive: &str, list: &Path, how: super::How) -> Result<(), String> {
        let dir = list.with_extension("audio");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        for (n, path) in std::fs::read_to_string(list).map_err(|e| e.to_string())?.lines().filter(|l| !l.is_empty()).enumerate() {
            let raw = std::fs::read(path).map_err(|e| e.to_string())?;
            let mut wav = super::wav_header(raw.len() as u32);
            wav.extend_from_slice(&raw);
            std::fs::write(dir.join(format!("{:02}.wav", n + 1)), wav).map_err(|e| e.to_string())?;
        }
        let result = run("drutil", &[OsStr::new("burn"), OsStr::new("-audio"), OsStr::new(if how.eject { "-eject" } else { "-mount" }), dir.as_os_str()]).and_then(checked);
        let _ = std::fs::remove_dir_all(&dir);
        result.map(|_| ())
    }

    pub fn erase(_drive: &str, quick: bool) -> Result<(), String> {
        checked(run("drutil", &[OsStr::new("erase"), OsStr::new(if quick { "quick" } else { "full" })])?).map(|_| ())
    }
}

// ───────────────────────── Linux

#[cfg(not(any(windows, target_os = "macos")))]
mod system {
    use super::*;
    use std::ffi::{OsStr, OsString};

    fn has(program: &str) -> bool {
        std::env::var_os("PATH").is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
    }

    fn call(program: &str, args: &[OsString]) -> Result<(), String> {
        let refs: Vec<&OsStr> = args.iter().map(OsString::as_os_str).collect();
        checked(run(program, &refs)?).map(|_| ())
    }

    fn words(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    pub fn drives() -> Result<Vec<Drive>, String> {
        let mut out = Vec::new();
        for n in 0..8 {
            let id = format!("/dev/sr{n}");
            if !Path::new(&id).exists() {
                continue;
            }
            let field = |name: &str| std::fs::read_to_string(format!("/sys/block/sr{n}/device/{name}")).unwrap_or_default().trim().to_string();
            let mut drive = Drive { name: format!("{id} {} {}", field("vendor"), field("model")).trim().into(), id: id.clone(), ..Default::default() };
            if has("xorriso") {
                let text = run("xorriso", &[OsStr::new("-outdev"), OsStr::new(&id), OsStr::new("-toc")]).map(|o| format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))).unwrap_or_default();
                super::parse_xorriso(&text, &mut drive);
            }
            out.push(drive);
        }
        Ok(out)
    }

    fn paths(list: &Path) -> Result<Vec<String>, String> {
        Ok(std::fs::read_to_string(list).map_err(|e| e.to_string())?.lines().filter(|l| !l.is_empty()).map(String::from).collect())
    }

    /// mkisofs-style arguments: files keep their names, folders go in as folders.
    fn tree(list: &Path, label: &str, video: bool) -> Result<Vec<OsString>, String> {
        let mut args = words(&["-r", "-J", "-joliet-long", "-V", label]);
        if video {
            args.push("-udf".into());
        }
        args.push("-graft-points".into());
        let escape = |s: &str| s.replace('\\', "\\\\").replace('=', "\\=");
        for path in paths(list)? {
            let name = Path::new(&path).file_name().map(|n| escape(&n.to_string_lossy())).unwrap_or_default();
            args.push(if video && Path::new(&path).is_dir() { escape(&path).into() } else { format!("/{name}={}", escape(&path)).into() });
        }
        Ok(args)
    }

    pub fn make_image(list: &Path, label: &str, video: bool, out: &Path) -> Result<(), String> {
        let (program, mut args) = if video && has("genisoimage") {
            ("genisoimage", Vec::new())
        } else if has("xorriso") {
            ("xorriso", words(&["-as", "mkisofs"]))
        } else if has("mkisofs") {
            ("mkisofs", Vec::new())
        } else {
            ("genisoimage", Vec::new())
        };
        args.extend(["-o".into(), out.into()]);
        args.extend(tree(list, label, video && program != "xorriso")?);
        call(program, &args)
    }

    pub fn burn_files(drive: &str, list: &Path, label: &str, video: bool, how: super::How) -> Result<(), String> {
        let image = list.with_extension("iso");
        make_image(list, label, video, &image)?;
        let result = burn_image(drive, &image, how);
        let _ = std::fs::remove_file(&image);
        result
    }

    pub fn burn_image(drive: &str, image: &Path, how: super::How) -> Result<(), String> {
        if !has("xorriso") {
            return call("growisofs", &words(&["-dvd-compat", "-Z", &format!("{drive}={}", image.display())]));
        }
        let mut args = words(&["-as", "cdrecord", "-v", &format!("dev={drive}"), "blank=as_needed", "-data"]);
        if how.eject {
            args.push("-eject".into());
        }
        args.push(image.into());
        call("xorriso", &args)
    }

    pub fn burn_audio(drive: &str, list: &Path, how: super::How) -> Result<(), String> {
        let mut args = words(&["-v", &format!("dev={drive}"), "-audio", "-pad", "-swab"]);
        if how.eject {
            args.push("-eject".into());
        }
        args.extend(paths(list)?.into_iter().map(OsString::from));
        call(if has("wodim") { "wodim" } else { "cdrecord" }, &args)
    }

    pub fn erase(drive: &str, quick: bool) -> Result<(), String> {
        let rest = [format!("dev={drive}"), if quick { "blank=fast" } else { "blank=all" }.to_string()];
        if has("xorriso") {
            return call("xorriso", &words(&["-as", "cdrecord", "-v", &rest[0], &rest[1]]));
        }
        call("wodim", &words(&[&rest[0], &rest[1]]))
    }
}

/// The raw device a drive's disc is read from: "D:\\ …" on Windows, /dev/sr0 on Linux, /dev/rdisk4 on macOS.
fn raw_device(drive: &str, name: &str) -> Option<PathBuf> {
    if cfg!(windows) {
        let letter = name.chars().next().filter(char::is_ascii_alphabetic)?;
        return name.get(1..2).filter(|c| *c == ":").map(|_| PathBuf::from(format!(r"\\.\{letter}:")));
    }
    if cfg!(target_os = "macos") {
        let text = run("drutil", &["status".as_ref()]).ok().map(|o| String::from_utf8_lossy(&o.stdout).into_owned())?;
        return text.split("/dev/disk").nth(1).and_then(|s| s.split_whitespace().next()).map(|n| PathBuf::from(format!("/dev/rdisk{n}")));
    }
    drive.starts_with("/dev/").then(|| PathBuf::from(drive))
}

/// Copies the disc in a drive into an image file. `report` hears the bytes read so far.
pub fn read_image(drive: &str, name: &str, out: &Path, report: impl FnMut(u64)) -> Result<(), String> {
    let device = raw_device(drive, name).ok_or_else(|| tr!("이 드라이브의 디스크를 읽을 수 없습니다.", "The disc in this drive cannot be read."))?;
    let result = copy_sectors(&device, out, report);
    if result.is_err() {
        let _ = std::fs::remove_file(out);
    }
    result
}

fn copy_sectors(device: &Path, out: &Path, mut report: impl FnMut(u64)) -> Result<(), String> {
    use std::io::{Read, Write};
    let io = |e: std::io::Error| tr!("디스크를 읽지 못했습니다: {e}", "The disc could not be read: {e}");
    let mut input = std::fs::File::open(device).map_err(io)?;
    let mut output = std::fs::File::create(out).map_err(|e| e.to_string())?;
    let mut buffer = vec![0u8; 1 << 20];
    let (mut done, mut size) = (0u64, 0u64);
    loop {
        // The size the disc names itself (ISO 9660); the drive may stop with an error right after it.
        let want = if size > done { buffer.len().min((size - done) as usize) } else { buffer.len() };
        match input.read(&mut buffer[..want]) {
            Ok(0) => break,
            Ok(n) => {
                if done == 0 && n > 0x8060 && &buffer[0x8001..0x8006] == b"CD001" {
                    size = u64::from(u32::from_le_bytes([buffer[0x8050], buffer[0x8051], buffer[0x8052], buffer[0x8053]])) * 2048;
                }
                let n = if size > 0 { n.min((size - done) as usize) } else { n };
                output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
                done += n as u64;
                report(done);
                if size > 0 && done >= size {
                    break;
                }
            }
            Err(error) if done == 0 || size > done => return Err(io(error)),
            Err(_) => break,
        }
    }
    if done == 0 { Err(tr!("디스크에 내용이 없습니다.", "The disc is empty.")) } else { Ok(()) }
}

pub use system::{burn_audio, burn_files, burn_image, drives, erase, make_image};

/// How a disc is written: sectors per second (0 = fastest), checked and ejected afterwards.
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
pub struct How {
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub speed: u32,
    pub verify: bool,
    pub eject: bool,
}

/// The disc lines of `drutil status`: type, whether blank, free space.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_drutil(text: &str) -> Option<Drive> {
    let mut lines = text.lines().map(str::trim).skip_while(|l| !l.starts_with("Vendor")).skip(1);
    let name = lines.next()?.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut drive = Drive { id: "1".into(), name, ..Default::default() };
    for line in text.lines().map(str::trim) {
        if let Some(rest) = line.strip_prefix("Type:") {
            let media = rest.split("Name:").next().unwrap_or("").trim();
            if !media.starts_with("No Media") {
                drive.media = media.into();
                drive.rewritable = media.contains("RW") || media.contains("-RE") || media.contains("RAM");
            }
        }
        if line.starts_with("Space Free:") {
            let blocks = line.split("blocks:").nth(1).and_then(|s| s.split_whitespace().next()).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            drive.free = blocks * 2048;
            drive.total = drive.total.max(drive.free);
        }
        drive.blank |= line.contains("Writability") && line.contains("blank");
    }
    Some(drive)
}

/// "Media current: DVD+RW", "Media status : is blank", "Media space  : 2295104s".
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
fn parse_xorriso(text: &str, drive: &mut Drive) {
    for line in text.lines() {
        let Some((key, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match key.trim() {
            "Media current" if !value.contains("not recognizable") => {
                drive.media = value.split(',').next().unwrap_or("").into();
                drive.rewritable = value.contains("RW") || value.contains("-RE") || value.contains("RAM");
            }
            "Media status" => drive.blank = value.contains("blank"),
            "Media space" => {
                drive.free = value.trim_end_matches('s').parse::<u64>().unwrap_or(0) * 2048;
                drive.total = drive.free;
            }
            _ => {}
        }
    }
}

/// The header of a 44.1 kHz 16-bit stereo WAV file with `len` bytes of sound.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn wav_header(len: u32) -> Vec<u8> {
    let mut h = Vec::with_capacity(44);
    h.extend_from_slice(b"RIFF");
    h.extend_from_slice(&(len + 36).to_le_bytes());
    h.extend_from_slice(b"WAVEfmt ");
    for (value, size) in [(16u32, 4), (1, 2), (2, 2), (44100, 4), (176_400, 4), (4, 2), (16, 2)] {
        h.extend_from_slice(&value.to_le_bytes()[..size]);
    }
    h.extend_from_slice(b"data");
    h.extend_from_slice(&len.to_le_bytes());
    h
}

/// Raw CD sound padded to whole sectors (2352 bytes, at least 4 s), as burn_audio needs it.
pub fn pad_sectors(file: &Path) -> Result<(), String> {
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let padded = len.div_ceil(2352).max(300) * 2352;
    std::fs::OpenOptions::new().write(true).open(file).and_then(|f| f.set_len(padded)).map_err(|e| e.to_string())
}

/// The paths, one per line, in a file of its own (removed when dropped).
pub struct List(pub PathBuf);

impl List {
    pub fn new(paths: &[PathBuf]) -> Result<Self, String> {
        if paths.is_empty() {
            return Err(tr!("구울 파일이 없습니다.", "There are no files to burn."));
        }
        if let Some(gone) = paths.iter().find(|p| !p.exists()) {
            return Err(tr!("파일을 찾을 수 없습니다: {}", "The file was not found: {}", gone.display()));
        }
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let file = std::env::temp_dir().join(format!("myvideoeditor-disc-{}-{stamp}.txt", std::process::id()));
        let text = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>().join("\n");
        std::fs::write(&file, text).map_err(|e| e.to_string())?;
        Ok(Self(file))
    }
}

impl Drop for List {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn volume_names_are_safe() {
        assert_eq!(volume_name("여름 휴가/2026:사진"), "여름 휴가_2026_사진");
        assert_eq!(volume_name("  "), "DISC");
        assert_eq!(volume_name("averylongdisclabel").chars().count(), 16);
    }

    #[test]
    fn system_answers_are_read() {
        let mut drive = Drive::default();
        parse_xorriso("Media current: DVD+RW, 4.7GB\nMedia status : is blank\nMedia space  : 2295104s\n", &mut drive);
        assert!(drive.blank && drive.rewritable && drive.free == 2_295_104 * 2048 && drive.media == "DVD+RW");
        let mac = " Vendor   Product           Rev \n HL-DT-ST DVDRW  GX50N      RQ00\n\n           Type: DVD-R                Name: /dev/disk4\n     Space Free:   510:35:09         blocks:  2297888 /   4.71GB /   4.38GiB\n    Writability: appendable, blank, overwritable\n";
        let drive = parse_drutil(mac).unwrap();
        assert!(drive.blank && !drive.rewritable && drive.media == "DVD-R" && drive.free == 2_297_888 * 2048, "{drive:?}");
        assert_eq!(drive.name, "HL-DT-ST DVDRW GX50N RQ00");
    }

    #[test]
    fn sound_is_padded_to_sectors() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.raw");
        std::fs::write(&file, vec![1u8; 2352 * 400 + 5]).unwrap();
        pad_sectors(&file).unwrap();
        assert_eq!(file.metadata().unwrap().len(), 2352 * 401);
        assert_eq!(wav_header(8).len(), 44);
    }

    #[test]
    fn a_disc_is_copied_up_to_its_own_size() {
        let dir = tempfile::tempdir().unwrap();
        let (device, out) = (dir.path().join("device"), dir.path().join("copy.iso"));
        let mut bytes = vec![7u8; 2048 * 700];
        bytes[0x8001..0x8006].copy_from_slice(b"CD001");
        bytes[0x8050..0x8054].copy_from_slice(&600u32.to_le_bytes());
        std::fs::write(&device, &bytes).unwrap();
        let mut last = 0;
        copy_sectors(&device, &out, |n| last = n).unwrap();
        assert_eq!((last, std::fs::read(&out).unwrap()), (2048 * 600, bytes[..2048 * 600].to_vec()));
        assert!(copy_sectors(&dir.path().join("none"), &out, |_| {}).is_err());
    }

    /// Makes a real image of two files and a folder (the system's own tool) and looks for them in it.
    #[cfg(windows)]
    #[test]
    fn an_iso_image_is_made() {
        let dir = tempfile::tempdir().unwrap();
        let files: Vec<PathBuf> = ["hello.txt", "영상.txt"].iter().map(|n| dir.path().join(n)).collect();
        for file in &files {
            std::fs::write(file, b"MYVIDEOEDITOR-ISO-CONTENT").unwrap();
        }
        let folder = dir.path().join("folder");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("inner.txt"), b"INNER-CONTENT").unwrap();
        let list = List::new(&[files[0].clone(), files[1].clone(), folder]).unwrap();
        let out = dir.path().join("out.iso");
        make_image(&list.0, "TEST", false, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        let count = |needle: &[u8]| bytes.windows(needle.len()).filter(|w| *w == needle).count();
        assert_eq!(&bytes[0x8001..0x8006], b"CD001");
        assert_eq!(count(b"MYVIDEOEDITOR-ISO-CONTENT"), 2);
        assert_eq!(count(b"INNER-CONTENT"), 1);
    }
}
