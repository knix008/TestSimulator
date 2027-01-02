const checks = {
  'the sun stands as the almanac says': async () => {
    // Seoul, 21 June 2026: highest 75.9°, 05:11 to 19:57. 22 December: 29.1°, 07:43 to 17:17.
    await land({ region: { lon: 126.978, lat: 37.5665, w: 5000, h: 5000 } }); app.open('sun'); const t = await import('/src/time.js'); const at = (v) => t.minutesOf('Asia/Seoul', v);
    close(app.day.high, 75.9, 0.1, 'noon in June'); close(at(app.day.rise), 311, 2, 'sunrise in June'); close(at(app.day.set), 1197, 2, 'sunset in June');
    type('[data-sun=date]', '2026-12-22'); close(app.day.high, 29.1, 0.1, 'noon in December'); close(at(app.day.rise), 463, 2, 'sunrise in December'); close(at(app.day.set), 1037, 2, 'sunset in December');
  },
  'the date changes the height of the sun': async () => {
    type('[data-sun=time]', '12:30'); press('[data-act="season-06-21"]'); const a = app.sun.altitude; press('[data-act="season-12-21"]'); const b = app.sun.altitude; close(a - b, 46.8, 0.5, 'difference of the solstices'); must(q('[data-alt]').textContent.startsWith(b.toFixed(1)), 'the panel tells another height'); must(q('[data-sunmark] circle'), 'no sun on the curve');
  },
  'a low sun casts longer shadows': async () => {
    const dark = async (m) => { app.setTime(m, { done: true }); await until(() => !app.scene.working, 'no shadow'); await wait(30); return app.scene.dark.reduce((n, v) => n + (v > 0.05 ? 1 : 0), 0) / app.scene.dark.length; };
    const [noon, late] = [await dark(750), await dark(1000)]; must(late > noon + 0.05, `noon ${noon}, late ${late}`);
  },
  'the slider turns light and shadow at once': async () => {
    const s = q('[data-sun=slide]'); const was = app.sun.azimuth; s.value = 600; s.dispatchEvent(new Event('input', { bubbles: true })); must(app.doc.minutes === 600 && app.sun.azimuth !== was && app.v3.sun.azimuth === app.sun.azimuth, 'the sun stays'); must(q('[data-sun=time]').value === '10:00', q('[data-sun=time]').value);
  },
  'a day is played and stopped': async () => { press('[data-act=sun-play]'); const m = app.doc.minutes; await wait(500); must(app.doc.minutes !== m, 'time stands still'); press('[data-act=sun-play]'); const n = app.doc.minutes; await wait(200); must(app.doc.minutes === n, 'goes on'); },
  'another time zone moves the clock': async () => { app.setTime(720, { done: true }); const a = app.sun.azimuth; type('[data-sun=zone]', 'Asia/Tokyo'); close(app.sun.azimuth, a, 0.01, 'the same offset'); type('[data-sun=zone]', 'Europe/London'); must(app.sun.altitude < 0, 'noon in London is night in Seoul'); type('[data-sun=zone]', ''); must(app.zone() === 'Asia/Seoul', app.zone()); },
  'keys go hour by hour': async () => { app.setTime(720); key('.'); must(app.doc.minutes === 780, `${app.doc.minutes}`); key(','); must(app.doc.minutes === 720, `${app.doc.minutes}`); },
  'places without sunset are understood': async () => { await land({ region: { lon: 18.95, lat: 69.65, w: 5000, h: 5000 }, zone: 'Europe/Oslo' }); app.open('sun'); must(app.day.rise === null && app.day.light > 23.9 * 3600 * 1000 || app.day.rise === null, JSON.stringify(app.day.light)); must(!/NaN|Invalid|null/.test(q('.sun-facts').textContent), q('.sun-facts').textContent); type('[data-sun=date]', '2026-12-21'); must(app.sun.altitude < 0 && !/NaN|Invalid|null/.test(q('.sun-facts').textContent), 'polar night'); },
};
