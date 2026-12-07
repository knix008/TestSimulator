//! Packages MyOpenCAD gets by itself, into a folder of its own (`<data folder>/packages`):
//!
//! - **Solver programs** for the FEM workbench's external solver, one per deck format: the structural deck
//!   (.inp), the multiphysics case (.sif), the bulk data deck (.bdf) and the compact decks (z88). Each has a build
//!   per system (Windows, Linux, macOS; x86-64 and ARM64 where one exists): fixed files from their projects' own
//!   download addresses or from conda-forge, each checked against its SHA-256, unpacked into the solver's folder.
//!   The Linux multiphysics solver comes from Flathub through the system's Flatpak, for this user only.
//! - **Python packages** for scripts (numpy, sympy …): the wheels of the Python that is built in
//!   (Pyodide), from its CDN, each checked against the SHA-256 of Pyodide's own lock file. The page
//!   loads them from `myopencadpkg://localhost/python/<file>` (see `serve`).
//!
//! Nothing outside the folder changes (no PATH, no registry); the Flatpak application is the one exception and
//! deleting the solver uninstalls it again. A download goes to a `.download` folder and the package to a
//! `.partial` folder, which gets its real name only once complete and checked, so an interrupted one never looks
//! installed. Settings › Packages lists, installs again and deletes them; the uninstaller deletes the folder.
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use crate::tr;

/// The version of the built-in Python (node_modules/pyodide): its wheels come from the same release.
pub const PYODIDE_VERSION: &str = "314.0.8";
const ATTEMPTS: u32 = 3;
const USER_AGENT: &str = "MyOpenCAD";
const PROGRESS_EVERY: Duration = Duration::from_millis(150);
/// A connection that has gone quiet is given up on and tried again, rather than waited for forever.
const QUIET_LIMIT: Duration = Duration::from_secs(30);

/// One file to download, pinned by its SHA-256.
pub struct Part {
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
}

