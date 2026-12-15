// The desktop app runs the same cases as the web build: tabs, panel folding, alignment, samples, the
// tools and the editor's helpers. (Its popups are windows of their own.)
import { cases as tools } from './tools.suite.mjs';
import { cases as web } from './web.suite.mjs';

import { cases as clips } from './clips.suite.mjs';

export const cases = [...web, ...tools, ...clips.filter((c) => !c.webOnly)];
