// The function list of a code file (left panel › Outline): classes, functions and methods found line by
// line with patterns per language (as a function-list parser does), each with its line and nesting level.
// Comments and strings that look like definitions are mostly skipped by the patterns' anchors.

const IDENT = '[A-Za-z_$][\\w$]*';

// [kind, regex (group 1 = name)] per language family. kind: 'class' | 'function' | 'method' | 'section' | 'key'.
const RULES = {
  js: [
    ['class', new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+(${IDENT})`)],
    ['class', new RegExp(`^\\s*(?:export\\s+)?(?:interface|type|enum)\\s+(${IDENT})`)],
    ['function', new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${IDENT})`)],
    ['function', new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+(${IDENT})\\s*(?::[^=]+)?=\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]+)?=>|${IDENT}\\s*=>)`)],
    ['method', new RegExp(`^\\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\\s+)*(?!if\\b|for\\b|while\\b|switch\\b|catch\\b|return\\b|function\\b)(${IDENT})\\s*\\([^)]*\\)\\s*(?::\\s*[^{]+)?\\{\\s*$`)],
  ],
  python: [
    ['class', /^\s*class\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/],
  ],
  c: [
    ['class', /^\s*(?:template\s*<[^>]*>\s*)?(?:class|struct|union|enum(?:\s+class)?)\s+([A-Za-z_]\w*)\s*(?:[:{]|$)/],
    ['class', /^\s*namespace\s+([A-Za-z_][\w:]*)/],
    ['function', /^\s*(?!if\b|for\b|while\b|switch\b|return\b|else\b|do\b)(?:[\w:<>,*&~\s]+?\s+[*&]*)?([A-Za-z_~][\w:~]*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{?\s*$/],
  ],
  java: [
    ['class', /^\s*(?:(?:public|private|protected|static|final|abstract|sealed|partial|internal)\s+)*(?:class|interface|enum|record|struct)\s+([A-Za-z_]\w*)/],
    ['method', /^\s*(?:(?:public|private|protected|static|final|abstract|synchronized|native|override|virtual|async|internal|sealed|extern|unsafe|new)\s+)+[\w<>[\],.?\s]+?\s+([A-Za-z_]\w*)\s*\([^;]*$/],
  ],
  go: [
    ['class', /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/],
    ['function', /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
  ],
  rust: [
    ['class', /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union|mod)\s+([A-Za-z_]\w*)/],
    ['class', /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([A-Za-z_][\w:]*)/],
    ['function', /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)/],
  ],
  php: [
    ['class', /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/],
    ['function', /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?([A-Za-z_]\w*)/],
  ],
  ruby: [
    ['class', /^\s*(?:class|module)\s+([A-Z][\w:]*)/],
    ['function', /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/],
  ],
  shell: [
    ['function', /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)\s*\{?/],
    ['function', /^\s*function\s+([A-Za-z_][\w-]*)/],
  ],
  powershell: [['function', /^\s*function\s+([A-Za-z_][\w-]*)/i], ['class', /^\s*class\s+([A-Za-z_]\w*)/i]],
  css: [['key', /^\s*([^\s{}@][^{}]*?)\s*\{\s*$/], ['section', /^\s*(@(?:media|supports|keyframes|layer|container)[^{]*)\{/]],
  sql: [['function', /^\s*create\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|trigger|index)\s+(?:if\s+not\s+exists\s+)?([\w."[\]`]+)/i]],
  ini: [['section', /^\s*\[([^\]]+)\]/]],
  yaml: [['key', /^([A-Za-z_][\w.-]*)\s*:/]],
  lua: [['function', /^\s*(?:local\s+)?function\s+([\w.:]+)/]],
  kotlin: [['class', /^\s*(?:(?:data|sealed|abstract|open|enum|inner|private|internal|public)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/], ['function', /^\s*(?:(?:private|public|internal|protected|override|suspend|inline|open)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)/]],
  swift: [['class', /^\s*(?:(?:public|private|internal|open|final)\s+)*(?:class|struct|enum|protocol|extension|actor)\s+([A-Za-z_]\w*)/], ['function', /^\s*(?:(?:public|private|internal|open|static|override|mutating|@\w+)\s+)*func\s+([A-Za-z_]\w*)/]],
};

const BY_EXT = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  py: 'python', pyw: 'python',
  c: 'c', h: 'c', cpp: 'c', cc: 'c', cxx: 'c', hpp: 'c', hh: 'c', hxx: 'c', ino: 'c', m: 'c',
  java: 'java', cs: 'java', scala: 'java', dart: 'java',
  go: 'go', rs: 'rust', php: 'php', rb: 'ruby',
  sh: 'shell', bash: 'shell', zsh: 'shell', ksh: 'shell', ps1: 'powershell', psm1: 'powershell',
  css: 'css', scss: 'css', less: 'css', sass: 'css',
  sql: 'sql', ini: 'ini', cfg: 'ini', conf: 'ini', toml: 'ini', properties: 'ini', reg: 'ini', inf: 'ini',
  yml: 'yaml', yaml: 'yaml', lua: 'lua', kt: 'kotlin', kts: 'kotlin', swift: 'swift',
};

/** The rule family for a file name (null: no function list). */
export function codeFamily(name) {
  const ext = /\.([^.\\/]+)$/.exec(String(name ?? '').toLowerCase())?.[1];
  return BY_EXT[ext] ?? null;
}

// Words that open a statement, never a definition's name.
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'do', 'new', 'delete', 'sizeof', 'throw', 'case', 'with', 'elif', 'until', 'foreach', 'using', 'lock', 'fixed', 'typeof', 'await', 'yield']);

const COMMENT = /^\s*(?:\/\/|#(?!\[)|--|;|\*|\/\*|<!--|%|')/;

/**
 * The function list: [{ text, line, level, kind }]. level: 1 for top-level definitions, deeper for those
 * indented inside a class (by indentation), the same shape as the Markdown outline.
 */
export function codeOutline(text, name, family = codeFamily(name)) {
  const rules = RULES[family];
  if (!rules) return [];
  const lines = String(text ?? '').split(/\r\n?|\n/);
  const out = [];
  const stack = []; // indents of open classes
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || (family !== 'ini' && family !== 'css' && family !== 'yaml' && COMMENT.test(line))) continue;
    if (family === 'c' && /^\s*(?:#|else\b|return\b)|;\s*$/.test(line)) continue;
    for (const [kind, re] of rules) {
      const m = re.exec(line);
      if (!m || KEYWORDS.has(m[1].trim())) continue;
      const indent = line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
      // Methods only count inside a class (a JS "foo() {" at top level is a call, not a definition).
      if (kind === 'method' && family === 'js' && !stack.length) break;
      const level = stack.length + 1;
      out.push({ text: m[1].trim().replace(/\s+/g, ' ').slice(0, 80), line: i + 1, level, kind });
      if (kind === 'class') stack.push(indent);
      break;
    }
  }
  return out.slice(0, 2000);
}
