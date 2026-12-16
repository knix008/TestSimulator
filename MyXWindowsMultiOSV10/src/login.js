// The sign-in page (login.html) of the browser access. It is served alone, before signing in.
const TEXT = {
  ko: { text: '이 컴퓨터의 X 서버와 X 창을 이 브라우저에서 씁니다.', password: '암호', ok: '들어가기', wrong: '암호가 맞지 않습니다.', wait: (n) => `잘못된 암호가 여러 번 들어왔습니다. ${n}초 뒤에 다시 해 보세요.`, away: '서버에 닿지 않습니다.' },
  en: { text: "This computer's X server and X windows in this browser.", password: 'Password', ok: 'Sign in', wrong: 'That is not the password.', wait: (n) => `Too many wrong passwords. Try again in ${n} seconds.`, away: 'The server cannot be reached.' },
};
const T = TEXT[navigator.language.startsWith('ko') ? 'ko' : 'en'];
for (const e of document.querySelectorAll('[data-text]')) e.textContent = T[e.dataset.text];
const form = document.querySelector('form');
const out = form.querySelector('output');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  out.textContent = '';
  try {
    const r = await fetch('./login', { method: 'POST', body: new URLSearchParams(new FormData(form)) });
    if (r.ok) { location.reload(); return; }
    const a = await r.json().catch(() => ({}));
    out.textContent = a.wait ? T.wait(a.wait) : T.wrong;
  } catch { out.textContent = T.away; }
  button.disabled = false;
  form.elements.password.select();
});
