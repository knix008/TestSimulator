// Large example buildings.
const checks = {
  'a complex example with schedules': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40);
    press('.logo'); await wait(50); press('[data-sample="20"]'); await answer(); await wait(2500);
    must(count('room') > 400, `${count('room')} rooms`); press('[data-act=panel-bottom]'); press('#lower [data-act=schedule]'); await wait(300);
    must(document.querySelectorAll('#lower tbody tr').length > 400, 'short schedule'); tidy('example');
  },
  'an elevation': async () => { press('[data-act=tab-browser]'); press('[data-act=elevation-south]'); await wait(300); must(app.plan.shapes.length > 500, `${app.plan.shapes.length} lines`); press('[data-act=panel-bottom]'); press('[data-act=view-plan]'); await wait(200); },
  'the house example in 3D': async () => { app.saved = true; press('.logo'); await sample('01'); await wait(900); press('[data-act=view-3d]'); await wait(700); must(app.v3.pick({ clientX: 720, clientY: 520 }) > 0, 'nothing under the pointer'); },
};
