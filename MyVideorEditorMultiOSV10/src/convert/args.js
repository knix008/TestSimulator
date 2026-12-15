// FFmpeg argument lists for a conversion. Pure: the same lists run in the installed FFmpeg (desktop)
// and in the WebAssembly engine (browser). Every value the user types is a separate argument or a
// number put into a filter; text never reaches a filter unescaped.
import { AUDIO_CODECS, formatOf, VIDEO_CODECS } from './formats.js';
import { keptTracks, withTracks } from './subtitles.js';

/** What a conversion can change. 0 / '' = as in the source. */
export const OPTION_DEFAULTS = {
  vcodec: '', acodec: '', width: 0, height: 0, fit: 'pad', fps: 0, quality: 70, bitrate: 0, targetMb: 0, audioBitrate: 192, sampleRate: 0, channels: 0,
  from: 0, to: 0, duration: 0, crop: null, rotate: 0, flipH: false, flipV: false, speed: 1, volume: 1, normalize: false, noAudio: false, copy: false, hardware: false,
  deinterlace: false, interpolate: 0, denoise: 0, sharpen: 0, stabilize: 0, audioDenoise: false, brightness: 0, contrast: 0, saturation: 0, grey: false, subtitles: '', logo: '', logoPlace: 'br', profile: '', keyframes: 0,
  background: '#ffffff', title: '', stripMetadata: false, audioTrack: 0, logos: null, noiseModel: '', tracks: [], keepSubtitles: false,
};
export const optionsWith = (options = {}) => ({ ...OPTION_DEFAULTS, ...options });

const num = (value, digits = 3) => String(Number(Number(value).toFixed(digits)));
/** A path inside a filter: FFmpeg reads \ : ' , [ ] ; itself, twice (filter graph, then option). */
export const filterPath = (path) => `'${String(path).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''")}'`;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** The size of the result: the source's shape is kept when only one side is given. */
export function outputSize(source, o) {
  const turned = Math.abs(o.rotate) % 180 === 90;
  let w = o.crop ? Math.round(source.width * o.crop.w) : source.width;
  let h = o.crop ? Math.round(source.height * o.crop.h) : source.height;
  if (turned) [w, h] = [h, w];
  if (o.width && o.height) return { width: even(o.width), height: even(o.height), from: { width: w, height: h } };
  if (!w || !h) return { width: o.width ? even(o.width) : 0, height: o.height ? even(o.height) : 0, from: { width: w, height: h } };
  // "1080p" means the short side, so an upright video is not blown up.
  if (o.height) { const short = Math.min(w, h); const k = o.height / short; return k >= 1 && !o.enlarge ? { width: even(w), height: even(h), from: { width: w, height: h } } : { width: even(w * k), height: even(h * k), from: { width: w, height: h } }; }
  if (o.width) { const k = o.width / Math.max(w, h); return k >= 1 && !o.enlarge ? { width: even(w), height: even(h), from: { width: w, height: h } } : { width: even(w * k), height: even(h * k), from: { width: w, height: h } }; }
  return { width: even(w), height: even(h), from: { width: w, height: h } };
}

