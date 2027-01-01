// Captions of a clip: WebVTT and SubRip text ↔ cues [{ start, end, text }] (seconds).

const seconds = (text) => {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(String(text).trim());
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? '0').padEnd(3, '0')) / 1000 : NaN;
};
/** Seconds as 00:00:00.000. */
export function clock(s) {
  const ms = Math.max(0, Math.round(s * 1000));
  const two = (v) => String(v).padStart(2, '0');
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

/** The cues of a .vtt or .srt text. */
export function parseCues(text) {
  const cues = [];
  for (const block of String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [from, rest] = lines[at].split('-->');
    const [to, ...setting] = rest.trim().split(/\s+/);
    const [start, end] = [seconds(from), seconds(to)];
    if (!(end > start)) continue;
    cues.push({ start, end, text: lines.slice(at + 1).join('\n'), ...(setting.length ? { setting: setting.join(' ') } : {}) });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** Cues as a WebVTT file. `shift` takes the part before a trimmed start off. */
export const writeVtt = (cues) => `WEBVTT\n\n${cues.map((c) => `${clock(c.start)} --> ${clock(c.end)}${c.setting ? ` ${c.setting}` : ''}\n${c.text}`).join('\n\n')}\n`;
export const toVtt = (text) => writeVtt(parseCues(text));
/** The words of the cue without its tags. */
export const cueText = (text) => String(text).replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
export const cueAt = (cues, time) => cues.filter((c) => time >= c.start && time < c.end).map((c) => cueText(c.text)).join('\n');
