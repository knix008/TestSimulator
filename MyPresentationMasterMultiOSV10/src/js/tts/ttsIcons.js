// Colour icons of package tts (24 × 24, the style of editor/uiIcons.js).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', P = '#a855f7', C = '#06b6d4', O = '#f97316', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

export const TTS_ICONS = {
  // speaker reading a notes page
  ttsNarrate: S(`<rect x="2.5" y="3" width="11" height="14" rx="1.5" fill="#fef3c7" stroke="${Y}" stroke-width="1.3"/><path d="M5 7h6M5 10h6M5 13h4" ${st(D, 1.3)}/><path d="M12 13h2.5l3.5-3v10l-3.5-3H12z" fill="${B}"/><path d="M20 12.5a3 3 0 0 1 0 5" ${st(G, 1.6)}/>`),
  // a model box with a down arrow
  ttsDownload: S(`<path d="M12 2.5v11m-4.5-4.5L12 13.5 16.5 9" ${st(B, 2.2)}/><path d="M3.5 15.5v3a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3" ${st(G, 2)}/>`),
  // a voice model: chip with a waveform
  ttsModel: S(`<rect x="3" y="4" width="18" height="16" rx="3" fill="#ede9fe" stroke="${P}" stroke-width="1.4"/><path d="M6 12h1.5M9 9v6M12 7v10M15 9.5v5M18 12h-1" ${st(P, 1.8)}/>`),
  // play a voice sample
  ttsPreview: S(`<circle cx="12" cy="12" r="9.5" fill="#dcfce7" stroke="${G}" stroke-width="1.5"/><path d="M10 8v8l6-4z" fill="${G}"/>`),
  // notes + play
  ttsPlayNotes: S(`<rect x="2.5" y="3" width="13" height="16" rx="1.5" fill="#fff" stroke="${D}" stroke-width="1.3"/><path d="M5 7h8M5 10h8M5 13h5" ${st(N(), 1.3)}/><circle cx="17" cy="16.5" r="5" fill="${G}"/><path d="M15.7 14.2v4.6l3.8-2.3z" fill="#fff"/>`),
  // movie with narration
  ttsMovie: S(`<rect x="2" y="5" width="14" height="13" rx="2" fill="${R}"/><path d="M16 9.5l5.5-3v10L16 13.5z" fill="#f87171"/><path d="M5 9h3l2.5-2v8L8 13H5z" fill="#fff"/><path d="M12 9.5a2.5 2.5 0 0 1 0 3.5" ${st('#fff', 1.4)}/>`),
  // narration saved into slides: slide + waveform
  ttsSaveNarration: S(`<rect x="2.5" y="3.5" width="15" height="11" rx="1.5" fill="#dbeafe" stroke="${B}" stroke-width="1.3"/><path d="M5 9h1.2M7.5 7v4M10 6v6M12.5 7.5v3M15 9h-1" ${st(B, 1.5)}/><path d="M13 21.5l1-3.6 5-5 2.6 2.6-5 5z" fill="${O}"/>`),
  // live recording of the show
  ttsRecord: S(`<rect x="2" y="4" width="15" height="12" rx="2" fill="#e0f2fe" stroke="${C}" stroke-width="1.3"/><path d="M6 20h7M9.5 16v4" ${st(D, 1.5)}/><circle cx="18" cy="17" r="4.5" fill="${R}"/><circle cx="18" cy="17" r="1.8" fill="#fff"/>`),
};
function N() { return '#94a3b8'; }
