// The help documents shown in a window of their own (src/viewer.js): the user's
// guide and the tutorial document, each in Korean and English (doc/*.html,
// built by scripts/build-docs.mjs, pictures in doc/images/<lang>/).

export const DOC_KINDS = {
  guide: { title: 'std.usersGuide', glyph: 'book', files: { ko: 'UsersGuide.html', en: 'UsersGuide.en.html' }, width: 1100, height: 820 },
  tutorial: { title: 'action.tutorialDoc', glyph: 'tutorial', files: { ko: 'Tutorial.html', en: 'Tutorial.en.html' }, width: 1100, height: 820 },
};

export const isDocKind = (kind) => Object.hasOwn(DOC_KINDS, kind);

/** The page of `kind` in `lang` (ko | en). */
export const docFile = (kind, lang) => DOC_KINDS[kind]?.files[lang === 'en' ? 'en' : 'ko'] ?? null;

/** Text size steps of the document window (percent). */
export const DOC_ZOOMS = [70, 80, 90, 100, 110, 125, 150, 175, 200];

/** The next text size up (+1) or down (−1) from `zoom`. */
export function stepZoom(zoom, direction) {
  const current = DOC_ZOOMS.includes(zoom) ? zoom : 100;
  const index = DOC_ZOOMS.indexOf(current) + Math.sign(direction);
  return DOC_ZOOMS[Math.max(0, Math.min(DOC_ZOOMS.length - 1, index))];
}

/** The chapters of a page: its h2 / h3 headings with ids, in order. */
export function chapterEntries(headings) {
  return [...headings].filter((h) => h.id).map((h) => ({ id: h.id, level: h.tagName === 'H3' ? 3 : 2, text: h.textContent.trim() }));
}

/** The chapter being read: the last one whose heading is at or above `offset` from the top. */
export function currentChapter(chapters, tops, offset = 40) {
  let found = null;
  chapters.forEach((chapter, i) => { if (tops[i] != null && tops[i] <= offset) found = chapter.id; });
  return found ?? chapters[0]?.id ?? null;
}
