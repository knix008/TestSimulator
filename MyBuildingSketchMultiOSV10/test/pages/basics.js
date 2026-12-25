// The way from the start page to a first building.
const checks = {
  'the tutorial is offered at the start': async () => { must(q('[data-dialog=welcome]'), 'no welcome'); press('[data-dialog=welcome] [data-b=later]'); await wait(50); must(!q('.shade'), 'still open'); },
  'the start page shows 65 examples': async () => { must(document.querySelectorAll('.sample').length === 65, 'not 65'); tidy('start'); },
  'drawing walls doors and rooms by mouse': async () => {
    press('#start [data-act=new]'); await wait(100);
    app.plan.origin = [5000, 3500]; app.plan.scale = 0.05;
    press('[data-act=tool-rectwall]'); click([0, 0]); click([9000, 7000]);
    must(count('wall') === 4, `${count('wall')} walls`);
    press('[data-act=tool-wall]'); click([5000, 0]); click([5000, 7000]); key('Escape'); key('Escape');
    must(count('wall') === 5, 'no fifth wall');
    press('[data-act=tool-door]'); click([2500, 0]); click([5000, 2000]);
    press('[data-act=tool-window]'); click([7000, 7000]);
    must(count('door') === 2 && count('window') === 1, 'doors and windows');
    press('[data-act=tool-floor]'); for (const p of [[0, 0], [9000, 0], [9000, 7000], [0, 7000]]) click(p); key('Enter');
    must(count('floor') === 1, 'no floor');
    press('[data-act=rooms]'); must(count('room') === 2, `${count('room')} rooms`);
  },
  'choosing changing and undoing': async () => {
    key('Escape'); click([7000, 7000]);
    must(app.selected.size === 1, 'nothing chosen');
    const w = q('#right [data-key=width]'); must(w, 'no width field');
    w.value = 2400; w.dispatchEvent(new Event('change', { bubbles: true }));
    must(q('#right [data-key=width]').value === '2400', 'not changed');
    key('z', { ctrlKey: true }); must(q('#right [data-key=width]').value === '1500', `undo gives ${q('#right [data-key=width]').value}`);
    key('Delete'); must(count('window') === 0, 'not deleted'); key('z', { ctrlKey: true }); must(count('window') === 1, 'not back');
  },
  'furniture from the library': async () => {
    press('[data-act=tab-library]'); await wait(100);
    must(app.lib.assets.length > 2000 && document.querySelectorAll('[data-shelf]').length === app.lib.groups.length, 'shelves missing'); must(document.querySelectorAll('.piece').length === Math.min(48, app.lib.assets.filter((a) => a.group === 'living').length), 'pieces missing'); await wait(300);
    const c = q('canvas[data-sketch=sofa3]'); must(c.getContext('2d').getImageData(48, 40, 1, 1).data[3] > 0, 'no picture');
    const d = new DataTransfer(); d.setData('text/x-piece', 'sofa3');
    app.plan.canvas.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d, ...at([2500, 5500]) }));
    must(count('asset') === 1, 'not dropped');
  },
  'both views of the house': async () => { press('[data-act=view-split]'); await wait(300); must(app.v3.root.children.length > 5, 'empty 3D'); must(app.v3.pick(middle('#three')) > 0, 'the house is not in the middle of the 3D view'); must(!q('#three').hidden && !q('#plan').hidden, 'not both'); tidy('split'); },
  'designing from words without AI': async () => {
    app.saved = true; press('[data-act=ai]'); await wait(50); q('[data-wish]').value = '지상 6층 지하 1층 유리 커튼월 업무 시설, 옥상 정원'; press('[data-b=go]'); await wait(1800);
    must(!q('.shade'), 'still open'); must(count('curtain') > 8, `${count('curtain')} curtain walls`); must(app.state.levels.length === 8, `${app.state.levels.length} levels`);
  },
  'AI models are set up and chosen in the toolbar': async () => {
    const real = window.fetch;
    const asked = [];
    const scheme = { name: 'AI', storey: 3600, garden: true, services: true, wings: [{ use: 'library', x: 0, y: 0, w: 30000, d: 20000, rot: 0, from: 0, floors: 2, facade: 'glass', roof: 'green', wall: 'brick' }] };
    window.fetch = async (u, o) => { asked.push([u, o]); return new Response(JSON.stringify(u.endsWith('/api/tags') ? { models: [{ name: 'first' }, { name: 'second' }] } : { message: { content: JSON.stringify(scheme) }, done_reason: 'stop' })); };
    try {
      press('[data-act=settings]'); press('[data-tab=ai]'); press('[data-test="0"]'); await wait(80);
      must(q('.result.good'), 'not connected'); tidy('AI settings');
      press('[data-more]'); must(document.querySelectorAll('.ai-list [data-at]').length === 2, 'no second model'); press('[data-del="1"]');
      press('[data-dialog=settings] [data-b=ok]'); await wait(50);
      must(q('[data-act=models]').textContent.includes('first'), 'not in the toolbar');
      press('[data-act=models]'); { const words = [...document.querySelectorAll('.menu button')].map((b) => b.textContent); must(words.some((w) => w.includes('first')) && !words.some((w) => w.includes('second')), `drop-down: ${words}`); } key('Escape'); document.querySelector('.menu')?.remove();
      press('[data-act=ai]'); await wait(50); q('[data-wish]').value = 'a library'; press('[data-b=go]'); await wait(1200);
      must(asked.at(-1)[0].endsWith('/api/chat') && JSON.parse(asked.at(-1)[1].body).model === 'first', 'wrong question'); must(app.state.name === 'AI', 'not built');
    } finally { window.fetch = real; }
  },
  'every tutorial step can be done': async () => {
    app.saved = true; press('[data-act=menu-help]'); press('.menu button'); await wait(200);
    for (let i = 0; i < 10; i++) { press('[data-t=make]'); await wait(80); const b = q('[data-t=next]'); must(!b.disabled, `step ${i + 1} is not done: ${q('#tutorial b').textContent}`); if (i < 9) b.click(); }
    await wait(500);
  },
  'the tutorial ends and English fits': async () => { press('[data-t=next]'); must(app.s.tutorialDone, 'not remembered'); press('[data-act=language]'); await wait(500); tidy('English'); must(!/[가-힣]/.test((q('#bar').textContent + q('#tools').textContent + q('#tabs').textContent + q('#left').textContent + q('#lower').textContent).replace(/실 \d/g, '')), 'Korean left in the English page'); },
  'dark theme': async () => { app.keep({ theme: 'midnight' }); app.theme(); await wait(300); must(document.documentElement.dataset.mode === 'dark', 'not dark'); },
};
