// Copies what the programs and the start screen share from one source:
//   shared/suite.js            → apps/docs/src/suite/, apps/chart/src/suite/, apps/speech/src/js/suite/, apps/diagram/src/suite/
//   shared/suite.js, apps/docs/src/themes.js, flags.js → launcher/ (the start screen uses the documents
//                                function's theme list and the language flags)
//   assets/icon.png, launcher/img/icon.png → each function's icon files (one program, one icon)
// `npm test` (static) fails when a copy differs from its source.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const COPIES = [
  ['shared/suite.js', 'apps/docs/src/suite/suite.js'],
  ['shared/suite.js', 'apps/chart/src/suite/suite.js'],
  ['shared/suite.js', 'apps/speech/src/js/suite/suite.js'],
  ['shared/suite.js', 'apps/diagram/src/suite/suite.js'],
  ['shared/suite.js', 'launcher/suite.js'],
  ['apps/docs/src/themes.js', 'launcher/themes.js'],
  // suite.js names the theme in the status bar: the theme list beside each copy.
  ['apps/docs/src/themes.js', 'apps/docs/src/suite/themes.js'],
  ['apps/docs/src/themes.js', 'apps/chart/src/suite/themes.js'],
  ['apps/docs/src/themes.js', 'apps/diagram/src/suite/themes.js'],
  ['apps/docs/src/flags.js', 'launcher/flags.js'],
  // The presentations function paints its window with the shared theme's colours (one palette for the program).
  ['apps/docs/src/themes.js', 'apps/speech/src/js/suite/themes.js'],
  // …and draws its menus and tool bars with the program's line icons (editor/suiteIcons.js).
  ['apps/docs/src/icons.js', 'apps/speech/src/js/suite/line/icons.js'],
  ['apps/docs/src/icons-doc.js', 'apps/speech/src/js/suite/line/icons-doc.js'],
  ['apps/docs/src/icon-tones.js', 'apps/speech/src/js/suite/line/icon-tones.js'],
  // One program: every function shows MyOfficeWorks' icon in its title row, about box and windows.
  ...['docs', 'chart', 'diagram'].flatMap((id) => [
    ['assets/icon.png', `apps/${id}/assets/icon.png`],
    ['assets/icon.png', `apps/${id}/public/icon.png`],
    ['launcher/img/icon.png', `apps/${id}/assets/icon-256.png`],
  ]),
  ['launcher/img/icon.png', 'apps/speech/assets/icon.png'],
];

export function syncShared({ quiet = false } = {}) {
  let changed = 0;
  for (const [from, to] of COPIES) {
    const source = fs.readFileSync(path.join(root, from));
    const target = path.join(root, to);
    let same = false;
    try { same = fs.readFileSync(target).equals(source); } catch { /* missing */ }
    if (same) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
    changed += 1;
    if (!quiet) console.log(`[sync] ${from} → ${to}`);
  }
  if (!quiet) console.log(changed ? `[sync] ${changed} file(s) copied` : '[sync] the copies are up to date');
  return changed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) syncShared();
