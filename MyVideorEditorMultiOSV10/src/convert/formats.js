// What the converter writes: every output format with the FFmpeg container and the codecs it may hold
// (best first), and the ready-made presets. What it reads is everything FFmpeg reads; INPUTS lists the
// file extensions offered in the file dialogs and looked for in folders.

/** Encoders by codec: software first, then what a graphics card offers (used with "hardware encoding"). */
export const VIDEO_CODECS = {
  h264: { name: 'H.264 / AVC', encoder: 'libx264', hardware: ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'h264_vaapi'], quality: 'crf', crf: [16, 34] },
  hevc: { name: 'H.265 / HEVC', encoder: 'libx265', hardware: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_videotoolbox', 'hevc_vaapi'], quality: 'crf', crf: [18, 36] },
  av1: { name: 'AV1', encoder: ['libsvtav1', 'libaom-av1'], hardware: ['av1_nvenc', 'av1_qsv', 'av1_amf'], quality: 'crf', crf: [20, 50] },
  vp9: { name: 'VP9', encoder: 'libvpx-vp9', hardware: [], quality: 'crf', crf: [20, 46] },
  vp8: { name: 'VP8', encoder: 'libvpx', hardware: [], quality: 'crf', crf: [8, 48] },
  mpeg4: { name: 'MPEG-4 (Xvid)', encoder: ['libxvid', 'mpeg4'], hardware: [], quality: 'q', crf: [2, 14] },
  msmpeg4: { name: 'MS MPEG-4 v3', encoder: 'msmpeg4', hardware: [], quality: 'q', crf: [2, 14] },
  mpeg2: { name: 'MPEG-2', encoder: 'mpeg2video', hardware: [], quality: 'q', crf: [2, 14] },
  mpeg1: { name: 'MPEG-1', encoder: 'mpeg1video', hardware: [], quality: 'q', crf: [2, 14] },
  wmv2: { name: 'Windows Media Video 8', encoder: 'wmv2', hardware: [], quality: 'q', crf: [2, 14] },
  flv1: { name: 'Sorenson H.263', encoder: 'flv', hardware: [], quality: 'q', crf: [2, 14] },
  h263: { name: 'H.263', encoder: 'h263', hardware: [], quality: 'q', crf: [2, 14], sizes: [[176, 144], [352, 288], [704, 576]] },
  theora: { name: 'Theora', encoder: 'libtheora', hardware: [], quality: 'qup', crf: [9, 2] },
  mjpeg: { name: 'Motion JPEG', encoder: 'mjpeg', hardware: [], quality: 'q', crf: [2, 14], pixel: 'yuvj420p' },
  prores: { name: 'ProRes', encoder: 'prores_ks', hardware: [], quality: 'none', args: ['-profile:v', '2'], pixel: 'yuv422p10le' },
  dnxhr: { name: 'DNxHR', encoder: 'dnxhd', hardware: [], quality: 'none', args: ['-profile:v', 'dnxhr_sq'], pixel: 'yuv422p' },
  dv: { name: 'DV', encoder: 'dvvideo', hardware: [], quality: 'none', fixed: { width: 720, height: 576, fps: 25 }, pixel: 'yuv420p' },
  amv: { name: 'AMV', encoder: 'amv', hardware: [], quality: 'q', crf: [2, 14], pixel: 'yuvj420p', fixed: { width: 320, height: 240, fps: 25 } },
  rv20: { name: 'RealVideo 2', encoder: 'rv20', hardware: [], quality: 'q', crf: [2, 14] },
  gif: { name: 'GIF', encoder: 'gif', hardware: [], quality: 'none', pixel: '' },
  apng: { name: 'APNG', encoder: 'apng', hardware: [], quality: 'none', pixel: 'rgba' },
  webp: { name: 'WebP', encoder: 'libwebp_anim', hardware: [], quality: 'webp', pixel: 'yuva420p' },
  ffv1: { name: 'FFV1', encoder: 'ffv1', hardware: [], quality: 'none', pixel: '' },
  raw: { name: 'YUV 4:2:0', encoder: 'wrapped_avframe', hardware: [], quality: 'none' },
};

