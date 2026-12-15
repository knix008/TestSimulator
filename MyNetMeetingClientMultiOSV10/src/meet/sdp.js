// What the connection's description says about sound. Speech is one channel at a low rate; music asks
// for both channels and a higher one, and Opus takes that from the `fmtp` line.

const OPUS = /^a=rtpmap:(\d+) opus\/48000\/2/im;

/** Sets (or, with null, removes) parameters of Opus in every sound line of a description. */
export function opusParams(sdp, params) {
  if (!sdp) return sdp;
  return sdp.split(/(?=^m=)/m).map((part) => {
    const id = part.startsWith('m=audio') ? OPUS.exec(part)?.[1] : null;
    if (!id) return part;
    const line = new RegExp(`^a=fmtp:${id} (.*?)(\\r?\\n|$)`, 'm');
    const had = line.exec(part);
    const all = new Map((had?.[1] ?? '').split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; }));
    for (const [k, v] of Object.entries(params)) if (v === null) all.delete(k); else all.set(k, String(v));
    const text = [...all].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';');
    if (had) return part.replace(line, (_, __, end) => (text ? `a=fmtp:${id} ${text}${end}` : ''));
    return text ? part.replace(OPUS, (m) => `${m}\r\na=fmtp:${id} ${text}`) : part;
  }).join('');
}

/** This side can play both channels (it never forces the other to send them). */
export const heard = (sdp) => opusParams(sdp, { stereo: 1 });

/** What this side sends, written into the other's description: music in stereo, or speech. */
export function sent(sdp, { stereo = false, bitrate = 0 } = {}) {
  return opusParams(sdp, { stereo: stereo ? 1 : null, maxaveragebitrate: bitrate || null });
}
