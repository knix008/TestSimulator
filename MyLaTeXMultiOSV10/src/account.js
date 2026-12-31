// People (web): signing in, sharing a project, following a link that somebody sent, one's own account and, for the
// administrator, everybody's.
import { openDialog, confirmDialog } from './ui/dialog.js';
import { T, said } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { icon } from './icons.js';
import { ask } from './platform/backend.js';
import { clipboardWrite } from './platform/native.js';

const small = (attr, glyph, label, more = '') => `<button type="button" class="small-button" ${attr} title="${esc(label)}" ${more}>${icon(glyph)}<span>${esc(label)}</span></button>`;
const row = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="row-control">${control}</span></div>`;
const wrong = (box, words, ok = false) => { const p = box.querySelector('.account-told'); p.textContent = words; p.className = `account-told settings-status ${ok ? 'ok' : 'error'}`; };
const ROLES = () => [['edit', T('고칠 수 있음', 'May edit')], ['view', T('보기만', 'May read')]];

export function makeAccount(app) {
  /** Asks until somebody is signed in. */
  let asking = null;
  const signIn = () => (asking ??= sign().finally(() => { asking = null; }));
  async function sign() {
    let me = app.server; let making = me.first;
    for (;;) {
      const field = (id, glyph, label, type, more = '') => row(glyph, label, `<input type="${type}" data-in="${id}" ${more}/>`);
      const r = await openDialog({
        id: 'signin', title: making ? T('계정 만들기', 'Create an account') : T('로그인', 'Sign in'), icon: 'key', width: 460,
        body: `<div class="signin"><img src="assets/icon-256.png" alt="" width="64" height="64"/><p>${me.first ? T('이 서버의 첫 계정을 만듭니다. 관리자가 됩니다. 코드는 서버를 켠 창에 나와 있습니다.', 'This makes the first account of this server, its administrator. The code is in the window the server was started from.') : making ? T('이름과 암호를 정하세요.', 'Choose a name and a password.') : T('이 서버의 문서를 열려면 로그인하세요.', 'Sign in to open the documents of this server.')}</p></div>
          <div class="form-rows" style="--label-col: 130px">${field('name', 'user', T('이름', 'Name'), 'text', 'autocomplete="username" autofocus spellcheck="false"')}${field('password', 'lock', T('암호', 'Password'), 'password', `autocomplete="${making ? 'new-password' : 'current-password'}"`)}${making ? field('again', 'lock', T('암호 한 번 더', 'Once more'), 'password', 'autocomplete="new-password"') : ''}${me.first ? field('code', 'macroShield', T('서버 코드', 'Code of the server'), 'text', 'spellcheck="false"') : ''}</div><p class="account-told"></p>`,
        buttons: [...(me.open && !me.first ? [{ id: 'other', label: making ? T('로그인', 'Sign in') : T('계정 만들기', 'Create an account'), icon: making ? 'key' : 'user' }] : []), { id: 'ok', label: making ? T('만들기', 'Create') : T('로그인', 'Sign in'), icon: 'check', primary: true }],
        onButton: async (id, box) => {
          if (id === 'other') return true; const v = (n) => box.querySelector(`[data-in="${n}"]`)?.value ?? ''; if (making && v('password') !== v('again')) { wrong(box, T('두 암호가 다릅니다', 'The two passwords differ')); return false; }
          try { const user = await ask(making ? 'register' : 'login', { name: v('name'), password: v('password'), code: v('code') }); app.server = { ...app.server, user, first: false }; return true; } catch (error) { wrong(box, said(error)); return false; }
        },
      });
      if (app.server.user) break; if (r === 'other') making = !making; me = await ask('me').catch(() => me); app.server = me;
    }
    app.commandsChanged?.(); await app.connected(); app.render();
  }
  /** A link that somebody sent: ?join=… */
  async function join(token) {
    history.replaceState(null, '', location.pathname);
    try { const p = await ask('join', { token }); await app.learnProjects(); await app.openWeb(p.root, p.name); } catch (error) { app.failed(error); }
  }
  async function share(p) {
    let s = await ask('share', { root: p.root });
    const url = (t) => { const u = new URL(document.baseURI); u.search = `?join=${t}`; return u.href; };
    await openDialog({
      id: 'share', title: `${T('공유', 'Share')} — ${s.name}`, icon: 'user', width: 620, className: 'share-dialog', body: '<div class="share-body"></div><p class="account-told"></p>', buttons: [{ id: 'close', label: T('닫기', 'Close'), icon: 'check', primary: true }],
      onMount: (box) => {
        const draw = () => { const own = s.role === 'owner'; const opts = (r) => ROLES().map(([v, l]) => `<option value="${v}" ${v === r ? 'selected' : ''}>${esc(l)}</option>`).join('');
          box.querySelector('.share-body').innerHTML = `${own ? `<div class="share-add">${icon('user')}<input type="text" data-who placeholder="${T('이 서버의 사용자 이름', 'Name of a user of this server')}" spellcheck="false" autofocus/><select data-role aria-label="${T('권한', 'May')}">${opts('edit')}</select>${small('data-add', 'add', T('추가', 'Add'))}</div>` : ''}
            <div class="share-list">${s.members.map((m) => `<div class="share-row">${icon('user')}<span class="grow">${esc(m.name ?? '—')}</span>${m.role === 'owner' ? `<small>${T('소유자', 'Owner')}</small>` : own ? `<select data-member="${esc(m.id)}" aria-label="${esc(m.name ?? '')}">${opts(m.role)}</select><button type="button" class="icon-button" data-drop="${esc(m.id)}" title="${T('빼기', 'Take off')}" aria-label="${T('빼기', 'Take off')}">${icon('close')}</button>` : `<small>${esc(ROLES().find((r) => r[0] === m.role)?.[1] ?? '')}</small>`}</div>`).join('')}</div>
            ${own ? `<h3 class="form-head">${icon('hyperlink')}<span>${T('링크로 초대', 'Invite with a link')}</span></h3>${ROLES().map(([r, l]) => `<div class="share-link">${icon(r === 'edit' ? 'edit' : 'eye')}<span>${esc(l)}</span>${s[r] ? `<input type="text" readonly value="${esc(url(s[r]))}"/>${small(`data-copy="${r}"`, 'copy', T('복사', 'Copy'))}${small(`data-link="${r}" data-on="1"`, 'refresh', T('새로', 'Renew'))}${small(`data-link="${r}"`, 'close', T('끄기', 'Off'))}` : `<span class="grow"></span>${small(`data-link="${r}" data-on="1"`, 'add', T('링크 만들기', 'Make a link'))}`}</div>`).join('')}` : ''}`; };
        draw(); const again = async (fn, words) => { try { await fn(); s = await ask('share', { root: p.root }); draw(); wrong(box, words, true); } catch (error) { wrong(box, said(error)); } };
        box.addEventListener('click', (e) => { const x = (q) => e.target.closest(q); if (x('[data-add]')) again(() => ask('share_member', { root: p.root, name: box.querySelector('[data-who]').value.trim(), role: box.querySelector('[data-role]').value }), T('추가했습니다', 'Added')); if (x('[data-drop]')) again(() => ask('share_member', { root: p.root, id: x('[data-drop]').dataset.drop, role: '' }), T('뺐습니다', 'Taken off')); if (x('[data-link]')) again(() => ask('share_link', { root: p.root, role: x('[data-link]').dataset.link, on: Boolean(x('[data-link]').dataset.on) }), x('[data-link]').dataset.on ? T('링크를 만들었습니다. 이 링크가 있는 사용자는 누구나 들어올 수 있습니다', 'The link is made; every user who has it may come in') : T('링크를 껐습니다', 'The link is off')); if (x('[data-copy]')) clipboardWrite(url(s[x('[data-copy]').dataset.copy]), '').then(() => wrong(box, T('복사했습니다', 'Copied'), true)); });
        box.addEventListener('change', (e) => { const m = e.target.dataset.member; if (m) again(() => ask('share_member', { root: p.root, id: m, role: e.target.value }), T('바꿨습니다', 'Changed')); });
      },
    });
    p.role = s.role; app.render();
  }
  /** One's own account, and for the administrator the others. */
  async function window_() {
    const me = app.server.user; let all = me.admin ? await ask('users') : null;
    const r = await openDialog({
      id: 'account', title: T('계정', 'Account'), icon: 'key', width: 640, className: 'share-dialog', body: '<div class="account-body"></div><p class="account-told"></p>', buttons: [{ id: 'out', label: T('로그아웃', 'Sign out'), icon: 'exit' }, { id: 'close', label: T('닫기', 'Close'), icon: 'check', primary: true }],
      onMount: (box) => {
        const draw = () => { box.querySelector('.account-body').innerHTML = `<h3 class="form-head">${icon('user')}<span>${esc(me.name)}${me.admin ? ` — ${T('관리자', 'Administrator')}` : ''}</span></h3><div class="share-add"><input type="password" data-old placeholder="${T('지금 암호', 'Password now')}" autocomplete="current-password"/><input type="password" data-new placeholder="${T('새 암호 (8자 이상)', 'New one (8 letters or more)')}" autocomplete="new-password"/>${small('data-pass', 'save', T('암호 바꾸기', 'Change'))}</div>
          ${all ? `<h3 class="form-head">${icon('server')}<span>${T(`사용자 ${all.users.length}명`, `${all.users.length} users`)}</span></h3><label class="pk-auto"><span class="switch-wrap"><input type="checkbox" data-open-server ${all.open ? 'checked' : ''}/><span class="switch"></span></span><span>${T('누구나 스스로 계정을 만들 수 있게', 'Anybody may create an account')}</span></label>
          <div class="share-add">${icon('user')}<input type="text" data-user-name placeholder="${T('이름', 'Name')}" autocomplete="off" spellcheck="false"/><input type="password" data-user-pass placeholder="${T('첫 암호', 'First password')}" autocomplete="new-password"/>${small('data-user-add', 'add', T('추가', 'Add'))}</div>
          <div class="share-list">${all.users.map((u) => `<div class="share-row">${icon('user')}<span class="grow">${esc(u.name)}</span><small>${T(`문서 ${u.projects}개`, `${u.projects} documents`)}</small>${u.id === me.id ? `<small>${T('나', 'You')}</small>` : `<label class="pk-auto"><span class="switch-wrap"><input type="checkbox" data-admin="${esc(u.id)}" ${u.admin ? 'checked' : ''}/><span class="switch"></span></span><span>${T('관리자', 'Admin')}</span></label>${small(`data-reset="${esc(u.id)}"`, 'key', T('새 암호', 'New password'))}<button type="button" class="icon-button" data-user-drop="${esc(u.id)}" title="${T('지우기', 'Delete')}" aria-label="${T('지우기', 'Delete')}">${icon('trash')}</button>`}</div>`).join('')}</div>` : ''}`; };
        draw(); const v = (q) => box.querySelector(q).value; const go = async (fn, words) => { try { await fn(); if (all) all = await ask('users'); draw(); wrong(box, words, true); } catch (error) { wrong(box, said(error)); } };
        box.addEventListener('click', async (e) => {
          const x = (q) => e.target.closest(q); if (x('[data-pass]')) go(() => ask('password', { old: v('[data-old]'), new: v('[data-new]') }), T('암호를 바꿨습니다', 'The password is changed')); if (x('[data-user-add]')) go(() => ask('user_add', { name: v('[data-user-name]'), password: v('[data-user-pass]') }), T('추가했습니다', 'Added'));
          const reset = x('[data-reset]'); if (reset) { const p = `${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}`; go(() => ask('user_password', { id: reset.dataset.reset, password: p }), T(`새 암호: ${p} — 이 사용자에게 알려 주세요`, `New password: ${p} — tell this user`)); }
          const drop = x('[data-user-drop]'); if (drop) { const u = all.users.find((y) => y.id === drop.dataset.userDrop); if (await confirmDialog({ title: T('사용자 지우기', 'Delete a user'), message: T(`"${u.name}"을(를) 지울까요?`, `Delete "${u.name}"?`), detail: T(`이 사용자의 문서 ${u.projects}개도 볼 수 없게 됩니다.`, `The ${u.projects} documents of this user can no longer be seen, either.`), yes: T('지우기', 'Delete'), danger: true, icon: 'trash' }) === 'yes') go(() => ask('user_remove', { id: u.id }), T('지웠습니다', 'Deleted')); }
        });
        box.addEventListener('change', (e) => { if (e.target.dataset.admin) go(() => ask('user_admin', { id: e.target.dataset.admin, on: e.target.checked }), T('바꿨습니다', 'Changed')); if (e.target.matches('[data-open-server]')) go(() => ask('server_open', { on: e.target.checked }), T('바꿨습니다', 'Changed')); });
      },
    });
    if (r === 'out') { await ask('logout').catch(() => {}); location.reload(); }
  }
  return { signIn, join, share, window: window_ };
}