export const AUDIO_CODECS = {
  aac: { name: 'AAC', encoder: 'aac' },
  mp3: { name: 'MP3', encoder: 'libmp3lame', rates: [32000, 44100, 48000] },
  opus: { name: 'Opus', encoder: 'libopus', rates: [48000] },
  vorbis: { name: 'Vorbis', encoder: 'libvorbis' },
  flac: { name: 'FLAC', encoder: 'flac', lossless: true },
  alac: { name: 'Apple Lossless', encoder: 'alac', lossless: true },
  ac3: { name: 'Dolby Digital', encoder: 'ac3', rates: [32000, 44100, 48000] },
  eac3: { name: 'Dolby Digital Plus', encoder: 'eac3', rates: [32000, 44100, 48000] },
  mp2: { name: 'MP2', encoder: 'mp2', rates: [32000, 44100, 48000] },
  wma: { name: 'Windows Media Audio', encoder: 'wmav2', maxChannels: 2 },
  pcm: { name: 'PCM 16-bit', encoder: 'pcm_s16le', lossless: true },
  pcm24: { name: 'PCM 24-bit', encoder: 'pcm_s24le', lossless: true },
  pcmbe: { name: 'PCM 16-bit BE', encoder: 'pcm_s16be', lossless: true },
  ulaw: { name: 'µ-law', encoder: 'pcm_mulaw', lossless: true },
  amr: { name: 'AMR', encoder: 'libopencore_amrnb', fixed: { rate: 8000, channels: 1, bitrate: '12.2k' } },
  speex: { name: 'Speex', encoder: 'libspeex', rates: [8000, 16000, 32000] },
  adpcm: { name: 'ADPCM', encoder: 'adpcm_ima_wav', lossless: true },
  amvSound: { name: 'ADPCM AMV', encoder: 'adpcm_ima_amv', fixed: { rate: 22050, channels: 1 } },
  swfSound: { name: 'MP3', encoder: 'libmp3lame', rates: [11025, 22050, 44100] },
  dts: { name: 'DTS', encoder: 'dca', args: ['-strict', '-2'], rates: [44100, 48000] },
  tta: { name: 'True Audio', encoder: 'tta', lossless: true },
  wavpack: { name: 'WavPack', encoder: 'wavpack', lossless: true },
};

const video = (id, name, muxer, v, a, extra = {}) => ({ id, ext: extra.ext ?? id, name, kind: 'video', muxer, video: v, audio: a, ...extra });
const MP4V = ['h264', 'hevc', 'av1', 'mpeg4'];
const PS = { fps: [24, 25, 30, 50, 60, 23.976, 29.97, 59.94] };

