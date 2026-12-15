// Captions: reading and writing SubRip (.srt) and WebVTT (.vtt) files, and turning them into caption
// clips on a track of their own (and back). Pure functions.
import { addTrack } from './timeline.js';
import { DEFAULT_TEXT, makeClip } from './project.js';

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** 3723.5 → '01:02:03,500' (SRT) or '01:02:03.500' (VTT). */
export function formatTimestamp(seconds, separator = ',') {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`;
}

/** '01:02:03,500', '02:03.5', '1:02:03.500' → seconds (NaN when it is not a time). */
export function parseTimestamp(text) {
  const match = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$/.exec(text);
  if (!match) return NaN;
  const [, h = '0', m, s, frac = '0'] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(frac.padEnd(3, '0')) / 1000;
}

/** Cues from SRT or VTT text: [{ start, end, text }] sorted by start. */
export function parseCaptions(source) {
  const text = String(source ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((line, i, all) => line.trim() || (i > 0 && i < all.length - 1));
    const at = lines.findIndex((line) => line.includes('-->'));
    if (at < 0) continue;
    const [from, rest = ''] = lines[at].split('-->');
    const start = parseTimestamp(from);
    const end = parseTimestamp(rest.trim().split(/\s+/)[0]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    if (body) cues.push({ start, end, text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** SubRip text of cues. */
export function toSrt(cues) {
  return cues.map((cue, i) => `${i + 1}\n${formatTimestamp(cue.start)} --> ${formatTimestamp(cue.end)}\n${cue.text}\n`).join('\n');
}

/** WebVTT text of cues. */
export function toVtt(cues) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `WEBVTT\n\n${cues.map((cue) => `${formatTimestamp(cue.start, '.')} --> ${formatTimestamp(cue.end, '.')}\n${esc(cue.text)}\n`).join('\n')}`;
}

/** The look captions get: white on a dark box, low in the frame. */
export const CAPTION_TEXT = Object.freeze({ ...DEFAULT_TEXT, size: 54, weight: 600, box: '#000000', boxOpacity: 0.6, boxPadding: 0.35, boxRadius: 0.15, shadow: false, width: 0.8 });
export const CAPTION_Y = 0.86;

/** The caption clips of a project, by time: [{ start, end, text, clip }]. */
export function captionCues(project) {
  return project.clips.filter((c) => c.type === 'caption').sort((a, b) => a.start - b.start)
    .map((clip) => ({ start: clip.start, end: clip.start + clip.duration, text: clip.text?.content ?? '', clip }));
}

/**
 * Adds cues as caption clips on a new top visual track (so they show over everything). `offset`
 * shifts every cue; `style` overrides the caption look. Returns the track.
 */
export function addCaptions(project, cues, { offset = 0, style = {}, name = '' } = {}) {
  const track = addTrack(project, 'visual', 0);
  if (name) track.name = name;
  for (const cue of cues) {
    const start = Math.max(0, cue.start + offset);
    const duration = Math.max(0.2, cue.end - cue.start);
    const clip = makeClip('caption', {
      trackId: track.id, start, duration, name: cue.text.split('\n')[0].slice(0, 40),
      text: { ...CAPTION_TEXT, ...style, content: cue.text }, transform: { y: CAPTION_Y },
    });
    project.clips.push(clip);
  }
  return track;
}

/** Splits text into cues over a span: one sentence (or ~`words` words) per cue, timed by length. */
export function cuesFromScript(script, start, end, { words = 10 } = {}) {
  const parts = String(script).replace(/\s+/g, ' ').trim()
    .split(/(?<=[.!?。？！])\s+/)
    .flatMap((sentence) => {
      const w = sentence.split(' ');
      const out = [];
      for (let i = 0; i < w.length; i += words) out.push(w.slice(i, i + words).join(' '));
      return out;
    })
    .filter(Boolean);
  if (!parts.length || end <= start) return [];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const cues = [];
  let at = start;
  for (const part of parts) {
    const d = ((end - start) * part.length) / total;
    cues.push({ start: at, end: at + d, text: part });
    at += d;
  }
  return cues;
}
