// What only the desktop program has: a window without a frame of its own.
import { L, problem } from './i18n.js';
import { button, form, say } from './ui.js';
import { desktop, invoke } from './api.js';

const own = () => window.__TAURI__.window.getCurrentWindow();
export const windowButtons = () => (desktop ? `<span class="window">${button('win-min', 'winmin', L('최소화', 'Minimize'), { text: false, cls: 'bare' })}${button('win-max', 'winmax', L('최대화', 'Maximize'), { text: false, cls: 'bare' })}${button('win-close', 'winclose', L('닫기', 'Close'), { text: false, cls: 'bare' })}</span>` : '');
export function windowDo(what) {
  if (what === 'min') own().minimize();
  if (what === 'max') own().toggleMaximize();
  if (what === 'close') own().close();
}
/** This computer's own server, or one elsewhere. */
export async function chooseServer() {
  const now = await invoke('choice');
  const v = await form({ id: 'server', icon: 'link', title: L('서버', 'Server'), width: 520, note: L('비워 두면 이 컴퓨터의 서버를 씁니다. 다른 컴퓨터의 서버에는 HTTPS 주소를 쓰세요. HTTP에서는 비밀번호가 암호화되지 않습니다. 그 서버가 스스로 만든 인증서를 쓰면 아래에 붙여 넣으세요.', 'Empty: the server of this computer. For one elsewhere use an HTTPS address: with HTTP the password travels unencrypted. If that server made its own certificate, paste it below.'), fields: [{ k: 'server', label: L('주소', 'Address'), value: now.server, place: 'https://server' }, { k: 'certificate', label: L('그 서버의 인증서', 'Its certificate'), type: 'area', value: now.certificate }] });
  if (!v) return false;
  try { await invoke('choose_server', v); return true; } catch (e) { say(problem(e), true); return false; }
}
export async function start() {
  if (!desktop) return;
  document.documentElement.classList.add('desktop');
  addEventListener('keydown', (e) => { const k = e.key.toLowerCase(); if (k === 'f5' || k === 'f3' || ((e.ctrlKey || e.metaKey) && ['r', 'p', 'f', 'j', 'u', 'g', 's', 'o', 'n'].includes(k))) e.preventDefault(); }, true);
  addEventListener('contextmenu', (e) => { if (!/INPUT|TEXTAREA/.test(e.target.tagName)) e.preventDefault(); });
  invoke('window_ready');
}
