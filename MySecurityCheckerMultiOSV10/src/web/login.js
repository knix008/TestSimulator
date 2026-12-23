// The web version's sign-in page; on the first visit it sets the password with the code that the
// server printed on its console.
const ko = (navigator.language ?? '').toLowerCase().startsWith('ko');
const L = (a, b) => (ko ? a : b);
document.documentElement.lang = ko ? 'ko' : 'en';
const form = document.querySelector('form');
const wrong = document.querySelector('.wrong');
const button = form.querySelector('button');
const { setup } = await (await fetch('login-state')).json();
form.querySelector('.lead').textContent = setup ? L('처음입니다. 서버 창에 나온 코드를 넣고 암호를 정하세요.', 'First visit: type the code shown by the server and choose a password.') : L('검사 결과를 보려면 로그인하세요', 'Sign in to see your results');
const names = [L('설정 코드', 'Setup code'), setup ? L('새 암호 (8자 이상)', 'New password (8 or more characters)') : L('암호', 'Password'), L('새 암호 다시', 'New password again')];
form.querySelectorAll('label span').forEach((el, i) => { el.textContent = names[i]; });
form.querySelectorAll('[data-setup]').forEach((el) => { el.hidden = !setup; });
button.textContent = setup ? L('암호 정하고 들어가기', 'Set the password') : L('로그인', 'Sign in');
if (setup) form.password.autocomplete = 'new-password';
(setup ? form.code : form.password).focus();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  wrong.textContent = '';
  if (setup && form.password.value !== form.again.value) { wrong.textContent = L('두 암호가 다릅니다', 'The two passwords differ'); form.again.focus(); return; }
  button.disabled = true;
  let answer = null;
  try {
    const r = await fetch('login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MySecurityChecker': '1' }, body: JSON.stringify({ password: form.password.value, code: form.code.value }) });
    answer = await r.json();
    if (r.ok) { location.reload(); return; }
  } catch { answer = { error: 'offline|' }; }
  const kind = String(answer.error).split('|')[0];
  wrong.textContent = { wait: L(`${answer.seconds}초 뒤에 다시 해 보세요`, `Try again in ${answer.seconds} s`), 'short-password': L('암호는 8자 이상이어야 합니다', 'Use 8 or more characters'), offline: L('서버에 연결할 수 없습니다', 'The server cannot be reached') }[kind] ?? (setup ? L('코드가 맞지 않습니다', 'The code is wrong') : L('암호가 맞지 않습니다', 'The password is wrong'));
  button.disabled = false;
  form.password.select();
});
