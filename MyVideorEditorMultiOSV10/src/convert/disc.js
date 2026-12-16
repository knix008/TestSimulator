// What goes on a disc, as FFmpeg arguments: DVD program streams, Blu-ray streams and CD sound. Pure.
export const DISC_BYTES = { cd: 734_003_200, dvd5: 4_700_372_992, dvd9: 8_543_666_176, bd25: 25_025_314_816, bd50: 50_050_629_632 };

/** The highest picture bit rate (kbit/s) that fits `seconds` on a disc, at most what players take. */
export function dvdBitrate(seconds, capacity = DISC_BYTES.dvd5, audio = 192) {
  const fit = (capacity * 0.94 * 8) / Math.max(1, seconds) / 1000 - audio;
  return Math.floor(Math.min(8000, Math.max(600, fit)));
}

/** One video as a DVD program stream: PAL or NTSC, 16:9 or 4:3, AC-3 stereo, closed groups of pictures. */
export function dvdArgs({ input, output, source, pal, wide, bitrate, stillSeconds = 5 }) {
  const [w, h] = [720, pal ? 576 : 480];
  // Placed on a canvas of square pixels, then squeezed to the disc's size.
  const square = pal ? (wide ? 1024 : 768) : wide ? 854 : 640;
  const still = source.kind === 'image';
  const noPicture = source.hasVideo === false;
  const silent = still || !source.hasAudio;
  const rate = pal ? '25' : '30000/1001';
  const inputs = noPicture
    ? ['-f', 'lavfi', '-i', `color=black:s=${w}x${h}:r=${rate}`, '-i', input]
    : [...(still ? ['-loop', '1', '-t', String(stillSeconds)] : []), '-i', input, ...(silent ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : [])];
  return [
    // The sound lasts as long as the picture: without packets of it the stream loses its navigation points.
    ...inputs, '-map', '0:v:0', '-map', noPicture || silent ? '1:a:0' : '0:a:0', '-sn', '-dn', ...(silent || noPicture ? [] : ['-af', 'apad']), '-shortest',
    '-vf', `fps=${rate},scale=${square}:${h}:force_original_aspect_ratio=decrease,pad=${square}:${h}:(ow-iw)/2:(oh-ih)/2,scale=${w}:${h},setdar=${wide ? '16/9' : '4/3'}`,
    '-c:v', 'mpeg2video', '-b:v', `${bitrate}k`, '-maxrate', `${Math.min(8500, Math.max(bitrate, 2000))}k`, '-bufsize', '1835k', '-g', '15', '-bf', '2', '-flags', '+cgop', '-sc_threshold', '1000000000', '-pix_fmt', 'yuv420p',
    '-c:a', 'ac3', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-map_metadata', '-1', '-f', 'dvd', '-muxrate', '10080000', '-packetsize', '2048', output,
  ];
}

/** The pictures of a Blu-ray disc, as `bd.rs` counts them. Film rates stand still, TV rates are written in two fields. */
export const BD_PICTURES = {
  '1080p23': { width: 1920, height: 1080, fps: '24000/1001', format: 6, rate: 1, gop: 24, label: '1080p 23.976 fps' },
  '1080p24': { width: 1920, height: 1080, fps: '24', format: 6, rate: 2, gop: 24, label: '1080p 24 fps' },
  '1080i25': { width: 1920, height: 1080, fps: '25', format: 4, rate: 3, gop: 25, label: '1080i 25 fps' },
  '1080i29': { width: 1920, height: 1080, fps: '30000/1001', format: 4, rate: 4, gop: 30, label: '1080i 29.97 fps' },
  '720p50': { width: 1280, height: 720, fps: '50', format: 5, rate: 6, gop: 50, label: '720p 50 fps' },
  '720p59': { width: 1280, height: 720, fps: '60000/1001', format: 5, rate: 7, gop: 60, label: '720p 59.94 fps' },
};

/** The picture nearest to what a video is made of. */
export function bdPictureFor(fps, pal = false) {
  if (!fps) return pal ? '1080i25' : '1080i29';
  const near = [[23.976, '1080p23'], [24, '1080p24'], [25, '1080i25'], [29.97, '1080i29'], [50, '720p50'], [59.94, '720p59']];
  return near.reduce((best, one) => (Math.abs(one[0] - fps) < Math.abs(best[0] - fps) ? one : best))[1];
}

/** The picture bit rate (kbit/s) that fits `seconds` on a Blu-ray disc, at most what players take. */
export function bdBitrate(seconds, capacity = DISC_BYTES.bd25, audio = 448) {
  const fit = (capacity * 0.93 * 8) / Math.max(1, seconds) / 1000 - audio;
  return Math.floor(Math.min(25000, Math.max(1500, fit)));
}

const bdCoding = (p, bitrate, surround) => [
  '-c:v', 'libx264', '-preset', 'fast', '-b:v', `${bitrate}k`, '-maxrate', '30000k', '-bufsize', '30000k', '-profile:v', 'high', '-level', '4.1', '-g', String(p.gop), '-bf', '2',
  '-x264-params', `bluray-compat=1:nal-hrd=vbr:slices=4:open-gop=0:aud=1${p.format === 4 ? ':fake-interlaced=1:tff=1' : ''}`, '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
  '-c:a', 'ac3', '-ar', '48000', '-ac', surround ? '6' : '2', '-b:a', surround ? '640k' : '448k', '-map_metadata', '-1', '-f', 'mpegts', '-mpegts_m2ts_mode', '1',
];

/** One video as a Blu-ray stream: H.264 as players want it, with AC-3 sound. `picture`: a key of BD_PICTURES. */
export function bdArgs({ input, output, source, picture, bitrate, surround = false, stillSeconds = 5 }) {
  const p = BD_PICTURES[picture];
  const still = source.kind === 'image';
  const noPicture = source.hasVideo === false;
  const silent = still || !source.hasAudio;
  const inputs = noPicture
    ? ['-f', 'lavfi', '-i', `color=black:s=${p.width}x${p.height}:r=${p.fps}`, '-i', input]
    : [...(still ? ['-loop', '1', '-t', String(stillSeconds)] : []), '-i', input, ...(silent ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : [])];
  return [
    ...inputs, '-map', '0:v:0', '-map', noPicture || silent ? '1:a:0' : '0:a:0', '-sn', '-dn', ...(silent || noPicture ? [] : ['-af', 'apad']), '-shortest',
    '-vf', `fps=${p.fps},scale=${p.width}:${p.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${p.width}:${p.height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    ...bdCoding(p, bitrate, surround), output,
  ];
}

/** A page of the menu as a Blu-ray stream: for as long as the music, or a second in silence. */
export function bdMenuArgs({ input, music = null, output, picture, surround = false, seconds = 1 }) {
  const p = BD_PICTURES[picture];
  return [
    '-loop', '1', '-framerate', p.fps, '-i', input, ...(music ? ['-i', music] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']), '-t', String(seconds), '-map', '0:v:0', '-map', '1:a:0', '-sn', '-dn',
    '-vf', `scale=${p.width}:${p.height},setsar=1,fps=${p.fps}`, ...(music ? ['-af', `afade=t=out:st=${Math.max(0, seconds - 1.5)}:d=1.5,apad`] : []), ...bdCoding(p, 12000, surround), output,
  ];
}

/** One track of an audio CD: raw 44.1 kHz 16-bit stereo. */
export const cdTrackArgs = ({ input, output, normalize = false }) => ['-i', input, '-vn', '-map', '0:a:0', ...(normalize ? ['-af', 'loudnorm=I=-14:TP=-1:LRA=11'] : []), '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 's16le', output];
