// npm run tutorial:video — the tutorial video: the features of MyConcept shown one chapter after another in the
// real app (the web build in headless Edge, through test/e2e/web.harness.mjs), starting from a fresh workspace.
// Each chapter puts a caption on the screen (title + what it shows), plays its scene live (clicks are marked
// with a ring) and holds while the caption is read. No narration (silent video).
//
//   1. Recording: CDP Page.startScreencast — every frame the page paints, with its time.
//   2. Encoding: ffmpeg (concat demuxer: each frame held until the next) → H.264 MP4, 30 fps, faststart.
//   Output: doc/video/MyConcept-Tutorial.<lang>.mp4, a copy in the project root, and a JSON of the chapter times.
//
// Options: --lang ko|en|all (default ko) · --only <regex> (chapters whose id matches) · --preview (one PNG per
// chapter in test-results/video/, no video — fast, to check the scenes) · --no-build (use the existing dist/).
// Only data the script makes: the browser has its own temporary profile; nothing of the user's is opened, and
// nothing is printed (the print window is only shown). AI is never called (its panels are only shown).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';
import { sleep } from '../test/e2e/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback; };
const langArg = opt('lang', 'ko');
const languages = langArg === 'all' ? ['ko', 'en'] : [langArg === 'en' ? 'en' : 'ko'];
const only = opt('only', '') ? new RegExp(opt('only', '')) : null;
const preview = argv.includes('--preview');
const outDir = path.join(root, 'doc', 'video');
const FPS = 30;
const W = 'window.__myconcept';
const READY = `Boolean(window.__myconcept && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-notice'))`;

function ffmpegPath() {
  const found = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  return found.status === 0 ? found.stdout.split(/\r?\n/)[0].trim() : null;
}

const OVERLAY = String.raw`(() => {
  let box = document.getElementById('video-caption');
  if (!box) {
    box = document.createElement('div');
    box.id = 'video-caption';
    box.style.cssText = 'position:fixed;left:50%;bottom:46px;transform:translateX(-50%);width:max-content;max-width:1120px;z-index:2147483647;pointer-events:none;background:rgba(18,20,38,.9);color:#fff;border-radius:14px;padding:13px 22px 15px;box-shadow:0 10px 30px rgba(0,0,0,.35);font:15px/1.55 system-ui,"Segoe UI","Malgun Gothic",sans-serif;transition:opacity .25s';
    document.body.append(box);
    const style = document.createElement('style');
    style.textContent = '@keyframes video-spot{0%{transform:translate(-50%,-50%) scale(.4);opacity:1}100%{transform:translate(-50%,-50%) scale(1.6);opacity:0}}';
    document.head.append(style);
  }
  window.__caption = (n, total, title, text) => {
    box.innerHTML = '<div style="display:flex;align-items:baseline;gap:12px"><b style="font-size:19px">' + title + '</b><span style="margin-left:auto;padding-left:24px;opacity:.6;font-size:13px">' + n + ' / ' + total + '</span></div><div style="margin-top:4px;opacity:.93">' + text + '</div>';
    box.style.opacity = '1';
  };
  window.__spot = (x, y) => {
    const ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;left:' + x + 'px;top:' + y + 'px;width:46px;height:46px;border-radius:50%;border:4px solid #ff4d6d;background:rgba(255,77,109,.18);z-index:2147483646;pointer-events:none;animation:video-spot .9s ease-out forwards';
    document.body.append(ring);
    setTimeout(() => ring.remove(), 950);
  };
})(); 1`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The chapters, in order: [id, Korean title, Korean text, English title, English text, scene]. A scene gets the
 * helpers (h) and plays its part of the tour; the caption stays up while it runs.
 */
