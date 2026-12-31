// What the program uses of CodeMirror. Bundled once into ../codemirror.js (see README.md here), so that building
// the program needs no Node.
export { EditorState, EditorSelection, Compartment, StateField, StateEffect, Prec, Annotation, Transaction, ChangeSet, Text, RangeSetBuilder, Facet } from '@codemirror/state';
export { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, drawSelection, dropCursor, rectangularSelection, crosshairCursor, Decoration, WidgetType, ViewPlugin, hoverTooltip, showTooltip, gutter, GutterMarker, placeholder, scrollPastEnd } from '@codemirror/view';
export { defaultKeymap, history, historyKeymap, historyField, undo, redo, undoDepth, redoDepth, indentWithTab, indentMore, indentLess, toggleComment, moveLineUp, moveLineDown, copyLineDown, deleteLine, selectAll, cursorMatchingBracket, simplifySelection, addCursorAbove, addCursorBelow } from '@codemirror/commands';
export { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching, foldGutter, foldKeymap, foldService, foldAll, unfoldAll, foldCode, unfoldCode, indentUnit, indentOnInput, syntaxTree, LanguageSupport } from '@codemirror/language';
export { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, snippet, startCompletion, completionStatus, acceptCompletion, insertCompletionText, nextSnippetField, hasNextSnippetField } from '@codemirror/autocomplete';
export { search, searchKeymap, SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, replaceAll, selectNextOccurrence, highlightSelectionMatches, selectSelectionMatches } from '@codemirror/search';
export { linter, setDiagnostics, lintGutter, forceLinting } from '@codemirror/lint';
export { collab, receiveUpdates, sendableUpdates, getSyncedVersion, getClientID } from '@codemirror/collab';
export { MergeView, unifiedMergeView, goToNextChunk, goToPreviousChunk } from '@codemirror/merge';
export { tags } from '@lezer/highlight';
export { python } from '@codemirror/legacy-modes/mode/python';
export { r } from '@codemirror/legacy-modes/mode/r';
