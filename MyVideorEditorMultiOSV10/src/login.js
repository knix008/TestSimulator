// Where a service sends the user back after signing in (browser only; the desktop app listens on this
// computer instead). The answer goes to the app's own page and this window closes.
const answer = Object.fromEntries([...new URLSearchParams(location.hash.slice(1)), ...new URLSearchParams(location.search)]);
history.replaceState(null, '', location.pathname);
const channel = new BroadcastChannel('myvideoeditor-login');
channel.postMessage(answer);
channel.close();
document.getElementById('text').textContent = answer.error
  ? '로그인하지 못했습니다. 이 창을 닫으세요. · Not signed in. You can close this window.'
  : '로그인했습니다. 이 창을 닫고 앱으로 돌아가세요. · Signed in. Close this window and go back to the app.';
setTimeout(() => window.close(), 800);