/** atempo takes 0.5 … 100: slower speeds are chained. */
export function tempoFilters(speed) {
  const out = [];
  let s = speed;
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${num(s, 6)}`);
  return out;
}

/** The picture filters of an option set. `codec` may force a size, a frame rate or a pixel format. */
export function videoFilters(source, o, { codec = null, format = null } = {}) {
  const f = [];
  if (o.deinterlace) f.push('yadif=0:-1:0');
  // A logo or watermark is painted over from what is round it (the filter needs a pixel free at the edges).
  for (const b of o.logos ?? []) {
    const x = Math.min(source.width - 4, Math.max(1, Math.round(b.x * source.width)));
    const y = Math.min(source.height - 4, Math.max(1, Math.round(b.y * source.height)));
    f.push(`delogo=x=${x}:y=${y}:w=${Math.max(2, Math.min(source.width - x - 1, Math.round(b.w * source.width)))}:h=${Math.max(2, Math.min(source.height - y - 1, Math.round(b.h * source.height)))}`);
  }
  if (o.crop) f.push(`crop=iw*${num(o.crop.w, 5)}:ih*${num(o.crop.h, 5)}:iw*${num(o.crop.x, 5)}:ih*${num(o.crop.y, 5)}`);
  const turn = ((Math.round(o.rotate / 90) * 90) % 360 + 360) % 360;
  if (turn === 90) f.push('transpose=1');
  if (turn === 270) f.push('transpose=2');
  if (turn === 180) f.push('hflip', 'vflip');
  if (o.flipH) f.push('hflip');
  if (o.flipV) f.push('vflip');
  if (o.stabilize > 0) f.push(`deshake=rx=${Math.min(64, 16 * Math.ceil((16 + o.stabilize * 0.48) / 16))}:ry=${Math.min(64, 16 * Math.ceil((16 + o.stabilize * 0.48) / 16))}:edge=mirror`);
  if (o.denoise > 0) f.push(`hqdn3d=${num(o.denoise / 12.5)}`);
  // In-between pictures worked out from the movement, for slow motion without jerks.
  if (o.interpolate > 0) f.push(`minterpolate=fps=${num(o.interpolate)}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`);
  if (o.speed !== 1) f.push(`setpts=PTS/${num(o.speed, 6)}`);
  const fixed = codec?.fixed ?? {};
  const size = outputSize(source, o);
  let { width, height } = fixed.width ? fixed : size;
  if (codec?.sizes) [width, height] = codec.sizes.reduce((best, s) => (Math.abs(s[0] - width) < Math.abs(best[0] - width) ? s : best));
  if (format?.multiple) { width = Math.max(format.multiple, Math.round(width / format.multiple) * format.multiple); height = Math.max(format.multiple, Math.round(height / format.multiple) * format.multiple); }
  const both = (o.width && o.height) || fixed.width || codec?.sizes || format?.multiple;
  if (width && height) {
    if (both && o.fit === 'crop') f.push(`scale=${width}:${height}:force_original_aspect_ratio=increase`, `crop=${width}:${height}`, 'setsar=1');
    else if (both && o.fit !== 'stretch' && !format?.multiple) f.push(`scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`, 'setsar=1');
    else if (both || width !== source.width || height !== source.height) f.push(`scale=${width}:${height}:flags=lanczos`, 'setsar=1');
  } else if (o.width || o.height) f.push(`scale=${o.width ? even(o.width) : -2}:${o.height ? even(o.height) : -2}`);
  const eq = [o.brightness && `brightness=${num(o.brightness / 200)}`, o.contrast && `contrast=${num(1 + o.contrast / 100)}`, (o.saturation || o.grey) && `saturation=${o.grey ? 0 : num(1 + o.saturation / 100)}`].filter(Boolean);
  if (eq.length) f.push(`eq=${eq.join(':')}`);
  if (o.sharpen > 0) f.push(`unsharp=5:5:${num(o.sharpen / 50)}`);
  if (o.subtitles) f.push(`subtitles=${filterPath(o.subtitles)}${o.fontsDir ? `:fontsdir=${filterPath(o.fontsDir)}:force_style='FontName=Noto Sans KR'` : ''}`);
  let fps = fixed.fps || o.fps;
  if (!fps && format?.fps && source.fps && !format.fps.some((x) => Math.abs(x - source.fps) < 0.02)) fps = format.fps.reduce((best, x) => (Math.abs(x - source.fps) < Math.abs(best - source.fps) ? x : best));
  if (fps) f.push(`fps=${rate(fps)}`);
  return f;
}

/** 29.97 → 30000/1001 and its kin, the exact broadcast rates. */
export const rate = (fps) => ({ 23.976: '24000/1001', 29.97: '30000/1001', 59.94: '60000/1001' })[fps] ?? num(fps);

export function audioFilters(o) {
  const f = tempoFilters(o.speed);
  // The small neural network takes 48 kHz sound.
  if (o.noiseModel) f.push('aresample=48000', `arnndn=m=${filterPath(o.noiseModel)}`);
  else if (o.audioDenoise) f.push('highpass=f=80', 'afftdn=nr=18:nf=-35');
  if (o.volume !== 1) f.push(`volume=${num(o.volume)}`);
  if (o.normalize) f.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  return f;
}

/** The first codec of a format that can be written here. */
export const firstCodec = (format, encoders) => format.video.find((id) => !encoders?.length || [].concat(VIDEO_CODECS[id].encoder).some((name) => encoders.includes(name))) ?? format.video[0];

/** The encoder for a codec: a graphics card's when asked for and there, else the software one. */
export function encoderOf(codec, encoders, hardware = false) {
  const known = encoders?.length ? (name) => encoders.includes(name) : () => true;
  if (hardware && encoders?.length) { const found = codec.hardware?.find(known); if (found) return found; }
  const list = [].concat(codec.encoder);
  return list.find(known) ?? list[list.length - 1];
}

/** Quality 1 … 100 → the encoder's own scale. */
function qualityArgs(codec, encoder, q) {
  const [best, worst] = codec.crf ?? [0, 0];
  const value = Math.round(worst + (best - worst) * (Math.min(100, Math.max(1, q)) / 100));
  if (/_nvenc$/.test(encoder)) return ['-rc', 'vbr', '-cq', String(value), '-b:v', '0', '-preset', 'p5'];
  if (/_qsv$/.test(encoder)) return ['-global_quality', String(value), '-preset', 'medium'];
  if (/_amf$/.test(encoder)) return ['-rc', 'cqp', '-qp_i', String(value), '-qp_p', String(value)];
  if (/_videotoolbox$/.test(encoder)) return ['-q:v', String(Math.round(q * 0.7 + 10))];
  if (codec.quality === 'crf') return encoder.startsWith('libvpx') || encoder === 'libaom-av1' ? ['-crf', String(value), '-b:v', encoder === 'libvpx' ? '8M' : '0'] : ['-crf', String(value)];
  if (codec.quality === 'q') return ['-q:v', String(value)];
  if (codec.quality === 'qup') return ['-q:v', String(value)];
  if (codec.quality === 'webp') return ['-q:v', String(q)];
  return [];
}

/** The video bit rate (kbit/s) that makes `seconds` fit into `mb` megabytes next to the sound. */
export function bitrateFor(mb, seconds, audioKbps = 0) {
  const total = (mb * 8 * 1000 * 1000 * 0.96) / Math.max(0.5, seconds) / 1000;
  return Math.min(120_000, Math.max(30, Math.floor(total - audioKbps)));
}

/** Seconds of the result. */
export function resultSeconds(source, o) {
  const from = Math.max(0, o.from || 0);
  const end = o.to > from ? Math.min(o.to, source.duration || o.to) : source.duration || 0;
  const length = Math.max(0, end - from) / (o.speed || 1);
  return o.duration ? Math.min(o.duration, length || o.duration) : length;
}

const LOGO = { tl: ['W*0.03', 'H*0.03'], tr: ['W-w-W*0.03', 'H*0.03'], bl: ['W*0.03', 'H-h-H*0.03'], br: ['W-w-W*0.03', 'H-h-H*0.03'], center: ['(W-w)/2', '(H-h)/2'] };

/**
 * The steps of one conversion: [{ args, pass? }], each an FFmpeg run (two for a target size).
 * source: { kind, width, height, duration, fps, hasAudio, hasVideo }; encoders: what this FFmpeg has.
 */
export function convertSteps(job) {
  const o = optionsWith(job.options);
  const { muxer, kind } = formatOf(job.format);
  const steps = plainSteps(job);
  return kind === 'video' ? withTracks(steps, { input: job.input, tracks: o.tracks, kept: o.keepSubtitles ? keptTracks(job.source, muxer) : [], muxer, from: o.from, speed: o.speed, num }) : steps;
}

function plainSteps({ input, output, format: id, source, options, encoders = [], passlog = 'pass' }) {
  const format = formatOf(id);
  const o = optionsWith(options);
  if (format.kind === 'image') return [{ args: imageArgs({ input, output, format, source, o, encoders }) }];
  const head = [];
  if (o.from > 0) head.push('-ss', num(o.from));
  if (source.kind === 'image' && format.kind === 'video') head.push('-loop', '1', '-t', num(o.duration || 5));
  head.push('-i', input);
  const limit = resultSeconds(source, o);
  const tail = [];
  if ((o.to > o.from || o.duration) && limit > 0) tail.push('-t', num(limit));
  if (o.stripMetadata) tail.push('-map_metadata', '-1');
  if (o.title) tail.push('-metadata', `title=${o.title}`);
  const end = [...(format.args ?? []), ...(format.faststart ? ['-movflags', '+faststart'] : []), '-f', format.muxer, output];
  const wantVideo = format.kind === 'video' && source.hasVideo !== false;
  const wantAudio = format.audio.length > 0 && source.hasAudio !== false && !o.noAudio && source.kind !== 'image';
  const map = [...(wantVideo ? ['-map', '0:v:0'] : ['-vn']), ...(wantAudio ? ['-map', `0:a:${o.audioTrack}?`] : ['-an']), '-sn', '-dn'];
  if (o.copy) return [{ args: [...head, ...map, '-c', 'copy', '-avoid_negative_ts', 'make_zero', ...tail, ...end] }];

  const audio = wantAudio ? audioArgs(format, o, encoders) : [];
  if (!wantVideo) return [{ args: [...head, ...map, ...audio, ...tail, ...end] }];

  const codecId = format.video.includes(o.vcodec) ? o.vcodec : firstCodec(format, encoders);
  const codec = VIDEO_CODECS[codecId];
  const encoder = encoderOf(codec, encoders, o.hardware);
  const filters = videoFilters(source, o, { codec, format });
  const pixel = codec.pixel ?? (/_qsv$/.test(encoder) ? 'nv12' : 'yuv420p');
  let picture;
  if (codecId === 'gif') picture = ['-filter_complex', `[0:v:0]${[...filters, 'split'].join(',')}[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a[v]`];
  else if (o.logo) {
    const [x, y] = LOGO[o.logoPlace] ?? LOGO.br;
    const { width } = outputSize(source, o);
    head.push('-i', o.logo);
    picture = ['-filter_complex', `[0:v:0]${filters.length ? filters.join(',') : 'null'}[base];[1:v]scale=${even((width || 1280) * 0.16)}:-1[mark];[base][mark]overlay=${x}:${y}${pixel ? `,format=${pixel}` : ''}[v]`];
  } else picture = filters.length ? ['-vf', filters.join(',')] : [];
  const mapped = picture[0] === '-filter_complex' ? ['-map', '[v]', ...map.slice(2)] : map;
  const base = ['-c:v', encoder, ...(pixel && codecId !== 'gif' ? ['-pix_fmt', pixel] : []), ...(codec.args ?? []), ...(o.keyframes ? ['-g', String(o.keyframes)] : [])];
  if (o.profile && encoder === 'libx264') base.push('-profile:v', o.profile);
  if (encoder === 'libx264' || encoder === 'libx265') base.push('-preset', 'medium');
  if (encoder === 'libx265') base.push('-x265-params', 'log-level=error', ...(['mp4', 'mov', 'f4v'].includes(format.muxer) ? ['-tag:v', 'hvc1'] : []));
  if (encoder === 'libsvtav1') base.push('-preset', '8');
  if (encoder === 'libaom-av1') base.push('-cpu-used', '6', '-row-mt', '1');
  if (encoder === 'libvpx-vp9') base.push('-row-mt', '1', '-deadline', 'good', '-cpu-used', '4');
  if (encoder === 'libvpx') base.push('-deadline', 'good', '-cpu-used', '4');
  const kbps = o.targetMb ? bitrateFor(o.targetMb, limit, wantAudio ? fittedAudio(o, limit) : 0) : o.bitrate;
  if (o.targetMb && wantAudio) audio.splice(audio.indexOf('-b:a') + 1, audio.includes('-b:a') ? 1 : 0, ...(audio.includes('-b:a') ? [`${fittedAudio(o, limit)}k`] : []));
  const rateArgs = kbps ? ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * (o.targetMb ? 1.5 : 1.3))}k`, '-bufsize', `${kbps * 2}k`] : qualityArgs(codec, encoder, o.quality);
  if (o.targetMb && ['libx264', 'libvpx-vp9', 'libvpx', 'mpeg4', 'libxvid', 'mpeg2video'].includes(encoder)) {
    const two = (pass) => ['-pass', String(pass), '-passlogfile', passlog];
    return [
      { pass: 1, args: [...head, ...picture, ...mapped.filter((x, i, a) => !(x === '-map' && /^0:a/.test(a[i + 1])) && !/^0:a/.test(x)), ...(wantAudio ? ['-an'] : []), ...base, ...rateArgs, ...two(1), ...tail, '-f', 'null', '-'] },
      { pass: 2, args: [...head, ...picture, ...mapped, ...base, ...rateArgs, ...two(2), ...audio, ...tail, ...end] },
    ];
  }
  return [{ args: [...head, ...picture, ...mapped, ...base, ...rateArgs, ...audio, ...tail, ...end] }];
}

