// Package textmore — rich speaker notes (DOM-free).
// A slide keeps its notes as a TextBody in `slide.notesBody` (bold / italic / underline, bullets and
// numbering, size, colour, links) and, for every module that works with plain text (search, AI,
// proofing, diff, the HTML / Markdown exports), the same text as a string in `slide.notes`.
//   notesBodyOf(slide)        the rich body; when another module rewrote `slide.notes`, a body
//                             rebuilt from that text (paragraph formatting kept where the lines match)
//   setNotesBody(slide, tb)   store a body and its plain-text mirror
//   setNotesText(slide, str)  plain text in, formatting of unchanged paragraphs kept
//   normalizeNotes(slide)     load-time migration (old string notes, notes written as a TextBody)
import { textBody, paragraph, plainText } from '../core/model.js';

const PROPS = { vAlign: 'top', inset: { l: 0, t: 0, r: 0, b: 0 }, autofit: 'none', wrap: true, columns: 1 };

/** An empty notes body (or one built from plain text). */
export function makeNotesBody(text = '') {
  return textBody(String(text ?? '').split('\n').map((line) => paragraph(line, { lineHeight: 1.2 })), { ...PROPS, inset: { ...PROPS.inset } });
}

function rebuild(body, text) {
  const lines = String(text ?? '').split('\n');
  const old = body?.paragraphs || [];
  const paras = lines.map((line, i) => {
    const p = old[i];
    if (p && p.runs.map((r) => r.text).join('') === line) return p;
    const proto = p || old.at(-1);
    const { runs, ...pp } = proto || paragraph('');
    const r0 = proto?.runs?.[0] || {};
    const { text: _t, field, math, ...rp } = r0;
    return { ...pp, runs: [{ ...rp, text: line }] };
  });
  return { ...(body || makeNotesBody()), paragraphs: paras.length ? paras : [paragraph('')] };
}

export function notesBodyOf(slide) {
  if (!slide) return makeNotesBody();
  const str = typeof slide.notes === 'string' ? slide.notes : '';
  const b = slide.notesBody;
  if (b?.paragraphs?.length) {
    if (plainText(b) === str) return b;
    return rebuild(b, str);
  }
  return makeNotesBody(str);
}

export function setNotesBody(slide, tb) {
  slide.notesBody = tb;
  slide.notes = plainText(tb);
  return slide;
}

export function setNotesText(slide, str) {
  return setNotesBody(slide, rebuild(notesBodyOf(slide), str));
}

/** Plain text of the notes (search, AI, PPTX fallback). */
export const notesPlain = (slide) => (typeof slide?.notes === 'string' ? slide.notes : plainText(slide?.notes));

/** Has the body any formatting beyond plain paragraphs? */
export function notesRich(slide) {
  const b = slide?.notesBody;
  if (!b?.paragraphs) return false;
  return b.paragraphs.some((p) => p.bullet || (p.level || 0) > 0 || p.align !== 'left' || p.runs.some((r) => Object.keys(r).some((k) => k !== 'text')));
}

export function normalizeNotes(s) {
  if (s.notes && typeof s.notes === 'object' && Array.isArray(s.notes.paragraphs)) { s.notesBody = s.notes; s.notes = plainText(s.notes); }
  if (typeof s.notes !== 'string') s.notes = s.notes == null ? '' : String(s.notes);
  if (s.notesBody && !Array.isArray(s.notesBody.paragraphs)) s.notesBody = null;
  if (!s.notesBody) s.notesBody = makeNotesBody(s.notes);
  else if (plainText(s.notesBody) !== s.notes) s.notesBody = rebuild(s.notesBody, s.notes);
  return s;
}