export const VIDEO_FORMATS = [
  video('mp4', 'MP4', 'mp4', MP4V, ['aac', 'mp3', 'ac3', 'opus'], { faststart: true }),
  video('m4v', 'M4V', 'mp4', ['h264', 'hevc', 'mpeg4'], ['aac', 'ac3'], { faststart: true }),
  video('mov', 'QuickTime MOV', 'mov', ['h264', 'hevc', 'prores', 'dnxhr', 'mpeg4', 'mjpeg'], ['aac', 'pcm', 'pcm24', 'alac', 'mp3'], { faststart: true }),
  video('qt', 'QuickTime QT', 'mov', ['h264', 'mpeg4', 'mjpeg'], ['aac', 'pcm', 'mp3']),
  video('mkv', 'Matroska MKV', 'matroska', ['h264', 'hevc', 'av1', 'vp9', 'vp8', 'mpeg4', 'mpeg2', 'ffv1', 'prores'], ['aac', 'opus', 'flac', 'ac3', 'eac3', 'mp3', 'vorbis', 'pcm', 'dts']),
  video('webm', 'WebM', 'webm', ['vp9', 'av1', 'vp8'], ['opus', 'vorbis']),
  video('avi', 'AVI', 'avi', ['mpeg4', 'h264', 'msmpeg4', 'mjpeg'], ['mp3', 'ac3', 'pcm']),
  video('wmv', 'Windows Media WMV', 'asf', ['wmv2', 'msmpeg4'], ['wma', 'mp3']),
  video('asf', 'Windows Media ASF', 'asf', ['wmv2', 'msmpeg4'], ['wma', 'mp3']),
  video('flv', 'Flash Video FLV', 'flv', ['h264', 'flv1'], ['aac', 'mp3'], { audioRates: [44100, 22050] }),
  video('f4v', 'Flash MP4 F4V', 'f4v', ['h264'], ['aac', 'mp3']),
  video('3gp', '3GP', '3gp', ['h264', 'mpeg4', 'h263'], ['aac', 'amr']),
  video('3gpp', '3GPP', '3gp', ['h264', 'mpeg4', 'h263'], ['aac', 'amr']),
  video('3g2', '3GPP2 3G2', '3g2', ['h264', 'mpeg4', 'h263'], ['aac']),
  video('mpg', 'MPEG MPG', 'mpeg', ['mpeg2', 'mpeg1'], ['mp2', 'mp3', 'ac3'], PS),
  video('mpeg', 'MPEG', 'mpeg', ['mpeg2', 'mpeg1'], ['mp2', 'mp3', 'ac3'], PS),
  video('mpe', 'MPEG MPE', 'mpeg', ['mpeg1', 'mpeg2'], ['mp2', 'mp3'], PS),
  video('m1v', 'MPEG-1 M1V', 'mpeg1video', ['mpeg1'], [], PS),
  video('m2v', 'MPEG-2 M2V', 'mpeg2video', ['mpeg2'], [], PS),
  video('m2p', 'MPEG-2 M2P', 'vob', ['mpeg2'], ['mp2', 'ac3'], PS),
  video('vob', 'DVD VOB', 'dvd', ['mpeg2'], ['ac3', 'mp2', 'pcmbe'], { ...PS, audioRates: [48000] }),
  video('ts', 'MPEG-TS', 'mpegts', ['h264', 'hevc', 'mpeg2'], ['aac', 'ac3', 'mp2', 'mp3'], PS),
  video('m2ts', 'Blu-ray M2TS', 'mpegts', ['h264', 'hevc', 'mpeg2'], ['ac3', 'eac3'], { ...PS, args: ['-mpegts_m2ts_mode', '1'] }),
  video('mts', 'AVCHD MTS', 'mpegts', ['h264'], ['ac3', 'aac'], { ...PS, args: ['-mpegts_m2ts_mode', '1'] }),
  video('trp', 'HD broadcast TRP', 'mpegts', ['mpeg2', 'h264'], ['ac3', 'mp2'], PS),
  video('tod', 'Camcorder TOD', 'mpegts', ['mpeg2'], ['ac3', 'mp2'], PS),
  video('mod', 'Camcorder MOD', 'dvd', ['mpeg2'], ['ac3', 'mp2'], { ...PS, audioRates: [48000] }),
  video('mxf', 'MXF', 'mxf', ['mpeg2', 'dnxhr', 'h264'], ['pcm', 'pcm24'], { ...PS, audioRates: [48000] }),
  video('ogv', 'Ogg Video OGV', 'ogg', ['theora', 'vp8'], ['vorbis', 'opus', 'flac']),
  video('ogm', 'Ogg Media OGM', 'ogg', ['theora', 'vp8'], ['vorbis']),
  video('rm', 'RealMedia RM', 'rm', ['rv20'], ['ac3'], { multiple: 16 }),
  video('rmvb', 'RealMedia RMVB', 'rm', ['rv20'], ['ac3'], { multiple: 16 }),
  video('ram', 'RealMedia RAM', 'rm', ['rv20'], ['ac3'], { multiple: 16 }),
  video('amv', 'AMV player video', 'amv', ['amv'], ['amvSound'], { args: ['-block_size', '882'] }),
  video('swf', 'Flash SWF', 'swf', ['flv1', 'mjpeg'], ['swfSound']),
  video('mjpeg', 'Motion JPEG', 'mjpeg', ['mjpeg'], []),
  video('wtv', 'Windows TV WTV', 'wtv', ['mpeg2', 'h264'], ['mp2', 'ac3'], PS),
  video('dv', 'DV', 'dv', ['dv'], ['pcm'], { audioRates: [48000], channels: 2 }),
  video('nut', 'NUT', 'nut', ['ffv1', 'h264'], ['flac', 'pcm']),
  video('y4m', 'YUV4MPEG', 'yuv4mpegpipe', ['raw'], []),
  video('gif', 'Animated GIF', 'gif', ['gif'], []),
  video('apng', 'Animated PNG', 'apng', ['apng'], [], { args: ['-plays', '0'] }),
  video('webp-anim', 'Animated WebP', 'webp', ['webp'], [], { ext: 'webp', args: ['-loop', '0'] }),
];

