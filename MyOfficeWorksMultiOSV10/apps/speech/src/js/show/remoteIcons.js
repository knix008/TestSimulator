// Package remote — colour icons of Settings › Presenter Remote (24 × 24, the uiIcons.js style).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const body = `<rect x="7" y="5" width="8.5" height="17" rx="4.2" fill="#334155" stroke="#1e293b" stroke-width="1"/><circle cx="11.25" cy="10.5" r="2.3" fill="${B}"/><path d="M10.2 10.5l1.4-1v2z" fill="#fff"/><rect x="9.4" y="14.6" width="3.7" height="1.6" rx=".8" fill="#cbd5e1"/><rect x="9.4" y="17.4" width="3.7" height="1.6" rx=".8" fill="#cbd5e1"/>`;

export const REMOTE_ICONS = {
  // a presenter remote with its laser
  remote: S(`<path d="M13 5.5L20.5 1.5" ${st(R, 1.6)}/><circle cx="21" cy="1.6" r="1.4" fill="${R}"/>${body}`),
  // learn: the remote and a key being recorded
  remoteLearn: S(`${body}<circle cx="18.6" cy="6" r="4.4" fill="${R}"/><circle cx="18.6" cy="6" r="1.8" fill="#fff"/>`),
  // test: the remote and a check mark
  remoteTest: S(`${body}<circle cx="18.6" cy="6" r="4.4" fill="${G}"/><path d="M16.6 6.1l1.4 1.4 2.6-2.8" ${st('#fff', 1.5)}/>`),
  // a key cap (the keys list)
  remoteKey: S(`<rect x="3" y="5" width="18" height="14" rx="3" fill="#f1f5f9" stroke="${D}" stroke-width="1.3"/><rect x="5.5" y="7.2" width="13" height="8" rx="1.6" fill="#fff" stroke="${Y}" stroke-width="1.2"/><path d="M9 11.2h6" ${st(D, 1.6)}/>`),
};
