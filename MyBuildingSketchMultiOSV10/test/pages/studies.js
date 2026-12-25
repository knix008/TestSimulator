// Energy, sun, walking through and rendering.
const checks = {
  'the energy of a year': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await sample('01'); tab('study'); press('[data-act=energy]'); await until(() => q('.chart'), 'no year');
    must(document.querySelectorAll('.chart path.heat').length >= 5, 'no chart'); const t = () => q('.figure-head b').textContent; const was = t(); type('[data-energy=windowU]', 3.5); await until(() => t() !== was, 'the window does not matter'); tidy('energy');
  },
  'sun shadows and hours on windows': async () => {
    press('#tools [data-act=sun]'); await wait(300); must(q('#sun'), 'no panel'); type('[data-hour]', 9); must(/°/.test(q('[data-way]').textContent), 'no sun'); press('[data-hours]'); await wait(300); must(app.tint && Object.keys(app.tint).length > 3, 'no hours'); tidy('sun');
  },
  'walking through': async () => {
    press('#sun [data-off]'); must(!app.tint, 'colours stay'); press('#tools [data-act=walk]'); await wait(200); must(app.v3.walking, 'not walking'); const y = app.v3.camera.position.y;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true })); await wait(500); document.body.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true })); must(Math.abs(app.v3.camera.position.y - y) > 0.2, 'stands still');
    press('[data-keep]'); press('[data-keep]'); must(!q('[data-play]').disabled, 'nothing to play');
  },
  'a rendering with soft light': async () => {
    press('#walk [data-off]'); must(!app.v3.walking, 'still walking'); press('#tools [data-act=render]'); for (let i = 0; i < 400 && !(q('progress')?.value >= 1); i++) await wait(50); must(q('progress').value >= 1, `at ${q('progress').value}`);
    const c = q('canvas.render'); must(c.width >= 1200, `${c.width} wide`);
  },
};