/// How a build's downloads become its folder.
pub enum Unpack {
    /// The (one) download is the program itself.
    Program,
    /// One file out of a zip.
    One(&'static str),
    /// Every file of a zip below `prefix` whose path (after it) starts with one of `keep`.
    Tree { prefix: &'static str, keep: &'static [&'static str] },
    /// conda packages (.conda: a zip holding the files as a zstd tar), all unpacked into the folder, which then
    /// works as their prefix: libraries are found next to the program (relative run paths).
    Conda,
    /// An application from Flathub, installed for this user with the system's Flatpak. The folder gets a small
    /// script, `program`, that runs `command` inside it with the job folder shared (the sandbox sees nothing else).
    Flatpak { app: &'static str, command: &'static str },
}

/// One system's build of a solver.
pub struct Build {
    /// std::env::consts::OS: "windows", "linux", "macos".
    pub os: &'static str,
    /// std::env::consts::ARCH: "x86_64", "aarch64".
    pub arch: &'static str,
    pub version: &'static str,
    pub parts: &'static [Part],
    pub unpack: Unpack,
    /// The program inside the package folder.
    pub program: &'static str,
    /// The variable that tells the program where its package folder is (its modules and data), if it needs one.
    pub home_var: Option<&'static str>,
}

/// A solver program the FEM workbench runs on its deck files.
pub struct Solver {
    pub id: &'static str,
    /// The deck format it solves (fem-external.js FORMAT_KEYS).
    pub format: &'static str,
    pub builds: &'static [Build],
}

impl Build {
    pub fn download_bytes(&self) -> u64 {
        self.parts.iter().map(|p| p.bytes).sum()
    }
}

const FLATHUB: &str = "https://dl.flathub.org/repo/flathub.flatpakrepo";
/// A program of the compact-deck solver's repository, at a fixed commit.
macro_rules! z88_bin {
    ($path:literal) => {
        concat!("https://raw.githubusercontent.com/LSCAD/Z88OS/a24f1227a414084b05f0aca699a8829b95660253/bin", $path)
    };
}

/// calculix and what it runs on, conda-forge linux-64 (25.5 MB).
const INP_LINUX_X64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/_openmp_mutex-4.5-8_kmp_llvm.conda", sha256: "b8de006376660eb12c7fc40803c97e1480bf4bc1253f0d59694b12f81b52fe14", bytes: 8050 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/arpack-3.9.1-nompi_hf03ea27_102.conda", sha256: "6d71343420292132be0192ddd962b308f7b8a0a0630d1db83fb9d65e8167c6ce", bytes: 130412 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/calculix-2.24-pl5321h92dc11e_0.conda", sha256: "e372fd7054edd041a566426947a583d082c36c2598383ed291fc43de65b7df4f", bytes: 2705108 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libblas-3.11.0-12_h4a7cf45_openblas.conda", sha256: "6a6263c3d4a484dbac4ae7a8191be5f868c0574bbc7faa42b258bb59dc6d5fa2", bytes: 18102 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgcc-16.2.0-ha9f2e26_7.conda", sha256: "e031634c3a928f9594eba868bc46ef5230d6571a364a0c63215b06c4563bfcea", bytes: 1058444 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgfortran-16.2.0-h69a702a_7.conda", sha256: "9682ae4dd11487e10b904b3cb3ab6379cad25233d45fdfdf90d54349df244494", bytes: 28571 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgfortran5-16.2.0-h6b99dfc_7.conda", sha256: "04dbab12c925b92977bb835dd2f5eda413607afa79f95a554e5a04b07a380322", bytes: 2528180 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgomp-16.2.0-he0feb66_7.conda", sha256: "92a0bb350c7be6a4eedcb4e111c60aefd176018e6b1c009a6e025dbe9bbcd758", bytes: 640566 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/liblapack-3.11.0-12_h47877c9_openblas.conda", sha256: "f048e68a22fbdd927b8a7e007c3da19c6f1d2c08a9e4f6065af68f463c369f19", bytes: 18085 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libopenblas-0.3.34-openmp_h156ec52_2.conda", sha256: "dbcd501070d124ee7e02740e5483e2e83158ab4a0cabfc65fb4253e0168ff428", bytes: 6856873 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libstdcxx-16.2.0-h934c35e_7.conda", sha256: "fa7018298629fc429971fffd6ecba3d27a7b02e4e890d6a93ea01ffebe8cb745", bytes: 6615436 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/llvm-openmp-23.1.7-h7148c6a_0.conda", sha256: "eb16b57f96ad8c32cdc40bf0959d4d4ead452aacab83dde3c71068dee8ae8e5b", bytes: 6110944 },
];
/// calculix and what it runs on, conda-forge linux-aarch64 (17.0 MB).
const INP_LINUX_ARM64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/_openmp_mutex-4.5-20_gnu.conda", sha256: "a2527b1d81792a0ccd2c05850960df119c2b6d8f5fdec97f2db7d25dc23b1068", bytes: 28926 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/arpack-3.9.1-nompi_h6fc4d3a_102.conda", sha256: "bc95bdc29ce23bb575c8b30b66c55d2b1a1d381928dd83d090a24cdb5770679b", bytes: 119922 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/calculix-2.24-pl5321hf09acb5_0.conda", sha256: "037d349c6b111da1b30a4ea909258f402db63f320cba4403acc3d7dff1b93043", bytes: 2737272 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libblas-3.11.0-12_haddc8a3_openblas.conda", sha256: "f31b1191a08776fb8980730dbafbda04f8232b0bb0d7900dd88f27a3348828c3", bytes: 18213 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgcc-16.2.0-h205dda4_7.conda", sha256: "eae7a3449d5a3b5351c5427137c076cc3fc826645c7bfc42dc10772b783826f1", bytes: 627793 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgfortran-16.2.0-he9431aa_7.conda", sha256: "827d61d002235b26f9af0a51dccf9a1b0f2e83e50f05e10ff86a984bfd4897b4", bytes: 28663 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgfortran5-16.2.0-hc864f27_7.conda", sha256: "190e69c2be216c3f716dbcf23a5a37c4b8ddcd8beb7c1c5b8e48e85ddc73d50f", bytes: 1488495 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgomp-16.2.0-h8acb6b2_7.conda", sha256: "4406fd67c5beeb99b9372f9bf07aa3e40ca141e337eceebac3ff64aa72799494", bytes: 617342 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/liblapack-3.11.0-12_h88aeb00_openblas.conda", sha256: "26e4c57b1aa5023f4b48f43f817c18e206cecf20dc319c06ff2c4e1bd99c13c2", bytes: 18186 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libopenblas-0.3.34-pthreads_h4148b7d_2.conda", sha256: "afa7b72bf42a8f02298f2688c07413a93614897fbf5c0f55c9326f61da02ad9a", bytes: 5854484 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libstdcxx-16.2.0-hef695bb_7.conda", sha256: "b241a3acfa9cdb1359112864a1241225533c92642de3000d52ae65ef5d3a9786", bytes: 6236630 },
];
/// calculix and what it runs on, conda-forge osx-64 (11.0 MB).
const INP_MACOS_X64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/_openmp_mutex-4.5-8_kmp_llvm.conda", sha256: "09ba32614a1512b729e3cb608b0714c24654f37b5d0f8239bdb77d7be0ede4f7", bytes: 8002 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/arpack-3.9.1-nompi_hdfe9103_102.conda", sha256: "fbb8ab189e4700bbb856abdee6f71172628004c009cc276e44ffa3fdd2599985", bytes: 125644 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/calculix-2.24-pl5321h34536cb_0.conda", sha256: "b2a413da8d82637154558d7649a6471f73f62bc1486f3bff45c550009e144ac3", bytes: 2673897 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libblas-3.11.0-12_he492b99_openblas.conda", sha256: "14825c7b54cba4e827ecf66661a5908aadd48cbd4c556a9f81cc86c17d0ae87c", bytes: 18323 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libcxx-23.1.7-h88b51c2_0.conda", sha256: "6c6399d61bc61263ef82a345d2672e3a03745d94d2d5dea3e3a1df2e3baae772", bytes: 561967 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgcc-16.2.0-h13771c8_7.conda", sha256: "9b41fcce83df18224b3a3157d757bf0fc08c6f975e228d0049c0701d3e584faa", bytes: 390794 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgfortran-16.2.0-h7e5c614_7.conda", sha256: "73ca26e786bb3ea011ecc3fb763469cea5a371347bdff504075e457141a80754", bytes: 100012 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgfortran5-16.2.0-h2539e6c_7.conda", sha256: "5749bacc1a5bf6c9933623399742c4d4c148299a5fe0d7b3fa7a93e93606e8b7", bytes: 1023547 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/liblapack-3.11.0-12_h859234e_openblas.conda", sha256: "73e89e6ef5a682cb109d71e2506d9ee0adb3becf9862c5c6ad0ed8d886fce1b4", bytes: 18287 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libopenblas-0.3.34-pthreads_h392ed66_1.conda", sha256: "6fd76a7ca5cd60cfe4d4e19d5fa78731cb4735dab6a28eb5d208ff5619056a55", bytes: 6337315 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/llvm-openmp-23.1.7-h6158462_0.conda", sha256: "127c799086f485fb6d742cd15d6c0645b490d5ceb49da0a007a6822578f38fc1", bytes: 312735 },
];
/// calculix and what it runs on, conda-forge osx-arm64 (8.5 MB).
const INP_MACOS_ARM64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/_openmp_mutex-4.5-8_kmp_llvm.conda", sha256: "c7c98ce74f6a7ff25aaa4706d06fa41d63a333add4d697b73aa4d8d2d7ad7651", bytes: 8016 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/arpack-3.9.1-nompi_h1f29f7c_102.conda", sha256: "314fb780a811d1bcd31b34266016d1d49e754e37a476f8b18d8ea81599865444", bytes: 120348 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/calculix-2.24-pl5321h2d49dd8_0.conda", sha256: "8c194939a267aab0ecaf7d6346f1edae6374d43fec73714f46ba2b8781c5e678", bytes: 2636819 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libblas-3.11.0-12_h51639a9_openblas.conda", sha256: "7eb4c80f9a4c16ac056b8f3f9f2b594190fe80ab5f124dc8f7663bc03bd47ff3", bytes: 18269 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libcxx-23.1.7-hc645fd0_0.conda", sha256: "16f8f5fff8f2c67b46309dff79388bcb0967790dca51204cf4e862bad80e0964", bytes: 567415 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgcc-16.2.0-h3cf6597_7.conda", sha256: "deacf62bd6cbbe05eb085dd69a2ca120053597c37066d53c8f7cf6815f26e9eb", bytes: 365973 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgfortran-16.2.0-h07b0088_7.conda", sha256: "a5b4b63d0ef4c7c59c37225b9f0307b5cd2a3a8499b2a40b6ddd2b9f072712a8", bytes: 99745 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgfortran5-16.2.0-hdb7a957_7.conda", sha256: "19297e5cf39de976cdd1a46499a4e15fdf54d249d3231f3b2a9d43af3be0bc66", bytes: 554793 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/liblapack-3.11.0-12_hd9741b5_openblas.conda", sha256: "fbbba6adc589aa1101579f6eb45d41500a384a58602de8593c15a76a77abea12", bytes: 18259 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libopenblas-0.3.34-pthreads_hb42d564_1.conda", sha256: "ff7e8defb8db0d6d3f3f9e24ca1646a1b721a286f87ceeb998fa516978975dab", bytes: 4241914 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/llvm-openmp-23.1.7-ha11b98b_0.conda", sha256: "dab8d391ac3e5f1fcc4ed03fa6a15a44063a578a0fc8f6c8b914a506e987239b", bytes: 287784 },
];
/// mystran and what it runs on, conda-forge linux-64 (12.4 MB).
const BDF_LINUX_X64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/_openmp_mutex-4.5-20_gnu.conda", sha256: "1dd3fffd892081df9726d7eb7e0dea6198962ba775bd88842135a4ddb4deb3c9", bytes: 28948 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgcc-16.2.0-ha9f2e26_7.conda", sha256: "e031634c3a928f9594eba868bc46ef5230d6571a364a0c63215b06c4563bfcea", bytes: 1058444 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgfortran-16.2.0-h69a702a_7.conda", sha256: "9682ae4dd11487e10b904b3cb3ab6379cad25233d45fdfdf90d54349df244494", bytes: 28571 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgfortran5-16.2.0-h6b99dfc_7.conda", sha256: "04dbab12c925b92977bb835dd2f5eda413607afa79f95a554e5a04b07a380322", bytes: 2528180 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libgomp-16.2.0-he0feb66_7.conda", sha256: "92a0bb350c7be6a4eedcb4e111c60aefd176018e6b1c009a6e025dbe9bbcd758", bytes: 640566 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/libstdcxx-16.2.0-h934c35e_7.conda", sha256: "fa7018298629fc429971fffd6ecba3d27a7b02e4e890d6a93ea01ffebe8cb745", bytes: 6615436 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-64/mystran-16.0.0-hb61eb52_0.conda", sha256: "15637bff5a469a58fa8eac6869ef2845a5646d72f80c243b3dc2c183dcf7cd8d", bytes: 2144445 },
];
/// mystran and what it runs on, conda-forge linux-aarch64 (10.6 MB).
const BDF_LINUX_ARM64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/_openmp_mutex-4.5-20_gnu.conda", sha256: "a2527b1d81792a0ccd2c05850960df119c2b6d8f5fdec97f2db7d25dc23b1068", bytes: 28926 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgcc-16.2.0-h205dda4_7.conda", sha256: "eae7a3449d5a3b5351c5427137c076cc3fc826645c7bfc42dc10772b783826f1", bytes: 627793 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgfortran-16.2.0-he9431aa_7.conda", sha256: "827d61d002235b26f9af0a51dccf9a1b0f2e83e50f05e10ff86a984bfd4897b4", bytes: 28663 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgfortran5-16.2.0-hc864f27_7.conda", sha256: "190e69c2be216c3f716dbcf23a5a37c4b8ddcd8beb7c1c5b8e48e85ddc73d50f", bytes: 1488495 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libgomp-16.2.0-h8acb6b2_7.conda", sha256: "4406fd67c5beeb99b9372f9bf07aa3e40ca141e337eceebac3ff64aa72799494", bytes: 617342 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/libstdcxx-16.2.0-hef695bb_7.conda", sha256: "b241a3acfa9cdb1359112864a1241225533c92642de3000d52ae65ef5d3a9786", bytes: 6236630 },
    Part { url: "https://conda.anaconda.org/conda-forge/linux-aarch64/mystran-16.0.0-hb798012_0.conda", sha256: "535c1e88db5560f3dbadee6d041a9de3888ffab9f647a14c0af8ed019f407c21", bytes: 2101246 },
];
/// mystran and what it runs on, conda-forge osx-64 (4.5 MB).
const BDF_MACOS_X64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/_openmp_mutex-4.5-8_kmp_llvm.conda", sha256: "09ba32614a1512b729e3cb608b0714c24654f37b5d0f8239bdb77d7be0ede4f7", bytes: 8002 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libcxx-23.1.7-h88b51c2_0.conda", sha256: "6c6399d61bc61263ef82a345d2672e3a03745d94d2d5dea3e3a1df2e3baae772", bytes: 561967 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgcc-16.2.0-h13771c8_7.conda", sha256: "9b41fcce83df18224b3a3157d757bf0fc08c6f975e228d0049c0701d3e584faa", bytes: 390794 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgfortran-5.0.0-14_2_0_h51e75f0_103.conda", sha256: "124dcd89508bd16f562d9d3ce6a906336a7f18e963cd14f2877431adee14028e", bytes: 156202 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/libgfortran5-14.2.0-h51e75f0_103.conda", sha256: "d2ac5e09587e5b21b7bb5795d24f33257e44320749c125448611211088ef8795", bytes: 1225013 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/llvm-openmp-23.1.7-h6158462_0.conda", sha256: "127c799086f485fb6d742cd15d6c0645b490d5ceb49da0a007a6822578f38fc1", bytes: 312735 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-64/mystran-16.0.0-hf14610a_0.conda", sha256: "545c9876e7ad88a9904744630d7cb8694b2a2f1089bf5d2f18dd2a66866eb5d3", bytes: 2015781 },
];
/// mystran and what it runs on, conda-forge osx-arm64 (3.9 MB).
const BDF_MACOS_ARM64: &[Part] = &[
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/_openmp_mutex-4.5-8_kmp_llvm.conda", sha256: "c7c98ce74f6a7ff25aaa4706d06fa41d63a333add4d697b73aa4d8d2d7ad7651", bytes: 8016 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libcxx-23.1.7-hc645fd0_0.conda", sha256: "16f8f5fff8f2c67b46309dff79388bcb0967790dca51204cf4e862bad80e0964", bytes: 567415 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgcc-16.2.0-h3cf6597_7.conda", sha256: "deacf62bd6cbbe05eb085dd69a2ca120053597c37066d53c8f7cf6815f26e9eb", bytes: 365973 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgfortran-5.0.0-14_2_0_h6c33f7e_103.conda", sha256: "8628746a8ecd311f1c0d14bb4f527c18686251538f7164982ccbe3b772de58b5", bytes: 156291 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/libgfortran5-14.2.0-h6c33f7e_103.conda", sha256: "8599453990bd3a449013f5fa3d72302f1c68f0680622d419c3f751ff49f01f17", bytes: 806566 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/llvm-openmp-23.1.7-ha11b98b_0.conda", sha256: "dab8d391ac3e5f1fcc4ed03fa6a15a44063a578a0fc8f6c8b914a506e987239b", bytes: 287784 },
    Part { url: "https://conda.anaconda.org/conda-forge/osx-arm64/mystran-16.0.0-hcac9adc_0.conda", sha256: "779dbfc6537ef59e6c09317d6cb4ed4d726835fd3efc0afa6957dc67781322ca", bytes: 1936978 },
];

