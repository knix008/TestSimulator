const checks = {};
const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = async (what, f, ms = 9000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await f(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error(`waited in vain: ${what}`); await sleep(40); } };
const ok = (v, what) => { if (!v) throw new Error(what); };
const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`); };
const set = (el, v) => { if (el.type === 'checkbox') { if (el.checked !== v) el.click(); return; } el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
const act = (a, r = document) => { const b = $(`[data-act="${a}"]`, r); if (!b) throw new Error(`no button ${a}`); if (b.disabled) throw new Error(`button ${a} is off`); b.click(); };
const dialog = (id) => wait(`window ${id}`, () => $(`[data-dialog="${id}"]`));
const press = (id, b) => $(`[data-dialog="${id}"] [data-b="${b}"]`).click();
const gone = (id) => wait(`window ${id} closes${$(`[data-dialog="${id}"] .error`)?.textContent ?? ''}`, () => !$(`[data-dialog="${id}"]`));
const view = async (v) => { $(`#nav [data-view=${v}]`).click(); await wait(`view ${v}`, () => $(`#view.${v} h1`)); };
const text = (s) => $(s)?.textContent.trim();
const setUp = async (examples = true) => {
  await wait('the hint of the first start', () => $('#enter .first'));
  set($('[name=name]'), 'admin'); set($('[name=password]'), 'admin');
  $('#enter button[type=submit]').click();
  await wait('the monitor', () => $('#view.monitor')); await wait('the reminder', () => $('#remind')); act('later');
  if (examples) { (await wait('the examples', () => $('#view [data-act=demo]'))).click(); await wait('doors', () => $$('.door').length === 4); }
};
const korean = () => { if (document.documentElement.lang !== 'ko') act('language'); };
const { api } = await import('./src/api.js');
/** What sticks out, lies over its neighbour or is cut off. */
const layout = (root = document) => {
  const bad = []; const name = (e) => `${e.tagName.toLowerCase()}.${e.className?.baseVal ?? e.className}“${(e.textContent || e.title || '').trim().slice(0, 24)}”`;
  const seen = $$('button, input:not([type=file]), select, textarea', root).filter((e) => e.offsetParent && !e.closest('.scroll, .talk'));
  for (const e of seen) {
    const r = e.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1) bad.push(`outside: ${name(e)}`);
    if (e.tagName === 'BUTTON' && !e.matches('.spot') && e.scrollWidth > e.clientWidth + 2) bad.push(`cut: ${name(e)}`);
  }
  // Buttons and fields in one row share the same middle.
  for (const row of $$('.head, #title, #bar, .dialog footer, .pair, .filters, .door footer, .device footer', root).filter((e) => e.offsetParent)) {
    const lines = [];
    for (const c of $$('.btn, .scale, select, input:not([type=checkbox], .scale input)', row).filter((e) => e.offsetParent)) { const r = c.getBoundingClientRect(); const mid = r.top + r.height / 2; const l = lines.find((x) => Math.abs(x.mid - mid) < 14); if (!l) lines.push({ mid, h: r.height, c }); else if (Math.abs(l.mid - mid) > 1) bad.push(`not in line: ${name(c)} and ${name(l.c)}`); }
  }
  return [...new Set(bad)];
};
