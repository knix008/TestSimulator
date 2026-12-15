// A recording's captions and chapters as files other programs read: SubRip (.srt), WebVTT (.vtt) and
// a chapter list. The server makes the same files for its own recordings (its src/cues.rs).

const two = (n) => String(n).padStart(2, '0');
const stamp = (ms, dot) => `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${dot}${String(Math.floor(ms % 1000)).padStart(3, '0')}`;

/** What was said between start and end (ms): when each line is shown. A final caption arrives as its
 *  sentence ends: it is shown from when speaking it must have begun, after the one before it. */
export function cuesOf(lines, start, end) {
  const out = [];
  for (const { at, name, text } of lines) {
    if (at < start || (end && at > end + 5000)) continue;
    const stop = at - start;
    const long = Math.min(7000, Math.max(1200, [...text].length * 70));
    const floor = out.at(-1)?.to ?? 0;
    const from = Math.max(0, stop - long, Math.min(floor, Math.max(0, stop - 400)));
    out.push({ from, to: Math.max(stop, from + 400), name, text: text.replace(/\n/g, ' ') });
  }
  return out;
}

/** The chapters ([when, title]) within the recording; the first begins at its start. */
export function marksOf(chapters, start, end) {
  const at = [];
  for (const [when, title] of chapters) {
    if (end && when > end) continue;
    const ms = Math.max(0, when - start);
    if (at.length && at.at(-1)[0] === ms) at.at(-1)[1] = title; else at.push([ms, title]);
  }
  if (!at.length || at[0][0] > 0) at.unshift([0, 'Start · 시작']);
  return at;
}

export const srtOf = (cues) => cues.map((c, i) => `${i + 1}\r\n${stamp(c.from, ',')} --> ${stamp(c.to, ',')}\r\n${c.name}: ${c.text}\r\n\r\n`).join('');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const vttOf = (cues) => `WEBVTT\n\n${cues.map((c) => `${stamp(c.from, '.')} --> ${stamp(c.to, '.')}\n<v ${esc(c.name)}>${esc(c.text)}\n\n`).join('')}`;

/** "0:01:00 title" lines, as video sites take them. */
export const chaptersOf = (marks) => marks.map(([ms, title]) => `${Math.floor(ms / 3600000)}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)} ${title.replace(/\n/g, ' ')}\n`).join('');
