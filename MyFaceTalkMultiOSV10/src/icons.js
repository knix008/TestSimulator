// Colour icons (24-unit SVG). Every button, menu item and drop-down option uses one of these.
// Two-tone fills with a darker edge so each reads on light and dark themes alike.

const P = {
  handset: "M6.6 3.2c1-.6 2.3-.3 2.9.7l1.6 2.7c.5.9.3 2-.5 2.7l-1.2 1c.9 1.9 2.3 3.4 4.2 4.3l1-1.2c.7-.8 1.8-1 2.7-.5l2.7 1.6c1 .6 1.3 1.9.7 2.9l-.8 1.3c-.9 1.5-2.7 2.2-4.4 1.7C9.6 19 5 14.4 3.6 8.5c-.4-1.7.3-3.5 1.7-4.4z",
  person: "M12 3.2a4.3 4.3 0 1 1 0 8.6 4.3 4.3 0 0 1 0-8.6zM3.8 20.2c.5-4 3.9-6.4 8.2-6.4s7.7 2.4 8.2 6.4c.1.6-.4 1-1 1H4.8c-.6 0-1.1-.4-1-1z",
  gear: "M10.3 2.5h3.4l.5 2.4c.6.2 1.2.5 1.7.9l2.3-.8 1.7 2.9-1.8 1.6c.1.6.1 1.2 0 1.9l1.8 1.6-1.7 2.9-2.3-.8c-.5.4-1.1.7-1.7.9l-.5 2.4h-3.4l-.5-2.4c-.6-.2-1.2-.5-1.7-.9l-2.3.8-1.7-2.9 1.8-1.6c-.1-.6-.1-1.3 0-1.9L4.1 8.3l1.7-2.9 2.3.8c.5-.4 1.1-.7 1.7-.9zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  bubble: "M4 4.5h16c1.1 0 2 .9 2 2v9c0 1.1-.9 2-2 2h-8l-5 4v-4H4c-1.1 0-2-.9-2-2v-9c0-1.1.9-2 2-2z",
  moon: "M14.5 3.2A8.8 8.8 0 1 0 20.8 15 7.2 7.2 0 0 1 14.5 3.2z",
  bell: "M12 3a1.6 1.6 0 0 1 1.6 1.6v.4A6 6 0 0 1 18 10.8v3.6l1.8 2.4c.4.5 0 1.2-.6 1.2H4.8c-.6 0-1-.7-.6-1.2L6 14.4v-3.6A6 6 0 0 1 10.4 5v-.4A1.6 1.6 0 0 1 12 3z",
};

const D = (fill, edge, d, extra = "") => `<path d="${d}" fill="${fill}" stroke="${edge}" stroke-width="1" stroke-linejoin="round"${extra}/>`;