pub const SOLVERS: [Solver; 4] = [
    // Structural deck (.inp).
    Solver {
        id: "solver-inp",
        format: "inp",
        builds: &[
            // The static build needs no DLLs.
            Build {
                os: "windows",
                arch: "x86_64",
                version: "2.24",
                parts: &[Part { url: "https://www.dhondt.de/calculix_2.24_4win.zip", sha256: "8c22c627a2e134b988121a9028a4b0c20fa9aa834448c94040c5cefadee49905", bytes: 46_507_937 }],
                unpack: Unpack::One("calculix_2.24_4win/ccx_i4_static.exe"),
                program: "ccx.exe",
                home_var: None,
            },
            Build { os: "linux", arch: "x86_64", version: "2.24", parts: INP_LINUX_X64, unpack: Unpack::Conda, program: "bin/ccx", home_var: None },
            Build { os: "linux", arch: "aarch64", version: "2.24", parts: INP_LINUX_ARM64, unpack: Unpack::Conda, program: "bin/ccx", home_var: None },
            Build { os: "macos", arch: "x86_64", version: "2.24", parts: INP_MACOS_X64, unpack: Unpack::Conda, program: "bin/ccx", home_var: None },
            Build { os: "macos", arch: "aarch64", version: "2.24", parts: INP_MACOS_ARM64, unpack: Unpack::Conda, program: "bin/ccx", home_var: None },
        ],
    },
    // Multiphysics case (.sif): the solver, its libraries and its module files (not the compiler).
    Solver {
        id: "solver-sif",
        format: "sif",
        builds: &[
            Build {
                os: "windows",
                arch: "x86_64",
                version: "2026.08",
                parts: &[Part {
                    url: "https://www.nic.funet.fi/pub/sci/physics/elmer/bin/windows/ElmerFEM-nogui-nompi-Windows-AMD64.zip",
                    sha256: "e9072fe8db3c15ae3bef36e3f6d5ac59241376002b1d78eb171c9242756b1fc8",
                    bytes: 128_365_334,
                }],
                unpack: Unpack::Tree { prefix: "ElmerFEM-nogui-nompi-Windows-AMD64/", keep: &["bin/", "lib/", "share/"] },
                program: "bin/ElmerSolver.exe",
                // It loads its modules from <home>/lib and <home>/share.
                home_var: Some("ELMER_HOME"),
            },
            Build { os: "linux", arch: "x86_64", version: "26.2.1", parts: &[], unpack: Unpack::Flatpak { app: "fi.csc.Elmer", command: "ElmerSolver" }, program: "ElmerSolver", home_var: None },
            Build { os: "linux", arch: "aarch64", version: "26.2.1", parts: &[], unpack: Unpack::Flatpak { app: "fi.csc.Elmer", command: "ElmerSolver" }, program: "ElmerSolver", home_var: None },
            // No build for macOS: its project publishes none that runs outside an installer.
        ],
    },
    // Bulk data deck (.bdf): one program.
    Solver {
        id: "solver-bdf",
        format: "bdf",
        builds: &[
            Build {
                os: "windows",
                arch: "x86_64",
                version: "19.0.0",
                parts: &[Part {
                    url: "https://github.com/MystranSolver/MYSTRANSolver/releases/download/19.0.0/mystran-19.0.0-windows-x86_64.exe",
                    sha256: "0180714701e387a735682cdcc7c90c2d9c76a199769440f36052672fd8722e68",
                    bytes: 24_497_050,
                }],
                unpack: Unpack::Program,
                program: "mystran.exe",
                home_var: None,
            },
            Build { os: "linux", arch: "x86_64", version: "16.0.0", parts: BDF_LINUX_X64, unpack: Unpack::Conda, program: "bin/mystran", home_var: None },
            Build { os: "linux", arch: "aarch64", version: "16.0.0", parts: BDF_LINUX_ARM64, unpack: Unpack::Conda, program: "bin/mystran", home_var: None },
            Build { os: "macos", arch: "x86_64", version: "16.0.0", parts: BDF_MACOS_X64, unpack: Unpack::Conda, program: "bin/mystran", home_var: None },
            Build { os: "macos", arch: "aarch64", version: "16.0.0", parts: BDF_MACOS_ARM64, unpack: Unpack::Conda, program: "bin/mystran", home_var: None },
        ],
    },
    // Compact decks (z88i1.txt …): the linear solver, one program per system (macOS: x86-64, which ARM64 Macs run too).
    Solver {
        id: "solver-z88",
        format: "z88",
        builds: &[
            Build {
                os: "windows",
                arch: "x86_64",
                version: "15OS",
                parts: &[Part { url: z88_bin!("/win64/z88r.exe"), sha256: "19f1b07cc2d10bda727bad09c1acffaf3506a5ca36c80810b971035be795c2d6", bytes: 664_576 }],
                unpack: Unpack::Program,
                program: "z88r.exe",
                home_var: None,
            },
            Build {
                os: "linux",
                arch: "x86_64",
                version: "15OS",
                parts: &[Part { url: z88_bin!("/unix64/z88r"), sha256: "a3bac91c8ad3ed586972bca99281ee63a695767877e65f2594b15370cd880255", bytes: 371_640 }],
                unpack: Unpack::Program,
                program: "z88r",
                home_var: None,
            },
            Build {
                os: "macos",
                arch: "x86_64",
                version: "15OS",
                parts: &[Part { url: z88_bin!("/mac/z88r"), sha256: "f386662a5f3698b9809d50376d2dbb76c2692766a526ce826105f5d2763da1a1", bytes: 391_520 }],
                unpack: Unpack::Program,
                program: "z88r",
                home_var: None,
            },
        ],
    },
];