/** With a target size, the sound takes at most a fifth of it. */
const fittedAudio = (o, seconds) => Math.max(32, Math.min(o.audioBitrate || 128, Math.floor(((o.targetMb * 8000) / Math.max(1, seconds)) * 0.2)));

function audioArgs(format, o, encoders) {
  // A codec this FFmpeg cannot write (Linux builds often leave AMR out) gives way to another of the format.
  const there = (id) => !encoders?.length || encoders.includes(AUDIO_CODECS[id].encoder);
  const asked = format.audio.includes(o.acodec) ? o.acodec : format.audio[0];
  const id = there(asked) ? asked : format.audio.find(there) ?? asked;
  const codec = AUDIO_CODECS[id];
  const filters = audioFilters(o);
  const args = [...(filters.length ? ['-af', filters.join(',')] : []), '-c:a', codec.encoder, ...(codec.args ?? [])];
  const channels = codec.fixed?.channels ?? format.channels ?? (o.channels || 0);
  if (channels) args.push('-ac', String(channels));
  else if (codec.maxChannels || ['opus', 'mp3', 'mp2'].includes(id)) args.push('-ac', '2');
  const rates = format.audioRates ?? codec.rates;
  let hz = codec.fixed?.rate ?? o.sampleRate;
  if (rates && !rates.includes(hz)) hz = rates.includes(48000) && hz !== 44100 ? 48000 : rates.reduce((best, r) => (Math.abs(r - (hz || 44100)) < Math.abs(best - (hz || 44100)) ? r : best));
  if (hz) args.push('-ar', String(hz));
  if (codec.fixed?.bitrate) args.push('-b:a', codec.fixed.bitrate);
  else if (!codec.lossless && !codec.fixed && o.audioBitrate) {
    const most = { mp3: 320, mp2: 384, opus: channels === 1 ? 256 : 510, vorbis: 320, wma: 320, speex: 44, swfSound: 160, ac3: 640, dts: 1536 }[id] ?? 512;
    const least = { dts: 768, mp2: 64, ac3: 96 }[id] ?? 8;
    if (id !== 'speex') args.push('-b:a', `${Math.max(least, Math.min(most, o.audioBitrate))}k`);
  }
  return args;
}