const audio = (id, name, muxer, codecs, extra = {}) => ({ id, ext: extra.ext ?? id, name, kind: 'audio', muxer, video: [], audio: codecs, ...extra });
export const AUDIO_FORMATS = [
  audio('mp3', 'MP3', 'mp3', ['mp3']),
  audio('m4a', 'M4A', 'ipod', ['aac', 'alac']),
  audio('aac', 'AAC', 'adts', ['aac']),
  audio('wav', 'WAV', 'wav', ['pcm', 'pcm24', 'adpcm']),
  audio('flac', 'FLAC', 'flac', ['flac']),
  audio('ogg', 'Ogg Vorbis', 'ogg', ['vorbis', 'opus', 'flac']),
  audio('oga', 'Ogg Audio OGA', 'ogg', ['vorbis', 'flac']),
  audio('opus', 'Opus', 'opus', ['opus']),
  audio('wma', 'Windows Media WMA', 'asf', ['wma']),
  audio('aiff', 'AIFF', 'aiff', ['pcmbe']),
  audio('aif', 'AIF', 'aiff', ['pcmbe']),
  audio('ac3', 'Dolby Digital AC3', 'ac3', ['ac3']),
  audio('eac3', 'Dolby Digital Plus', 'eac3', ['eac3']),
  audio('mp2', 'MP2', 'mp2', ['mp2']),
  audio('au', 'Sun AU', 'au', ['pcmbe', 'ulaw']),
  audio('caf', 'Core Audio CAF', 'caf', ['pcm', 'alac']),
  audio('amr', 'AMR voice', 'amr', ['amr']),
  audio('m4b', 'Audiobook M4B', 'ipod', ['aac']),
  audio('m4r', 'Ringtone M4R', 'ipod', ['aac']),
  audio('mka', 'Matroska MKA', 'matroska', ['opus', 'flac', 'aac', 'mp3']),
  audio('weba', 'WebM Audio', 'webm', ['opus', 'vorbis']),
  audio('spx', 'Speex', 'spx', ['speex']),
  audio('tta', 'True Audio TTA', 'tta', ['tta']),
  audio('wv', 'WavPack', 'wv', ['wavpack']),
  audio('w64', 'Wave64', 'w64', ['pcm', 'pcm24']),
  audio('dts', 'DTS', 'dts', ['dts']),
  audio('voc', 'Creative VOC', 'voc', ['pcm']),
  audio('ra', 'RealAudio RA', 'rm', ['ac3']),
];

const image = (id, name, encoder, extra = {}) => ({ id, ext: extra.ext ?? id, name, kind: 'image', muxer: extra.muxer ?? 'image2', encoder, video: [], audio: [], ...extra });
export const IMAGE_FORMATS = [
  image('jpg', 'JPEG', 'mjpeg', { quality: 'q', pixel: 'yuvj444p' }),
  image('png', 'PNG', 'png', { alpha: true }),
  image('webp', 'WebP', 'libwebp', { quality: 'webp', alpha: true, muxer: 'webp' }),
  image('avif', 'AVIF', 'libaom-av1', { quality: 'av1', muxer: 'avif', args: ['-still-picture', '1', '-cpu-used', '6'], pixel: 'yuv420p', even: true }),
  image('bmp', 'BMP', 'bmp', { pixel: 'bgr24' }),
  image('tiff', 'TIFF', 'tiff', { alpha: true }),
  image('tif', 'TIF', 'tiff', { alpha: true }),
  image('gif-still', 'GIF', 'gif', { ext: 'gif', muxer: 'gif' }),
  image('tga', 'Targa TGA', 'targa', { alpha: true }),
  image('ico', 'Windows icon ICO', 'png', { muxer: 'ico', maximum: 256, alpha: true, pixel: 'rgba' }),
  image('jp2', 'JPEG 2000', 'jpeg2000', { muxer: 'image2' }),
  image('ppm', 'PPM', 'ppm'),
  image('pgm', 'PGM', 'pgm'),
  image('pcx', 'PCX', 'pcx', { pixel: 'rgb24' }),
  image('sgi', 'SGI', 'sgi'),
  image('qoi', 'QOI', 'qoi', { alpha: true }),
  image('hdr', 'Radiance HDR', 'hdr', { pixel: 'gbrpf32le' }),
  image('exr', 'OpenEXR', 'exr', { pixel: 'gbrpf32le' }),
  image('xbm', 'XBM', 'xbm'),
];

export const FORMATS = [...VIDEO_FORMATS, ...AUDIO_FORMATS, ...IMAGE_FORMATS];
export const formatOf = (id) => FORMATS.find((f) => f.id === id) ?? FORMATS[0];

// ───────────────────────── presets

