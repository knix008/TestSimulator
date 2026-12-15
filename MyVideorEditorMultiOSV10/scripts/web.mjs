// npm run page [-- --desktop]: the web build (dist/). The sources are copied as they are — the browser
// loads ES modules itself, nothing is bundled — plus buildinfo.js and the documents. The desktop app
// carries dist/ inside (tauri.conf.json build.frontendDist), without the sample media: those are
// resources beside the program.
import fs from 'node:fs';
import path from 'node:path';
import { at, buildInfo, copyDir, main } from './lib.mjs';
import { buildDocs } from './docs.mjs';

export const DOC_PAGES = ['UsersGuide.html', 'UsersGuide.en.html', 'Tutorial.html', 'Tutorial.en.html'];

export function buildPage({ desktop = false, quiet = false } = {}) {
  const dist = at('dist');
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  let n = 3;
  fs.copyFileSync(at('index.html'), path.join(dist, 'index.html'));
  fs.copyFileSync(at('assets', 'icon-256.png'), path.join(dist, 'assets', 'icon-256.png'));
  n += copyDir(at('src'), path.join(dist, 'src'));
  n += copyDir(at('public'), dist);
  if (!desktop) n += copyDir(at('samples', 'media'), path.join(dist, 'samples', 'media'));
  if (!DOC_PAGES.every((page) => fs.existsSync(at('docs', page)))) buildDocs({ quiet: true });
  fs.mkdirSync(path.join(dist, 'docs'), { recursive: true });
  for (const page of DOC_PAGES) { fs.copyFileSync(at('docs', page), path.join(dist, 'docs', page)); n += 1; }
  n += copyDir(at('docs', 'images'), path.join(dist, 'docs', 'images'));
  fs.writeFileSync(path.join(dist, 'buildinfo.js'), buildInfo('production'));
  if (!quiet) console.log(`[web] dist/: ${n} files${desktop ? ', for the desktop app (no sample media)' : ''}`);
  return n;
}

main(import.meta.url, () => buildPage({ desktop: process.argv.includes('--desktop') }));