function imageArgs({ input, output, format, source, o, encoders }) {
  const head = [];
  if (source.kind === 'video' && o.from > 0) head.push('-ss', num(o.from));
  head.push('-i', input);
  const limited = { ...o, fps: 0, speed: 1, stabilize: 0, subtitles: '' };
  if (format.maximum && !(o.width && o.width <= format.maximum)) limited.width = format.maximum;
  const filters = videoFilters(source, limited, {}).filter((f) => f !== 'setsar=1');
  // A format without transparency: the picture on a plain background.
  const flat = !format.alpha && source.kind === 'image' && format.ext !== 'gif';
  const encoder = encoders?.length && !encoders.includes(format.encoder) ? ({ 'libaom-av1': 'libsvtav1', libwebp: 'libwebp_anim' })[format.encoder] ?? format.encoder : format.encoder;
  const q = Math.min(100, Math.max(1, o.quality));
  const quality = { q: ['-q:v', String(Math.round(31 - (q / 100) * 29))], webp: ['-quality', String(q), ...(q === 100 ? ['-lossless', '1'] : [])], av1: ['-crf', String(Math.round(55 - (q / 100) * 45))] }[format.quality] ?? [];
  const chain = filters.length ? filters.join(',') : 'null';
  const picture = flat
    ? ['-filter_complex', `[0:v:0]${chain},format=rgba,split[c][d];[c]drawbox=x=0:y=0:w=iw:h=ih:color=0x${o.background.replace('#', '')}@1:t=fill:replace=1[b];[b][d]overlay=format=auto${format.pixel ? `,format=${format.pixel}` : ''}[v]`, '-map', '[v]']
    : [...(filters.length ? ['-vf', filters.join(',')] : []), ...(format.pixel ? ['-pix_fmt', format.pixel] : []), '-map', '0:v:0'];
  return [...head, ...picture, '-frames:v', '1', '-c:v', encoder, ...quality, ...(format.args ?? []), ...(o.stripMetadata ? ['-map_metadata', '-1'] : []), ...(format.muxer === 'image2' ? ['-update', '1'] : []), '-f', format.muxer, output];
}

