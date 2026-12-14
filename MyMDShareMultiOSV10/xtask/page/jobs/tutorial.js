// `cargo xtask tutorial <docs|video|check>`: runs the in-app tutorial in the real desktop app (the
// app `cargo xtask` builds, its own profile and data folder — nothing of the user's is touched) and
// records it:
//
//   docs    one screenshot per step, in Korean and in English → doc/images/<ko|en>/tutorial/, and the
//           tutorial documents doc/Tutorial.md (Korean) + doc/Tutorial.en.md (xtask then makes the
//           HTML pages: cargo xtask docs)
//   video   the whole tour on auto play → MyMDShare-Tutorial.mp4 in the project root only (H.264,
//           yuv420p, faststart; not part of the program or its installer). Needs ffmpeg (PATH,
//           FFMPEG=…, or Chocolatey's). CRF=… overrides the quality (default 24).
//   check   every step once, fails on page errors
import { emit, info } from '../host.js';
import { execFileSync } from '../node/child_process.js';
import fs from '../node/fs.js';
import path from '../node/path.js';

const root = info.root;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text) => emit({ type: 'log', text });
const WIDTH = 1440;
const HEIGHT = 900;
const LANGUAGES = ['ko', 'en'];

/** GitHub-style heading anchors, as the document pages make them (xtask/src/docs.rs slugify). */
const slugify = (text) => String(text).trim().toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** Picture of a step: doc/images/<lang>/tutorial/NN-id.jpg (path relative to doc/). */
export const stepImage = (lang, index, id) => `images/${lang}/tutorial/${String(index + 1).padStart(2, '0')}-${id}.jpg`;

