// What the player decides without a page: whether the browser plays a file itself or FFmpeg has to
// repackage or convert it, playlists, and the equaliser's presets. Pure.

const PICTURES = { h264: 'avc1.640029', hevc: 'hvc1.1.6.L120.90', vp8: 'vp8', vp9: 'vp09.00.40.08', av1: 'av01.0.08M.08', theora: 'theora' };
const SOUNDS = { aac: 'mp4a.40.2', mp3: 'mp3', opus: 'opus', vorbis: 'vorbis', flac: 'flac' };

/**
 * How to play a file: 'direct' (the browser does), 'remux' (the same picture, converted sound) or
 * 'convert'. `can(type)` is the browser's own answer for a MIME type with codecs.
 */
export function playPlan(facts, name, can) {
  const ext = String(name).split('.').pop().toLowerCase();
  const box = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/mp4', m4a: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav' }[ext];
  const picture = !facts.hasVideo || Boolean(PICTURES[facts.vcodec] && can(`video/${['vp8', 'vp9'].includes(facts.vcodec) ? 'webm' : 'mp4'}; codecs="${PICTURES[facts.vcodec]}"`));
  const pcm = /^pcm_/.test(facts.acodec) && ext === 'wav';
  const sound = !facts.hasAudio || pcm || Boolean(SOUNDS[facts.acodec]);
  if (picture && sound && box) return 'direct';
  return picture && facts.hasVideo ? 'remux' : 'convert';
}

/** FFmpeg's arguments for a playable copy (fragmented MP4; sound alone as M4A). */
export function playArgs({ input, output, facts, plan, audioTrack = 0, encoder = 'libx264' }) {
  const speed = encoder === 'libx264' ? ['-preset', 'ultrafast', '-crf', '20'] : ['-b:v', '12M'];
  const video = !facts.hasVideo ? ['-vn'] : plan === 'remux' ? ['-map', '0:v:0', '-c:v', 'copy', ...(facts.vcodec === 'hevc' ? ['-tag:v', 'hvc1'] : [])] : ['-map', '0:v:0', '-c:v', encoder, ...speed, '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'];
  const audio = facts.hasAudio ? ['-map', `0:a:${audioTrack}?`, '-c:a', 'aac', '-b:a', '256k', '-ac', '2'] : ['-an'];
  return ['-i', input, ...video, ...audio, '-sn', '-dn', '-movflags', '+faststart', '-f', 'mp4', output];
}

/** The place in a playlist after this one; null at the end. */
export function nextIndex(count, index, { repeat = 'none', shuffle = false, by = 1, random = Math.random } = {}) {
  if (!count) return null;
  if (repeat === 'one' && by === 0) return index;
  if (shuffle && count > 1) { const n = Math.floor(random() * (count - 1)); return n >= index ? n + 1 : n; }
  const next = index + (by || 1);
  if (next >= 0 && next < count) return next;
  return repeat === 'all' ? (next + count) % count : null;
}

/** An M3U playlist (UTF-8) and back: [{ path, name, seconds }]. */
export const toM3u = (items) => `#EXTM3U\n${items.map((i) => `#EXTINF:${Math.round(i.seconds || -1)},${i.name}\n${i.path}`).join('\n')}\n`;
export function readM3u(text, dir = '') {
  const out = [];
  let info = null;
  for (const line of String(text).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim())) {
    if (line.startsWith('#EXTINF:')) { const [, seconds, name] = /^#EXTINF:(-?[\d.]+)[^,]*,(.*)$/.exec(line) ?? []; info = { seconds: Math.max(0, Number(seconds) || 0), name }; continue; }
    if (!line || line.startsWith('#')) continue;
    const full = /^([a-z]:[\\/]|[\\/]|[a-z]+:\/\/)/i.test(line) || !dir ? line : `${dir.replace(/[\\/]$/, '')}/${line}`;
    out.push({ path: full, name: info?.name || line.split(/[\\/]/).pop(), seconds: info?.seconds ?? 0 });
    info = null;
  }
  return out;
}

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
/** Decibels for each band. */
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bass: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0], treble: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7], voice: [-4, -3, -1, 1, 3, 4, 4, 3, 1, -1],
  rock: [5, 4, 2, 0, -1, 0, 2, 4, 5, 5], pop: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2], jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3], classical: [4, 3, 2, 1, 0, 0, 0, 2, 3, 4], night: [-6, -5, -3, 0, 2, 3, 3, 1, -2, -4],
};

/** A subtitle file's cues shifted by `delay` seconds: the text at `time`, or ''. */
export function cueAt(cues, time, delay = 0) {
  const t = time - delay;
  let low = 0;
  let high = cues.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (cues[mid].end <= t) low = mid + 1; else if (cues[mid].start > t) high = mid - 1; else return cues[mid].text;
  }
  return '';
}