/** Joins files into one: every picture is brought to the first one's size and rate, missing sound is silence. */
export function joinArgs({ inputs, output, format: id, options, encoders = [] }) {
  const format = formatOf(id);
  const o = optionsWith(options);
  const first = inputs.find((i) => i.source.width) ?? inputs[0];
  const video = format.kind === 'video';
  const size = video ? outputSize(first.source, o) : null;
  const fps = o.fps || Math.round(first.source.fps || 30) || 30;
  const head = inputs.flatMap((i) => (i.source.kind === 'image' ? ['-loop', '1', '-t', '5', '-i', i.path] : ['-i', i.path]));
  const parts = [];
  const pads = [];
  inputs.forEach((item, n) => {
    const seconds = item.source.kind === 'image' ? 5 : item.source.duration || 1;
    if (video) {
      parts.push(item.source.width ? `[${n}:v:0]scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${rate(fps)},format=yuv420p[v${n}]` : `color=black:s=${size.width}x${size.height}:r=${rate(fps)}:d=${num(seconds)},format=yuv420p[v${n}]`);
      pads.push(`[v${n}]`);
    }
    parts.push(item.source.hasAudio && item.source.kind !== 'image' ? `[${n}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${n}]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${num(seconds)}[a${n}]`);
    pads.push(`[a${n}]`);
  });
  const graph = `${parts.join(';')};${pads.join('')}concat=n=${inputs.length}:v=${video ? 1 : 0}:a=1${video ? '[v]' : ''}[a]`;
  const vcodec = VIDEO_CODECS[format.video.includes(o.vcodec) ? o.vcodec : format.video[0]];
  const encoder = video ? encoderOf(vcodec, encoders, o.hardware) : null;
  return [...head, '-filter_complex', graph, ...(video ? ['-map', '[v]'] : []), '-map', '[a]',
    ...(video ? ['-c:v', encoder, '-pix_fmt', vcodec.pixel ?? 'yuv420p', ...qualityArgs(vcodec, encoder, o.quality)] : []),
    ...(format.audio.length ? audioArgs(format, { ...o, speed: 1 }, encoders) : ['-an']), ...(format.args ?? []), ...(format.faststart ? ['-movflags', '+faststart'] : []), '-f', format.muxer, output];
}