export async function run(mode) {
  if (!['docs', 'video', 'check'].includes(mode)) throw new Error(`unknown mode ${mode} (docs | video | check)`);
  const { App } = await import('/test/e2e/harness.mjs');
  const app = new App();
  emit({ type: 'spin', text: 'starting the app…' });
  await app.start();
  const page = app.main;
  const evalJs = (code) => page.eval(code);
  const P = 'window.__mymdshare';
  // The first-run welcome popup is not part of the tour.
  await app.popup('welcome', 4000).then((p) => p.close()).catch(() => {});
  await evalJs(`${P}.popups.closeAll().then(() => 1)`).catch(() => {});
  await evalJs(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${WIDTH}, height: ${HEIGHT} } } }).then(() => 1)`);
  await evalJs(`window.__TAURI_INTERNALS__.invoke('plugin:window|center', { label: 'main' }).then(() => 1, () => 1)`);
  await sleep(800);

  const steps = await evalJs(`(async () => (await import('/src/ui/tutorial.js')).STEPS.map((s) => ({ id: s.id, chapter: s.chapter })))()`);
  const chapters = await evalJs(`(async () => (await import('/src/ui/tutorial.js')).CHAPTERS)()`);
  const tour = `${P}.tutorial()`;
  // Null-safe and "active": the tutorial object exists only after the first start, and before it starts its state reads "step 0, not busy".
  const ready = (index) => `Boolean(${tour}?.state().active && ${tour}.state().index === ${index} && !${tour}.state().busy)`;
  const waitStep = (index, timeout = 60000) => page.waitFor(ready(index), { timeout, message: `tutorial step ${index + 1}` });
  const errors = [];
  page.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));

  try {
    if (mode === 'docs' || mode === 'check') {
      // The app is there (the toolbar is drawn) before the tour starts.
      await page.waitFor(`Boolean(${P}?.actions && document.querySelector('#toolbar .tool-button'))`, { timeout: 40000, message: 'the app is ready' });
      for (const lang of mode === 'docs' ? LANGUAGES : ['ko']) {
        const outDir = path.join(root, 'doc', 'images', lang, 'tutorial');
        if (mode === 'docs') { fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true }); }
        await evalJs(`(${P}.actions.updateSettings({ language: '${lang}' }), 1)`);
        await sleep(800);
        await evalJs(`(${P}.actions.startTutorial(), 1)`);
        for (let i = 0; i < steps.length; i++) {
          if (i > 0) await evalJs(`${tour}.next(); 1`);
          await waitStep(i);
          await sleep(1200); // let the step settle (animations, popups opening)
          if (mode === 'docs') {
            // A capture can come back empty while the page is busy (a popup frame loading): try again.
            let shot = null;
            for (let attempt = 0; attempt < 5 && !shot?.result?.data; attempt++) {
              if (attempt) await sleep(800);
              shot = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }).catch(() => null);
            }
            if (!shot?.result?.data) throw new Error(`${lang} step ${i + 1} (${steps[i].id}): no screenshot (${shot?.error?.message ?? 'empty'})`);
            fs.writeFileSync(path.join(root, 'doc', stepImage(lang, i, steps[i].id)), Buffer.from(shot.result.data, 'base64'));
          }
          emit({ type: 'spin', text: `tutorial ${lang} ${i + 1}/${steps.length} · ${steps[i].id}` });
        }
        await evalJs(`${tour}.stop().then(() => 1)`);
        await sleep(1500);
      }
      if (mode === 'docs') await writeDocs(steps, chapters);
    } else if (mode === 'video') {
      const frameDir = fs.mkdtempSync(path.join(app.work, 'frames-'));
      const frames = [];
      page.on('Page.screencastFrame', (frame) => {
        const file = path.join(frameDir, `${String(frames.length).padStart(6, '0')}.jpg`);
        fs.writeFileSync(file, Buffer.from(frame.data, 'base64'));
        frames.push({ file, time: frame.metadata.timestamp });
        page.send('Page.screencastFrameAck', { sessionId: frame.sessionId });
      });
      await page.waitFor(`Boolean(${P}?.actions && document.querySelector('#toolbar .tool-button'))`, { timeout: 40000, message: 'the app is ready' });
      await page.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
      await sleep(500);
      await evalJs(`(${P}.actions.startTutorial({ autoplay: true }), 1)`);
      await page.waitFor(ready(steps.length - 1), { timeout: 30 * 60000, message: 'auto play reaches the last step' });
      await sleep(6000);
      await page.send('Page.stopScreencast');
      await evalJs(`${tour}.stop().then(() => 1)`);
      // Frames come only when something changes: hold each one until the next (concat demuxer durations). The
      // durations follow the real clock exactly (from rounded offsets, so rounding never adds up): the video runs at
      // real speed and the step times of the sidecar match it. (A minimum per frame stretched the video by a third.)
      const origin = frames[0].time;
      const offset = (time) => Math.round((time - origin) * 1000) / 1000;
      const endOf = (i) => offset(frames[i + 1]?.time ?? frames[i].time + 2);
      const list = frames.map((f, i) => `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, endOf(i) - offset(f.time)).toFixed(3)}`).join('\n');
      const listFile = path.join(frameDir, 'list.txt');
      fs.writeFileSync(listFile, `${list}\nfile '${frames[frames.length - 1].file.replace(/\\/g, '/')}'\n`);
      const out = path.join(root, 'MyMDShare-Tutorial.mp4');
      // Screen content: mostly still pictures with sharp text. -tune stillimage and a keyframe every 4 s keep the
      // tour small without blurring the text.
      const crf = process.env.CRF ?? '24';
      execFileSync(ffmpeg(), ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `fps=30,scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease:out_range=tv,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p`, '-color_range', 'tv',
        '-c:v', 'libx264', '-preset', 'slow', '-tune', 'stillimage', '-crf', crf, '-g', '120', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
      log(`${frames.length} frames → ${path.relative(root, out)} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${endOf(frames.length - 1).toFixed(0)} s, CRF ${crf})`);
    }
    if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
  } finally {
    await app.stop();
  }
}

/** ffmpeg: FFMPEG=…, then PATH, then Chocolatey's shim on Windows. */
function ffmpeg() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return 'ffmpeg'; } catch { /* not on PATH */ }
  const choco = 'C:/ProgramData/chocolatey/bin/ffmpeg.exe';
  if (process.platform === 'win32' && fs.existsSync(choco)) return choco;
  throw new Error('ffmpeg is needed (on PATH, or FFMPEG=<path>)');
}

/** doc/Tutorial.md (Korean) and doc/Tutorial.en.md: the tutorial's own text, a "try it" task and a picture per step. */
async function writeDocs(list, chapterIds) {
  const { TRY } = await import('./tutorial-try.js');
  const dicts = {};
  for (const lang of LANGUAGES) dicts[lang] = (await import(`/src/i18n/${lang}.js`)).default;
  const intro = {
    ko: [
      '# MyMDShare 튜토리얼',
      '',
      `MyMDShare 를 처음 쓰는 분을 위한 따라 하기 안내서입니다. 앱 안의 **튜토리얼**과 같은 순서로 ${list.length}단계를 지나며, 단계마다 화면 그림과 무엇을 보여 주는지, 그리고 직접 해 볼 일(**해 보기**)이 있습니다. 기능 하나하나의 자세한 설명은 [사용 설명서](UsersGuide.md)에 있습니다.`,
      '',
      '> English version: [Tutorial.en.md](Tutorial.en.md)',
      '',
      '## 준비',
      '',
      '- 데스크톱 앱(Windows · macOS · Linux)이나 웹 브라우저에서 MyMDShare 를 엽니다. 화면과 순서는 어디서나 같습니다.',
      '- 튜토리얼은 메모리에만 있는 예제 보관함 **기능 둘러보기**로 진행합니다. 내 노트와 폴더는 건드리지 않고, 튜토리얼 중에 바꾼 테마·언어·패널은 끝날 때 원래대로 돌아옵니다.',
      '- 튜토리얼 열기: 시작 화면의 **튜토리얼 시작**, 툴바의 튜토리얼 단추, **도움말 › 튜토리얼**, 또는 `F11`.',
      '- 카드의 **다음 / 이전**으로 한 단계씩 가고, 재생 단추로 끝까지 자동으로 봅니다. 장 목록으로 원하는 장으로 바로 가고, **✕** 나 `Esc`로 언제든 끝냅니다.',
      '- **해 보기**는 튜토리얼을 끝낸 뒤 예제 보관함(**파일 › 보관함 › 예제 보관함**)이나 내 보관함에서 해 보면 됩니다.',
      '',
      '그림은 실제 앱에서 튜토리얼을 실행하며 찍은 것입니다 (`cargo xtask tutorial docs`로 다시 만듭니다).',
      '',
    ],
    en: [
      '# MyMDShare tutorial',
      '',
      `A hands-on guide for first-time users of MyMDShare. It follows the in-app **Tutorial** through its ${list.length} steps: each step has a screenshot, what it shows, and something to do yourself (**Try it**). Every feature is described in detail in the [User\'s guide](UsersGuide.en.md).`,
      '',
      '> 한국어: [Tutorial.md](Tutorial.md)',
      '',
      '## Before you start',
      '',
      '- Open MyMDShare as the desktop app (Windows · macOS · Linux) or in a web browser. The screens and steps are the same everywhere.',
      '- The tutorial runs in the **Feature tour** sample vault, kept only in memory. Your own notes and folders are not touched, and the theme, language and panels it changes are put back when it ends.',
      '- To start it: **Start the tutorial** on the start page, the tutorial toolbar button, **Help › Tutorial**, or `F11`.',
      '- In its card: **Next / Previous** one step at a time, the play button to run to the end, the chapter list to jump to a chapter, **✕** or `Esc` to stop at any time.',
      '- Do the **Try it** tasks after the tutorial, in a sample vault (**File › Vault › Sample vaults**) or in your own vault.',
      '',
      'The pictures were taken from the real app running the tutorial (`cargo xtask tutorial docs` makes them again).',
      '',
    ],
  };
  const tryLabel = { ko: '해 보기', en: 'Try it' };
  for (const lang of LANGUAGES) {
    const d = dicts[lang];
    const lines = [...intro[lang], lang === 'ko' ? '## 차례' : '## Contents', ''];
    // Links to the heading anchors the document pages get (no raw HTML: the page builder prints it as text).
    chapterIds.forEach((c, i) => lines.push(`${i + 1}. [${d[`tutorial.chapter.${c}`]}](#${slugify(`${i + 1}. ${d[`tutorial.chapter.${c}`]}`)})`));
    lines.push('');
    chapterIds.forEach((c, ci) => {
      lines.push(`## ${ci + 1}. ${d[`tutorial.chapter.${c}`]}`, '');
      for (const step of list.filter((s) => s.chapter === c)) {
        const index = list.indexOf(step);
        const title = d[`tutorial.${step.id}.title`];
        const task = TRY[step.id]?.[lang];
        if (!task) throw new Error(`xtask/page/jobs/tutorial-try.js: no ${lang} text for step ${step.id}`);
        lines.push(`### ${index + 1}. ${title}`, '', d[`tutorial.${step.id}.text`], '', `![${title}](${stepImage(lang, index, step.id)})`, '', `**${tryLabel[lang]}:** ${task}`, '');
      }
    });
    fs.writeFileSync(path.join(root, 'doc', lang === 'ko' ? 'Tutorial.md' : 'Tutorial.en.md'), `${lines.join('\n')}\n`);
  }
  log('doc/Tutorial.md, doc/Tutorial.en.md');
}
