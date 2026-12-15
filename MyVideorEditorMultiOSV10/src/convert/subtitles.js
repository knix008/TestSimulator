// Subtitle files on their way into a video: languages as the containers write them, old encodings
// turned into UTF-8 (FFmpeg reads nothing else without being told), and the arguments that put
// subtitles in as tracks of their own (they can be turned on and off while playing). Pure, but for utf8Subtitles.

/** Two letters → the three of ISO 639-2, which MP4 and Matroska use. */
const THREE = Object.fromEntries('ko:kor en:eng ja:jpn zh:zho es:spa fr:fra de:deu vi:vie ru:rus pt:por tr:tur pl:pol ca:cat nl:nld ar:ara sv:swe it:ita id:ind hi:hin fi:fin he:heb uk:ukr el:ell ms:msa cs:ces ro:ron da:dan hu:hun ta:tam no:nor th:tha ur:urd hr:hrv bg:bul lt:lit la:lat mi:mri ml:mal cy:cym sk:slk te:tel fa:fas lv:lav bn:ben sr:srp az:aze sl:slv kn:kan et:est mk:mkd br:bre eu:eus is:isl hy:hye ne:nep mn:mon bs:bos kk:kaz sq:sqi sw:swa gl:glg mr:mar pa:pan si:sin km:khm sn:sna yo:yor so:som af:afr oc:oci ka:kat be:bel tg:tgk sd:snd gu:guj am:amh yi:yid lo:lao uz:uzb fo:fao ht:hat ps:pus tk:tuk nn:nno mt:mlt sa:san lb:ltz my:mya bo:bod tl:tgl mg:mlg as:asm tt:tat haw:haw ln:lin ha:hau ba:bak jw:jav su:sun'.split(' ').map((x) => x.split(':')));
export const threeLetters = (code) => THREE[String(code ?? '').toLowerCase().split('-')[0]] ?? (/^[a-z]{3}$/.test(code ?? '') ? code : 'und');
export const twoLetters = (code) => Object.keys(THREE).find((k) => THREE[k] === code || k === code) ?? '';

const TEXT = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'sami', 'microdvd', 'subviewer'];
/** The subtitle format of each container that can hold some ('' = none). */
export const trackCodec = (muxer) => ({ mp4: 'mov_text', ipod: 'mov_text', mov: 'mov_text', matroska: 'subrip', webm: 'webvtt' }[muxer] ?? '');

/** The tracks of the source a container can take over: [{ index, codec }] ('copy' where it holds any kind). */
export function keptTracks(source, muxer) {
  const codec = trackCodec(muxer);
  if (!codec) return [];
  return (source.subtitleTracks ?? []).map((s, index) => ({ index, language: s.language, codec: muxer === 'matroska' && s.codec !== 'mov_text' ? 'copy' : TEXT.includes(s.codec) ? codec : '' })).filter((s) => s.codec);
}

/** The codec and the script for a subtitle language guessed from its file name ("film.ko.srt" → "ko"). */
export function languageOfName(name) {
  const parts = String(name).toLowerCase().replace(/\.[^.]+$/, '').split(/[._\-\s()[\]]+/).slice(-2);
  for (const part of parts.reverse()) { if (THREE[part]) return part; const two = twoLetters(part); if (part.length === 3 && two) return two; if ({ kor: 1, korean: 1 }[part]) return 'ko'; if (part === 'english') return 'en'; }
  return '';
}

/**
 * Adds subtitle tracks to the argument lists of a conversion (args.js). `tracks`: [{ path, language,
 * title, ass }] files; `kept`: from keptTracks. Subtitles start with the cut and follow the speed.
 */
export function withTracks(steps, { input, tracks = [], kept = [], muxer, from = 0, speed = 1, num }) {
  const codec = trackCodec(muxer);
  if (!codec || (!tracks.length && !kept.length)) return steps;
  const inputs = [];
  const maps = [];
  const marks = [];
  const at = (path) => inputs.push({ path }) - 1;
  const own = kept.length && speed !== 1 ? at(input) : null;
  const files = tracks.map((s) => at(s.path));
  const scale = speed !== 1 ? ['-itsscale', num(1 / speed, 6)] : [];
  return steps.map((step) => {
    if (step.pass === 1) return step;
    const args = [...step.args];
    const before = args.filter((x) => x === '-i').length;
    const list = [...kept.map((k) => ({ map: `${own === null ? 0 : before + own}:s:${k.index}`, codec: k.codec, language: k.language })), ...tracks.map((s, i) => ({ map: `${before + files[i]}:0`, codec: s.ass && muxer === 'matroska' ? 'ass' : codec, language: s.language, title: s.title }))];
    maps.length = 0; marks.length = 0;
    list.forEach((s, i) => {
      maps.push('-map', s.map);
      marks.push(`-c:s:${i}`, s.codec, `-metadata:s:s:${i}`, `language=${threeLetters(s.language)}`, ...(s.title ? [`-metadata:s:s:${i}`, `title=${s.title}`] : []), `-disposition:s:${i}`, i === 0 ? 'default' : '0');
    });
    const added = inputs.flatMap((x) => [...scale, ...(from > 0 ? ['-ss', num(from)] : []), '-i', x.path]);
    args.splice(args.lastIndexOf('-i') + 2, 0, ...added);
    args.splice(args.indexOf('-sn'), 1, ...maps);
    args.splice(args.lastIndexOf('-f'), 0, ...marks);
    return { ...step, args };
  });
}

/** Subtitle text in any usual encoding → text. Files without a mark that are no UTF-8 are read in `legacy`. */
export function readSubtitleText(bytes, legacy = 'euc-kr') {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  for (const code of ['utf-8', legacy]) { try { return new TextDecoder(code, { fatal: true }).decode(bytes); } catch { /* not this one */ } }
  return new TextDecoder('windows-1252').decode(bytes);
}

/** The subtitle source as a UTF-8 file. `blobOf`: the engine's. */
export async function utf8Subtitles(source, blobOf, legacy) {
  const bytes = new Uint8Array(await (await blobOf(source)).arrayBuffer());
  return { name: source.name, file: new File([readSubtitleText(bytes, legacy)], source.name, { type: 'text/plain' }), size: bytes.length };
}