pub fn solver(id: &str) -> Option<&'static Solver> {
    SOLVERS.iter().find(|s| s.id == id)
}

/// The build of `s` for a system: its own, or on an ARM64 Mac the x86-64 one (which the Mac translates).
pub fn build_for(s: &'static Solver, os: &str, arch: &str) -> Option<&'static Build> {
    s.builds
        .iter()
        .find(|b| b.os == os && b.arch == arch)
        .or_else(|| if os == "macos" && arch == "aarch64" { s.builds.iter().find(|b| b.os == "macos" && b.arch == "x86_64") } else { None })
}

/// The build of `s` for this computer.
pub fn host_build(s: &'static Solver) -> Option<&'static Build> {
    build_for(s, std::env::consts::OS, std::env::consts::ARCH)
}

/// Why `s` cannot be installed here, or "" when it can: "system" (no build for this system), "flatpak" (it needs
/// Flatpak, which is not there).
fn unavailable(s: &'static Solver) -> &'static str {
    match host_build(s) {
        None => "system",
        Some(Build { unpack: Unpack::Flatpak { .. }, .. }) if crate::solver::find_program("flatpak").is_none() => "flatpak",
        Some(_) => "",
    }
}

/// Downloads under way (package id or wheel file): one of each at a time.
static BUSY: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct Busy(String);
impl Busy {
    fn take(key: &str) -> Result<Busy, String> {
        let mut busy = BUSY.lock().map_err(|e| e.to_string())?;
        let set = busy.get_or_insert_with(HashSet::new);
        if !set.insert(key.to_string()) {
            return Err(tr!("이미 내려받는 중입니다: {key}", "Already downloading: {key}"));
        }
        Ok(Busy(key.to_string()))
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut busy) = BUSY.lock() {
            if let Some(set) = busy.as_mut() {
                set.remove(&self.0);
            }
        }
    }
}

fn is_busy(key: &str) -> bool {
    BUSY.lock().ok().and_then(|b| b.as_ref().map(|s| s.contains(key))).unwrap_or(false)
}

/// `<data folder>/packages` (MYOPENCAD_DATA_DIR in test runs).
pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    crate::data_dir(app).map(|base| base.join("packages"))
}

/// The installed program of the solver for a deck format, when there is one.
pub fn solver_path(app: &AppHandle, format: &str) -> Option<PathBuf> {
    let s = SOLVERS.iter().find(|s| s.format == format)?;
    let path = dir(app).ok()?.join(s.id).join(host_build(s)?.program);
    path.is_file().then_some(path)
}

/// The variable a solver of the package folder needs, when `exe` is one: (name, its package folder).
pub fn solver_env(exe: &Path) -> Option<(&'static str, PathBuf)> {
    SOLVERS.iter().find_map(|s| {
        s.builds.iter().find_map(|b| {
            let var = b.home_var?;
            let mut home = exe;
            for _ in b.program.split('/') {
                home = home.parent()?;
            }
            let same = home.file_name()?.to_string_lossy() == s.id && home.join(b.program) == exe;
            same.then(|| (var, home.to_path_buf()))
        })
    })
}

/// A wheel's file name as Pyodide's lock file has it: no folders, nothing odd.
pub fn wheel_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() < 200
        && (name.ends_with(".whl") || name.ends_with(".zip"))
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+'))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn progress(app: &AppHandle, id: &str, phase: &str, done: u64, total: u64) {
    let _ = app.emit("packages-progress", json!({ "id": id, "phase": phase, "done": done, "total": total }));
}

fn size_of(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else { return 0 };
    if !meta.is_dir() {
        return meta.len();
    }
    fs::read_dir(path).map(|entries| entries.flatten().map(|entry| size_of(&entry.path())).sum()).unwrap_or(0)
}

/// Test runs set `MYOPENCAD_NO_AUTO_PACKAGES=1`: nothing downloads by itself.
pub fn auto_allowed() -> bool {
    std::env::var("MYOPENCAD_NO_AUTO_PACKAGES").map_or(true, |v| v != "1")
}

/// What is installed: the folder, each solver, the Python wheels (file and size).
pub fn status(app: &AppHandle) -> Result<Value, String> {
    let root = dir(app)?;
    let solvers: Vec<Value> = SOLVERS
        .iter()
        .map(|s| {
            let folder = root.join(s.id);
            let build = host_build(s);
            let ok = build.is_some_and(|b| folder.join(b.program).is_file());
            let why = unavailable(s);
            json!({
                "id": s.id,
                "format": s.format,
                "available": why.is_empty(),
                "reason": why,
                "source": match build.map(|b| &b.unpack) { Some(Unpack::Flatpak { .. }) => "flatpak", Some(Unpack::Conda) => "conda", Some(_) => "direct", None => "" },
                "installed": ok,
                "version": if ok { fs::read_to_string(folder.join("version.txt")).unwrap_or_default().trim().to_string() } else { String::new() },
                "latest": build.map_or("", |b| b.version),
                "bytes": if ok { size_of(&folder) } else { 0 },
                "download": build.map_or(0, |b| b.download_bytes()),
                "path": match (ok, build) { (true, Some(b)) => folder.join(b.program).to_string_lossy().into_owned(), _ => String::new() },
            })
        })
        .collect();
    let mut wheels: Vec<Value> = fs::read_dir(root.join("python"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    wheel_name_ok(&name).then(|| json!({ "file": name, "bytes": size_of(&entry.path()) }))
                })
                .collect()
        })
        .unwrap_or_default();
    wheels.sort_by(|a, b| a["file"].as_str().cmp(&b["file"].as_str()));
    let busy: Vec<String> = BUSY.lock().ok().and_then(|b| b.as_ref().map(|s| s.iter().cloned().collect())).unwrap_or_default();
    Ok(json!({
        "dir": root.to_string_lossy(),
        "auto": auto_allowed(),
        "pyodide": PYODIDE_VERSION,
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "busy": busy,
        "solvers": solvers,
        "python": wheels,
    }))
}

