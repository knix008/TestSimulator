//! `cargo xtask trellis` (Windows): builds the TRELLIS.2 program that comes with the app —
//! trellis.cpp at a fixed commit, with NVIDIA's compiler taken as plain ZIP files (nothing is
//! installed on the computer) — into engine/runtimes/trellis-win. Only the program itself is kept
//! (3 MB): its libraries (ggml, 220 MB and more, and NVIDIA's) are downloaded by the engine from the
//! published build of the same ggml when they are first needed (catalog.rs). Needs Visual Studio's
//! C++ tools, CMake, Ninja and git; 6 GB in build/trellis (TRELLIS_WORK names another folder).
use crate::util::{self, root};
use anyhow::{bail, Context, Result};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};

const REPO: &str = "https://github.com/pwilkin/trellis.cpp";
const COMMIT: &str = "6b9d57fb556641497e5b1e09a4b6b021e9c551c5"; // v0.9.1
const CUDA: &str = "https://developer.download.nvidia.com/compute/cuda/redist/";
const PARTS: [&str; 7] = ["cccl", "cuda_crt", "cuda_cudart", "cuda_nvcc", "libnvvm", "cuda_nvml_dev", "libcublas"];
/// The GPU code is not kept (see above), so one kind is enough here.
const ARCHS: &str = "89-real";

/// A package's files into `kit`, without the folder they all stand in.
fn unpack(data: Vec<u8>, kit: &Path) -> Result<()> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data))?;
    for i in 0..zip.len() {
        let mut file = zip.by_index(i)?;
        let Some(name) = file.enclosed_name() else { bail!("{}: not a file of the package", file.name()) };
        let to = kit.join(name.components().skip(1).collect::<PathBuf>());
        if file.is_dir() {
            std::fs::create_dir_all(&to)?;
        } else {
            std::fs::create_dir_all(to.parent().unwrap())?;
            std::io::copy(&mut file, &mut std::fs::File::create(&to)?)?;
        }
    }
    Ok(())
}

fn find(dir: &Path, name: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().find_map(|e| if e.path().is_dir() { find(&e.path(), name) } else { e.file_name().eq_ignore_ascii_case(name).then(|| e.path()) })
}

pub fn run() -> Result<()> {
    if !cfg!(windows) {
        bail!("this build is for Windows; other systems use the published program");
    }
    let work = std::env::var_os("TRELLIS_WORK").map(PathBuf::from).unwrap_or_else(|| root().join("build/trellis"));
    std::fs::create_dir_all(&work)?;
    let src = work.join("src");
    let at = src.to_string_lossy().into_owned();
    if !src.exists() {
        util::run("git", &["clone", "--filter=blob:none", REPO, &at], &work)?;
        util::run("git", &["-C", &at, "checkout", COMMIT], &work)?;
        util::run("git", &["-C", &at, "submodule", "update", "--init", "--recursive"], &work)?;
    }
    let kit = work.join("cuda");
    if !kit.join("bin/nvcc.exe").exists() {
        let list: serde_json::Value = ureq::get(&format!("{CUDA}redistrib_13.5.1.json")).call()?.into_json()?;
        for part in PARTS {
            let package = &list[part]["windows-x86_64"];
            let path = package["relative_path"].as_str().with_context(|| format!("{part} is not in NVIDIA's list"))?;
            println!("[trellis] {path}");
            let mut data = Vec::new();
            ureq::get(&format!("{CUDA}{path}")).call()?.into_reader().read_to_end(&mut data)?;
            let sum: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
            if package["sha256"] != sum {
                bail!("{part}: the checksum does not match");
            }
            unpack(data, &kit)?;
        }
    }
    let vswhere = PathBuf::from(std::env::var("ProgramFiles(x86)")?).join("Microsoft Visual Studio/Installer/vswhere.exe");
    let found = util::command(&vswhere.to_string_lossy()).args(["-latest", "-products", "*", "-property", "installationPath"]).output().context("Visual Studio is needed")?;
    let vs = String::from_utf8_lossy(&found.stdout).trim().to_string();
    let kit = kit.to_string_lossy().replace('/', "\\");
    let bat = work.join("build.bat");
    let lines = [
        "@echo off".to_string(),
        format!("call \"{vs}\\VC\\Auxiliary\\Build\\vcvars64.bat\" >nul"),
        format!("set \"PATH={kit}\\bin;%PATH%\""),
        format!("set \"CUDA_PATH={kit}\""),
        format!("set \"CUDACXX={kit}\\bin\\nvcc.exe\""),
        format!("cd /d \"{at}\""),
        format!("cmake -S . -B ..\\build -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_CUDA=ON \"-DCUDAToolkit_ROOT={kit}\" \"-DCMAKE_CUDA_ARCHITECTURES={ARCHS}\" || exit /b 1"),
        "cmake --build ..\\build --target trellis-cli --parallel || exit /b 1".to_string(),
    ];
    std::fs::write(&bat, lines.join("\r\n"))?;
    util::run("cmd.exe", &["/c", &bat.to_string_lossy()], &work)?;

    // The program and the licences.
    let out = root().join("engine/runtimes/trellis-win");
    let program = find(&work.join("build"), "trellis-cli.exe").context("no trellis-cli.exe was built")?;
    for (from, to) in [(program, "trellis-cli.exe"), (src.join("LICENSE"), "LICENSE-trellis.cpp.txt"), (src.join("thirdparty/ggml/LICENSE"), "LICENSE-ggml.txt")] {
        std::fs::copy(from, out.join(to))?;
        println!("[trellis] {to}");
    }
    Ok(())
}
