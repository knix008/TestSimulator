#!/usr/bin/env node
// Writes engine/mymeshmaker/catalog.json: the programs and weights the engine
// downloads on demand, pinned to a release / commit with size and SHA-256 as
// the publishers' own APIs give them. Run by hand to move to newer versions.
import fs from 'node:fs';

const OUT = new URL('../engine/mymeshmaker/catalog.json', import.meta.url);
const get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };

const RUNTIMES = {
  'trellis-cpp': { repo: 'pwilkin/trellis.cpp', tag: 'v0.8.1', program: 'trellis-cli', builds: {
    'win-cuda': ['trellis-cuda12-windows-x64.zip'], 'linux-cuda': ['trellis-cuda12-linux-x64.tar.gz'],
  } },
  'sd-cpp': { repo: 'leejet/stable-diffusion.cpp', tag: 'master-1352-400a530', program: 'sd-cli', builds: {
    'win-cuda': ['sd-master-400a530-bin-win-cuda12-x64.zip', 'cudart-sd-bin-win-cu12-x64.zip'],
    'win-cpu': ['sd-master-400a530-bin-win-cpu-x64.zip'],
    'linux-cuda': ['sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip'],
    'linux-cpu': ['sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip'],
    'mac-arm': ['sd-master-400a530-bin-Darwin-macOS-26.7.3-arm64.zip'],
  } },
};
const T = 'ilintar/trellis2-gguf';
const q8 = (n) => [T, `q8/${n}.gguf`];
const WEIGHTS = {
  'trellis2-512': { folder: 'trellis2-q8', files: [q8('dinov3'), q8('ss_flow'), q8('ss_dec'), q8('shape_flow_512'), q8('shape_dec'), q8('tex_flow_512'), q8('tex_dec')] },
  'trellis2-1024': { folder: 'trellis2-q8', files: [q8('shape_flow_1024'), q8('tex_flow_1024')] },
  'trellis2-encoder': { folder: 'trellis2-q8', files: [[T, 'shape_enc.gguf']] },
  'flux2-klein': { folder: 'flux2-klein', files: [
    ['leejet/FLUX.2-klein-4B-GGUF', 'flux-2-klein-4b-Q4_0.gguf'],
    ['unsloth/Qwen3-4B-GGUF', 'Qwen3-4B-Q4_K_M.gguf'],
    ['black-forest-labs/FLUX.2-klein-4B', 'vae/diffusion_pytorch_model.safetensors', 'flux2-vae.safetensors'],
  ] },
  'da3-base': { folder: 'da3-base', files: [['depth-anything/DA3-BASE', 'model.safetensors'], ['depth-anything/DA3-BASE', 'config.json']] },
};

const out = { runtimes: {}, weights: {} };
for (const [name, r] of Object.entries(RUNTIMES)) {
  const rel = await get(`https://api.github.com/repos/${r.repo}/releases/tags/${r.tag}`);
  const builds = {};
  for (const [key, files] of Object.entries(r.builds)) {
    builds[key] = files.map((f) => {
      const a = rel.assets.find((x) => x.name === f);
      if (!a) throw new Error(`${name}: ${f} is not in ${r.tag}`);
      return { name: f, size: a.size, sha256: (a.digest || '').replace('sha256:', '') };
    });
  }
  out.runtimes[name] = { version: r.tag, program: r.program, base: `https://github.com/${r.repo}/releases/download/${r.tag}`, builds };
}
// The newer trellis.cpp this project builds itself for Windows (scripts/
// build-trellis.mjs → engine/runtimes/trellis-win): it can also texture a
// finished mesh and reduce faces. Only the program itself (3 MB) comes with the
// app; ggml and NVIDIA's libraries are those of the published v0.8.1, which is
// built from the same ggml commit (f8697b33). Moving either version: check that
// `git ls-tree <commit> thirdparty/ggml` still gives the same commit for both.
const base = await get('https://api.github.com/repos/pwilkin/trellis.cpp/releases/tags/v0.8.1');
const libs = base.assets.find((a) => a.name === 'trellis-cuda-windows-x64.zip');
out.runtimes['trellis-cpp-new'] = {
  version: 'v0.9.1-6b9d57fb5', program: 'trellis-cli', bundled: 'trellis-win', minDriver: 580, base: '',
  builds: { 'win-cuda': [{ name: libs.name, url: libs.browser_download_url, size: libs.size, sha256: libs.digest.replace('sha256:', '') }] },
};
const repos = {};
for (const [name, w] of Object.entries(WEIGHTS)) {
  out.weights[name] = { folder: w.folder, files: [] };
  for (const [repo, file, as] of w.files) {
    repos[repo] ||= await get(`https://huggingface.co/api/models/${repo}?blobs=true`);
    const s = repos[repo].siblings.find((x) => x.rfilename === file);
    if (!s) throw new Error(`${repo}: no ${file}`);
    out.weights[name].files.push({ repo, commit: repos[repo].sha, file, ...(as ? { as } : {}), size: s.size, sha256: s.lfs?.sha256 || '' });
  }
}
fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
console.log('catalog.json written');