/// Where a download stands: `before` bytes of the earlier parts are done, `total` is all of them.
#[derive(Clone, Copy)]
struct Span {
    before: u64,
    total: u64,
}

/// Downloads `url` into `target`, checking its SHA-256; tries again when the connection fails.
fn download(app: &AppHandle, id: &str, url: &str, sha256: &str, target: &Path, span: Span) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..ATTEMPTS {
        match download_once(app, id, url, sha256, target, span) {
            Ok(()) => return Ok(()),
            Err((message, retry)) => {
                last = message;
                let _ = fs::remove_file(target);
                if !retry {
                    break;
                }
            }
        }
    }
    Err(last)
}

fn download_once(app: &AppHandle, id: &str, url: &str, sha256: &str, target: &Path, span: Span) -> Result<(), (String, bool)> {
    progress(app, id, "download", span.before, span.total);
    let agent = ureq::AgentBuilder::new().timeout_connect(QUIET_LIMIT).timeout_read(QUIET_LIMIT).build();
    let response = agent.get(url).set("User-Agent", USER_AGENT).call().map_err(|e| (tr!("내려받지 못했습니다: {e}", "Download failed: {e}"), true))?;
    let length: u64 = response.header("Content-Length").and_then(|value| value.parse().ok()).unwrap_or(0);
    let total = if span.total > 0 { span.total } else { length };
    let mut reader = response.into_reader();
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| (e.to_string(), false))?;
    }
    let mut file = fs::File::create(target).map_err(|e| (e.to_string(), false))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    let mut told = Instant::now();
    loop {
        let count = reader.read(&mut buffer).map_err(|e| (e.to_string(), true))?;
        if count == 0 {
            break;
        }
        file.write_all(&buffer[..count]).map_err(|e| (e.to_string(), false))?;
        hasher.update(&buffer[..count]);
        received += count as u64;
        if told.elapsed() >= PROGRESS_EVERY {
            told = Instant::now();
            progress(app, id, "download", span.before + received, total);
        }
    }
    progress(app, id, "download", span.before + received, total.max(span.before + received));
    let actual = hex(&hasher.finalize());
    if !actual.eq_ignore_ascii_case(sha256) {
        // The server's file is not the one this version knows: trying again will not help.
        return Err((tr!("받은 파일이 손상되었거나 바뀌었습니다 (SHA-256 {actual})", "The downloaded file is damaged or has changed (SHA-256 {actual})"), false));
    }
    Ok(())
}

/// A path inside an archive as a safe relative path (no root, no `..`).
fn safe_relative(name: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for part in name.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => return None,
            p if p.contains(':') => return None,
            p => out.push(p),
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// Lets the owner run `path` (Linux, macOS); nothing to do on Windows.
fn make_runnable(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(path).map_err(|e| e.to_string())?.permissions().mode();
        fs::set_permissions(path, fs::Permissions::from_mode(mode | 0o755)).map_err(|e| e.to_string())?;
    }
    let _ = path;
    Ok(())
}

/// A file of a conda package that holds the build machine's folder (its "prefix placeholder").
struct Placeholder {
    path: PathBuf,
    placeholder: String,
    binary: bool,
}

/// A link of a tar, made once every file is there: (where, what it points to, symbolic).
type Link = (PathBuf, PathBuf, bool);

/// Whether a file of a conda package is needed to run its programs (headers, static libraries, build files and
/// manuals are not).
fn needed_to_run(name: &str) -> bool {
    const SKIP: [&str; 9] = ["etc/conda/", "include/", "share/doc/", "share/man/", "share/info/", "share/locale/", "lib/cmake/", "lib/pkgconfig/", "share/pkgconfig/"];
    !SKIP.iter().any(|head| name.starts_with(head)) && !name.ends_with(".a")
}

/// Unpacks a zstd tar into `folder`: plain files keep their modes, links wait in `links`.
fn unpack_tar_zst(reader: impl Read, folder: &Path, links: &mut Vec<Link>, mut info: Option<&mut Vec<u8>>) -> Result<(), String> {
    let decoder = ruzstd::decoding::StreamingDecoder::new(reader).map_err(|e| format!("zstd: {e}"))?;
    let mut tar = tar::Archive::new(decoder);
    for entry in tar.entries().map_err(|e| e.to_string())? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        let name = entry.path().map_err(|e| e.to_string())?.to_string_lossy().replace('\\', "/");
        if let Some(out) = info.as_deref_mut() {
            // The info archive: only its list of files is wanted.
            if name == "info/paths.json" {
                entry.read_to_end(out).map_err(|e| e.to_string())?;
            }
            continue;
        }
        if !needed_to_run(&name) {
            continue;
        }
        let rel = safe_relative(&name).ok_or_else(|| format!("{name}: not a plain path"))?;
        let target = folder.join(&rel);
        let kind = entry.header().entry_type();
        if kind.is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if kind.is_symlink() || kind.is_hard_link() {
            let to = entry.link_name().map_err(|e| e.to_string())?.ok_or_else(|| format!("{name}: link without a target"))?.into_owned();
            links.push((rel, to, kind.is_symlink()));
            continue;
        }
        if !kind.is_file() {
            continue;
        }
        let _ = fs::remove_file(&target);
        let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        drop(out);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(mode) = entry.header().mode() {
                let _ = fs::set_permissions(&target, fs::Permissions::from_mode(mode & 0o7777));
            }
        }
    }
    Ok(())
}

/// Unpacks one .conda file into `folder`, adding its links and the files that carry the build's prefix.
fn unpack_conda(download: &Path, folder: &Path, links: &mut Vec<Link>, placeholders: &mut Vec<Placeholder>) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(fs::File::open(download).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let names: Vec<String> = zip.file_names().map(str::to_string).collect();
    let find = |head: &str| names.iter().find(|n| n.starts_with(head) && n.ends_with(".tar.zst")).cloned();
    let package = find("pkg-").ok_or_else(|| format!("{}: not a conda package", download.display()))?;
    unpack_tar_zst(zip.by_name(&package).map_err(|e| e.to_string())?, folder, links, None)?;
    if let Some(info) = find("info-") {
        let mut paths = Vec::new();
        unpack_tar_zst(zip.by_name(&info).map_err(|e| e.to_string())?, folder, links, Some(&mut paths))?;
        if let Ok(list) = serde_json::from_slice::<Value>(&paths) {
            for item in list["paths"].as_array().into_iter().flatten() {
                let (Some(path), Some(placeholder)) = (item["_path"].as_str(), item["prefix_placeholder"].as_str()) else { continue };
                let Some(rel) = safe_relative(path) else { continue };
                placeholders.push(Placeholder { path: rel, placeholder: placeholder.to_string(), binary: item["file_mode"].as_str() == Some("binary") });
            }
        }
    }
    Ok(())
}

