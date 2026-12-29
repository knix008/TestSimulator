// `npm run build:trellis` (Windows): builds the TRELLIS.2 program that comes
// with the app — trellis.cpp at a fixed commit, with NVIDIA's compiler taken
// as plain ZIP files (nothing is installed on the computer) — and puts it in
// engine/runtimes/trellis-win. Only the program itself is kept (3 MB): its
// libraries (ggml, 220 MB and more, and NVIDIA's) are downloaded by the engine
// from the published build of the same ggml when they are first needed
// (scripts/pin-catalog.mjs). Needs Visual Studio's C++ tools, CMake, Ninja and
// git; 6 GB in build/trellis.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = process.env.TRELLIS_WORK || path.join(root, 'build', 'trellis');
const OUT = path.join(root, 'engine', 'runtimes', 'trellis-win');
const REPO = 'https://github.com/pwilkin/trellis.cpp';
const COMMIT = '6b9d57fb556641497e5b1e09a4b6b021e9c551c5';           // v0.9.1
const CUDA = 'https://developer.download.nvidia.com/compute/cuda/redist/';
const PARTS = ['cccl', 'cuda_crt', 'cuda_cudart', 'cuda_nvcc', 'libnvvm', 'cuda_nvml_dev', 'libcublas'];
// The GPU code is not kept (see above), so one kind is enough here.
const ARCHS = '89-real';

const run = (cmd, args, opt = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opt });

async function main() {
  if (process.platform !== 'win32') throw new Error('This build is for Windows; other systems use the published program.');
  fs.mkdirSync(WORK, { recursive: true });
  const src = path.join(WORK, 'src');
  if (!fs.existsSync(src)) {
    run('git', ['clone', '--filter=blob:none', REPO, src]);
    run('git', ['-C', src, 'checkout', COMMIT]);
    run('git', ['-C', src, 'submodule', 'update', '--init', '--recursive']);
  }
  const kit = path.join(WORK, 'cuda');
  if (!fs.existsSync(path.join(kit, 'bin', 'nvcc.exe'))) {
    const list = await (await fetch(`${CUDA}redistrib_13.5.1.json`)).json();
    for (const part of PARTS) {
      const a = list[part]['windows-x86_64'];
      const zip = path.join(WORK, path.basename(a.relative_path));
      console.log(`[trellis] ${path.basename(zip)}`);
      const data = Buffer.from(await (await fetch(CUDA + a.relative_path)).arrayBuffer());
      if (createHash('sha256').update(data).digest('hex') !== a.sha256) throw new Error(`${part}: the checksum does not match.`);
      fs.writeFileSync(zip, data);
      const out = path.join(WORK, 'unpacked');
      fs.mkdirSync(out, { recursive: true });
      run(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', zip, '-C', out]);
      fs.cpSync(path.join(out, path.basename(zip, '.zip')), kit, { recursive: true });
      fs.rmSync(out, { recursive: true });
      fs.rmSync(zip);
    }
  }
  const vswhere = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath']).toString().trim();
  const bat = path.join(WORK, 'build.bat');
  fs.writeFileSync(bat, [
    '@echo off',
    `call "${vs}\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul`,
    `set "PATH=${kit}\\bin;%PATH%"`,
    `set "CUDA_PATH=${kit}"`,
    `set "CUDACXX=${kit}\\bin\\nvcc.exe"`,
    `cd /d "${src}"`,
    'cmake -S . -B ..\\build -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON '
      + `-DGGML_CUDA=ON "-DCUDAToolkit_ROOT=${kit}" "-DCMAKE_CUDA_ARCHITECTURES=${ARCHS}" || exit /b 1`,
    'cmake --build ..\\build --target trellis-cli --parallel || exit /b 1',
  ].join('\r\n'));
  run(path.join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/c', bat]);

  // The program and the licences.
  fs.mkdirSync(OUT, { recursive: true });
  for (const n of fs.readdirSync(OUT)) if (/\.(dll|exe)$/i.test(n)) fs.rmSync(path.join(OUT, n));
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const f of walk(path.join(WORK, 'build'))) {
    const n = path.basename(f).toLowerCase();
    if (n === 'trellis-cli.exe') fs.copyFileSync(f, path.join(OUT, path.basename(f)));
  }
  fs.copyFileSync(path.join(src, 'LICENSE'), path.join(OUT, 'LICENSE-trellis.cpp.txt'));
  fs.copyFileSync(path.join(src, 'thirdparty', 'ggml', 'LICENSE'), path.join(OUT, 'LICENSE-ggml.txt'));
  for (const n of fs.readdirSync(OUT)) console.log(`[trellis] ${n.padEnd(28)} ${(fs.statSync(path.join(OUT, n)).size / 1e6).toFixed(1).padStart(7)} MB`);
}

main().catch((err) => { console.error(`[trellis] ${err.message}`); process.exit(1); });