/** ffprobe's JSON → the facts the converter needs. */
export function readProbe(json, kind) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = streams.filter((s) => s.codec_type === 'audio');
  const [n, d] = String(v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  const turn = Math.abs(Number(v?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0)) % 180 === 90;
  return {
    kind: kind ?? (v ? 'video' : 'audio'), width: turn ? v?.height ?? 0 : v?.width ?? 0, height: turn ? v?.width ?? 0 : v?.height ?? 0,
    duration: Number(data.format?.duration) || 0, fps: d ? Math.round((n / d) * 1000) / 1000 : 0, hasVideo: Boolean(v), hasAudio: a.length > 0,
    vcodec: v?.codec_name ?? '', acodec: a[0]?.codec_name ?? '', bitrate: Math.round((Number(data.format?.bit_rate) || 0) / 1000), size: Number(data.format?.size) || 0, container: data.format?.format_name ?? '',
    sampleRate: Number(a[0]?.sample_rate) || 0, channels: a[0]?.channels ?? 0, audioTracks: a.length, subtitles: streams.filter((s) => s.codec_type === 'subtitle').length, subtitleTracks: streams.filter((s) => s.codec_type === 'subtitle').map((s) => ({ codec: s.codec_name ?? '', language: s.tags?.language ?? '' })), chapters: data.chapters?.length ?? 0,
  };
}