/// Makes the links of the packages: symbolic ones where the system allows, else copies of what they point to.
fn make_links(folder: &Path, links: &[Link]) -> Result<(), String> {
    // A link may point to another link: go round until nothing more can be made.
    let mut left: Vec<&Link> = links.iter().collect();
    while !left.is_empty() {
        let before = left.len();
        left.retain(|(at, to, symbolic)| {
            let place = folder.join(at);
            let source = if *symbolic { place.parent().map(|p| p.join(to)).unwrap_or_default() } else { folder.join(to) };
            let _ = fs::remove_file(&place);
            #[cfg(unix)]
            if *symbolic {
                return std::os::unix::fs::symlink(to, &place).is_err();
            }
            if source.is_file() {
                return fs::copy(&source, &place).is_err();
            }
            true
        });
        if left.len() == before {
            // What is left points outside the packages (or nowhere): nothing needs it to run.
            break;
        }
    }
    Ok(())
}

/// Puts the real folder where the packages were built with a placeholder: in text files the path itself, in
/// binary ones the path padded with zero bytes to the placeholder's length (so nothing moves).
fn fill_placeholders(folder: &Path, prefix: &Path, placeholders: &[Placeholder]) -> Result<(), String> {
    let new = prefix.to_string_lossy().replace('\\', "/");
    for item in placeholders {
        let path = folder.join(&item.path);
        let Ok(bytes) = fs::read(&path) else { continue };
        let old = item.placeholder.as_bytes();
        if !bytes.windows(old.len()).any(|w| w == old) {
            continue;
        }
        let out = if item.binary {
            if new.len() > old.len() {
                return Err(tr!("설치 폴더 경로가 너무 깁니다: {new}", "The install folder's path is too long: {new}"));
            }
            replace_padded(&bytes, old, new.as_bytes())
        } else {
            String::from_utf8_lossy(&bytes).replace(&item.placeholder, &new).into_bytes()
        };
        fs::write(&path, out).map_err(|e| e.to_string())?;
        // A Mac runs a changed program only once it is signed again (with no identity, as the package was).
        #[cfg(target_os = "macos")]
        if item.binary {
            let _ = Command::new("/usr/bin/codesign").args(["--force", "--sign", "-"]).arg(&path).status();
        }
    }
    Ok(())
}

/// In every zero-ended string of `bytes` that holds `old`, `old` becomes `new` and the string keeps its length.
fn replace_padded(bytes: &[u8], old: &[u8], new: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    let mut at = 0;
    while let Some(found) = out[at..].windows(old.len()).position(|w| w == old).map(|p| p + at) {
        let end = out[found..].iter().position(|&b| b == 0).map_or(out.len(), |p| found + p);
        let mut piece = out[found..end].to_vec();
        let mut replaced = Vec::with_capacity(piece.len());
        let mut i = 0;
        while i < piece.len() {
            if piece[i..].starts_with(old) {
                replaced.extend_from_slice(new);
                i += old.len();
            } else {
                replaced.push(piece[i]);
                i += 1;
            }
        }
        replaced.resize(piece.len(), 0);
        piece.copy_from_slice(&replaced);
        out[found..end].copy_from_slice(&piece);
        at = end.max(found + 1);
        if at >= out.len() {
            break;
        }
    }
    out
}

