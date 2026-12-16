import burner from './burner.js';
import converter from './converter.js';
import editor from './editor.js';
import more from './more.js';
import packs from './packs.js';
import pdf from './pdf.js';
import photo from './photo.js';
import player from './player.js';
import recorder from './recorder.js';

export const PAIRS = { ...converter, ...recorder, ...burner, ...player, ...pdf, ...packs, ...photo, ...editor, ...more };