export const ICONS = {
  phone: D("#2fbf71", "#137a45", P.handset),
  video: `<rect x="2" y="6.5" width="13" height="11" rx="2.6" fill="#3d8bff" stroke="#1d55c4"/><path d="M15 11l6-3.6v9.2L15 13z" fill="#7fb3ff" stroke="#1d55c4" stroke-linejoin="round"/><circle cx="6" cy="10" r="1.4" fill="#d6e7ff"/>`,
  videoOff: `<rect x="2" y="6.5" width="13" height="11" rx="2.6" fill="#9aa3b5" stroke="#5c6478"/><path d="M15 11l6-3.6v9.2L15 13z" fill="#c1c7d4" stroke="#5c6478" stroke-linejoin="round"/><path d="M3.5 3.5l17 17" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round"/>`,
  mic: `<rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="#9b6bff" stroke="#5b2fc4"/><path d="M5.5 11.2a6.5 6.5 0 0 0 13 0M12 17.7v3.3M8.5 21h7" fill="none" stroke="#5b2fc4" stroke-width="1.8" stroke-linecap="round"/>`,
  micOff: `<rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="#b3b9c6" stroke="#5c6478"/><path d="M5.5 11.2a6.5 6.5 0 0 0 13 0M12 17.7v3.3M8.5 21h7" fill="none" stroke="#5c6478" stroke-width="1.8" stroke-linecap="round"/><path d="M3.5 3.5l17 17" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round"/>`,
  // Hang up: a telephone receiver laid down (grip on top, both cups pointing down), white with a dark red
  // edge, centred in the box.
  hangup: `<g transform="translate(0 -1.1)"><path d="M5 12.4Q12 8.4 19 12.4" fill="none" stroke-linecap="round" stroke="#b81e24" stroke-width="5.2"/><rect x="0.8" y="11.6" width="7.6" height="5.6" rx="2" fill="#fff" stroke="#b81e24" stroke-width=".9" transform="rotate(-8 4.6 14.4)"/><rect x="15.6" y="11.6" width="7.6" height="5.6" rx="2" fill="#fff" stroke="#b81e24" stroke-width=".9" transform="rotate(8 19.4 14.4)"/><path d="M5 12.4Q12 8.4 19 12.4" fill="none" stroke-linecap="round" stroke="#fff" stroke-width="3.6"/></g>`,
  accept: D("#2fbf71", "#137a45", P.handset),
  screen: `<rect x="2.5" y="4" width="19" height="13" rx="2" fill="#26b5c9" stroke="#137a8a"/><rect x="4.5" y="6" width="15" height="9" rx="1" fill="#c6f1f7"/><path d="M12 13.5V8m-2.4 2.3L12 8l2.4 2.3" fill="none" stroke="#137a8a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 20.5h8" stroke="#137a8a" stroke-width="2" stroke-linecap="round"/>`,
  chat: D("#ffb020", "#c77a00", P.bubble) + `<circle cx="8" cy="11" r="1.3" fill="#fff"/><circle cx="12" cy="11" r="1.3" fill="#fff"/><circle cx="16" cy="11" r="1.3" fill="#fff"/>`,
  // On a blue (primary) button: a white plane with a dark edge, so it stands out.
  sendOn: `<path d="M3 11.2L20.6 3.6c.6-.3 1.2.3 1 .9L14 21c-.3.6-1.2.6-1.4-.1l-1.8-6.2-6.4-2.2c-.7-.2-.7-1.1-.1-1.3z" fill="#fff" stroke="#123a80" stroke-width="1.3" stroke-linejoin="round"/><path d="M10.8 14.7l5-5" stroke="#1d55c4" stroke-width="1.8" stroke-linecap="round"/>`,
  // Recording: a red dot in a ring (start); while recording, a red square in the ring (stop).
  recordStop: `<circle cx="12" cy="12" r="9.5" fill="#fff" stroke="#b81e24" stroke-width="1.6"/><rect x="7.6" y="7.6" width="8.8" height="8.8" rx="1.6" fill="#e5484d"/>`,
  record: `<circle cx="12" cy="12" r="9.5" fill="#fff" stroke="#b81e24" stroke-width="1.6"/><circle cx="12" cy="12" r="5.2" fill="#e5484d"/>`,
  play: `<circle cx="12" cy="12" r="9.5" fill="#2f7de1" stroke="#1d55c4"/><path d="M10 8.2v7.6l6-3.8z" fill="#fff" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`,
  send: `<path d="M3 11.2L20.6 3.6c.6-.3 1.2.3 1 .9L14 21c-.3.6-1.2.6-1.4-.1l-1.8-6.2-6.4-2.2c-.7-.2-.7-1.1-.1-1.3z" fill="#3d8bff" stroke="#1d55c4" stroke-linejoin="round"/><path d="M10.8 14.7l5-5" stroke="#d6e7ff" stroke-width="1.6" stroke-linecap="round"/>`,
  addContact: D("#9b6bff", "#5b2fc4", P.person) + `<circle cx="18.5" cy="6.5" r="4.5" fill="#2fbf71" stroke="#137a45"/><path d="M18.5 4.3v4.4M16.3 6.5h4.4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>`,
  contact: D("#9b6bff", "#5b2fc4", P.person),
  contacts: `<path d="M16.5 5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM12.6 19.4c.4-3 2.6-4.7 5.4-4.7 2.6 0 4.4 1.6 4.8 4 .1.5-.3.8-.7.8h-8.8c-.4 0-.8-.1-.7-.1z" fill="#ffb020" stroke="#c77a00"/>` + D("#9b6bff", "#5b2fc4", "M9 3.6a3.9 3.9 0 1 1 0 7.8 3.9 3.9 0 0 1 0-7.8zM1.8 19.4c.5-3.6 3.4-5.7 7.2-5.7s6.7 2.1 7.2 5.7c.1.5-.3.9-.8.9H2.6c-.5 0-.9-.4-.8-.9z"),
  profile: `<rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="#e8f0ff" stroke="#3d6fd6"/><circle cx="8.5" cy="10.2" r="2.6" fill="#9b6bff" stroke="#5b2fc4"/><path d="M4.6 17c.4-2.4 2-3.6 3.9-3.6s3.5 1.2 3.9 3.6z" fill="#9b6bff" stroke="#5b2fc4" stroke-linejoin="round"/><path d="M14 9h5M14 12.5h5M14 16h3" stroke="#3d6fd6" stroke-width="1.6" stroke-linecap="round"/>`,
  settings: D("#7c95bd", "#3f5f8f", P.gear, ' fill-rule="evenodd"'),
  // Settings › General: three slide bars with coloured knobs.
  sliders: `<g stroke="#5c6478" stroke-width="2" stroke-linecap="round"><path d="M3.5 6h17M3.5 12h17M3.5 18h17"/></g><rect x="6" y="3.5" width="4.4" height="5" rx="1.4" fill="#ff8a3d" stroke="#c25200"/><rect x="13.6" y="9.5" width="4.4" height="5" rx="1.4" fill="#2fbf71" stroke="#137a45"/><rect x="8.4" y="15.5" width="4.4" height="5" rx="1.4" fill="#3d8bff" stroke="#1d55c4"/>`,
  // Settings › Devices: a camera with a microphone in front.
  devices: `<rect x="1.8" y="4" width="12.5" height="9.5" rx="2.2" fill="#3d8bff" stroke="#1d55c4"/><path d="M14.3 7.6l4.6-2.6v7.5l-4.6-2.6z" fill="#7fb3ff" stroke="#1d55c4" stroke-linejoin="round"/><circle cx="5.4" cy="7.4" r="1.2" fill="#d6e7ff"/><rect x="14.6" y="11" width="5" height="7.6" rx="2.5" fill="#9b6bff" stroke="#5b2fc4"/><path d="M12.6 16.4a4.5 4.5 0 0 0 9 0M17.1 20.9v1.4" fill="none" stroke="#5b2fc4" stroke-width="1.5" stroke-linecap="round"/>`,
  undo: `<path d="M9 5L3.5 10 9 15" fill="none" stroke="#1d9bd1" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 10h9.5a6 6 0 0 1 0 12H10" fill="none" stroke="#1d9bd1" stroke-width="2.4" stroke-linecap="round"/>`,
  redo: `<path d="M15 5l5.5 5-5.5 5" fill="none" stroke="#e0820b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 10h-9.5a6 6 0 0 0 0 12H14" fill="none" stroke="#e0820b" stroke-width="2.4" stroke-linecap="round"/>`,
  search: `<circle cx="10.5" cy="10.5" r="6.5" fill="#d6ecff" stroke="#2f7de1" stroke-width="2"/><path d="M15.5 15.5l5 5" stroke="#e0820b" stroke-width="3" stroke-linecap="round"/>`,
  close: `<path d="M6 6l12 12M18 6L6 18" stroke="#e5484d" stroke-width="2.4" stroke-linecap="round"/>`,
  minimize: `<path d="M5 17h14" stroke="#2f7de1" stroke-width="2.4" stroke-linecap="round"/>`,
  maximize: `<rect x="5" y="5" width="14" height="14" rx="1.5" fill="none" stroke="#2f7de1" stroke-width="1.8"/>`,
  restore: `<path d="M8.5 7.5V5.5C8.5 4.7 9.2 4 10 4h8.5c.8 0 1.5.7 1.5 1.5V14c0 .8-.7 1.5-1.5 1.5h-2" fill="none" stroke="#2f7de1" stroke-width="1.8"/><rect x="4" y="8" width="12" height="12" rx="1.5" fill="none" stroke="#2f7de1" stroke-width="1.8"/>`,
  sun: `<circle cx="12" cy="12" r="4.6" fill="#ffc531" stroke="#d98a00"/><g stroke="#f29b00" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></g>`,
  moon: D("#7b6cff", "#4b3cc9", P.moon) + `<circle cx="18.5" cy="5" r="1.2" fill="#ffc531"/><circle cx="20.5" cy="9" r=".8" fill="#ffc531"/>`,
  monitor: `<rect x="2.5" y="4" width="19" height="12.5" rx="2" fill="#5aa1ff" stroke="#1d55c4"/><path d="M4.5 6h15v8.5h-15z" fill="#bfe0ff"/><path d="M9 20.5h6M12 16.5v4" stroke="#5c6478" stroke-width="2" stroke-linecap="round"/>`,
  flagKo: `<rect x="1" y="4.5" width="22" height="15" rx="1.8" fill="#fff" stroke="#b9bfca" stroke-width=".8"/><g transform="rotate(34.3 12 12)"><path d="M8.3 12a3.7 3.7 0 0 1 7.4 0z" fill="#cd2e3a"/><path d="M8.3 12a3.7 3.7 0 0 0 7.4 0z" fill="#0047a0"/><circle cx="10.15" cy="12" r="1.85" fill="#cd2e3a"/><circle cx="13.85" cy="12" r="1.85" fill="#0047a0"/></g><g stroke="#111" stroke-width=".6"><path transform="translate(6.1 8.1) rotate(-55.7)" d="M-1.4-1h2.8M-1.4 0h2.8M-1.4 1h2.8"/><path transform="translate(17.9 15.9) rotate(-55.7)" d="M-1.4-1h1.1m.6 0h1.1M-1.4 0h1.1m.6 0h1.1M-1.4 1h1.1m.6 0h1.1"/><path transform="translate(17.9 8.1) rotate(55.7)" d="M-1.4-1h1.1m.6 0h1.1M-1.4 0h2.8M-1.4 1h1.1m.6 0h1.1"/><path transform="translate(6.1 15.9) rotate(55.7)" d="M-1.4-1h2.8M-1.4 0h1.1m.6 0h1.1M-1.4 1h2.8"/></g>`,
  flagEn: `<clipPath id="us-clip"><rect x="1" y="4.5" width="22" height="15" rx="1.8"/></clipPath><g clip-path="url(#us-clip)"><rect x="1" y="4.5" width="22" height="15" fill="#fff"/><path d="M1 5.65h22M1 7.95h22M1 10.25h22M1 12.55h22M1 14.85h22M1 17.15h22M1 19.45h22" stroke="#b22234" stroke-width="1.15"/><rect x="1" y="4.5" width="10" height="8" fill="#3c3b6e"/><g fill="#fff"><circle cx="3" cy="6.3" r=".5"/><circle cx="5.3" cy="6.3" r=".5"/><circle cx="7.6" cy="6.3" r=".5"/><circle cx="9.7" cy="6.3" r=".5"/><circle cx="4.1" cy="8.5" r=".5"/><circle cx="6.4" cy="8.5" r=".5"/><circle cx="8.7" cy="8.5" r=".5"/><circle cx="3" cy="10.7" r=".5"/><circle cx="5.3" cy="10.7" r=".5"/><circle cx="7.6" cy="10.7" r=".5"/><circle cx="9.7" cy="10.7" r=".5"/></g></g><rect x="1" y="4.5" width="22" height="15" rx="1.8" fill="none" stroke="#b9bfca" stroke-width=".8"/>`,
  flagJa: `<rect x="1" y="4.5" width="22" height="15" rx="1.8" fill="#fff" stroke="#b9bfca" stroke-width=".8"/><circle cx="12" cy="12" r="4.4" fill="#bc002d"/>`,
  language: `<circle cx="12" cy="12" r="9.5" fill="#3fc7b4" stroke="#14806f"/><path d="M2.5 12h19M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19" fill="none" stroke="#e9fffb" stroke-width="1.4"/>`,
  trash: `<path d="M5 7h14l-1.2 12.6c-.1 1-1 1.9-2 1.9H8.2c-1 0-1.9-.8-2-1.9z" fill="#ff7b7f" stroke="#b81e24" stroke-linejoin="round"/><path d="M3.5 7h17M9.5 7V4.5h5V7" fill="none" stroke="#b81e24" stroke-width="1.8" stroke-linecap="round"/><path d="M10 11v6M14 11v6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  edit: `<path d="M4 16.5L15.5 5l3.5 3.5L7.5 20H4z" fill="#ffc531" stroke="#c77a00" stroke-linejoin="round"/><path d="M15.5 5l1.6-1.6c.5-.5 1.3-.5 1.8 0l1.7 1.7c.5.5.5 1.3 0 1.8L19 8.5z" fill="#ff7b7f" stroke="#b81e24" stroke-linejoin="round"/><path d="M4 16.5L7.5 20H4z" fill="#5c6478"/>`,
  star: `<path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" fill="#ffc531" stroke="#d98a00" stroke-linejoin="round"/>`,
  starOff: `<path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" fill="#e6e9ef" stroke="#8a93a6" stroke-linejoin="round"/>`,
  info: `<circle cx="12" cy="12" r="9.5" fill="#3d8bff" stroke="#1d55c4"/><circle cx="12" cy="7.6" r="1.5" fill="#fff"/><rect x="10.7" y="10.2" width="2.6" height="7.4" rx="1.2" fill="#fff"/>`,
  history: `<circle cx="12" cy="12" r="9.5" fill="#e9f7ff" stroke="#1d9bd1" stroke-width="1.6"/><path d="M12 6.5V12l3.8 2.4" fill="none" stroke="#e0820b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  callIn: D("#2fbf71", "#137a45", P.handset) + `<path d="M20.5 3.5l-5 5m0-3.6v3.6h3.6" fill="none" stroke="#1d55c4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  callOut: D("#2fbf71", "#137a45", P.handset) + `<path d="M15.5 8.5l5-5m0 3.6V3.5h-3.6" fill="none" stroke="#1d55c4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  callMissed: D("#ff7b7f", "#b81e24", P.handset) + `<path d="M15 3.5l2.8 2.8L21 3.5" fill="none" stroke="#b81e24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  callFailed: D("#ff7b7f", "#b81e24", P.handset) + `<path d="M3.8 3.8l16.4 16.4" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/><path d="M3.8 3.8l16.4 16.4" stroke="#e5484d" stroke-width="2.4" stroke-linecap="round"/>`,
  copy: `<rect x="8" y="8" width="12.5" height="12.5" rx="2" fill="#d6ecff" stroke="#2f7de1" stroke-width="1.6"/><path d="M15.5 8V5.5c0-1.1-.9-2-2-2h-8c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2H8" fill="#eef6ff" stroke="#7c95bd" stroke-width="1.6"/>`,
  plus: `<circle cx="12" cy="12" r="9.5" fill="#2fbf71" stroke="#137a45"/><path d="M12 7.5v9M7.5 12h9" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  minus: `<circle cx="12" cy="12" r="9.5" fill="#ff8a3d" stroke="#c25200"/><path d="M7.5 12h9" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  check: `<circle cx="12" cy="12" r="9.5" fill="#2fbf71" stroke="#137a45"/><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  network: `<rect x="9" y="2.5" width="6" height="5" rx="1" fill="#3fc7b4" stroke="#14806f"/><rect x="2.5" y="16.5" width="6" height="5" rx="1" fill="#3d8bff" stroke="#1d55c4"/><rect x="15.5" y="16.5" width="6" height="5" rx="1" fill="#9b6bff" stroke="#5b2fc4"/><path d="M12 7.5v4.5M5.5 16.5V12h13v4.5" fill="none" stroke="#5c6478" stroke-width="1.6"/>`,
  speaker: `<path d="M3.5 9h4L13 4.5v15L7.5 15h-4z" fill="#26b5c9" stroke="#137a8a" stroke-linejoin="round"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="#ff8a3d" stroke-width="1.8" stroke-linecap="round"/>`,
  camera: `<path d="M3 8.5c0-1.1.9-2 2-2h2.5L9 4.5h6l1.5 2H19c1.1 0 2 .9 2 2V18c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2z" fill="#5c6f8f" stroke="#2f3d57"/><circle cx="12" cy="13" r="4" fill="#7fb3ff" stroke="#e8f0ff" stroke-width="1.6"/><circle cx="17.8" cy="9" r=".9" fill="#ffc531"/>`,
  bell: D("#ffc531", "#c77a00", P.bell) + `<circle cx="12" cy="20" r="2" fill="#ff8a3d" stroke="#c25200"/>`,
  bellOff: D("#ffd66b", "#c77a00", P.bell) + `<circle cx="12" cy="20" r="2" fill="#ff8a3d" stroke="#c25200"/><path d="M3.8 3.8l16.4 16.4" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/><path d="M3.8 3.8l16.4 16.4" stroke="#e5484d" stroke-width="2.4" stroke-linecap="round"/>`,
  dnd: D("#7b6cff", "#4b3cc9", P.moon) + `<circle cx="17.5" cy="17.5" r="4.5" fill="#e5484d" stroke="#fff"/><path d="M15.3 17.5h4.4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  refresh: `<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" fill="none" stroke="#2fbf71" stroke-width="2.4" stroke-linecap="round"/><path d="M18 3v4.5h-4.5" fill="none" stroke="#2f7de1" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  download: `<path d="M12 3v11m-4.5-4.5L12 14l4.5-4.5" fill="none" stroke="#2f7de1" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15v3.5c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V15" fill="none" stroke="#2fbf71" stroke-width="2.4" stroke-linecap="round"/>`,
  message: D("#3d8bff", "#1d55c4", P.bubble) + `<path d="M7 9.5h10M7 13h6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`,
  clear: `<path d="M14.5 3.5l3 3-6 6-3-3z" fill="#c9a46a" stroke="#8a6a35" stroke-linejoin="round"/><path d="M8.5 9.5l6 6-2 5.5c-3.7-.4-7.3-2.7-9-6z" fill="#ffc531" stroke="#c77a00" stroke-linejoin="round"/><path d="M6.5 15.5l2.5 2.5M9.5 14l2.5 2.5" stroke="#c77a00" stroke-width="1.2"/>`,
  dial: `<g fill="#3d8bff" stroke="#1d55c4" stroke-width=".8"><circle cx="6" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="6" cy="11" r="2"/><circle cx="12" cy="11" r="2"/><circle cx="18" cy="11" r="2"/><circle cx="6" cy="17" r="2"/><circle cx="18" cy="17" r="2"/></g><circle cx="12" cy="17" r="2" fill="#2fbf71" stroke="#137a45" stroke-width=".8"/><circle cx="12" cy="22" r="1.6" fill="#3d8bff"/>`,
  lock: `<rect x="4.5" y="10" width="15" height="11" rx="2.2" fill="#ffc531" stroke="#c77a00"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10" fill="none" stroke="#5c6478" stroke-width="2"/><circle cx="12" cy="15.3" r="1.7" fill="#8a5a00"/>`,
  power: `<path d="M7.2 6.6a7.5 7.5 0 1 0 9.6 0" fill="none" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round"/><path d="M12 3v8" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round"/>`,
  chevron: `<path d="M6.5 9.5l5.5 5.5 5.5-5.5" fill="none" stroke="#5c6478" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  photo: `<rect x="2.5" y="4.5" width="19" height="15" rx="2.5" fill="#c6f1f7" stroke="#137a8a"/><circle cx="8" cy="9.5" r="2" fill="#ffc531"/><path d="M3.5 18l5.5-5.5 3.5 3.5 3-3 5 5" fill="#2fbf71" stroke="#137a45" stroke-linejoin="round"/>`,
  card: `<rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="#fff4dc" stroke="#c77a00"/><circle cx="8" cy="11" r="2.4" fill="#9b6bff"/><path d="M4.8 16.5c.4-1.9 1.6-2.9 3.2-2.9s2.8 1 3.2 2.9z" fill="#9b6bff"/><path d="M13.5 9.5h5M13.5 13h5M13.5 16h3" stroke="#c77a00" stroke-width="1.5" stroke-linecap="round"/>`,
  more: `<circle cx="5.5" cy="12" r="2.1" fill="#2f7de1"/><circle cx="12" cy="12" r="2.1" fill="#2fbf71"/><circle cx="18.5" cy="12" r="2.1" fill="#ff8a3d"/>`,
  window: `<rect x="2.5" y="4" width="19" height="16" rx="2.5" fill="#fff" stroke="#2f7de1"/><path d="M2.5 6.5c0-1.4 1.1-2.5 2.5-2.5h14c1.4 0 2.5 1.1 2.5 2.5V9h-19z" fill="#5aa1ff" stroke="#2f7de1"/>`,
  volume: `<path d="M3.5 9h4L13 4.5v15L7.5 15h-4z" fill="#26b5c9" stroke="#137a8a" stroke-linejoin="round"/><path d="M16 8.5a5 5 0 0 1 0 7" fill="none" stroke="#ff8a3d" stroke-width="1.8" stroke-linecap="round"/>`,
  ring: D("#ff8a3d", "#c25200", P.handset) + `<path d="M15 4.5a5 5 0 0 1 4.5 4.5M15 1.5a8 8 0 0 1 7.5 7.5" fill="none" stroke="#ff8a3d" stroke-width="1.6" stroke-linecap="round"/>`,
  user: D("#8a93a6", "#5c6478", P.person),
};

/** An inline SVG icon element as HTML text. */
export function icon(name, size = 18, cls = "") {
  const body = ICONS[name] ?? ICONS.info;
  return `<svg class="icon ${cls}" data-icon="${name}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}
