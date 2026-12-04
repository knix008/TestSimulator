// Search › Find all in current document / in all open documents (Notepad++'s "Find All" buttons): every
// match of the search bar's query (its case, regular expression and whole word options), listed in the
// bottom panel's Find results tab. Without a query in the search bar, the selection or the word at the
// cursor is searched for, as plain text.
import { SearchQuery, getSearchQuery } from '@codemirror/search';
import { EditorState } from '@codemirror/state';

export const FIND_LIMIT = 5000;

/** The query to list: the search bar's, else the selection / word at the cursor. null when there is none. */
export function queryFor(view) {
  const bar = getSearchQuery(view.state);
  if (bar.search && bar.valid) return bar;
  const { state } = view;
  const main = state.selection.main;
  let text = state.sliceDoc(main.from, main.to);
  if (!text) { const word = state.wordAt(main.head); text = word ? state.sliceDoc(word.from, word.to) : ''; }
  text = text.split('\n')[0];
  return text ? new SearchQuery({ search: text, caseSensitive: false, literal: true }) : null;
}

/** The matches of a query in one state (or text): [{ from, to, line, col, text, start, end }], at most `limit`. */
export function findAllIn(stateOrText, query, limit = FIND_LIMIT) {
  const state = typeof stateOrText === 'string' ? EditorState.create({ doc: stateOrText }) : stateOrText;
  const hits = [];
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done && hits.length < limit; next = cursor.next()) {
    const { from, to } = next.value;
    if (to === from && hits.length && hits[hits.length - 1].from === from) continue;
    const line = state.doc.lineAt(from);
    const start = from - line.from;
    hits.push({ from, to, line: line.number, col: start + 1, text: line.text, start, end: Math.min(line.length, to - line.from) });
  }
  return hits;
}
