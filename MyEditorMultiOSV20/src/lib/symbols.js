// What the properties panel shows about the symbol under the cursor: its kind
// (variable, function, method, class, parameter, property, type), where it is
// defined, the declaration, its type and value or the function's signature,
// the scope it lives in, and every place it occurs (reads and writes).
//
// Language-agnostic: it reads the Lezer syntax tree every CodeMirror language
// builds, through the node names those grammars use for names and
// definitions (JavaScript / TypeScript, Python, Java, C / C++, Go, Rust, PHP
// and the rest that follow the same naming). Without a usable tree it falls
// back to the word under the cursor and its whole-word occurrences.
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';

const NAME_NODES = new Set([
  'VariableDefinition', 'VariableName', 'PropertyDefinition', 'PropertyName', 'Definition', 'Identifier', 'DefName',
  'BoundIdentifier', 'TypeIdentifier', 'FieldIdentifier', 'TypeName', 'TypeDefinition', 'Name', 'ScopeIdentifier',
  'NamespaceIdentifier', 'FieldName', 'LabelName',
]);
// Always a definition, wherever it stands.
const DEF_NODES = new Set(['VariableDefinition', 'PropertyDefinition', 'Definition', 'DefName', 'BoundIdentifier', 'TypeDefinition']);
// A name that defines something only under one of these parents.
const DEF_PARENTS = {
  VariableName: /^(FunctionDefinition|ClassDefinition|ParamList|Parameter|LambdaParamList|ForStatement|VariableDeclarator|AssignStatement|AssignmentExpression)$/,   // Python, PHP
  Identifier: /^(InitDeclarator|FunctionDeclarator|ParameterDeclaration|Declaration|OptionalParameterDeclaration|PointerDeclarator|ReferenceDeclarator|ArrayDeclarator)$/,   // C / C++
  TypeIdentifier: /^(ClassSpecifier|StructSpecifier|UnionSpecifier|EnumSpecifier|StructItem|EnumItem|TraitItem|TypeItem|UnionItem|TypeDefinition|AliasDeclaration)$/,   // C++, Rust
  FieldIdentifier: /^(FieldDeclaration)$/,
  Name: /^(FunctionDefinition|ClassDeclaration|MethodDeclaration|InterfaceDeclaration|TraitDeclaration|EnumDeclaration)$/,   // PHP
};
const FUNC = /^(FunctionDeclaration|FunctionDefinition|FunctionDecl|FunctionItem|MethodDeclaration|MethodDecl|ArrowFunction|FunctionExpression|LambdaExpression|Lambda|ConstructorDeclaration|ClosureExpression|FunctionSignature)$/;
const CLASS = /^(ClassDeclaration|ClassDefinition|ClassSpecifier|StructSpecifier|StructItem|InterfaceDeclaration|TraitItem|TraitDeclaration|EnumDeclaration|EnumItem|EnumSpecifier|ClassExpression|ImplItem|RecordDeclaration|UnionSpecifier|UnionItem|ObjectExpression)$/;
const TYPELIKE = /^(InterfaceDeclaration|TypeAliasDeclaration|EnumDeclaration|EnumItem|EnumSpecifier|TraitItem|TraitDeclaration|TypeItem|TypeDefinition|AliasDeclaration|TypeSpec)$/;
const PARAM = /Param|FormalParameter|^Parameter/;
const PARAM_LIST = /^(ParamList|FormalParameters|ParameterList|Parameters|Parameter|LambdaParamList)$/;
const BODY = /^(Block|Body|CompoundStatement|ClassBody|DeclarationList|FieldDeclarationList|EnumBody|InterfaceBody|ImplBody)$/;
const DECL = /Declaration$|Declarator$|^(AssignStatement|AssignmentExpression|LetDeclaration|VarSpec|VarDecl|ConstSpec|ShortVarDecl|ConstDecl|StaticItem|ConstItem|LocalVariableDeclaration)$/;
const WRITE_PARENTS = /^(AssignmentExpression|AssignStatement|UpdateExpression|UpdateOp|AugmentedAssignment|IncDecStatement|CompoundAssignmentExpression|ShortVarDecl)$/;
const KEYWORDS = new Set(['const', 'let', 'var', 'function', 'class', 'def', 'fn', 'func', 'struct', 'enum', 'interface', 'type', 'trait', 'impl', 'static', 'public', 'private', 'protected', 'async', 'export', 'final', 'abstract', 'readonly', 'mut', 'pub']);

const IDENT = /^[$A-Za-z_À-￿][$\wÀ-￿]*$/;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

