// What goes on a disc, as FFmpeg arguments: DVD program streams and CD sound. Pure.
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

/** One track of an audio CD: raw 44.1 kHz 16-bit stereo. */
export const cdTrackArgs = ({ input, output, normalize = false }) => ['-i', input, '-vn', '-map', '0:a:0', ...(normalize ? ['-af', 'loudnorm=I=-14:TP=-1:LRA=11'] : []), '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 's16le', output];
