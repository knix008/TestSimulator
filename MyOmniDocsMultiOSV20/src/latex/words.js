// The words of a LaTeX text, without what is not language: commands, formulas, listings, comments. Everything else
// keeps its place, so that a change of a word can be put back where it stood.
const QUIET = /^(?:equation|align|gather|multline|eqnarray|displaymath|math|alignat|flalign|verbatim|lstlisting|minted|tikzpicture|pgfpicture|circuitikz|axis|filecontents|comment|tabbing|array|picture)\*?$/;
/** Commands whose arguments are names, not words. */
const NAMES = /\\(?:begin|end|label|ref|eqref|autoref|cref|Cref|pageref|nameref|cite[a-zA-Z]*|parencite|textcite|footcite|input|include|includegraphics|includepdf|usepackage|RequirePackage|documentclass|bibliography|bibliographystyle|addbibresource|url|href|hypersetup|usetikzlibrary|pagestyle|thispagestyle|setlength|addtolength|vspace|hspace|setcounter|addtocounter|geometry|definecolor|color|textcolor|colorbox|newcommand|renewcommand|providecommand|newenvironment|usetheme|usecolortheme|usefonttheme|lstinputlisting|lstset|fontsize|rule|includeonly|graphicspath|selectlanguage|foreignlanguage)\*?(?:\s*\[[^\]]*\])*\s*(?:\{[^{}]*\})?/g;
const OTHER = [/\$\$[^$]*\$\$|\$(?:\\.|[^$\\])+\$|\\\(.*?\\\)|\\\[.*?\\\]/g, NAMES, /\\[A-Za-z@]+\*?(?:\s*\[[^\]]*\])*/g, /\\[^A-Za-z]/g];

/** The lines that hold words: [{ i, text, marks: [[from, to]] }]; `text` has blanks where the marks are. */
export function wordLines(source) {
  const lines = source.split('\n'); const out = []; const begin = lines.findIndex((l) => /\\begin\s*\{document\}/.test(l)); const quiet = []; let shown = false;
  for (const [i, line] of lines.entries()) {
    if (i < begin && !/^\s*\\(?:title|subtitle|author|date|institute)\b/.test(line)) continue;
    if (/^\s*\\end\s*\{document\}/.test(line)) break;
    const env = /\\begin\s*\{([^}]*)\}/.exec(line)?.[1]; const inside = quiet.length > 0;
    if (env && (inside || QUIET.test(env)) && !new RegExp(`\\\\end\\s*\\{${env.replace(/\*/g, '\\*')}\\}`).test(line)) quiet.push(env);
    const out_ = /\\end\s*\{([^}]*)\}/.exec(line)?.[1]; if (out_ && quiet.at(-1) === out_) quiet.pop();
    if (/^\s*\\\[/.test(line) && !line.includes('\\]')) { shown = true; continue; } if (shown) { if (line.includes('\\]')) shown = false; continue; }
    if (inside || quiet.length) continue;
    const marks = []; let text = line; const blank = (from, to) => { marks.push([from, to]); text = text.slice(0, from) + ' '.repeat(to - from) + text.slice(to); };
    const note = /(?<!\\)(?:\\\\)*%/.exec(text); if (note) blank(note.index + note[0].length - 1, text.length);
    for (const what of OTHER) for (const m of [...text.matchAll(what)]) if (m[0].trim()) blank(m.index, m.index + m[0].length);
    for (const m of [...text.matchAll(/[{}&~^_]/g)]) blank(m.index, m.index + 1);
    if (/\p{L}/u.test(text)) out.push({ i, text, marks: joined(marks) });
  }
  return out;
}
/** Marks that touch are one. */
function joined(marks) { const out = []; for (const [a, b] of [...marks].sort((x, y) => x[0] - y[0])) { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); } return out; }

/** A line for a translator: each mark as ⟦n⟧. `back(words)` puts them in again, or gives null when one is lost. */
export function masked(line, marks) {
  let out = ''; let at = 0; const kept = [];
  for (const [a, b] of marks) { out += `${line.slice(at, a)}⟦${kept.length}⟧`; kept.push(line.slice(a, b)); at = b; }
  out += line.slice(at); const lead = /^\s*/.exec(out)[0];
  return { words: out.trim(), back(words) { const seen = new Set(); const done = words.replace(/⟦\s*(\d+)\s*⟧/g, (all, n) => { seen.add(Number(n)); return kept[n] ?? all; }); return seen.size === kept.length && !/[⟦⟧]/.test(done) ? lead + done.replace(/\s*\n\s*/g, ' ').trim() : null; } };
}

/** The words of one line, for a heading or an item: `\\section{A \\emph{b}}` → "A b". */
export function plainWords(line) {
  return line.replace(/(?<!\\)%.*$/, '').replace(/\\(?:label|ref|eqref|cite[a-z]*|begin|end|vspace|hspace|includegraphics)\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, ' ').replace(/\\item\s*(?:\[([^\]]*)\])?/g, '$1 ').replace(/\\\\/g, ' ').replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])*/g, ' ').replace(/\\([%&#_$ ])/g, '$1').replace(/[{}$~]/g, ' ').replace(/\s+/g, ' ').trim();
}