/// Takes the files the solver needs out of its downloads into `folder`, which will become `place`.
fn unpack(downloads: &[PathBuf], how: &Unpack, program: &str, folder: &Path, place: &Path) -> Result<(), String> {
    let first = downloads.first().ok_or("nothing downloaded")?;
    match how {
        Unpack::Program => fs::rename(first, folder.join(program)).map_err(|e| e.to_string())?,
        Unpack::One(member) => {
            let mut zip = zip::ZipArchive::new(fs::File::open(first).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let mut entry = zip.by_name(member).map_err(|e| format!("{member}: {e}"))?;
            let mut out = fs::File::create(folder.join(program)).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
        Unpack::Tree { prefix, keep } => {
            let mut zip = zip::ZipArchive::new(fs::File::open(first).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            for i in 0..zip.len() {
                let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
                if entry.is_dir() {
                    continue;
                }
                let name = entry.name().replace('\\', "/");
                let Some(rest) = name.strip_prefix(prefix) else { continue };
                if !keep.iter().any(|k| rest.starts_with(k)) {
                    continue;
                }
                let rel = safe_relative(rest).ok_or_else(|| format!("{name}: not a plain path"))?;
                let target = folder.join(rel);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            }
        }
        Unpack::Conda => {
            let (mut links, mut placeholders) = (Vec::new(), Vec::new());
            for file in downloads {
                unpack_conda(file, folder, &mut links, &mut placeholders)?;
            }
            make_links(folder, &links)?;
            fill_placeholders(folder, place, &placeholders)?;
        }
        Unpack::Flatpak { .. } => return Err("not a download".into()),
    }
    let exe = folder.join(program);
    if !exe.is_file() {
        return Err(format!("{program}: not in the download"));
    }
    make_runnable(&exe)
}

/// Puts a finished folder in the place of an old one: a rename happens or does not, so if the
/// old one is in use it simply stays, whole.
fn swap_in(new: &Path, place: &Path) -> Result<(), String> {
    let name = place.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    let old = place.with_file_name(format!(".old-{name}"));
    let _ = fs::remove_dir_all(&old);
    if place.exists() {
        fs::rename(place, &old).map_err(|e| tr!("사용 중이라 바꿀 수 없습니다: {e}", "In use, could not be replaced: {e}"))?;
    }
    if let Err(error) = fs::rename(new, place) {
        let _ = fs::rename(&old, place);
        return Err(error.to_string());
    }
    let _ = fs::remove_dir_all(&old);
    Ok(())
}

/// Runs the system's Flatpak (for this user), its output kept for the error.
fn flatpak(args: &[&str]) -> Result<(), String> {
    let exe = crate::solver::find_program("flatpak").ok_or_else(|| tr!("Flatpak이 없습니다. 배포판의 패키지 관리자로 flatpak을 설치하세요.", "Flatpak is missing: install flatpak with your distribution's package manager."))?;
    let out = Command::new(exe).args(args).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
    Err(tr!("Flatpak 오류: {text}", "Flatpak failed: {text}"))
}

/// The script that runs a Flatpak application's command in the job folder (shared with the sandbox, read and write).
fn flatpak_script(app: &str, command: &str) -> String {
    format!("#!/bin/sh\n# Runs {command} of the Flatpak application {app} (Settings › Packages) in this folder.\nexec flatpak run --user --filesystem=\"$PWD\" --command={command} {app} \"$@\"\n")
}

/// Installs (or installs again) a solver program.
pub fn install_solver(app: &AppHandle, id: &str) -> Result<(), String> {
    let s = solver(id).ok_or_else(|| tr!("모르는 패키지입니다: {id}", "Unknown package: {id}"))?;
    let Some(b) = host_build(s) else {
        return Err(tr!("이 운영 체제용 빌드가 없습니다. 해석 프로그램을 직접 설치하고 경로를 지정하세요.", "There is no build for this system: install the solver yourself and give its path."));
    };
    let _busy = Busy::take(s.id)?;
    let root = dir(app)?;
    let partial = root.join(format!("{}.partial", s.id));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let place = root.join(s.id);
    let result = (|| {
        if let Unpack::Flatpak { app: flat, command } = b.unpack {
            progress(app, s.id, "install", 0, 0);
            flatpak(&["remote-add", "--user", "--if-not-exists", "flathub", FLATHUB])?;
            flatpak(&["install", "--user", "--noninteractive", "-y", "flathub", flat])?;
            let script = partial.join(b.program);
            fs::write(&script, flatpak_script(flat, command)).map_err(|e| e.to_string())?;
            make_runnable(&script)?;
        } else {
            let downloads_dir = root.join(format!(".{}.download", s.id));
            let _ = fs::remove_dir_all(&downloads_dir);
            let total = b.download_bytes();
            let mut before = 0;
            let mut files = Vec::new();
            let fetched = b.parts.iter().enumerate().try_for_each(|(i, part)| {
                let file = downloads_dir.join(format!("{i}"));
                download(app, s.id, part.url, part.sha256, &file, Span { before, total })?;
                before += part.bytes;
                files.push(file);
                Ok::<(), String>(())
            });
            let unpacked = fetched.and_then(|()| {
                progress(app, s.id, "unpack", 0, 1);
                unpack(&files, &b.unpack, b.program, &partial, &place)
            });
            let _ = fs::remove_dir_all(&downloads_dir);
            unpacked?;
        }
        fs::write(partial.join("version.txt"), b.version).map_err(|e| e.to_string())?;
        swap_in(&partial, &place)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&partial);
    }
    progress(app, s.id, if result.is_ok() { "done" } else { "error" }, 1, 1);
    result
}

/// Installs (or installs again) one Python wheel of the built-in Python's release.
pub fn install_wheel(app: &AppHandle, file: &str, sha256: &str) -> Result<(), String> {
    if !wheel_name_ok(file) || sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(tr!("패키지 이름이 올바르지 않습니다: {file}", "Not a package file: {file}"));
    }
    let _busy = Busy::take(file)?;
    let python = dir(app)?.join("python");
    let part = python.join(format!(".{file}.part"));
    let url = format!("https://cdn.jsdelivr.net/pyodide/v{PYODIDE_VERSION}/full/{file}");
    let result = download(app, file, &url, sha256, &part, Span { before: 0, total: 0 }).and_then(|()| {
        let target = python.join(file);
        let _ = fs::remove_file(&target);
        fs::rename(&part, &target).map_err(|e| e.to_string())
    });
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    progress(app, file, if result.is_ok() { "done" } else { "error" }, 1, 1);
    result
}

/// Deletes a solver (its id), one wheel (its file name) or every wheel ("python").
pub fn remove(app: &AppHandle, id: &str) -> Result<(), String> {
    let root = dir(app)?;
    let path = if let Some(s) = solver(id) {
        if is_busy(id) {
            return Err(tr!("내려받는 중이라 지울 수 없습니다: {id}", "Still downloading, cannot delete: {id}"));
        }
        // A Flatpak application goes with its folder (when it was installed: the folder has the script).
        if let Some(Build { unpack: Unpack::Flatpak { app: flat, .. }, program, .. }) = host_build(s) {
            if root.join(id).join(program).is_file() {
                flatpak(&["uninstall", "--user", "--noninteractive", "-y", flat])?;
            }
        }
        root.join(id)
    } else if id == "python" {
        root.join("python")
    } else if wheel_name_ok(id) {
        root.join("python").join(id)
    } else {
        return Err(tr!("모르는 패키지입니다: {id}", "Unknown package: {id}"));
    };
    if is_busy(id) {
        return Err(tr!("내려받는 중이라 지울 수 없습니다: {id}", "Still downloading, cannot delete: {id}"));
    }
    let result = if path.is_dir() { fs::remove_dir_all(&path) } else if path.is_file() { fs::remove_file(&path) } else { Ok(()) };
    result.map_err(|e| tr!("지우지 못했습니다(사용 중일 수 있음): {e}", "Could not delete (it may be in use): {e}"))
}

/// The `myopencadpkg` scheme: `/python/<wheel>` from the package folder, for the page's Python.
pub fn serve(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let reply = |status: u16, body: Vec<u8>, kind: &str| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
            .body(body)
            .unwrap_or_default()
    };
    let name = path.trim_start_matches('/').strip_prefix("python/").unwrap_or("");
    if !wheel_name_ok(name) {
        return reply(404, Vec::new(), "text/plain");
    }
    match dir(app).and_then(|root| fs::read(root.join("python").join(name)).map_err(|e| e.to_string())) {
        Ok(bytes) => reply(200, bytes, "application/octet-stream"),
        Err(_) => reply(404, Vec::new(), "text/plain"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wheel_names_stay_inside_the_folder() {
        assert!(wheel_name_ok("numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl"));
        assert!(wheel_name_ok("sympy-1.14.0-py3-none-any.whl"));
        assert!(!wheel_name_ok("../evil.whl"));
        assert!(!wheel_name_ok("a/b.whl"));
        assert!(!wheel_name_ok("a\\b.whl"));
        assert!(!wheel_name_ok(".numpy.whl.part"));
        assert!(!wheel_name_ok("numpy.exe"));
        assert!(!wheel_name_ok(""));
    }

    #[test]
    fn archive_paths_stay_inside_the_folder() {
        assert_eq!(safe_relative("bin/a.exe"), Some(PathBuf::from("bin").join("a.exe")));
        assert_eq!(safe_relative("share\\x\\y.txt"), Some(PathBuf::from("share").join("x").join("y.txt")));
        assert_eq!(safe_relative("../a"), None);
        assert_eq!(safe_relative("bin/../../a"), None);
        assert_eq!(safe_relative("C:/a"), None);
        assert_eq!(safe_relative(""), None);
    }

    #[test]
    fn a_new_folder_replaces_the_old_one_whole() {
        let base = std::env::temp_dir().join(format!("myopencad-pkg-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (new, place) = (base.join("new"), base.join("place"));
        fs::create_dir_all(&new).unwrap();
        fs::create_dir_all(&place).unwrap();
        fs::write(new.join("a.txt"), "new").unwrap();
        fs::write(place.join("b.txt"), "old").unwrap();
        swap_in(&new, &place).unwrap();
        assert_eq!(fs::read_to_string(place.join("a.txt")).unwrap(), "new");
        assert!(!place.join("b.txt").exists() && !new.exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_tree_keeps_only_what_the_solver_needs() {
        let base = std::env::temp_dir().join(format!("myopencad-pkg-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let zip_path = base.join("t.zip");
        {
            let mut z = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
            let o: zip::write::SimpleFileOptions = Default::default();
            for (name, text) in [("P/bin/run.exe", "x"), ("P/share/m/a.txt", "a"), ("P/compiler/huge.bin", "h"), ("other/bin/no.exe", "n")] {
                z.start_file(name, o).unwrap();
                z.write_all(text.as_bytes()).unwrap();
            }
            z.finish().unwrap();
        }
        let out = base.join("out");
        fs::create_dir_all(&out).unwrap();
        unpack(&[zip_path.clone()], &Unpack::Tree { prefix: "P/", keep: &["bin/", "share/"] }, "bin/run.exe", &out, &out).unwrap();
        assert!(out.join("bin").join("run.exe").is_file());
        assert!(out.join("share").join("m").join("a.txt").is_file());
        assert!(!out.join("compiler").exists() && !out.join("other").exists());
        let _ = fs::remove_dir_all(&base);
    }

    /// The real downloads unpack to a working folder. MYOPENCAD_PKG_DOWNLOADS is a folder with, per build to
    /// check, a folder `<id>-<os>-<arch>` holding its parts by file name (the last part of the address); the
    /// unpacked folder `<id>-<os>-<arch>.out` is left there to run (Linux builds through WSL, for instance).
    /// Run by hand: cargo test -- --ignored real_downloads
    #[test]
    #[ignore]
    fn real_downloads_unpack() {
        let Some(dl) = std::env::var_os("MYOPENCAD_PKG_DOWNLOADS").map(PathBuf::from) else { return };
        for s in &SOLVERS {
            for b in s.builds.iter().filter(|b| !b.parts.is_empty()) {
                let name = format!("{}-{}-{}", s.id, b.os, b.arch);
                let from = dl.join(&name);
                if !from.is_dir() {
                    continue;
                }
                let mut files = Vec::new();
                for part in b.parts {
                    let file = from.join(part.url.rsplit('/').next().unwrap());
                    let bytes = fs::read(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
                    let mut hasher = Sha256::new();
                    hasher.update(&bytes);
                    assert_eq!(hex(&hasher.finalize()), part.sha256, "{}", file.display());
                    assert_eq!(bytes.len() as u64, part.bytes, "{}", file.display());
                    // Program unpacking moves its file: work on a copy.
                    let copy = dl.join(format!(".{name}-{}", files.len()));
                    fs::copy(&file, &copy).unwrap();
                    files.push(copy);
                }
                let out = dl.join(format!("{name}.out"));
                let _ = fs::remove_dir_all(&out);
                fs::create_dir_all(&out).unwrap();
                unpack(&files, &b.unpack, b.program, &out, &out).unwrap();
                for f in &files {
                    let _ = fs::remove_file(f);
                }
                assert!(out.join(b.program).is_file(), "{name}");
                println!("{name}: {} bytes", size_of(&out));
            }
        }
    }

    #[test]
    fn a_placeholder_keeps_the_length_of_its_string() {
        let old = b"/build/placehold_placehold";
        let data = [b"x ".as_slice(), old, b"/lib:", old, b"/bin tail"].concat();
        let out = replace_padded(&data, old, b"/opt/p");
        assert_eq!(out.len(), data.len());
        let first = out[2..].split(|&b| b == 0).next().unwrap();
        assert_eq!(first, b"/opt/p/lib:/opt/p/bin");
        assert!(out.ends_with(b" tail"));
    }

    #[test]
    fn every_system_finds_its_build() {
        let inp = solver("solver-inp").unwrap();
        for (os, arch) in [("windows", "x86_64"), ("linux", "x86_64"), ("linux", "aarch64"), ("macos", "x86_64"), ("macos", "aarch64")] {
            assert!(build_for(inp, os, arch).is_some(), "{os} {arch}");
            assert!(build_for(solver("solver-bdf").unwrap(), os, arch).is_some(), "{os} {arch}");
        }
        let z88 = solver("solver-z88").unwrap();
        assert_eq!(build_for(z88, "macos", "aarch64").map(|b| b.arch), Some("x86_64"), "an ARM64 Mac runs the x86-64 build");
        assert!(build_for(z88, "linux", "aarch64").is_none());
        assert!(build_for(solver("solver-sif").unwrap(), "macos", "x86_64").is_none());
        assert!(matches!(build_for(solver("solver-sif").unwrap(), "linux", "x86_64").map(|b| &b.unpack), Some(Unpack::Flatpak { .. })));
        assert!(flatpak_script("fi.csc.Elmer", "ElmerSolver").contains("--filesystem=\"$PWD\" --command=ElmerSolver fi.csc.Elmer \"$@\""));
    }

    /// A conda package made here (zip of zstd tars) unpacks with its link, mode and placeholder.
    #[test]
    fn a_conda_package_unpacks() {
        let base = std::env::temp_dir().join(format!("myopencad-pkg-conda-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let tar_zst = |files: &[(&str, &[u8], Option<&str>)]| {
            let mut tar = tar::Builder::new(Vec::new());
            for (name, data, link) in files {
                let mut h = tar::Header::new_gnu();
                h.set_mode(0o755);
                if let Some(to) = link {
                    h.set_entry_type(tar::EntryType::Symlink);
                    h.set_size(0);
                    tar.append_link(&mut h, name, to).unwrap();
                } else {
                    h.set_size(data.len() as u64);
                    tar.append_data(&mut h, name, *data).unwrap();
                }
            }
            let raw = tar.into_inner().unwrap();
            ruzstd::encoding::compress_to_vec(raw.as_slice(), ruzstd::encoding::CompressionLevel::Fastest)
        };
        let holder = "/home/conda/feedstock_root/build_artifacts/x_placehold_placehold_placehold";
        let script = format!("#!/bin/sh\nexec {holder}/bin/ccx \"$@\"\n");
        let lib = [b"rpath\0".as_slice(), holder.as_bytes(), b"/lib\0end"].concat();
        let pkg = tar_zst(&[("bin/ccx", b"ELF", None), ("bin/run.sh", script.as_bytes(), None), ("lib/libx.so.1", &lib, None), ("lib/libx.so", b"", Some("libx.so.1"))]);
        let paths = json!({ "paths": [
            { "_path": "bin/run.sh", "prefix_placeholder": holder, "file_mode": "text" },
            { "_path": "lib/libx.so.1", "prefix_placeholder": holder, "file_mode": "binary" },
        ] })
        .to_string();
        let info = tar_zst(&[("info/paths.json", paths.as_bytes(), None), ("info/index.json", b"{}", None)]);
        let conda = base.join("p.conda");
        {
            let mut z = zip::ZipWriter::new(fs::File::create(&conda).unwrap());
            let o: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            z.start_file("metadata.json", o).unwrap();
            z.write_all(b"{\"conda_pkg_format_version\": 2}").unwrap();
            z.start_file("pkg-p-1-0.tar.zst", o).unwrap();
            z.write_all(&pkg).unwrap();
            z.start_file("info-p-1-0.tar.zst", o).unwrap();
            z.write_all(&info).unwrap();
            z.finish().unwrap();
        }
        let out = base.join("out");
        fs::create_dir_all(&out).unwrap();
        let place = PathBuf::from("/opt/myopencad/solver-inp");
        unpack(&[conda], &Unpack::Conda, "bin/ccx", &out, &place).unwrap();
        assert_eq!(fs::read(out.join("bin/ccx")).unwrap(), b"ELF");
        assert_eq!(fs::read_to_string(out.join("bin/run.sh")).unwrap(), "#!/bin/sh\nexec /opt/myopencad/solver-inp/bin/ccx \"$@\"\n");
        let patched = fs::read(out.join("lib/libx.so.1")).unwrap();
        assert_eq!(patched.len(), lib.len());
        assert!(patched.starts_with(b"rpath\0/opt/myopencad/solver-inp/lib\0"));
        assert!(out.join("lib/libx.so").exists(), "the link is made (or copied)");
        assert!(!out.join("info").exists(), "the package's own information is not unpacked");
        assert!(needed_to_run("lib/libgfortran.so.5") && !needed_to_run("include/arpack.h") && !needed_to_run("lib/libarpack.a"));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn a_packaged_solver_is_told_its_folder() {
        let home = PathBuf::from("C:/data/packages/solver-sif");
        let exe = home.join("bin").join("ElmerSolver.exe");
        assert_eq!(solver_env(&exe), Some(("ELMER_HOME", home.clone())));
        assert_eq!(solver_env(&PathBuf::from("C:/tools/bin/ElmerSolver.exe")), None, "a copy of the user's own is left alone");
        assert_eq!(solver_env(&PathBuf::from("C:/data/packages/solver-inp/ccx.exe")), None);
    }

    #[test]
    fn every_solver_is_pinned() {
        let mut formats = HashSet::new();
        for s in &SOLVERS {
            assert!(formats.insert(s.format), "one solver per format");
            for b in s.builds {
                assert_eq!(b.parts.is_empty(), matches!(b.unpack, Unpack::Flatpak { .. }), "{} {}", s.id, b.os);
                for part in b.parts {
                    assert_eq!(part.sha256.len(), 64, "{}", part.url);
                    assert!(part.sha256.chars().all(|c| c.is_ascii_hexdigit()), "{}", part.url);
                    assert!(part.url.starts_with("https://"), "{}", part.url);
                    assert!(part.bytes > 1000, "{}", part.url);
                }
                if matches!(b.unpack, Unpack::Conda) {
                    assert!(b.parts.iter().all(|p| p.url.ends_with(".conda")), "{} {} {}", s.id, b.os, b.arch);
                }
                assert_eq!(b.program.ends_with(".exe"), b.os == "windows", "{} {}", s.id, b.os);
            }
        }
        assert_eq!(hex(&[0, 15, 255]), "000fff");
    }
}