const P = (id, group, ko, en, format, options = {}) => ({ id, group, ko, en, format, options });
export const PRESET_GROUPS = [
  { id: 'common', icon: 'exportVideo', ko: '자주 쓰는 형식', en: 'Common' },
  { id: 'web', icon: 'globe', ko: '웹·소셜', en: 'Web and social' },
  { id: 'phone', icon: 'phone', ko: '휴대폰', en: 'Phones' },
  { id: 'tablet', icon: 'tablet', ko: '태블릿', en: 'Tablets' },
  { id: 'tv', icon: 'tv', ko: 'TV·셋톱박스', en: 'TVs and boxes' },
  { id: 'console', icon: 'gamepad', ko: '게임기', en: 'Game consoles' },
  { id: 'disc', icon: 'disc', ko: '디스크', en: 'Discs' },
  { id: 'edit', icon: 'clapper', ko: '편집용', en: 'For editing' },
  { id: 'compress', icon: 'compress', ko: '압축', en: 'Compress' },
  { id: 'audio', icon: 'music', ko: '소리만', en: 'Sound only' },
  { id: 'image', icon: 'imageBg', ko: '그림', en: 'Pictures' },
];
const H = (height, extra = {}) => ({ height, ...extra });
const common = [['4K', 2160], ['1440p', 1440], ['1080p', 1080], ['720p', 720], ['480p', 480], ['360p', 360]];
const audioRates = [320, 256, 192, 128, 96, 64];
const each = (list, fn) => list.flatMap(fn);