function treeOf(state) {
  // The whole document when that is quick; else what has been parsed so far.
  return ensureSyntaxTree(state, state.doc.length, 60) || syntaxTree(state);
}

/** The name node at `pos` (cursor just after a word counts too), or null. */
export function nameNodeAt(state, pos) {
  const tree = treeOf(state);
  for (const side of [1, -1]) {
    let n = tree.resolveInner(pos, side);
    // A name may be wrapped (PHP Parameter > VariableName): look one level down when the node itself is not a name.
    if (!NAME_NODES.has(n.name) && n.firstChild && n.firstChild.from === n.from && NAME_NODES.has(n.firstChild.name)) n = n.firstChild;
    if (NAME_NODES.has(n.name) && n.to - n.from <= 200 && n.from <= pos && pos <= n.to) return n;
  }
  return null;
}

function rootName(node) {
  let n = node;
  while (n.parent) n = n.parent;
  return n.name;
}

export function isDefinition(node) {
  if (DEF_NODES.has(node.name)) return true;
  const rule = DEF_PARENTS[node.name];
  const parent = node.parent;
  if (!rule || !parent || !rule.test(parent.name)) return false;
  // Python / PHP: in an assignment-like parent only the name on the left defines.
  if (node.name === 'VariableName' && /^(VariableDeclarator|AssignStatement)$/.test(parent.name)) return parent.firstChild && parent.firstChild.from === node.from;
  // An assignment expression defines only in PHP ($name); in JavaScript it writes to a variable declared elsewhere.
  if (node.name === 'VariableName' && parent.name === 'AssignmentExpression') return parent.firstChild && parent.firstChild.from === node.from && rootName(node) === 'Template';
  return true;
}

function isWrite(node) {
  const p = node.parent;
  if (!p) return false;
  if (isDefinition(node)) return true;
  if (WRITE_PARENTS.test(p.name)) return p.firstChild && p.firstChild.from === node.from;   // the left-hand side
  return false;
}

function ancestor(node, re, stopAt = null) {
  for (let n = node.parent; n; n = n.parent) {
    if (stopAt && n === stopAt) return null;
    if (re.test(n.name)) return n;
  }
  return null;
}

// The function or class a definition names, when the name is the one right under it (not a parameter or a local).
function ownerOf(node) {
  const p = node.parent;
  if (!p) return null;
  if (FUNC.test(p.name) || CLASS.test(p.name) || TYPELIKE.test(p.name)) return p;
  if (p.name === 'FunctionDeclarator' && p.parent && FUNC.test(p.parent.name)) return p.parent;   // C / C++
  if ((p.name === 'PropertyDefinition' || p.name === 'PropertyDeclaration') && p.parent && FUNC.test(p.parent.name)) return p.parent;
  return null;
}

/** The initializer of a variable declaration: the node after `=`, or null. */
function initializerOf(state, decl) {
  for (let c = decl.firstChild; c; c = c.nextSibling) {
    if (c.name === 'Equals' || c.name === '=' || c.name === 'AssignOp' || state.sliceDoc(c.from, c.to) === '=' || state.sliceDoc(c.from, c.to) === ':=') {
      return c.nextSibling;
    }
  }
  return null;
}

function nameOfScope(state, node) {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (NAME_NODES.has(c.name) && c.name !== 'TypeName') return state.sliceDoc(c.from, c.to);
    if (c.name === 'FunctionDeclarator') return nameOfScope(state, c);
    if (BODY.test(c.name)) break;
  }
  // `const add = (a) => …`: the arrow function takes the variable's name.
  const decl = node.parent;
  if (decl && /Declaration|Declarator|AssignStatement/.test(decl.name)) {
    for (let c = decl.firstChild; c; c = c.nextSibling) if (isDefinition(c) || (c.name === 'VariableName' && c.from < node.from)) return state.sliceDoc(c.from, c.to);
  }
  return null;
}

/** Where a definition lives: the enclosing function / class, or the file. */
function scopeOf(state, def, own) {
  for (let n = (own || def).parent; n; n = n.parent) {
    if (FUNC.test(n.name)) return { kind: 'function', name: nameOfScope(state, n) || '(anonymous)', from: n.from };
    if (CLASS.test(n.name) && n.name !== 'ObjectExpression') return { kind: 'class', name: nameOfScope(state, n) || '', from: n.from };
  }
  return { kind: 'file', name: '', from: 0 };
}

