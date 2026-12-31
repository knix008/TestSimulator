// What is wrong, in the words of the reader: the notes of the engine's log and what the program finds itself.
import { T, getLanguage } from './i18n.js';

/** Hints of the log (crates/latexcore/src/log.rs): what it means and what to do. */
const HINTS = {
  undefined: ['모르는 명령입니다. 철자가 틀렸거나, 명령이 들어 있는 패키지를 불러오지 않았습니다', 'This command is not known: it is misspelt, or its package is not loaded'],
  package: ['패키지 파일이 없습니다', 'A package is missing'], file: ['파일을 찾을 수 없습니다. 이름과 폴더를 확인하세요', 'The file is not there: check its name and folder'], picture: ['그림을 읽을 수 없습니다', 'The picture cannot be read'],
  math: ['수식 기호가 수식 밖에 있습니다. $ … $ 로 감싸세요', 'A sign of mathematics stands outside a formula: put it between $ … $'], brace: ['중괄호 { } 의 짝이 맞지 않습니다', 'A brace { } has no partner'], runaway: ['닫는 중괄호 } 가 빠졌습니다', 'A closing brace } is missing'],
  environment: ['없는 환경입니다. 이름이나 패키지를 확인하세요', 'There is no such environment: check its name or its package'], nesting: ['\\begin 과 \\end 의 짝이 맞지 않습니다', '\\begin and \\end do not belong together'], ampersand: ['& 가 표의 칸 수보다 많거나, 표 밖에 있습니다. 글자로 쓰려면 \\& 로 쓰세요', 'There are more & than columns, or one stands outside a table; write \\& for the sign itself'],
  hash: ['# 을 글자로 쓰려면 \\# 으로 쓰세요', 'Write \\# for the sign itself'], double: ['첨자가 두 번 이어졌습니다. 중괄호로 묶으세요', 'Two superscripts or subscripts in a row: group them with braces'], newline: ['줄 바꿈 \\\\ 앞에 글이 없습니다', 'There is no line before \\\\'], defined: ['이미 있는 이름입니다', 'This name is taken'],
  cite: ['없는 문헌을 인용했습니다', 'A cited source is not there'], ref: ['없는 이름표를 가리킵니다', 'A reference names a label that is not there'], rerun: ['한 번 더 조판하면 번호가 맞습니다', 'Typeset once more to get the numbers right'], overfull: ['줄이 글 너비를 넘었습니다', 'A line is too long'], underfull: ['낱말 사이가 너무 벌어졌습니다', 'The words of a line are too far apart'],
  font: ['글꼴에 없는 글자나 모양입니다', 'The font has no such letter or shape'], item: ['목록 안에 \\item 이 없거나, 목록 밖에 있습니다', '\\item is missing in a list, or stands outside of one'], clash: ['같은 패키지를 다른 선택 사항으로 두 번 불렀습니다', 'A package is loaded twice with different options'], option: ['모르는 선택 사항입니다', 'This option is not known'], number: ['숫자나 단위가 잘못되었습니다. 예: 2cm', 'A number or its unit is wrong; write 2cm, for example'],
  preamble: ['\\begin{document} 앞에만 쓸 수 있는 명령입니다', 'This command belongs before \\begin{document}'], begin: ['\\begin{document} 가 빠졌거나 그 앞에 글이 있습니다', '\\begin{document} is missing, or text stands before it'], outside: ['프로젝트 밖의 파일은 쓸 수 없습니다', 'Files outside the project cannot be used'],
};
const CODES = {
  wrong_open: ['중괄호가 닫히지 않았습니다', 'This brace is not closed'], wrong_close: ['여는 중괄호가 없습니다', 'Nothing opens this brace'], wrong_math: ['수식의 $ 가 닫히지 않았습니다', 'The $ of a formula is not closed'], wrong_begin: ['\\end{$} 가 없습니다', 'There is no \\end{$}'], wrong_end: ['\\begin{$} 가 없습니다', 'There is no \\begin{$}'],
  no_bib: ['문헌 파일이 없습니다: $', 'There is no file of sources $'], no_label: ['이름표가 없습니다: $', 'There is no label $'], no_source: ['문헌이 없습니다: $', 'There is no source $'], no_picture: ['그림 파일이 없습니다: $', 'There is no picture $'], no_file: ['파일이 없습니다: $', 'There is no file $'],
  twice_label: ['이름표가 두 번 나옵니다: $', 'The label stands twice: $'], twice_source: ['같은 이름의 문헌이 두 번 나옵니다: $', 'The source stands twice: $'],
};
/** A problem the program found in the text. */
export const problemText = (p) => { const w = CODES[p.code]; return !w ? `${p.code}: ${p.name}` : p.code === 'wrong_math' ? T(...w) : T(...w).replace('$', () => p.name); };
/** A note of the engine: { title, more }. */
export function noteText(n) {
  const w = HINTS[n.hint]; let m;
  if (n.hint === 'font' && (m = /Missing character: There is no (\S+)/.exec(n.text))) return { title: /[가-힣]/.test(m[1]) ? T(`글꼴에 한글 "${m[1]}"이(가) 없습니다. 설정의 "한글이 있으면 kotex 넣기"를 켜거나 \\usepackage{kotex} 를 쓰세요`, `The font has no "${m[1]}". Load the package kotex for Korean`) : T(`글꼴에 "${m[1]}" 글자가 없습니다`, `The font has no letter "${m[1]}"`), more: n.text };
  if ((m = /^the package (\S+) could not be installed: (.*)/s.exec(n.text))) return { title: T(`패키지 ${m[1]}을(를) 설치하지 못했습니다`, `The package ${m[1]} could not be installed`), more: m[2] };
  if ((m = /^the package (\S+) does not work with the built-in engine/.exec(n.text))) return { title: T(`패키지 ${m[1]}은(는) 내장 엔진에서 쓸 수 없습니다`, `The package ${m[1]} does not work with the built-in engine`), more: n.text };
  if (!w) return { title: n.text, more: n.near ?? '' };
  const name = /Undefined control sequence/.test(n.text) ? /(\\[A-Za-z@]+)\s*$/.exec(n.near ?? '')?.[1] ?? '' : /File [`'"]([^'"]+)['"]/.exec(n.text)?.[1] ?? /(?:Citation|Reference) [`'"]([^'"]+)['"]/.exec(n.text)?.[1] ?? /Environment (\S+) undefined/.exec(n.text)?.[1] ?? '';
  return { title: `${name ? `${name} — ` : ''}${w[getLanguage() === 'en' ? 1 : 0]}`, more: n.text };
}
/** The file a note asks for ("tikz-cd.sty"), when a package may have it. */
export const fileWanted = (n) => (n.hint === 'package' ? /File [`'"]([^'"]+\.(?:sty|cls|def|bst))['"]/.exec(n.text)?.[1] ?? '' : '');