/** The same facts from FFmpeg's own log ("Duration: …", "Stream #0:0 … Video: …"), where there is no ffprobe. */
export function readLog(log, kind) {
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const v = /Stream #\d+:\d+.*?: Video: (\w+).*?, (\d{2,5})x(\d{2,5})[^\n]*/.exec(log);
  const a = [...log.matchAll(/Stream #\d+:\d+.*?: Audio: (\w+)[^\n]*?, (\d+) Hz, ([^,\n]+)/g)];
  const turn = /rotation of -?(90|270)/.test(log) || /rotate\s*:\s*(90|270)/.test(log);
  const fps = v ? /([\d.]+) (?:fps|tbr)/.exec(v[0]) : null;
  const channels = { mono: 1, stereo: 2, '5.1': 6, '5.1(side)': 6, '7.1': 8 };
  return {
    kind: kind ?? (v ? 'video' : 'audio'), width: Number(v?.[turn ? 3 : 2]) || 0, height: Number(v?.[turn ? 2 : 3]) || 0, duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0,
    fps: Number(fps?.[1]) || 0, hasVideo: Boolean(v), hasAudio: a.length > 0, vcodec: v?.[1] ?? '', acodec: a[0]?.[1] ?? '', bitrate: Number(/bitrate: (\d+) kb/.exec(log)?.[1]) || 0, size: 0,
    container: /Input #0, ([^ ]+), from/.exec(log)?.[1] ?? '', sampleRate: Number(a[0]?.[2]) || 0, channels: channels[a[0]?.[3]?.trim()] ?? 0, audioTracks: a.length, subtitles: (log.match(/: Subtitle:/g) ?? []).length, subtitleTracks: [...log.matchAll(/Stream #\d+:\d+(?:\[\w+\])?(?:\((\w+)\))?: Subtitle: (\w+)/g)].map((m) => ({ codec: m[2], language: m[1] ?? '' })), chapters: (log.match(/Chapter #/g) ?? []).length,
  };
}
