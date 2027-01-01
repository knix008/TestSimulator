// Colours of the text in the editor. They lie behind the letters being typed, line by line, and must
// not change how wide anything is: colours only.
import { escapeHtml as esc } from '../ui/dom.js';

const INLINE = /(`+)(?:(?!\1).)+?\1|!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])|\*\*(?=\S).+?\*\*|__(?=\S).+?__|~~(?=\S).+?~~|\*(?=[^\s*])[^*\n]+\*|\b_(?=[^\s_])[^_\n]+_\b|<\/?[a-zA-Z][^>\n]*>|<!--.*?-->|https?:\/\/[^\s<>)"']+/g;
const kind = (m) => (m[0] === '`' ? 'code' : /^!?\[/.test(m) ? (m[0] === '!' ? 'pic' : 'link') : /^(\*\*|__)/.test(m) ? 'strong' : m.startsWith('~~') ? 'del' : /^[*_]/.test(m) ? 'em' : m[0] === '<' ? 'mark' : 'link');
function inline(t) {
  let out = ''; let at = 0;
  for (const m of t.matchAll(INLINE)) { out += esc(t.slice(at, m.index)) + `<i class="t-${kind(m[0])}">${esc(m[0])}</i>`; at = m.index + m[0].length; }
  return out + esc(t.slice(at));
}
/** One line; `inside`: the fence it is within, or ''. Answers [html, the fence of the next line]. */
export function paint(line, inside) {
  const fence = /^\s*(?:>\s?)*(`{3,}|~{3,})/.exec(line);
  if (inside) return fence && fence[1][0] === inside[0] && fence[1].length >= inside.length && /^\s*(?:>\s?)*(`+|~+)\s*$/.test(line) ? [`<i class="t-fence">${esc(line)}</i>`, ''] : [`<i class="t-block">${esc(line)}</i>`, inside];
  if (fence && !(fence[1][0] === '`' && line.slice(fence[0].length).includes('`'))) return [`<i class="t-fence">${esc(line)}</i>`, fence[1]];
  if (/^ {0,3}#{1,6}(\s|$)/.test(line)) return [`<i class="t-head">${esc(line)}</i>`, ''];
  if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line) || (/^[\s|:>-]+$/.test(line) && line.includes('--'))) return [`<i class="t-rule">${esc(line)}</i>`, ''];
  const m = /^(\s*(?:>\s?)*)((?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s)?)?/.exec(line);
  const rest = line.slice(m[0].length);
  const body = line.includes('|') ? rest.split(/((?<!\\)\|)/).map((p) => (p === '|' ? '<i class="t-bar">|</i>' : inline(p))).join('') : inline(rest);
  return [`${m[1] ? `<i class="t-quote">${esc(m[1])}</i>` : ''}${m[2] ? `<i class="t-list">${esc(m[2])}</i>` : ''}${body}`, ''];
}
