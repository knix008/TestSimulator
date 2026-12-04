// Data for Notepad++-style workspace tools, without any UI:
//   sessions   File › Save session / Load session (*.mtsession, JSON: the open files and the active one)
//   projects   the left panel's Projects tab (named lists of files and folders, *.mtproj to share one)
//   clipboard  the right panel's Clipboard history (texts copied while the program runs)
//   ascii      the right panel's character code table (0–255, Notepad++'s ASCII Codes Insertion Panel)

// ───────────────────────── sessions

export const SESSION_EXT = 'mtsession';

/** A session file's text for the documents that are files (untitled ones cannot be reopened). */
export function sessionText(docs, activeId) {
  const files = docs.filter((d) => d.path && !d.web).map((d) => ({ path: d.path, kind: d.kind, ...(d.id === activeId ? { active: true } : {}) }));
  return `${JSON.stringify({ app: 'MyTextMaster', type: 'session', version: 1, files }, null, 2)}\n`;
}

/** The files of a session file: [{ path, kind, active }]. Throws on anything that is not one. */
export function parseSession(text) {
  const data = JSON.parse(String(text));
  if (!data || data.type !== 'session' || !Array.isArray(data.files)) throw new Error('not a MyTextMaster session');
  return data.files.filter((f) => f && typeof f.path === 'string' && f.path).map((f) => ({ path: f.path, kind: typeof f.kind === 'string' ? f.kind : null, active: f.active === true }));
}

// ───────────────────────── projects

export const PROJECT_EXT = 'mtproj';
const PROJECTS_KEY = 'mytextmaster.projects';

const cleanItem = (item) => (item && typeof item.path === 'string' && item.path ? { path: item.path, dir: item.dir === true } : null);
const cleanProject = (p, index) => (p && typeof p.name === 'string' ? { id: typeof p.id === 'string' ? p.id : `p${Date.now().toString(36)}${index}`, name: p.name.slice(0, 120) || 'Project', open: p.open !== false, items: (Array.isArray(p.items) ? p.items : []).map(cleanItem).filter(Boolean) } : null);

export function loadProjects(storage) {
  try {
    const value = JSON.parse(storage?.getItem(PROJECTS_KEY) ?? '[]');
    return Array.isArray(value) ? value.map(cleanProject).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function storeProjects(storage, projects) {
  try { storage?.setItem(PROJECTS_KEY, JSON.stringify(projects)); } catch { /* private mode */ }
}

let counter = 0;
export const newProject = (name) => ({ id: `p${Date.now().toString(36)}${(counter += 1)}`, name, open: true, items: [] });

/** The project with paths added (no duplicates, files and folders keep their order). */
export function addToProject(project, entries) {
  const have = new Set(project.items.map((i) => i.path.toLowerCase()));
  const items = [...project.items];
  for (const e of entries) {
    const item = cleanItem(e);
    if (item && !have.has(item.path.toLowerCase())) { items.push(item); have.add(item.path.toLowerCase()); }
  }
  return { ...project, items };
}

export const removeFromProject = (project, path) => ({ ...project, items: project.items.filter((i) => i.path !== path) });

/** A project file's text (one project, shareable). */
export const projectText = (project) => `${JSON.stringify({ app: 'MyTextMaster', type: 'project', version: 1, name: project.name, items: project.items }, null, 2)}\n`;

/** A project read from a project file (a new id). Throws on anything that is not one. */
export function parseProject(text) {
  const data = JSON.parse(String(text));
  if (!data || data.type !== 'project') throw new Error('not a MyTextMaster project');
  return addToProject(newProject(typeof data.name === 'string' && data.name ? data.name : 'Project'), Array.isArray(data.items) ? data.items : []);
}

// ───────────────────────── clipboard history

export const CLIP_MAX = 40;
const CLIP_MAX_CHARS = 200000;

/** The history with a newly copied text first (a repeat moves to the top; blanks and huge texts are skipped). */
export function pushClip(list, text) {
  const value = String(text ?? '');
  if (!value.trim() || value.length > CLIP_MAX_CHARS) return list;
  return [value, ...list.filter((v) => v !== value)].slice(0, CLIP_MAX);
}

/** One line to show for a copied text. */
export const clipPreview = (text, max = 80) => {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

// ───────────────────────── character code table (0–255)

const CONTROL = ['NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL', 'BS', 'TAB', 'LF', 'VT', 'FF', 'CR', 'SO', 'SI', 'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB', 'CAN', 'EM', 'SUB', 'ESC', 'FS', 'GS', 'RS', 'US'];
const ENTITIES = {
  34: 'quot', 38: 'amp', 60: 'lt', 62: 'gt',
  128: 'euro', 130: 'sbquo', 131: 'fnof', 132: 'bdquo', 133: 'hellip', 134: 'dagger', 135: 'Dagger', 136: 'circ', 137: 'permil', 138: 'Scaron', 139: 'lsaquo', 140: 'OElig', 142: 'Zcaron',
  145: 'lsquo', 146: 'rsquo', 147: 'ldquo', 148: 'rdquo', 149: 'bull', 150: 'ndash', 151: 'mdash', 152: 'tilde', 153: 'trade', 154: 'scaron', 155: 'rsaquo', 156: 'oelig', 158: 'zcaron', 159: 'Yuml',
};
const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
LATIN1.forEach((name, i) => { ENTITIES[160 + i] = name; });

/**
 * The 256 rows: { code, hex, char (what is inserted), shown (what the table shows), entity }. 128–159 are the
 * Windows-1252 letters (€ ‚ ƒ …) as in Notepad++ on Windows; their Unicode characters are inserted.
 */
// Windows-1252 at 0x80–0x9F (written out: some TextDecoders treat windows-1252 as Latin-1); the five
// unassigned bytes stay control characters.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

export function asciiRows() {
  return Array.from({ length: 256 }, (_, code) => {
    let char = String.fromCharCode(code);
    if (code >= 128 && code < 160) char = CP1252[code - 128];
    const control = code < 32 || code === 127 || (code >= 128 && code < 160 && char.charCodeAt(0) === code);
    const shown = code < 32 ? CONTROL[code] : code === 127 ? 'DEL' : code === 32 ? 'SP' : code === 160 ? 'NBSP' : control ? '—' : char;
    return { code, hex: code.toString(16).toUpperCase().padStart(2, '0'), char, shown, control, entity: ENTITIES[code] ? `&${ENTITIES[code]};` : '' };
  });
}