const CHAPTERS = [
  ['intro', 'MyConcept 튜토리얼', '메모·문서·위키·데이터베이스를 한곳에 모으는 프로그램입니다. 이 영상은 주요 기능을 차례로 보여 줍니다.',
    'The MyConcept tutorial', 'Notes, documents, wikis and databases in one place. This video shows the main features one after another.',
    async (h) => { await h.ev(`${W}.actions.showStartPage(true); 1`); await h.sleep(1500); }],
  ['start-page', '시작 화면', '시작 카드에서 새 페이지·검색·가져오기를 시작하고, 최근 페이지를 다시 엽니다. 예제는 기본·개인·업무 분류마다 같은 수로 줄을 채웁니다.',
    'The start page', 'Start a new page, search or import from the start card and reopen recent pages. The templates fill full rows: basic, personal and work, the same number each.',
    async (h) => {
      await h.spot('.start-card-actions'); await h.sleep(900);
      await h.scroll('.start-card-templates', 'center'); await h.sleep(700);
      for (const g of ['basic', 'personal', 'work']) { await h.spot(`[data-template-group="${g}"]`); await h.sleep(800); }
    }],
  ['background', '시작 화면 배경', '배경 카드에서 움직이는 배경을 고르고, 섞거나 그림을 배경으로 씁니다.',
    'Start page background', 'Pick an animated background on the background card, shuffle it or use a picture.',
    async (h) => {
      await h.scroll('.start-card-background', 'center');
      const kinds = await h.ev(`[...document.querySelectorAll('.start-card-background [data-start="animation"]')].slice(0, 3).map((b) => b.dataset.value)`);
      for (const k of kinds ?? []) { await h.click(`.start-card-background [data-start="animation"][data-value="${k}"]`); await h.sleep(1300); }
      await h.scroll('.start-hero-fixed', 'start');
    }],
  ['home', '홈 버튼', '홈 버튼은 시작 화면과 작업 화면을 오가는 토글입니다. 열린 페이지가 없으면 가운데에 아이콘·설명·버튼이 나옵니다.',
    'The Home button', 'Home toggles between the start page and the work view. With no page open, the work view shows the icon, a description and buttons in the middle.',
    async (h) => {
      await h.openByTitle('시작하기', 'Getting started'); await h.sleep(900);
      await h.click('.menubar-home'); await h.sleep(1100);
      await h.click('.menubar-home'); await h.sleep(900);
      await h.ev(`[...${W}.state.tabs].forEach((t) => ${W}.actions.closeTab(t.id)); 1`); await h.sleep(1500);
      await h.spot('.empty-main-buttons'); await h.sleep(800);
      await h.openByTitle('시작하기', 'Getting started');
    }],
  ['layout', '화면 구성', '맨 위는 메뉴 막대(제목 표시줄), 그 아래 툴바, 왼쪽 페이지 패널, 가운데 탭과 페이지, 오른쪽 정보 패널, 아래 활동 패널, 맨 아래 상태 표시줄입니다.',
    'The window', 'At the top the menu bar (title bar), then the toolbar; the page panel on the left, tabs and the page in the middle, the info panel on the right, the activity panel below and the status bar.',
    async (h) => {
      for (const sel of ['#menubar', '#toolbar', '#sidebar', '#tabs', '#right-panel', '#bottom-panel', '#statusbar']) { await h.spot(sel); await h.sleep(750); }
    }],
  ['panels', '패널 접기와 펴기', '패널마다 아이콘·제목과 접기 단추가 있습니다. 접어도 아이콘과 세로 제목이 남고, 메뉴 막대 오른쪽 단추로 다시 폅니다.',
    'Folding panels', 'Every panel has an icon, a title and a fold button. Folded, its icon and vertical title stay; the buttons at the right of the menu bar unfold them.',
    async (h) => {
      for (const host of ['#sidebar', '#right-panel', '#bottom-panel']) { await h.click(`${host} .pane-head .pane-fold`); await h.sleep(700); }
      await h.sleep(800);
      for (const id of ['leftPanel', 'bottomPanel', 'rightPanel']) { await h.click(`#menubar .pane-toggles [data-command="${id}"]`); await h.sleep(600); }
    }],
  ['menus', '메뉴', '홈 오른쪽의 파일·편집·보기·삽입·서식·페이지·도구·도움말 메뉴에 모든 명령이 아이콘·단축키와 함께 있습니다.',
    'Menus', 'File, Edit, View, Insert, Format, Page, Tools and Help, right of Home: every command with its icon and shortcut.',
    async (h) => {
      const names = await h.ev(`[...document.querySelectorAll('#menubar [data-menu]')].map((b) => b.dataset.menu)`);
      for (const name of (names ?? []).slice(0, 6)) {
        await h.click(`#menubar [data-menu="${name}"]`);
        await h.app.waitFrame('menu').catch(() => {});
        await h.sleep(1000);
        await h.closePopups();
      }
    }],
  ['new-page', '새 페이지', '새 페이지를 만들고 제목·아이콘·표지를 정합니다.',
    'A new page', 'Make a new page and give it a title, an icon and a cover.',
    async (h) => {
      // More room for the page from here on; the bottom panel comes back in its own chapter.
      await h.ev(`${W}.actions.updateSettings({ showBottomPanel: false }); 1`);
      await h.click('[data-command="newPage"]'); await h.sleep(800);
      await h.typeSlow(h.L('웹사이트 개편 프로젝트', 'Website redesign project'));
      await h.sleep(500);
      await h.ev(`${W}.app.ws.updatePage(${h.cur()}, { icon: '🚀', cover: { type: 'gradient', value: 'linear-gradient(135deg,#43e97b 0%,#38f9d7 100%)', position: 50 } }); 1`);
      await h.sleep(1200);
    }],
  ['slash', '"/" 메뉴로 블록 넣기', '빈 줄에서 / 를 치면 블록 메뉴가 열립니다. 이름을 이어 치면 걸러지고, Enter 로 넣습니다.',
    'Blocks from the "/" menu', 'Type / on an empty line to open the block menu; keep typing to filter it and press Enter to insert.',
    async (h) => {
      await h.focusLast();
      await h.page.type('/'); await h.sleep(1100);
      await h.page.type(h.L('제목1', 'heading 1')); await h.sleep(900);
      await h.page.key('Enter'); await h.sleep(400);
      await h.typeSlow(h.L('이번 주 할 일', 'This week')); await h.page.key('Enter'); await h.sleep(500);
    }],
  ['markdown', 'Markdown 단축 입력', '"- " 는 글머리 목록, "[] " 는 할 일, "1. " 은 번호 목록, "> " 는 토글, "# " 은 제목이 됩니다.',
    'Markdown shortcuts', '"- " makes a bullet, "[] " a to-do, "1. " a numbered list, "> " a toggle and "# " a heading.',
    async (h) => {
      for (const [prefix, ko, en] of [['[] ', '경쟁사 사이트 조사', 'Research competitor sites'], ['', '사이트맵 초안', 'Draft the sitemap'], ['- ', '디자인 시안은 금요일까지', 'Mockups due Friday'], ['1. ', '요구 사항 정리', 'Collect requirements'], ['> ', '회의 메모', 'Meeting notes']]) {
        // The shortcut is the Space key after the prefix (a real key press, not inserted text).
        // (no prefix: Enter already continued the list)
        if (prefix) { await h.typeSlow(prefix.trimEnd(), 60); await h.page.key(' '); await h.sleep(300); }
        await h.typeSlow(h.L(ko, en), 25); await h.page.key('Enter'); await h.sleep(300);
      }
      await h.page.key('Backspace'); await h.sleep(200);
      await h.ev(`(() => { const b = [...document.querySelectorAll('.page-blocks .blk-todo input[type="checkbox"], .page-blocks [data-act="check"]')][0]; b?.click(); return 1; })()`);
      await h.sleep(900);
    }],
  ['blocks', '여러 가지 블록', '콜아웃, 인용, 코드(구문 강조), 구분선, 여러 단(열), 표, 수식 … 문서를 블록으로 짓습니다.',
    'All kinds of blocks', 'Callouts, quotes, code with highlighting, dividers, columns, tables, equations … documents are built from blocks.',
    async (h) => {
      await h.ev(`(() => {
        const ws = ${W}.app.ws; const id = ${h.cur()};
        const B = (type, text, props = {}, children = []) => ({ id: 'b' + Math.random().toString(36).slice(2, 12), type, text, props, children });
        ws.editBlocks(id, 'op.addBlock', (p) => { p.blocks.push(
          B('callout', ${JSON.stringify(h.L('목표: 12월 말까지 새 웹사이트를 공개합니다.', 'Goal: launch the new website by the end of December.'))}, { icon: '🎯', color: 'blue_bg' }),
          B('quote', ${JSON.stringify(h.L('단순함이 최고의 세련됨이다.', 'Simplicity is the ultimate sophistication.'))}),
          B('code', ${JSON.stringify('function greet(name) {\n  return `Hello, ${name}!`;\n}')}, { language: 'javascript' }),
          B('divider', ''),
          B('columns', '', {}, [B('column', '', {}, [B('h3', ${JSON.stringify(h.L('디자인', 'Design'))}), B('bulleted', ${JSON.stringify(h.L('색상표', 'Colour palette'))})]), B('column', '', {}, [B('h3', ${JSON.stringify(h.L('개발', 'Development'))}), B('bulleted', ${JSON.stringify(h.L('새 검색 기능', 'New search'))})])]),
          B('text', ''),
        ); });
        return 1; })()`);
      await h.sleep(800);
      await h.scroll('.page-blocks .blk-callout', 'center'); await h.sleep(1500);
      await h.scroll('.page-blocks .blk-columns, .page-blocks [data-type="columns"]', 'center'); await h.sleep(1500);
    }],
  ['format', '글자 서식', '글자를 고르면 서식 도구가 떠서 굵게·기울임·밑줄·코드·링크·색·AI 를 바로 씁니다.',
    'Text formatting', 'Select text and a formatting bar appears: bold, italic, underline, code, link, colour and AI.',
    async (h) => {
      await h.ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].find((e) => e.textContent.length > 8); f.scrollIntoView({ block: 'center' }); f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new Event('selectionchange')); return 1; })()`);
      await h.sleep(1300);
      await h.click('.popover.selection-toolbar [data-act="bold"], .popover.selection-toolbar button');
      await h.sleep(1100);
      await h.ev(`getSelection().removeAllRanges(); document.activeElement?.blur(); 1`); await h.sleep(300);
      await h.closePopovers();
    }],
  ['mention', '멘션과 페이지 링크', '@ 로 사람·페이지·날짜를, [[ 로 다른 페이지 링크를 넣습니다. 링크된 페이지에는 백링크가 생깁니다.',
    'Mentions and page links', '@ inserts a person, a page or a date; [[ links another page. The linked page gets a backlink.',
    async (h) => {
      await h.focusLast();
      await h.page.type('@'); await h.sleep(1400);
      await h.page.key('Escape'); await h.clearLast();
      await h.page.type('[['); await h.sleep(500);
      await h.page.type(h.L('시작', 'Getting')); await h.sleep(1100);
      await h.page.key('Enter'); await h.sleep(700);
      await h.cmd('backlinks'); await h.sleep(1500);
    }],
  ['comments', '댓글', '블록이나 페이지에 댓글을 달고, 답글·해결로 의견을 나눕니다. 오른쪽 패널에 모입니다.',
    'Comments', 'Comment on a block or the page, reply and resolve; the comments gather in the right panel.',
    async (h) => {
      await h.ev(`(() => { const ws = ${W}.app.ws; const id = ${h.cur()}; const b = ws.page(id).blocks.find((x) => x.type === 'callout') ?? ws.page(id).blocks[0]; ws.addComment(id, { blockId: b?.id ?? null, text: ${JSON.stringify(h.L('목표 날짜를 한 번 더 확인해 주세요.', 'Please double-check the target date.'))} }); return 1; })()`);
      await h.cmd('comments'); await h.sleep(1800);
    }],
  ['history', '페이지 기록', '페이지의 지난 판을 시간별로 보고 그 판으로 되돌립니다.',
    'Page history', 'See earlier versions of the page by time and restore one.',
    async (h) => { await h.popup('history', `${W}.run('history'); 1`, 1800); await h.closePopups(); }],
  ['favorites', '즐겨찾기와 이동', '☆ 로 즐겨찾기에 넣으면 왼쪽 패널 위쪽에 모입니다. 뒤로·앞으로 단추와 탭으로 페이지를 오갑니다.',
    'Favorites and navigation', 'The ☆ adds a page to Favorites at the top of the left panel; Back, Forward and tabs move between pages.',
    async (h) => { await h.click('[data-command="favorite"]'); await h.sleep(900); await h.spot('#sidebar'); await h.sleep(1200); }],
  ['search', '검색', 'Ctrl+P 로 모든 페이지의 제목과 내용을 찾습니다.',
    'Search', 'Ctrl+P finds pages by title and content.',
    async (h) => {
      await h.popup('search', `${W}.run('search'); 1`, 600);
      await h.app.frame('search', `(() => { const i = document.querySelector('input'); i.focus(); i.value = ${JSON.stringify(h.L('목표', 'Goal'))}; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await h.sleep(1800);
      await h.closePopups();
    }],
  ['templates', '템플릿', '템플릿 갤러리에서 할 일·프로젝트·일지·가계부·CRM … 미리 보고 바로 만듭니다.',
    'Templates', 'Preview and use templates from the gallery: to-dos, projects, journals, budgets, a CRM …',
    async (h) => { await h.popup('templates', `${W}.run('templates'); 1`, 2200); await h.closePopups(); }],
  ['db-board', '데이터베이스 — 보드', '데이터베이스의 항목을 상태별 칸반 보드로 봅니다. 카드를 끌어 상태를 바꿉니다.',
    'Databases — board', 'See a database as a kanban board grouped by status; drag cards to change their status.',
    async (h) => { await h.ev(`${W}.actions.useTemplate('todo'); 1`); await h.sleep(1600); await h.spot('.db-host .db-board, .db-host'); await h.sleep(1000); }],
  ['db-table', '표·필터·정렬·그룹', '표 보기에서 속성을 칸으로 보고, 필터·정렬·그룹으로 원하는 항목만 모읍니다.',
    'Table, filters, sorts, groups', 'The table view shows properties as columns; filters, sorts and groups narrow it down.',
    async (h) => {
      await h.view(1);
      await h.click('.db-host [data-act="filter"]'); await h.sleep(1300); await h.closePopovers();
      await h.click('.db-host [data-act="sort"]'); await h.sleep(1300); await h.closePopovers();
    }],
  ['db-peek', '항목 열기', '항목은 그 자체로 페이지입니다. 옆에서 열어 속성과 본문을 함께 고칩니다.',
    'Opening an item', 'Every item is a page of its own: open it at the side and edit its properties and content.',
    async (h) => {
      const row = await h.ev(`${W}.app.ws.rows(${h.cur()})[0]?.id ?? null`);
      if (row) { await h.ev(`${W}.app.peek(${JSON.stringify(row)}); 1`); await h.sleep(2000); await h.ev(`${W}.actions.closePeek(); 1`); }
    }],
  ['db-calendar', '캘린더·차트·리스트', '날짜 속성으로 캘린더에, 집계로 차트에, 간단히 리스트로 같은 데이터를 봅니다.',
    'Calendar, chart, list', 'The same data on a calendar by a date property, as a chart of totals, or as a simple list.',
    async (h) => {
      await h.view(2); await h.sleep(1300); await h.view(3); await h.sleep(1500);
      await h.ev(`${W}.actions.useTemplate('journal'); 1`); await h.sleep(1400);
      await h.scroll('.db-host', 'start'); await h.view(1); await h.sleep(1300);
    }],
  ['db-timeline', '타임라인', '시작·끝 날짜가 있는 항목을 막대로 놓아 일정을 봅니다.',
    'Timeline', 'Items with start and end dates as bars on a schedule.',
    async (h) => { await h.ev(`${W}.actions.useTemplate('roadmap'); 1`); await h.sleep(1500); await h.scroll('.db-host', 'start'); await h.sleep(1500); }],
  ['db-gallery', '갤러리', '표지 그림이 있는 카드로 항목을 늘어놓습니다.',
    'Gallery', 'Items as cards with their cover pictures.',
    async (h) => { await h.ev(`${W}.actions.useTemplate('reading-list'); 1`); await h.sleep(1500); await h.scroll('.db-host', 'start'); await h.sleep(1400); }],
  ['db-relation', '관계형과 롤업', '관계형 속성으로 다른 데이터베이스의 항목을 잇고, 롤업으로 그 값을 세거나 더합니다.',
    'Relations and rollups', 'A relation links items of another database; a rollup counts or sums their values.',
    async (h) => {
      await h.ev(`${W}.actions.useTemplate('projects'); 1`); await h.sleep(1600);
      const proj = await h.ev(`(() => { const ws = ${W}.app.ws; const b = ws.page(${h.cur()}).blocks.find((x) => x.type === 'database'); return b ? ws.rows(b.props.pageId)[0]?.id ?? null : null; })()`);
      if (proj) { await h.ev(`${W}.app.peek(${JSON.stringify(proj)}); 1`); await h.sleep(2000); await h.ev(`${W}.actions.closePeek(); 1`); }
    }],
  ['db-formula', '수식', '수식 속성은 다른 속성으로 값을 계산합니다: 날짜 차이, 조건, 문자열, 목록 함수 …',
    'Formulas', 'A formula property computes from other properties: date differences, conditions, text and list functions …',
    async (h) => {
      await h.ev(`${W}.actions.useTemplate('budget'); 1`); await h.sleep(1500);
      await h.scroll('.db-host', 'start');
      const head = await h.ev(`(() => { const ws = ${W}.app.ws; const b = ws.page(${h.cur()}).blocks.find((x) => x.type === 'database'); const db = b ? ws.page(b.props.pageId) : ws.page(${h.cur()}); const f = Object.values(db.database?.properties ?? {}).find((p) => p.type === 'formula'); return f ? f.id : null; })()`);
      if (head) { await h.click(`.db-host .db-th[data-prop="${head}"]`, { real: true }); await h.sleep(1800); await h.closePopovers(); }
      await h.sleep(500);
    }],
  ['db-form', '양식 보기', '양식 보기로 질문지를 만들어 답을 받으면 항목이 하나씩 쌓입니다.',
    'Form view', 'A form view turns the database into a questionnaire; every answer becomes an item.',
    async (h) => {
      await h.ev(`${W}.actions.useTemplate('todo'); 1`); await h.sleep(1400);
      await h.ev(`(() => { const ws = ${W}.app.ws; const db = ws.page(${h.cur()}); const host = db.database ? db : ws.page(db.blocks.find((x) => x.type === 'database').props.pageId);
        ws.change('db.op.addView', () => { const d = ws.touch(host.id); const v = JSON.parse(JSON.stringify(d.database.views[0])); Object.assign(v, { id: 'vform1', type: 'form', name: ${JSON.stringify(h.L('양식', 'Form'))}, group: null }); d.database.views.push(v); }); return 1; })()`);
      await h.sleep(700);
      await h.click('.db-host [data-view-tab="vform1"]'); await h.sleep(2000);
    }],
  ['db-automation', '자동화·하위 항목·의존 관계', '데이터베이스 메뉴에서 자동화(조건이 되면 값 바꾸기·알림), 하위 항목, 의존 관계를 켭니다.',
    'Automations, sub-items, dependencies', 'From the database menu: automations (set values or notify when something happens), sub-items and dependencies.',
    async (h) => {
      await h.click('.db-host [data-act="db-menu"]');
      await h.app.waitFrame('menu').catch(() => {});
      await h.sleep(1500);
      const label = await h.ev(`${W}.t('auto.title')`);
      await h.app.frame('menu', `(() => { const it = [...document.querySelectorAll('.menu-item')].find((e) => e.textContent.includes(${JSON.stringify(label)})); it?.click(); return 1; })()`);
      await h.sleep(2200);
      await h.closePopovers(); await h.closePopups();
    }],
  ['import-export', '가져오기와 내보내기', 'Markdown·HTML·CSV·Notion 내보내기 파일을 가져오고, 페이지를 Markdown·HTML·PDF·CSV 로 내보냅니다.',
    'Import and export', 'Import Markdown, HTML, CSV and Notion exports; export pages as Markdown, HTML, PDF or CSV.',
    async (h) => {
      await h.popup('import', `${W}.run('import'); 1`, 1700); await h.closePopups();
      await h.popup('export', `${W}.run('export'); 1`, 1700); await h.closePopups();
    }],
  ['print', '인쇄 미리 보기', '인쇄 창에서 용지·여백·범위를 정하고 쪽 나눔을 미리 봅니다.',
    'Print preview', 'The print window sets the paper, margins and range and previews the pages.',
    async (h) => { await h.openByTitle('웹사이트 개편 프로젝트', 'Website redesign project'); await h.popup('print', `${W}.run('print'); 1`, 2600); await h.closePopups(); }],
  ['theme', '테마', '테마 단추 옆 ▾ 를 누르면 창 안에 밝은·어두운 테마 목록이 펼쳐집니다.',
    'Themes', 'The ▾ next to the theme button opens the light and dark themes as a dropdown in the window.',
    async (h) => {
      await h.click('[data-command="themeMenu"]'); await h.sleep(1500);
      await h.click('.theme-dropdown [data-theme-pick="dark"]'); await h.sleep(1600);
      await h.ev(`${W}.actions.updateSettings({ theme: 'light' }); 1`); await h.sleep(600);
    }],
  ['language', '언어', '국기 단추로 한국어와 영어를 바로 바꿉니다.',
    'Language', 'The flag button switches between Korean and English at once.',
    async (h) => {
      const back = await h.ev(`${W}.state.settings.language`);
      await h.click('[data-command="language"]'); await h.sleep(1800);
      await h.setLanguage(back);
    }],
  ['settings', '설정', '일반·시작 화면·테마·글꼴·배경·편집기·작업 공간을 정합니다.',
    'Settings', 'General, start page, theme, font, background, editor and workspace.',
    async (h) => {
      await h.popup('settings', `${W}.run('settings'); 1`, 900);
      for (const tab of ['appearance', 'editor', 'workspace']) { await h.app.frame('settings', `(document.querySelector('.tab[data-value="${tab}"]')?.click(), 1)`); await h.sleep(1100); }
    }],
  ['settings-db', '설정 — 데이터베이스', '작업 공간을 SQLite3(기본)·MySQL·MariaDB·PostgreSQL·MSSQL 에 저장하고, 실시간 동기화와 백업을 정합니다.',
    'Settings — database', 'Store the workspace in SQLite3 (default), MySQL, MariaDB, PostgreSQL or MSSQL, with live sync and backups.',
    async (h) => { await h.app.frame('settings', `(document.querySelector('.tab[data-value="database"]')?.click(), 1)`); await h.sleep(2200); }],
  ['settings-ai', '설정 — AI', 'AI 연결을 고릅니다. 기본은 이 컴퓨터의 Ollama 이고, OpenAI 호환 서버나 Claude 도 씁니다. 모델 목록과 연결 시험이 있습니다.',
    'Settings — AI', 'Choose the AI connection: Ollama on this computer by default, an OpenAI-compatible server or Claude; with a model list and a connection test.',
    async (h) => {
      await h.app.frame('settings', `(document.querySelector('.tab[data-value="ai"]')?.click(), 1)`); await h.sleep(1600);
      await h.app.frame('settings', `(document.querySelector('[data-ai-provider][data-value="openai"]')?.click(), 1)`); await h.sleep(1100);
      await h.app.frame('settings', `(document.querySelector('[data-ai-provider][data-value="ollama"]')?.click(), 1)`); await h.sleep(800);
    }],
  ['settings-api', '설정 — API', '로컬 REST API 를 켜면 다른 프로그램이 페이지를 읽고 만들며, 웹 클리퍼로 웹 페이지를 담습니다.',
    'Settings — API', 'Turn on the local REST API so other programs can read and create pages; the web clipper saves web pages.',
    async (h) => { await h.app.frame('settings', `(document.querySelector('.tab[data-value="api"]')?.click(), 1)`); await h.sleep(1900); await h.closePopups(); }],
  ['context', '오른쪽 클릭 메뉴', '페이지 목록·탭·블록·패널·데이터베이스 … 어디서나 오른쪽 클릭하면 그곳에 맞는 메뉴가 아이콘과 함께 나옵니다.',
    'Right-click menus', 'Right-click anywhere — page list, tabs, blocks, panels, databases … — for a menu that fits the place, with icons.',
    async (h) => {
      await h.openByTitle('웹사이트 개편 프로젝트', 'Website redesign project');
      for (const sel of ['#sidebar .sb-row, #sidebar [data-page]', '#tabs .tab', '.page-blocks > .block', '#bottom-panel .pane-head']) {
        await h.rclick(sel); await h.sleep(1300); await h.closePopups(); await h.closePopovers(); await h.sleep(200);
      }
    }],
  ['ai', 'AI 도우미', '글을 고르고 AI 에게 요약·번역·다듬기·이어 쓰기를 맡기거나, 작업 공간 전체에 질문합니다.',
    'The AI assistant', 'Select text and ask AI to summarize, translate, polish or continue it, or ask a question about the whole workspace.',
    async (h) => {
      await h.ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].find((e) => e.textContent.length > 8); f.scrollIntoView({ block: 'center' }); f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
      await h.cmd('askAi'); await h.sleep(2200); await h.closePopovers();
      await h.ev(`getSelection().removeAllRanges(); 1`);
    }],
  ['bottom', '활동·받은 편지함·실행 기록', '아래 패널 탭에서 최근에 바뀐 페이지, 멘션·댓글 알림, 되돌릴 수 있는 작업 기록을 봅니다.',
    'Activity, inbox, history', 'The bottom panel tabs show recently changed pages, mention and comment notifications, and the undo history.',
    async (h) => { await h.ev(`${W}.actions.updateSettings({ showBottomPanel: true }); 1`); await h.sleep(600); for (const tab of ['activity', 'inbox', 'history']) { await h.click(`#bottom-panel [data-bottom-tab="${tab}"]`); await h.sleep(1100); } }],
  ['trash', '휴지통', '지운 페이지는 휴지통에 남아 되살리거나 영구히 지웁니다.',
    'Trash', 'Deleted pages wait in the trash, to be restored or deleted for good.',
    async (h) => { await h.popup('trash', `${W}.run('trash'); 1`, 1700); await h.closePopups(); }],
  ['tutorial', '따라 하기 튜토리얼', '툴바의 튜토리얼 단추를 누르면 화면을 짚어 가며 한 단계씩 안내합니다. 사용 설명서와 튜토리얼 문서는 도움말 메뉴에 있습니다.',
    'The guided tutorial', 'The tutorial button walks through the window step by step. The user\'s guide and the tutorial document are in the Help menu.',
    async (h) => {
      await h.cmd('tutorial'); await h.sleep(1800);
      for (let i = 0; i < 2; i++) { await h.ev(`document.querySelector('#tutorial-layer [data-tour="next"]')?.click(); 1`); await h.sleep(1300); }
      await h.page.key('Escape'); await h.ev(`${W}.tutorial()?.stop?.(); 1`); await h.sleep(400);
    }],
  ['outro', '끝', '도움말 › 사용 설명서와 튜토리얼 문서에 더 자세한 설명이 있습니다.',
    'The end', 'Help › User\'s guide and the tutorial document explain more.',
    async (h) => { await h.ev(`${W}.actions.showStartPage(true); 1`); await h.sleep(1600); }],
];