function kindOf(state, def, own) {
  const p = def.parent;
  if (own) {
    if (TYPELIKE.test(own.name)) return 'type';
    if (CLASS.test(own.name)) return 'class';
    if (FUNC.test(own.name)) return ancestor(own, CLASS) && !/^(ArrowFunction|FunctionExpression|Lambda|LambdaExpression|ClosureExpression)$/.test(own.name) ? 'method' : 'function';
  }
  if (p && (PARAM.test(p.name) || p.name === 'LambdaParamList')) return 'parameter';
  if (def.name === 'PropertyDefinition' || def.name === 'FieldIdentifier' || (p && /^(PropertyDeclaration|FieldDeclaration)$/.test(p.name))) return 'property';
  if (p && p.parent && p.name === 'VariableDeclarator' && /^(FieldDeclaration|PropertyDeclaration)$/.test(p.parent.name)) return 'property';
  // A variable holding a function: `const f = (x) => …`.
  const decl = DECL.test(p ? p.name : '') ? p : null;
  const init = decl && initializerOf(state, decl);
  if (init && FUNC.test(init.name)) return 'function';
  return 'variable';
}

function lineInfo(state, pos) {
  const line = state.doc.lineAt(pos);
  return { line: line.number, col: pos - line.from + 1, text: clip(line.text.trim(), 90) };
}

/** Signature of a function / class: its text from the start to the body, on one line. */
function headOf(state, node) {
  let end = node.to;
  for (let c = node.firstChild; c; c = c.nextSibling) if (BODY.test(c.name)) { end = c.from; break; }
  return clip(oneLine(state.sliceDoc(node.from, end).replace(/[{:]\s*$/, '')), 140);
}

function paramsOf(state, fn) {
  let list = null;
  fn.cursor().iterate((n) => {
    if (list) return false;
    if (n.node !== fn && FUNC.test(n.name)) return false;   // not a nested function's
    if (BODY.test(n.name)) return false;
    if (PARAM_LIST.test(n.name) && n.name !== 'Parameter') { list = n.node; return false; }
    return true;
  });
  if (!list) return [];
  const out = [];
  list.cursor().iterate((n) => {
    if (n.node === list) return true;
    if (isDefinition(n.node) || (n.name === 'VariableName' && n.node.parent === list)) { out.push(state.sliceDoc(n.from, n.to)); return false; }
    return true;
  });
  return out;
}

function countReturns(fn) {
  let n = 0;
  fn.cursor().iterate((c) => {
    if (c.node !== fn && FUNC.test(c.name)) return false;
    if (c.name === 'ReturnStatement' || c.name === 'ReturnExpression') n++;
    return true;
  });
  return n;
}

function typeOf(state, def, decl) {
  // TypeScript `x: T`, Rust `a: i32`, Go `a int`, Java / C `int a`.
  const holders = [def.parent, decl].filter(Boolean);
  for (const h of holders) {
    for (let c = h.firstChild; c; c = c.nextSibling) {
      if (/^(TypeAnnotation|PrimitiveType|TypeName|TypeIdentifier|SimpleType|ScopedTypeIdentifier|GenericType|ArrayType|PointerType|TypeOf|SizedTypeSpecifier)$/.test(c.name) && c.from !== def.from) {
        return clip(oneLine(state.sliceDoc(c.from, c.to)).replace(/^:\s*/, ''), 60);
      }
    }
  }
  return '';
}

/** Every occurrence of `name` as a name in the tree (or as a whole word without a tree). */
function occurrencesOf(state, name, tree, limit = 2000) {
  const out = [];
  if (tree && tree.length) {
    tree.iterate({
      enter(n) {
        if (out.length >= limit) return false;
        if (!NAME_NODES.has(n.name) || n.to - n.from !== name.length) return undefined;
        if (state.sliceDoc(n.from, n.to) !== name) return undefined;
        const node = n.node;
        out.push({ from: n.from, to: n.to, def: isDefinition(node), write: isWrite(node) });
        return undefined;
      },
    });
  }
  if (out.length) return out;
  const text = state.doc.toString();
  const re = new RegExp(`(?<![$\\w])${name.replace(/[$]/g, '\\$')}(?![$\\w])`, 'g');
  let m;
  while ((m = re.exec(text)) && out.length < limit) out.push({ from: m.index, to: m.index + name.length, def: false, write: false });
  return out;
}

function wordAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const i = pos - line.from;
  const left = /[$\wÀ-￿]*$/.exec(line.text.slice(0, i))[0];
  const right = /^[$\wÀ-￿]*/.exec(line.text.slice(i))[0];
  const word = left + right;
  return IDENT.test(word) ? { name: word, from: pos - left.length } : null;
}

