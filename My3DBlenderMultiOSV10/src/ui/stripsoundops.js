// Sound operators: the mixdown into a file, opening sounds, giving them out again, and mixing anew.
import { CONTAINERS, channelsIn, codecsOf, encodeSound, formatsOf, isLossy, rateFor } from '../core/soundfiles.js';
import { newId } from '../core/doc.js';
import { SPEAKERS } from '../core/stripsound.js';
import { openSequence, modernize } from '../core/stripops.js';
import { selectedStrips } from '../core/stripedit.js';
import { saveBlobFile } from '../platform/native.js';
import { askOp } from './askop.js';
import { t } from './i18n.js';
import { saveSequence } from './physicsui.js';
import { forgetSounds } from './sound.js';
import { SOUNDS, extensionOf, pickFiles } from './stripuiops.js';

const NAMES = { MATROSKA: 'Matroska (MKV)', OGG: 'Ogg', VORBIS: 'Vorbis', AC3: 'AC-3' };
const said_ = (v) => NAMES[v] ?? v;
const LAYOUTS = { MONO: ['Mono', '모노'], STEREO: ['Stereo', '스테레오'], STEREO_LFE: ['Stereo + Low', '스테레오 + 저음'], SURROUND4: ['4 Channels', '4채널'], SURROUND5: ['5 Channels', '5채널'], SURROUND51: ['5.1 Surround', '5.1 서라운드'], SURROUND61: ['6.1 Surround', '6.1 서라운드'], SURROUND71: ['7.1 Surround', '7.1 서라운드'] };
const speakers = (v) => t(...LAYOUTS[v]);
const samples = (v) => ({ U: t(`${v.slice(1)}-bit Unsigned`, `${v.slice(1)}비트 부호 없음`), S: t(`${v.slice(1)}-bit`, `${v.slice(1)}비트`), F: t(`${v.slice(1)}-bit Float`, `${v.slice(1)}비트 실수`) })[v[0]];

/** Asks for what the sound file is to be, then writes it. */
export const openMixdown = (app) => askOp(app, 'sound.mixdown', { width: 380, height: 420 });