async function record(language) {
  const L = (ko, en) => (language === 'ko' ? ko : en);
  const chapters = CHAPTERS.filter(([id]) => !only || only.test(id));
  const baseName = `MyConcept-Tutorial.${language}`;
  const ffmpeg = preview ? null : ffmpegPath();
  if (!preview && !ffmpeg) throw new Error('ffmpeg is needed (or use --preview)');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'myconcept-video-'));
  const previewDir = path.join(root, 'test-results', 'video', language);
  if (preview) fs.mkdirSync(previewDir, { recursive: true });
  const app = new WebApp();
  const frames = [];
  const marks = [];
  let failed = 0;
  let size = { width: 1480, height: 860 };
  try {
    await app.start();
    const page = app.main;
    const ev = (code) => page.eval(code);
    // A fresh workspace in this language: settings first, then an empty IndexedDB, then the app.
    await ev(`location.href = location.origin + '/docs/UsersGuide.html'; 1`);
    await sleep(800);
    await ev(`(async () => {
      localStorage.clear();
      localStorage.setItem('myconcept.settings.v1', JSON.stringify({ language: ${JSON.stringify(language)}, showWelcome: false, animationRandom: false, animation: 'constellation', showLeftPanel: true, showRightPanel: true, showBottomPanel: true }));
      await new Promise((resolve) => { const r = indexedDB.deleteDatabase('myconcept'); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
      return 1;
    })()`);
    await ev(`location.href = location.origin + '/?nowelcome'; 1`);
    await sleep(1500);
    await page.waitFor(READY, { timeout: 30000 });
    await sleep(1200);
    await ev(OVERLAY);
    size = await ev(`({ width: innerWidth, height: innerHeight })`);

    const h = {
      app, page, ev, sleep, L,
      cur: () => `${W}.state.tabs.find((t) => t.id === ${W}.state.active)?.pageId`,
      cmd: (id) => ev(`${W}.run(${JSON.stringify(id)}); 1`),
      closePopups: async () => { await ev(`${W}.popups.closeAll(); 1`); await sleep(250); },
      closePopovers: async () => { await ev(`document.querySelectorAll('.popover-layer .popover, .popover').forEach((p) => p.remove()); 1`); await sleep(150); },
      popup: async (kind, command, wait = 900) => { ev(command); await app.waitFrame(kind).catch(() => {}); await sleep(wait); },
      scroll: async (selector, block = 'start') => { await ev(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: ${JSON.stringify(block)}, behavior: 'smooth' }); 1`); await sleep(600); },
      /** A ring where the eye should go. */
      spot: async (selector) => { await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return 0; const r = e.getBoundingClientRect(); window.__spot(Math.min(r.left + r.width / 2, innerWidth - 30), Math.min(r.top + Math.min(r.height / 2, 120), innerHeight - 30)); return 1; })()`); },
      /** Marks the element, then clicks it (real mouse events with real: true). */
      click: async (selector, { real = false } = {}) => {
        const at = await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); window.__spot(r.left + r.width / 2, r.top + r.height / 2); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (!at) return false;
        await sleep(300);
        if (real) await page.realClick(at.x, at.y);
        else await ev(`(document.querySelector(${JSON.stringify(selector)})?.click(), 1)`);
        return true;
      },
      /** Right-click: the app's own menu for that place. */
      rclick: async (selector) => {
        await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return 0; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.left + Math.min(40, r.width / 2), y = r.top + Math.min(14, r.height / 2); window.__spot(x, y); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 })); return 1; })()`);
      },
      view: async (index) => { await ev(`(() => { const t = document.querySelectorAll('.db-host [data-view-tab]')[${index}]; if (t) { const r = t.getBoundingClientRect(); window.__spot(r.left + r.width / 2, r.top + r.height / 2); t.click(); } return 1; })()`); await sleep(1000); },
      openByTitle: async (ko, en) => {
        const id = await ev(`Object.values(${W}.app.ws.pages).find((p) => p.title === ${JSON.stringify(L(ko, en))} && !p.deletedAt)?.id ?? null`);
        if (id) await ev(`${W}.actions.openPage(${JSON.stringify(id)}); 1`);
        await sleep(900);
        return id;
      },
      focusLast: async () => {
        await ev(`(() => { const ws = ${W}.app.ws; const id = ${W}.state.tabs.find((t) => t.id === ${W}.state.active).pageId; const blocks = ws.page(id).blocks; if (!blocks.length || blocks.at(-1).type !== 'text' || blocks.at(-1).text) ws.editBlocks(id, 'op.addBlock', (p) => { p.blocks.push({ id: 'b' + Math.random().toString(36).slice(2, 12), type: 'text', text: '', props: {}, children: [] }); }); return 1; })()`);
        await sleep(400);
        await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks > .block [data-field="text"]')].pop(); f.scrollIntoView({ block: 'center' }); f.focus(); const r = document.createRange(); r.selectNodeContents(f); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
        await sleep(250);
      },
      clearLast: async () => { await ev(`(() => { const f = [...document.querySelectorAll('.page-blocks [data-field="text"]')].pop(); f.textContent = ''; f.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await sleep(200); },
      typeSlow: async (text, ms = 45) => { for (const ch of text) { await page.type(ch); await sleep(ms); } },
      setLanguage: async (lang) => { await ev(`${W}.actions.updateSettings({ language: ${JSON.stringify(lang)} }); 1`); await sleep(900); },
    };

    let t0 = 0;
    if (!preview) {
      page.on('Page.screencastFrame', (frame) => {
        const at = frame.metadata.timestamp;
        if (!t0) t0 = at;
        const file = path.join(work, `f${String(frames.length).padStart(6, '0')}.jpg`);
        fs.writeFileSync(file, Buffer.from(frame.data, 'base64'));
        frames.push({ file, at: at - t0 });
        page.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      });
      await page.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 });
    }
    const clock = () => (frames.length ? frames.at(-1).at : 0);
    const readTime = (text) => Math.max(3.5, Math.min(9, text.length / (language === 'ko' ? 12 : 17)));
    for (const [index, [id, koTitle, koText, enTitle, enText, scene]] of chapters.entries()) {
      const title = L(koTitle, enTitle);
      const text = L(koText, enText);
      process.stdout.write(`[tutorial:video] ${language} ${String(index + 1).padStart(2)}/${chapters.length} ${id} … `);
      const started = Date.now();
      try {
        // the overlay again (a language switch or reload may have re-rendered the page body)
        await ev(OVERLAY);
        await ev(`window.__caption(${index + 1}, ${chapters.length}, ${JSON.stringify(esc(title))}, ${JSON.stringify(esc(text))}); 1`);
        marks.push({ id, title, start: clock() });
        await scene(h);
        await sleep(300);
        const spent = (Date.now() - started) / 1000;
        if (preview) {
          const shot = await page.send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(previewDir, `${String(index + 1).padStart(2, '0')}-${id}.png`), Buffer.from(shot.result.data, 'base64'));
        } else {
          // hold until the caption has been readable long enough (the scene's own time counts)
          await sleep(Math.max(1000, (readTime(text) - spent * 0.6) * 1000));
        }
        console.log(`ok (${((Date.now() - started) / 1000).toFixed(1)} s)`);
      } catch (error) {
        failed += 1;
        console.log(`FAILED: ${String(error?.message ?? error).split('\n')[0]}`);
        await h.closePopups().catch(() => {});
      }
      if (page.errors?.length) { console.log(`    page errors: ${page.errors.slice(0, 3).map((e) => String(e).slice(0, 160)).join(' | ')}`); page.errors.length = 0; }
    }
    if (!preview) {
      await sleep(1500);
      await page.send('Page.stopScreencast');
    }
  } finally {
    await app.stop();
  }

  if (preview) {
    console.log(`[tutorial:video] preview: ${chapters.length - failed} pictures in ${path.relative(root, previewDir)}`);
  } else {
    if (frames.length < 2) throw new Error('no frames recorded');
    const list = frames.map((f, i) => `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(1 / FPS, (frames[i + 1]?.at ?? f.at + 2) - f.at).toFixed(4)}`).join('\n');
    const listFile = path.join(work, 'frames.txt');
    fs.writeFileSync(listFile, `${list}\nfile '${frames.at(-1).file.replace(/\\/g, '/')}'\n`);
    fs.mkdirSync(outDir, { recursive: true });
    const out = path.join(outDir, `${baseName}.mp4`);
    const w = Math.floor(size.width / 2) * 2;
    const hgt = Math.floor(size.height / 2) * 2;
    const enc = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-vf', `fps=${FPS},scale=${w}:${hgt}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-an', '-movflags', '+faststart', out], { stdio: 'inherit' });
    if (enc.status !== 0) throw new Error('ffmpeg failed');
    fs.writeFileSync(path.join(outDir, `${baseName}.chapters.json`), JSON.stringify({ lang: language, duration: Number((frames.at(-1).at + 2).toFixed(2)), chapters: marks.map((m) => ({ ...m, start: Number(m.start.toFixed(2)) })) }, null, 2));
    fs.copyFileSync(out, path.join(root, `${baseName}.mp4`));
    const mb = (fs.statSync(out).size / 1048576).toFixed(1);
    console.log(`[tutorial:video] ${path.relative(root, out)} (${mb} MB, ${((frames.at(-1).at + 2) / 60).toFixed(1)} min, ${frames.length} frames) and ${baseName}.mp4 in the project root`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return failed;
}

if (!argv.includes('--no-build')) {
  const result = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
let failedAll = 0;
for (const language of languages) failedAll += await record(language);
if (failedAll) console.error(`[tutorial:video] ${failedAll} chapter(s) failed`);
process.exitCode = failedAll ? 1 : 0;
