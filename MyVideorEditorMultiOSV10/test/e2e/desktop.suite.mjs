// The desktop app runs the same cases as the web build: tabs, panel folding, alignment, samples, the
// tools and the editor's helpers. (Its popups are windows of their own.)
import { cases as tools } from './tools.suite.mjs';
import { cases as web } from './web.suite.mjs';

import { cases as clips } from './clips.suite.mjs';
import { cases as services } from './services.suite.mjs';
import { cases as recorder } from './recorder.suite.mjs';
import { cases as burner } from './burner.suite.mjs';
import { cases as packs } from './packs.suite.mjs';
import { cases as pdf } from './pdf.suite.mjs';
import { cases as people } from './people.suite.mjs';
import { cases as upload } from './upload.suite.mjs';

export const cases = [...web, ...tools, ...[...clips, ...services, ...recorder, ...burner, ...pdf, ...packs, ...people, ...upload].filter((c) => !c.webOnly)];