export function registerStripSoundOps(app, register, { out, base, said, during, fail, RANGE }) {
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id: `sound.${id}`, en, ko, icon, undo: false, poll, props, exec });
  const int = (name, en, ko, def, min, max, step = 1, more = {}) => ({ name, en, ko, type: 'int', def, min, max, step, ...more });
  const active = () => { const seq = openSequence(app.doc); return seq.strips.find((s) => s.id === seq.active) ?? null; };
  const heard = () => selectedStrips(openSequence(app.doc)).filter((s) => ['SOUND', 'MOVIE'].includes(s.type) && s.clip);
  const clipOf = (id) => (app.doc.clips ?? []).find((c) => c.id === id || c.name === id) ?? null;

  op('mixdown', 'Mix Down Sound...', '소리 파일로 섞기...', 'sound', () => (app.doc.sequence?.strips?.length ?? 0) > 0, (_, p) => {
    const codec = codecsOf(p.container).includes(p.codec) ? p.codec : codecsOf(p.container)[0];
    const format = formatsOf(codec).includes(p.format) ? p.format : formatsOf(codec)[0];
    // Each channel in a file of its own needs no more than one.
    if (!p.split_channels && SPEAKERS[p.channels].length > channelsIn(codec)) throw new Error(t(`${said_(codec)} has ${channelsIn(codec)} channels at most`, `${said_(codec)} 는 채널이 ${channelsIn(codec)}개까지입니다`));
    const rate = rateFor(codec, p.mixrate);
    if (rate !== p.mixrate) app.log(t(`${said_(codec)} has no ${p.mixrate} Hz; ${rate} Hz is used`, `${said_(codec)} 에는 ${p.mixrate} Hz가 없어 ${rate} Hz로 씁니다`), 'warning');
    during(t('Mixing down', '소리 섞는 중'), async (dialog, isCancelled) => {
      const mix = await out.sound(p.range, { rate, layout: p.channels, accuracy: p.accuracy });
      if (!mix) throw new Error(t('Nothing in the sequence makes a sound', '시퀀스에 소리가 없습니다'));
      const each = p.split_channels && mix.channels.length > 1 ? mix.channels.map((c) => ({ rate: mix.rate, channels: [c], layout: 'MONO' })) : [{ ...mix, layout: p.channels }];
      const files = [];
      for (const [i, part] of each.entries()) {
        const file = await encodeSound(part, { container: p.container, codec, format, bitrate: p.bitrate, isCancelled, onProgress: (k) => dialog.set((i + k) / each.length, t('Writing the sound file', '소리 파일 쓰는 중')) });
        if (!file || isCancelled()) return;
        files.push({ name: `${base()}${each.length > 1 ? `_${i + 1}` : ''}.${file.extension}`, bytes: file.bytes, type: file.type });
      }
      const [{ name, bytes, type }] = files;
      const extension = extensionOf(name);
      said(files.length > 1 ? await saveSequence(files, `${base()}_sound`) : await saveBlobFile(name, new Blob([bytes], { type }), [{ name: extension.toUpperCase(), extensions: [extension] }]));
    }).catch(fail('Could not export the sound', '소리를 내보낼 수 없습니다'));
  }, [
    int('accuracy', 'Accuracy', '정밀도', 1024, 1, 16777216),
    { name: 'container', en: 'Container', ko: '파일 형식', type: 'enum', def: 'FLAC', options: Object.keys(CONTAINERS), nameOf: said_ },
    { name: 'codec', en: 'Codec', ko: '코덱', type: 'enum', def: 'FLAC', options: [...new Set(Object.values(CONTAINERS).flat())], choose: (v) => codecsOf(v.container), nameOf: said_ },
    { name: 'channels', en: 'Channels', ko: '채널', type: 'enum', def: 'STEREO', options: Object.keys(SPEAKERS), nameOf: speakers },
    { name: 'format', en: 'Sample Format', ko: '샘플 형식', type: 'enum', def: 'S16', options: ['U8', 'S16', 'S24', 'S32', 'F32', 'F64'], choose: (v) => formatsOf(v.codec), when: (v) => !isLossy(v.codec), nameOf: samples },
    int('mixrate', 'Sample Rate', '샘플 속도', 48000, 8000, 192000, 100),
    int('bitrate', 'Bitrate', '비트 전송률', 192, 32, 512, 8, { when: (v) => isLossy(v.codec) }),
    { name: 'split_channels', en: 'Split Channels', ko: '채널마다 파일로', type: 'bool', def: false },
    { ...RANGE, def: 'SCENE' },
  ]);

  const open = (_, p) => {
    const known = p.source ? clipOf(p.source) : null;
    if (p.source && known?.kind !== 'SOUND') return 'CANCELLED';
    // One sound may be heard in both ways: the other way is a clip of its own.
    const again = async () => { if (Boolean(known.mono) === p.mono) return known; const { mono: _, ...rest } = known; const clip = { ...rest, id: newId('clip'), ...(p.mono ? { mono: true } : {}) }; app.doc.clips.push(clip); return clip; };
    const opened = known ? again() : pickFiles(SOUNDS, false).then(([file]) => file && app.stripSources.soundClip(file, { mono: p.mono }));
    opened.then((clip) => {
      if (!clip) return;
      // The active sound strip plays it from now on.
      const s = active();
      if (s?.type === 'SOUND') {
        const old = clipOf(s.clip)?.name;
        const total = clip.seconds ? Math.max(1, Math.round(clip.seconds * (app.doc.fps || 24))) : s.total ?? s.length;
        Object.assign(modernize(s), { clip: clip.id, total, ...(s.name === old ? { name: clip.name } : {}) });
      }
      app.commit(t('Open Sound', '소리 열기'));
    }).catch(fail('Could not add the sound', '소리를 추가할 수 없습니다'));
    return undefined;
  };
  const MONO = (def) => [{ name: 'mono', en: 'Mono', ko: '모노', type: 'bool', def }, { name: 'source', type: 'string', def: null, hidden: true }];
  op('open', 'Open Sound...', '소리 열기...', 'sound', () => true, open, MONO(false));
  op('open_mono', 'Open Sound as Mono...', '소리를 모노로 열기...', 'sound', () => true, open, MONO(true));
  op('unpack', 'Save the Sound as a File...', '소리를 파일로 저장...', 'export', () => heard().length > 0 || (app.doc.clips ?? []).some((c) => c.kind === 'SOUND'), (_, p) => {
    const clip = p.id ? clipOf(p.id) : clipOf(heard().find((s) => s === active())?.clip ?? heard()[0]?.clip);
    if (!clip?.dataUrl) return 'CANCELLED';
    const [head, data] = [clip.dataUrl.slice(0, clip.dataUrl.indexOf(',')), clip.dataUrl.slice(clip.dataUrl.indexOf(',') + 1)];
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const extension = /\.\w+$/.test(clip.name) ? extensionOf(clip.name) : /audio\/(\w+)/.exec(head)?.[1] ?? 'wav';
    saveBlobFile(`${clip.name.replace(/\.\w+$/, '')}.${extension}`, new Blob([bytes], { type: /data:([^;]+)/.exec(head)?.[1] }), [{ name: extension.toUpperCase(), extensions: [extension] }]).then(said).catch(fail('Could not export the sound', '소리를 내보낼 수 없습니다'));
    return undefined;
  }, [{ name: 'id', type: 'string', def: null, hidden: true }]);
  op('bake_animation', 'Mix the Sound Again', '소리 다시 섞기', 'refresh', () => (app.doc.sequence?.strips?.length ?? 0) > 0, () => { forgetSounds(); app.soundPlayer?.again(); });
}
