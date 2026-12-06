// npm run build:docs — the pictures of doc/Tutorial.md, taken from the real
// app: the start page, the tutorial panel, and the drawing after every step
// of every lesson (the same steps the in-app tutorial performs), plus the
// dialog windows the steps use. Writes doc/images/<lang>/*.webp and
// doc/images/<lang>/shots.json, then builds the Markdown and HTML documents.
//   node scripts/docs-shots.mjs [--lang ko,en] [--only l4-]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from '../test/e2e/harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const languages = argument('lang', 'ko,en').split(',');
const only = argument('only', '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { LESSONS, DOC_DIALOGS } = await import('../src/tutorial/lessons.js');

for (const language of languages) {
  const dir = path.join(root, 'doc', 'images', language);
  fs.mkdirSync(dir, { recursive: true });
  const manifestFile = path.join(dir, 'shots.json');
  const manifest = only && fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
  const L = (o) => o?.[language] ?? o?.en ?? '';
  // MYCAD_DEV_PORT: when 1450 is taken, a debug build made for another port (TAURI_CONFIG devUrl).
  const app = await new App({ devPort: Number(process.env.MYCAD_DEV_PORT) || undefined }).start();
  const m = app.main;
  const k = 'window.__mycad';
  const want = (name) => !only || name.startsWith(only);
  const shot = async (name, caption, page = m) => {
    await page.screenshot(path.join(dir, `${name}.webp`));
    manifest[name] = { file: `images/${language}/${name}.webp`, caption };
    console.log(`  ${language}/${name}.webp`);
  };
  try {
    await m.eval(`(${k}.actions.updateSettings({ theme: 'light', language: '${language}', toolbarRows: 1, collapsedSections: [], showLeftPanel: true, showRightPanel: true }), 1)`);
    await sleep(400);

    if (want('start-page')) {
      await m.eval(`(${k}.actions.showHome(true), 1)`);
      await m.waitFor(`document.querySelectorAll('canvas.sample-thumb.ready').length >= 20`, { timeout: 60000 }).catch(() => {});
      await sleep(400);
      await shot('start-page', language === 'ko' ? '시작 페이지: 할 수 있는 일(레슨·샘플), 빠른 시작, 최근 파일, 오늘의 팁, 샘플' : 'Start page: tasks (lessons and samples), quick start, recent files, tip of the day, samples');
    }
    if (want('tutorial-')) {
      await m.eval(`(${k}.actions.openTutorial({ lesson: 1, mode: 'watch' }).then((t) => { t.instant = false; t.speed = 1; t.play(); }), 1)`);
      await sleep(9000);
      await shot('tutorial-watch', language === 'ko' ? '튜토리얼 보기: 커서가 실제 화면을 조작하고, 패널이 단계를 설명합니다' : 'Tutorial, Watch: the cursor works the real interface while the panel explains the step');
      await m.eval(`(${k}.state.tutorial.close(), 1)`);
      await m.eval(`(${k}.actions.openTutorial({ lesson: 1, mode: 'practice' }).then((t) => t.advance().then(() => t.practiceStep())), 1)`);
      await sleep(1500);
      await shot('tutorial-practice', language === 'ko' ? '튜토리얼 직접 하기: 할 일과 클릭할 곳(빨간 원)이 표시되고, 해내면 다음 단계로 넘어갑니다' : 'Tutorial, Practice: what to do and where to click (red circles); it moves on when you have done it');
      await m.eval(`(${k}.state.tutorial.close(), 1)`);
    }

    // The user's guide (doc/UsersGuide*.md): the main window and its parts.
    if (want('guide-')) {
      const ko = language === 'ko';
      const sample = async (file) => {
        await m.eval(`(${k}.actions.showHome(false), ${k}.actions.openSample('${file}'), 1)`);
        await m.eval(`Promise.resolve(${k}.state.loading).then(() => 1)`, 60000);
        await m.eval(`(${k}.actions.zoomFit(), 1)`);
        await sleep(700);
      };
      await sample('07-shaft-assembly.mcad');
      await m.eval(`(${k}.actions.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true, bottomTab: 'problems' }), 1)`);
      await sleep(600);
      await shot('guide-main', ko ? '주 창: 제목 줄(메뉴 · 패널 버튼) · 툴바 · 왼쪽 도구 패널 · 캔버스 · 오른쪽 속성 패널 · 하단 패널(문제 · 스크립트 콘솔) · 상태 표시줄' : 'The main window: title bar (menus, panel buttons), toolbar, tool panel on the left, canvas, properties on the right, bottom panel (problems, script console), status bar');
      await m.eval(`(${k}.actions.updateSettings({ showLeftPanel: false, showRightPanel: false, showBottomPanel: false }), 1)`);
      await sleep(600);
      await shot('guide-folded', ko ? '패널을 접은 모습: 좌우는 좁은 세로 줄(아이콘 + 세로 이름), 하단은 탭 줄만 남습니다' : 'Panels folded: the sides become narrow strips (icon and vertical name), the bottom keeps only its tab row');
      await m.eval(`(${k}.actions.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: false }), 1)`);
      await sample('21-shaft-detail.mcad');
      await shot('guide-2d', ko ? '2D 제작 도면: 치수 · 공차 · 표면 거칠기 · 단면, 오른쪽은 선택한 객체의 속성' : 'A 2D production drawing: dimensions, tolerances, surface finish and sections; properties of the selection on the right');
      await sample('09-solids-showcase.mcad');
      await m.eval(`${k}.actions.toggle3d(true).then(() => 1)`, 60000);
      await sleep(2500);
      await shot('guide-3d', ko ? '3D 보기: 솔리드 · 좌표축 눈금 · 조명(해) · 보기 막대(시점 · 스타일 · 이동/회전 손잡이)' : '3D view: solids, axis ticks, the light (sun) and the view bar (views, styles, move/rotate handle)');
      await m.eval(`${k}.actions.toggle3d(false).then(() => 1)`, 60000);
      await sample('18-house-3d.mcad');
      await m.eval(`${k}.actions.toggle3d(true).then(() => 1)`, 60000);
      await sleep(3000);
      await shot('guide-bim', ko ? '건축 (BIM): 벽 · 창 · 문 · 지붕 · 슬래브가 하나의 3D 모델이고, 2D 에서는 같은 모델의 평면도' : 'Architecture (BIM): walls, windows, doors, roof and slabs are one 3D model; in 2D it is the floor plan of the same model');
      await m.eval(`${k}.actions.toggle3d(false).then(() => 1)`, 60000);
      await m.eval(`(${k}.actions.updateSettings({ showBottomPanel: false }), 1)`);
      // Settings › Packages: what can be downloaded, its state, and the buttons.
      await m.eval(`(${k}.run('settings'), 1)`);
      const settings = await app.popup('settings');
      await settings.eval(`(document.querySelector('[data-action="tab"][data-value="packages"]').click(), 1)`);
      await settings.waitFor(`document.querySelectorAll('.pkg-row').length >= 7`, { timeout: 30000 }).catch(() => {});
      await sleep(600);
      await shot('guide-packages', ko ? '설정 › 패키지: CalculiX 와 Python 패키지를 받기 · 다시 설치 · 삭제, 자동 설치 켜기/끄기' : 'Settings › Packages: download, reinstall or delete CalculiX and the Python packages; automatic installs on or off', settings);
      await m.eval(`window.__TAURI_INTERNALS__.invoke('close_popup', { kind: 'settings' }).then(() => 1)`);
      await sleep(300);
    }

    // Every step of every lesson, run instantly by the tutorial player.
    await m.eval(`(async () => {
      const t = await ${k}.actions.openTutorial({ lesson: 0 });
      t.instant = true;
      t.hidePanel();
      window.__doc = {
        async run(li, si) {
          t.li = li; t.si = si;
          await t.lessons[li].steps[si].run(t.ctx());
          t.hideMarks(); t.hidePanel(); t.cursor.hidden = true; t.ring.hidden = true; t.targetLayer.replaceChildren();
          return ${k}.state.view3d;
        },
      };
      return 1;
    })()`);
    for (let li = 0; li < LESSONS.length; li++) {
      for (let si = 0; si < LESSONS[li].steps.length; si++) {
        const name = `l${li + 1}-s${si + 1}`;
        const in3d = await m.eval(`window.__doc.run(${li}, ${si})`, 120000);
        if (!want(`l${li + 1}-`)) continue;
        await sleep(in3d ? 1200 : 450);
        const step = LESSONS[li].steps[si];
        await shot(name, `${L(LESSONS[li].title)} · ${L(step.title)}`);
        const dialog = DOC_DIALOGS[`${li + 1}-${si + 1}`];
        if (!dialog) continue;
        await m.eval(`(async () => { const { DOC_DIALOGS } = await import('/src/tutorial/lessons.js'); DOC_DIALOGS['${li + 1}-${si + 1}'].open(${k}.actions.tutorialApi()); return 1; })()`);
        const popup = await app.popup(dialog.popup);
        if (dialog.tab) { await popup.eval(`(document.querySelector('[data-action="tab"][data-value="${dialog.tab}"]')?.click(), 1)`); }
        await sleep(dialog.popup === 'solid' || dialog.popup === 'print' || dialog.popup === 'stl' ? 1800 : 800);
        await shot(`${name}-dialog`, `${L(step.title)} — ${language === 'ko' ? '창' : 'window'}`, popup);
        if (dialog.popup === 'menu') await m.eval(`(${k}.actions.tutorialApi().closeMenu(), 1)`);
        else await m.eval(`window.__TAURI_INTERNALS__.invoke('close_popup', { kind: '${dialog.popup}' }).then(() => 1)`);
        await sleep(300);
      }
    }
  } finally {
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 1)}\n`);
    await Promise.race([app.kill(), sleep(8000)]);
    app.vite?.kill();
    await sleep(500);
  }
}

// The documents themselves (Markdown + HTML) from the lessons and these pictures.
const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-docs.mjs')], { stdio: 'inherit' });
process.exit(build.status ?? 0);