export const PRESETS = [
  P('mp4', 'common', 'MP4 — 원본 크기', 'MP4 — same size', 'mp4'),
  ...each(common, ([n, h]) => [P(`mp4-${h}`, 'common', `MP4 ${n}`, `MP4 ${n}`, 'mp4', H(h))]),
  ...each(common.slice(0, 4), ([n, h]) => [P(`hevc-${h}`, 'common', `MP4 H.265 ${n}`, `MP4 H.265 ${n}`, 'mp4', H(h, { vcodec: 'hevc' }))]),
  ...each([['1080p', 1080], ['720p', 720]], ([n, h]) => [P(`mkv-${h}`, 'common', `MKV ${n}`, `MKV ${n}`, 'mkv', H(h)), P(`mov-${h}`, 'common', `MOV ${n}`, `MOV ${n}`, 'mov', H(h)), P(`avi-${h}`, 'common', `AVI ${n}`, `AVI ${n}`, 'avi', H(h)), P(`wmv-${h}`, 'common', `WMV ${n}`, `WMV ${n}`, 'wmv', H(h))]),
  P('remux-mp4', 'common', 'MP4 — 다시 압축하지 않음 (빠름)', 'MP4 — no re-encoding (fast)', 'mp4', { copy: true }),
  P('remux-mkv', 'common', 'MKV — 다시 압축하지 않음 (빠름)', 'MKV — no re-encoding (fast)', 'mkv', { copy: true }),
  ...each(common, ([n, h]) => [P(`webm-${h}`, 'web', `WebM VP9 ${n}`, `WebM VP9 ${n}`, 'webm', H(h))]),
  ...each([['1080p', 1080], ['720p', 720]], ([n, h]) => [P(`av1-${h}`, 'web', `WebM AV1 ${n}`, `WebM AV1 ${n}`, 'webm', H(h, { vcodec: 'av1' }))]),
  P('share-hd', 'web', '동영상 공유 사이트 1080p', 'Video sharing site 1080p', 'mp4', H(1080, { quality: 80, audioBitrate: 192, fps: 0 })),
  P('share-4k', 'web', '동영상 공유 사이트 4K', 'Video sharing site 4K', 'mp4', H(2160, { quality: 80, audioBitrate: 320 })),
  P('vertical', 'web', '세로 숏폼 1080×1920', 'Vertical short 1080×1920', 'mp4', { width: 1080, height: 1920, fit: 'crop' }),
  P('square', 'web', '정사각형 1080×1080', 'Square 1080×1080', 'mp4', { width: 1080, height: 1080, fit: 'crop' }),
  P('portrait', 'web', '세로 피드 1080×1350', 'Portrait feed 1080×1350', 'mp4', { width: 1080, height: 1350, fit: 'crop' }),
  P('messenger', 'web', '메신저용 작은 동영상', 'Small video for messengers', 'mp4', H(480, { quality: 45, audioBitrate: 96 })),
  P('gif', 'web', '움직이는 GIF', 'Animated GIF', 'gif', { width: 480, fps: 12 }),
  P('webp-anim', 'web', '움직이는 WebP', 'Animated WebP', 'webp-anim', { width: 640, fps: 15 }),
  P('apng', 'web', '움직이는 PNG', 'Animated PNG', 'apng', { width: 480, fps: 12 }),
  P('ogv', 'web', 'Ogg Video 720p', 'Ogg Video 720p', 'ogv', H(720)),
  P('flv', 'web', 'FLV 720p', 'FLV 720p', 'flv', H(720)),
  P('phone-hd', 'phone', '휴대폰 1080p', 'Phone 1080p', 'mp4', H(1080, { profile: 'main' })),
  P('phone-sd', 'phone', '휴대폰 720p', 'Phone 720p', 'mp4', H(720, { profile: 'main' })),
  P('phone-hevc', 'phone', '휴대폰 H.265 1080p', 'Phone H.265 1080p', 'mp4', H(1080, { vcodec: 'hevc' })),
  P('phone-4k', 'phone', '휴대폰 H.265 4K', 'Phone H.265 4K', 'mp4', H(2160, { vcodec: 'hevc' })),
  P('phone-android', 'phone', 'Android 휴대폰 (넓은 호환)', 'Android phone (widest support)', 'mp4', H(720, { profile: 'baseline', fps: 30 })),
  P('phone-ios', 'phone', 'iOS 휴대폰 (M4V)', 'iOS phone (M4V)', 'm4v', H(1080)),
  P('phone-old', 'phone', '오래된 휴대폰 3GP', 'Older phone 3GP', '3gp', { width: 352, height: 288, vcodec: 'h263', fps: 15, acodec: 'amr' }),
  P('phone-3g2', 'phone', '오래된 휴대폰 3G2', 'Older phone 3G2', '3g2', { width: 320, height: 240, vcodec: 'mpeg4', fps: 15 }),
  P('ringtone', 'phone', '벨소리 M4R', 'Ringtone M4R', 'm4r', { duration: 30 }),
  P('amv-player', 'phone', 'AMV 플레이어', 'AMV player', 'amv'),
  P('tablet-fhd', 'tablet', '태블릿 1080p', 'Tablet 1080p', 'mp4', H(1080)),
  P('tablet-qhd', 'tablet', '태블릿 1440p', 'Tablet 1440p', 'mp4', H(1440, { vcodec: 'hevc' })),
  P('tablet-hd', 'tablet', '태블릿 720p', 'Tablet 720p', 'mp4', H(720)),
  P('tablet-reader', 'tablet', '작은 태블릿 480p', 'Small tablet 480p', 'mp4', H(480, { profile: 'baseline' })),
  P('tv-4k', 'tv', 'TV 4K H.265', 'TV 4K H.265', 'mp4', H(2160, { vcodec: 'hevc', audioBitrate: 320 })),
  P('tv-hd', 'tv', 'TV 1080p', 'TV 1080p', 'mp4', H(1080, { audioBitrate: 256 })),
  P('tv-mkv', 'tv', 'TV 1080p MKV + Dolby Digital', 'TV 1080p MKV + Dolby Digital', 'mkv', H(1080, { acodec: 'ac3', audioBitrate: 448 })),
  P('tv-ts', 'tv', 'TV MPEG-TS 1080p', 'TV MPEG-TS 1080p', 'ts', H(1080)),
  P('tv-usb', 'tv', 'USB 재생기 AVI', 'USB player AVI', 'avi', { width: 720, height: 480, vcodec: 'mpeg4' }),
  P('tv-wtv', 'tv', 'Windows TV (WTV)', 'Windows TV (WTV)', 'wtv', H(1080)),
  P('console-hd', 'console', '게임기 1080p', 'Console 1080p', 'mp4', H(1080, { fps: 30 })),
  P('console-60', 'console', '게임기 1080p 60', 'Console 1080p 60', 'mp4', H(1080, { fps: 60 })),
  P('console-4k', 'console', '게임기 4K', 'Console 4K', 'mp4', H(2160, { vcodec: 'hevc' })),
  P('console-720', 'console', '휴대용 게임기 720p', 'Handheld console 720p', 'mp4', H(720, { profile: 'main' })),
  P('console-old', 'console', '오래된 휴대용 게임기', 'Older handheld', 'mp4', { width: 480, height: 272, profile: 'baseline' }),
  P('dvd-pal', 'disc', 'DVD PAL 720×576', 'DVD PAL 720×576', 'vob', { width: 720, height: 576, fps: 25, bitrate: 6000, acodec: 'ac3', audioBitrate: 192 }),
  P('dvd-ntsc', 'disc', 'DVD NTSC 720×480', 'DVD NTSC 720×480', 'vob', { width: 720, height: 480, fps: 29.97, bitrate: 6000, acodec: 'ac3', audioBitrate: 192 }),
  P('vcd', 'disc', 'Video CD 352×240', 'Video CD 352×240', 'mpg', { width: 352, height: 240, fps: 29.97, vcodec: 'mpeg1', bitrate: 1150, audioBitrate: 224, sampleRate: 44100 }),
  P('svcd', 'disc', 'Super VCD 480×480', 'Super VCD 480×480', 'mpg', { width: 480, height: 480, fps: 29.97, bitrate: 2500, audioBitrate: 224, sampleRate: 44100 }),
  P('bluray', 'disc', 'Blu-ray M2TS 1080p', 'Blu-ray M2TS 1080p', 'm2ts', { width: 1920, height: 1080, fps: 23.976, bitrate: 20000, audioBitrate: 448 }),
  P('avchd', 'disc', 'AVCHD 1080p', 'AVCHD 1080p', 'mts', { width: 1920, height: 1080, fps: 25, bitrate: 14000, audioBitrate: 256 }),
  P('prores', 'edit', 'ProRes 422 (MOV)', 'ProRes 422 (MOV)', 'mov', { vcodec: 'prores', acodec: 'pcm' }),
  P('dnxhr', 'edit', 'DNxHR SQ (MOV)', 'DNxHR SQ (MOV)', 'mov', { vcodec: 'dnxhr', acodec: 'pcm' }),
  P('mxf', 'edit', 'MXF MPEG-2', 'MXF MPEG-2', 'mxf', { bitrate: 50000 }),
  P('ffv1', 'edit', '무손실 FFV1 (MKV)', 'Lossless FFV1 (MKV)', 'mkv', { vcodec: 'ffv1', acodec: 'flac' }),
  P('proxy', 'edit', '가벼운 편집 사본 540p', 'Light editing copy 540p', 'mp4', H(540, { quality: 60, keyframes: 10 })),
  P('dv', 'edit', 'DV PAL', 'DV PAL', 'dv'),
  P('mjpeg-avi', 'edit', 'Motion JPEG (AVI)', 'Motion JPEG (AVI)', 'avi', { vcodec: 'mjpeg', acodec: 'pcm', quality: 85 }),
  ...each([[90, '고화질', 'High quality'], [60, '보통', 'Balanced'], [35, '작게', 'Small'], [15, '아주 작게', 'Very small']], ([q, ko, en]) => [P(`small-h264-${q}`, 'compress', `H.264 ${ko}`, `H.264 ${en}`, 'mp4', { quality: q, audioBitrate: q > 50 ? 160 : 96 }), P(`small-hevc-${q}`, 'compress', `H.265 ${ko}`, `H.265 ${en}`, 'mp4', { quality: q, vcodec: 'hevc', audioBitrate: q > 50 ? 160 : 96 })]),
  ...each([8, 10, 16, 25, 50, 100, 200, 500], (mb) => [P(`fit-${mb}`, 'compress', `${mb} MB 이하로`, `Under ${mb} MB`, 'mp4', { targetMb: mb, ...(mb <= 25 ? { height: 720 } : {}) })]),
  ...each(audioRates, (r) => [P(`mp3-${r}`, 'audio', `MP3 ${r} kbps`, `MP3 ${r} kbps`, 'mp3', { audioBitrate: r })]),
  ...each([256, 192, 128, 96], (r) => [P(`m4a-${r}`, 'audio', `M4A AAC ${r} kbps`, `M4A AAC ${r} kbps`, 'm4a', { audioBitrate: r })]),
  ...each([192, 128, 64, 32], (r) => [P(`opus-${r}`, 'audio', `Opus ${r} kbps`, `Opus ${r} kbps`, 'opus', { audioBitrate: r })]),
  ...each([192, 128], (r) => [P(`ogg-${r}`, 'audio', `Ogg Vorbis ${r} kbps`, `Ogg Vorbis ${r} kbps`, 'ogg', { audioBitrate: r }), P(`wma-${r}`, 'audio', `WMA ${r} kbps`, `WMA ${r} kbps`, 'wma', { audioBitrate: r })]),
  P('wav-cd', 'audio', 'WAV CD 음질', 'WAV CD quality', 'wav', { sampleRate: 44100, channels: 2 }),
  P('wav-24', 'audio', 'WAV 24비트 48 kHz', 'WAV 24-bit 48 kHz', 'wav', { acodec: 'pcm24', sampleRate: 48000 }),
  P('wav-speech', 'audio', 'WAV 음성 인식용 16 kHz', 'WAV for speech recognition 16 kHz', 'wav', { sampleRate: 16000, channels: 1 }),
  P('flac', 'audio', 'FLAC 무손실', 'FLAC lossless', 'flac'),
  P('alac', 'audio', 'Apple Lossless', 'Apple Lossless', 'm4a', { acodec: 'alac' }),
  P('aiff', 'audio', 'AIFF', 'AIFF', 'aiff'),
  P('ac3-51', 'audio', 'Dolby Digital 448 kbps', 'Dolby Digital 448 kbps', 'ac3', { audioBitrate: 448 }),
  P('audiobook', 'audio', '오디오북 M4B', 'Audiobook M4B', 'm4b', { audioBitrate: 64, channels: 1 }),
  P('voice', 'audio', '음성 메모 AMR', 'Voice note AMR', 'amr'),
  ...each([[95, '고화질', 'high quality'], [80, '보통', 'normal'], [55, '작게', 'small']], ([q, ko, en]) => [P(`jpg-${q}`, 'image', `JPEG ${ko}`, `JPEG ${en}`, 'jpg', { quality: q }), P(`webp-${q}`, 'image', `WebP ${ko}`, `WebP ${en}`, 'webp', { quality: q })]),
  P('png', 'image', 'PNG', 'PNG', 'png'),
  P('avif', 'image', 'AVIF', 'AVIF', 'avif', { quality: 70 }),
  P('tiff', 'image', 'TIFF', 'TIFF', 'tiff'),
  P('bmp', 'image', 'BMP', 'BMP', 'bmp'),
  P('ico', 'image', 'Windows 아이콘', 'Windows icon', 'ico', { width: 256 }),
  P('jpg-1920', 'image', 'JPEG 최대 1920', 'JPEG up to 1920', 'jpg', { width: 1920, quality: 85 }),
  P('jpg-1080', 'image', 'JPEG 최대 1080', 'JPEG up to 1080', 'jpg', { width: 1080, quality: 82 }),
  P('thumb', 'image', '작은 그림 320', 'Thumbnail 320', 'jpg', { width: 320, quality: 80 }),
];
export const presetOf = (id) => PRESETS.find((p) => p.id === id) ?? null;