/** Statistics of a non-empty selection. */
export function selectionInfo(state) {
  const r = state.selection.main;
  if (r.empty) return null;
  const text = state.sliceDoc(r.from, r.to);
  return {
    chars: text.length,
    lines: state.doc.lineAt(r.to).number - state.doc.lineAt(r.from).number + 1,
    words: (text.match(/[\p{L}\p{N}_$]+/gu) || []).length,
    from: lineInfo(state, r.from),
    to: lineInfo(state, r.to),
  };
}

/**
 * The symbol at `pos` (default: the cursor), or null when the cursor is not on a name.
 * { name, kind, definition: { from, line, col, text } | null, declaration, keyword, type, value,
 *   signature, params, returns, bodyLines, scope, occurrences: [{ from, line, col, text, def, write }], reads, writes, fromTree }
 */
export function symbolAt(state, pos = state.selection.main.head) {
  const r = state.selection.main;
  if (!r.empty) {
    const picked = state.sliceDoc(r.from, r.to);
    if (!IDENT.test(picked)) return null;
    pos = r.from;
  }
  const tree = treeOf(state);
  const at = nameNodeAt(state, pos);
  let name;
  if (at) name = state.sliceDoc(at.from, at.to);
  else {
    const w = wordAt(state, pos);
    if (!w) return null;
    name = w.name;
  }
  const occ = occurrencesOf(state, name, at ? tree : null);
  // The definition: the one under the cursor if it is one, else the nearest definition before the cursor, else the first.
  let def = null;
  if (at && isDefinition(at)) def = at;
  else if (at) {
    const defs = occ.filter((o) => o.def);
    const before = defs.filter((o) => o.from <= pos);
    const chosen = before.length ? before[before.length - 1] : defs[0];
    if (chosen) def = tree.resolveInner(chosen.from, 1);
    while (def && def.name !== at.name && !NAME_NODES.has(def.name) && def.parent) def = def.parent;
    if (def && state.sliceDoc(def.from, def.to) !== name) def = null;
  }
  const info = {
    name, kind: at ? 'variable' : 'word', fromTree: !!at, definition: null, declaration: '', keyword: '', type: '', value: '',
    signature: '', params: [], returns: 0, bodyLines: 0, scope: null,
    occurrences: occ.map((o) => ({ ...o, ...lineInfo(state, o.from) })),
    reads: occ.filter((o) => !o.write).length, writes: occ.filter((o) => o.write).length,
  };
  if (!def) {
    if (at) info.kind = at.name === 'PropertyName' ? 'property' : /Type/.test(at.name) ? 'type' : 'variable';
    return info;
  }
  const own = ownerOf(def);
  info.kind = kindOf(state, def, own);
  info.definition = { from: def.from, ...lineInfo(state, def.from) };
  info.scope = scopeOf(state, def, own);
  const decl = own || (DECL.test(def.parent ? def.parent.name : '') ? def.parent : ancestor(def, DECL)) || def.parent;
  if (decl) {
    const first = decl.firstChild && state.sliceDoc(decl.firstChild.from, decl.firstChild.to);
    if (first && KEYWORDS.has(first)) info.keyword = first;
    else if (decl.parent && decl.parent.firstChild && KEYWORDS.has(state.sliceDoc(decl.parent.firstChild.from, decl.parent.firstChild.to))) info.keyword = state.sliceDoc(decl.parent.firstChild.from, decl.parent.firstChild.to);
    info.declaration = clip(oneLine(state.doc.lineAt(def.from).text), 120);
  }
  if (info.kind === 'function' || info.kind === 'method' || info.kind === 'class' || info.kind === 'type') {
    let fn = own;
    if (!fn) {   // a variable holding a function
      const init = decl && initializerOf(state, decl);
      if (init && FUNC.test(init.name)) fn = init;
    }
    if (fn) {
      info.signature = headOf(state, fn);
      if (info.kind === 'function' || info.kind === 'method') { info.params = paramsOf(state, fn); info.returns = countReturns(fn); }
      info.bodyLines = state.doc.lineAt(fn.to).number - state.doc.lineAt(fn.from).number + 1;
      info.range = { from: lineInfo(state, fn.from).line, to: lineInfo(state, fn.to).line };
    }
  } else {
    info.type = typeOf(state, def, decl);
    const init = decl && DECL.test(decl.name) && initializerOf(state, decl);
    if (init) info.value = clip(oneLine(state.sliceDoc(init.from, init.to)), 80);
  }
  return info;
}