// ───────────────────────── what is read

export const INPUTS = {
  video: ('mp4 m4v mov qt mkv mk3d webm avi divx xvid wmv asf flv f4v f4p 3gp 3gpp 3g2 3gp2 mpg mpeg mpe mpv m1v m2v m2p m4p mp2v vob evo ifo ts m2ts m2t mts trp tp tod mod mxf ogv ogm ogx rm rmvb ram rv amv swf '
    + 'mjpeg mjpg nsv wtv dv dif nut y4m ivf vro dat bik smk roq fli flc flic cpk thp vmd nuv pva gxf lxf mve mtv mvi mlv r3d braw moflex ismv isma obu hevc h265 265 h264 264 avc av1 vc1 cdg xesc xmv yuv usm ws pss psp str h261 h263 drc ifv ivr vivo viv apng').split(' '),
  audio: ('mp3 m4a m4b m4r aac wav wave flac ogg oga opus wma aiff aif aifc ac3 eac3 ec3 mp2 mp1 mpa au snd caf amr awb mka weba spx tta wv w64 rf64 dts dtshd dtsma thd truehd mlp ape mpc mpp ofr shn voc ra gsm adx aax xa vqf tak dsf dff '
    + 'oma omg aa3 at3 at9 it xm s3m mod669 mtm umx stm mo3 vgm spc nsf sid hca brstm bfstm genh qcp sln g722 g729 sbc aptx rso sf ircam').split(' '),
  image: ('jpg jpeg jpe jfif png webp avif heic heif bmp dib gif tiff tif tga ico cur jp2 j2k jpf jpx ppm pgm pbm pnm pam pcx sgi rgb bw ras qoi hdr exr dds psd xbm xpm xwd dpx cin fits svg jxl pix pfm wbmp').split(' '),
};
export const INPUT_EXTENSIONS = [...INPUTS.video, ...INPUTS.audio, ...INPUTS.image];
/** All formats the app reads or writes, counted once. */
export const FORMAT_COUNT = new Set([...INPUT_EXTENSIONS, ...FORMATS.map((f) => f.ext)]).size;

const extOf = (name) => String(name).split('.').pop().toLowerCase();
export const kindOf = (name, type = '') => {
  const ext = extOf(name);
  for (const kind of ['video', 'audio', 'image']) if (INPUTS[kind].includes(ext)) return kind;
  return ['video', 'audio', 'image'].find((kind) => String(type).startsWith(`${kind}/`)) ?? null;
};
