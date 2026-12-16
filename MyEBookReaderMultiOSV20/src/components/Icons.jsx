import React from 'react';

// One shared stroke-based icon set. Every icon is a 24×24 line drawing in
// colour: `hue` names its colour family (data-hue), and App.css gives each
// family a shade that suits dark and light themes. Where an icon sits on an
// accent-coloured background (an active toggle, the primary button) it takes
// the text colour again. Icons without a hue inherit the text colour.
export const ICON_HUES = ['red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink', 'slate'];
const S = ({ size = 18, children, fill = 'none', hue, ...rest }) => (
  <svg
    data-hue={hue}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={fill}
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    {children}
  </svg>
);

export const IconOpen = (p) => (
  <S hue="amber" {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></S>
);
export const IconUrl = (p) => (
  <S hue="blue" {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></S>
);
export const IconRecent = (p) => (
  <S hue="teal" {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></S>
);
export const IconSave = (p) => (
  <S hue="blue" {...p}><path d="M5 3h11l3 3v15H5z" /><path d="M8 3v6h8V3M8 21v-7h8v7" /></S>
);
export const IconSaveAs = (p) => (
  <S hue="indigo" {...p}><path d="M5 3h9l3 3v6" /><path d="M5 3v18h6" /><path d="M8 3v5h6" /><path d="m20 14-6 6v3h3l6-6z" transform="translate(-2 -1) scale(0.9)" /></S>
);
// Padlock: a file's password (protect / unprotect on save).
export const IconLock = (p) => (
  <S hue="amber" {...p}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /><path d="M12 15v2" /></S>
);
export const IconCopy = (p) => (
  <S hue="teal" {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></S>
);
// I-beam over a line of text: the "select text" tool.
export const IconSelectText = (p) => (
  <S hue="blue" {...p}><path d="M9 5h6M9 19h6M12 5v14" /><path d="M4 9V7h3M20 9V7h-3M4 15v2h3M20 15v2h-3" /></S>
);
export const IconSelectAll = (p) => (
  <S hue="indigo" {...p}><rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 3" /><path d="M7 9h10M7 13h10M7 17h6" /></S>
);
export const IconMarquee = (p) => (
  <S hue="violet" {...p}><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" /><rect x="8" y="8" width="8" height="8" rx="1" strokeDasharray="2 2" /></S>
);
export const IconHand = (p) => (
  <S hue="orange" {...p}><path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11M11 10.5V5a1.5 1.5 0 0 1 3 0v5.5M14 10.5V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.6a5 5 0 0 1-4.1-2.2L4 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14.3V12" /></S>
);
export const IconImage = (p) => (
  <S hue="green" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.8" /><path d="m4 18 5-5 3.5 3.5L16 13l4 4" /></S>
);
export const IconText = (p) => (
  <S hue="slate" {...p}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></S>
);
export const IconUndo = (p) => (
  <S hue="orange" {...p}><path d="M4 9h11a5 5 0 0 1 0 10h-6" /><path d="m8 5-4 4 4 4" /></S>
);
export const IconHistory = (p) => (
  <S hue="teal" {...p}><circle cx="12" cy="13" r="7" /><path d="M12 10v3.5L14.5 15M9 5h6M12 5V3" /></S>
);
export const IconRedo = (p) => (
  <S hue="orange" {...p}><path d="M20 9H9a5 5 0 0 0 0 10h6" /><path d="m16 5 4 4-4 4" /></S>
);
export const IconZoomIn = (p) => (
  <S hue="green" {...p}><circle cx="11" cy="11" r="7" /><path d="M11 8v6M8 11h6M20 20l-3.6-3.6" /></S>
);
export const IconZoomOut = (p) => (
  <S hue="orange" {...p}><circle cx="11" cy="11" r="7" /><path d="M8 11h6M20 20l-3.6-3.6" /></S>
);
export const IconCut = (p) => (
  <S hue="red" {...p}><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><path d="M8.2 15 18 4M15.8 15 6 4" /></S>
);
export const IconPaste = (p) => (
  <S hue="teal" {...p}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 9h6M9 13h6M9 17h4" /></S>
);
export const IconMove = (p) => (
  <S hue="slate" {...p}><path d="M4 7h16M4 12h16M4 17h16" /></S>
);
export const IconMinus = (p) => (
  <S hue="red" {...p}><path d="M5 12h14" /></S>
);
export const IconFitWidth = (p) => (
  <S hue="teal" {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m7 12 2.5-2.5M7 12l2.5 2.5M17 12l-2.5-2.5M17 12l-2.5 2.5M7 12h10" /></S>
);
export const IconFitPage = (p) => (
  <S hue="teal" {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 10V7h3M17 10V7h-3M7 14v3h3M17 14v3h-3" /></S>
);
export const IconFitHeight = (p) => (
  <S hue="teal" {...p}><rect x="5" y="3" width="14" height="18" rx="2" /><path d="m12 7 -2.5 2.5M12 7l2.5 2.5M12 17l-2.5-2.5M12 17l2.5-2.5M12 7v10" /></S>
);
export const IconActual = (p) => (
  <S hue="indigo" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M8 15V9l-2 1.5M13 9h3v3h-3v3h3" /></S>
);
export const IconRotateLeft = (p) => (
  <S hue="violet" {...p}><path d="M4 9a8 8 0 1 1 1.5 7" /><path d="M4 4v5h5" /></S>
);
export const IconRotateRight = (p) => (
  <S hue="violet" {...p}><path d="M20 9A8 8 0 1 0 18.5 16" /><path d="M20 4v5h-5" /></S>
);
export const IconSearch = (p) => (
  <S hue="blue" {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></S>
);
export const IconSidebar = (p) => (
  <S hue="slate" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></S>
);
export const IconRightPanel = (p) => (
  <S hue="slate" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></S>
);
// Panel collapse / expand: the panel outline with an arrow pointing the way
// the panel moves.
export const IconPanelLeftClose = (p) => (
  <S hue="blue" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M16 9l-3 3 3 3" /></S>
);
export const IconPanelLeftOpen = (p) => (
  <S hue="blue" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M13 9l3 3-3 3" /></S>
);
export const IconPanelRightClose = (p) => (
  <S hue="blue" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16M8 9l3 3-3 3" /></S>
);
export const IconPanelRightOpen = (p) => (
  <S hue="blue" {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16M11 9l-3 3 3 3" /></S>
);
export const IconHighlight = (p) => (
  <S hue="amber" {...p}><path d="m14 4 6 6-7.5 7.5H7l-1.5-3z" /><path d="M4 21h16" /></S>
);
export const IconSettings = (p) => (
  <S hue="slate" {...p}><circle cx="12" cy="12" r="3.2" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.1a1.7 1.7 0 0 0 1.56 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></S>
);
export const IconInfo = (p) => (
  <S hue="blue" {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.6v.6" /></S>
);
export const IconLang = (p) => (
  <S hue="blue" {...p}><path d="M3 6h11M8.5 4v2c0 4-2 7-5.5 9M6 12c1.6 3 4 4.8 7 5.6" /><path d="m13 21 4.2-10 4.2 10M14.6 17.5h5.2" /></S>
);

// Language flags. Drawn as filled 3:2 rectangles so they stay readable at
// toolbar size; they do not use the stroke icon wrapper.
function FlagSvg({ size = 18, children, ...rest }) {
  const w = Number(size) || 18;
  const h = Math.max(8, Math.round(w * 2 / 3));
  return (
    <svg
      width={w}
      height={h}
      viewBox="0 0 36 24"
      className="lang-flag"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const FlagKo = (p) => (
  <FlagSvg {...p}>
    <rect width="36" height="24" rx="2.2" fill="#fff" />
    <g transform="translate(18 12)">
      <circle r="6.4" fill="#CD2E3A" />
      <path d="M0-6.4A6.4 6.4 0 0 1 0 6.4A3.2 3.2 0 0 1 0 0A3.2 3.2 0 0 0 0-6.4Z" fill="#0047A0" />
      <circle cy="-3.2" r="3.2" fill="#CD2E3A" />
      <circle cy="3.2" r="3.2" fill="#0047A0" />
    </g>
    <rect width="36" height="24" rx="2.2" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth="1" />
  </FlagSvg>
);

export const FlagEn = (p) => (
  <FlagSvg {...p}>
    <rect width="36" height="24" rx="2.2" fill="#012169" />
    <path d="M0 0L36 24M36 0L0 24" stroke="#fff" strokeWidth="5.2" />
    <path d="M0 0L36 24M36 0L0 24" stroke="#C8102E" strokeWidth="2.2" />
    <rect x="14.4" width="7.2" height="24" fill="#fff" />
    <rect y="8.4" width="36" height="7.2" fill="#fff" />
    <rect x="15.6" width="4.8" height="24" fill="#C8102E" />
    <rect y="9.6" width="36" height="4.8" fill="#C8102E" />
    <rect width="36" height="24" rx="2.2" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth="1" />
  </FlagSvg>
);

export function IconFlag({ lang = 'ko', ...p }) {
  return lang === 'en' ? <FlagEn {...p} /> : <FlagKo {...p} />;
}
export const IconTheme = (p) => (
  <S hue="pink" {...p}>
    <path d="M12 3.6c-4.6 0-8.4 3.5-8.4 7.9 0 3.2 2.1 5.8 5.1 5.8h1.3c.8 0 1.3.7 1 1.5-.3.8.3 1.6 1.1 1.6 4.1 0 7.7-3.9 7.7-9 0-4.1-3.4-7.8-7.8-7.8z" />
    <circle cx="8.2" cy="10.2" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="11.4" cy="7.8" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="15.2" cy="8.6" r="1.05" fill="currentColor" stroke="none" />
    <circle cx="16.2" cy="12.2" r="1.05" fill="currentColor" stroke="none" />
  </S>
);
export const IconFirst = (p) => (<S hue="blue" {...p}><path d="M18 5v14M15 12l-8 6V6z" /></S>);
export const IconLast = (p) => (<S hue="blue" {...p}><path d="M6 5v14M9 12l8 6V6z" /></S>);
export const IconPrev = (p) => (<S hue="blue" {...p}><path d="m15 5-7 7 7 7" /></S>);
export const IconNext = (p) => (<S hue="blue" {...p}><path d="m9 5 7 7-7 7" /></S>);
export const IconUp = (p) => (<S hue="blue" {...p}><path d="m5 15 7-7 7 7" /></S>);
export const IconDown = (p) => (<S hue="blue" {...p}><path d="m5 9 7 7 7-7" /></S>);
export const IconClose = (p) => (<S hue="red" {...p}><path d="M6 6l12 12M18 6 6 18" /></S>);
export const IconTrash = (p) => (
  <S hue="red" {...p}><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" /></S>
);
export const IconBookmark = (p) => (
  <S hue="pink" {...p}><path d="M6 4h12v17l-6-4-6 4z" /></S>
);
export const IconComment = (p) => (
  <S hue="amber" {...p}><path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5l-4 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" /></S>
);
export const IconAlert = (p) => (
  <S hue="orange" {...p}><path d="M12 3.5 22 20H2z" /><path d="M12 10v4M12 17v.6" /></S>
);
export const IconDownload = (p) => (
  <S hue="green" {...p}><path d="M12 3v12M8 11l4 4 4-4M4 20h16" /></S>
);
export const IconFolder = (p) => (
  <S hue="amber" {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></S>
);
export const IconFolderOpen = (p) => (
  <S hue="amber" {...p}>
    <path d="M3 10h18l-2.2 9.2A1.5 1.5 0 0 1 17.35 20.5H6.65a1.5 1.5 0 0 1-1.45-1.3L3 10z" />
    <path d="M4 7.5h5l2 2" />
  </S>
);
export const IconPdf = (p) => (
  <S hue="red" {...p}><path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v5h5" /><path d="M8.5 15.5h3.2a1.6 1.6 0 0 0 0-3.2H8.5V18" /></S>
);
export const IconClip = (p) => (
  <S hue="slate" {...p}><path d="M15 7 8.5 13.5a2.5 2.5 0 0 0 3.5 3.5L19 10a4.5 4.5 0 0 0-6.4-6.4L5.5 10.7a6.5 6.5 0 0 0 9.2 9.2L20 14.6" /></S>
);
export const IconOutline = (p) => (
  <S hue="indigo" {...p}><path d="M4 6h3M4 12h3M4 18h3M10 6h10M10 12h10M10 18h10" /></S>
);
// Outline star; pass filled to fill it (a favorite).
export const IconStar = ({ filled, ...p }) => (
  <S hue="amber" {...p} fill={filled ? 'currentColor' : 'none'}><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" /></S>
);
// A stack of pictures: the gallery of documents.
export const IconGallery = (p) => (
  <S hue="violet" {...p}><rect x="3" y="6" width="14" height="14" rx="2" /><path d="M7 3h11a3 3 0 0 1 3 3v11" /><path d="m3 16 4-4 4 4 2-2 4 4" /><circle cx="12.5" cy="10" r="1.2" /></S>
);
export const IconHome = (p) => (
  <S hue="orange" {...p}><path d="M3 11 12 4l9 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5.5h4V20" /></S>
);
export const IconHelp = (p) => (
  <S hue="green" {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.5v.6" /><path d="M12 16.8v.2" /></S>
);
// An open book: the program guide.
export const IconGuide = (p) => (
  <S hue="indigo" {...p}><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5z" /><path d="M12 6.5v13" /></S>
);
export const IconSparkles = (p) => (
  <S hue="pink" {...p}><path d="m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></S>
);
export const IconDice = (p) => (
  <S hue="violet" {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="3.5" /><circle cx="8.5" cy="8.5" r="1" fill="currentColor" /><circle cx="15.5" cy="15.5" r="1" fill="currentColor" /><circle cx="15.5" cy="8.5" r="1" fill="currentColor" /><circle cx="8.5" cy="15.5" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /></S>
);
export const IconSpeed = (p) => (
  <S hue="orange" {...p}><path d="M4 17a8 8 0 1 1 16 0" /><path d="m12 17 4-5" /><circle cx="12" cy="17" r="1" /></S>
);
export const IconOpacity = (p) => (
  <S hue="teal" {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17" /><path d="M12 6h4M12 9.5h6.5M12 13h7M12 16.5h5.5" /></S>
);
export const IconClock = (p) => (
  <S hue="blue" {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></S>
);

// One small picture per start-screen background (src/lib/startbg.js).
export const BG_ICONS = {
  books: (p) => (<S hue="orange" {...p}><rect x="4" y="5" width="6" height="13" rx="1" transform="rotate(-12 7 11.5)" /><rect x="12" y="4" width="7" height="14" rx="1" transform="rotate(9 15.5 11)" /></S>),
  pages: (p) => (<S hue="slate" {...p}><path d="M6 4h8l4 4v12H6z" transform="rotate(-10 12 12)" /><path d="M8 11h7M8 14h5" transform="rotate(-10 12 12)" /></S>),
  stars: (p) => (<S hue="amber" {...p}><path d="M12 12 4 6M12 12l8-5M12 12l-7 7M12 12l8 6M12 12v-9" /><circle cx="12" cy="12" r="1.2" /></S>),
  letters: (p) => (<S hue="indigo" {...p}><path d="M4 18 8 6l4 12M5.5 14h5" /><path d="M15 9h5M17.5 9v9" /></S>),
  planes: (p) => (<S hue="blue" {...p}><path d="m3 11 18-7-6 16-3-7z" /><path d="m12 13 9-9" /></S>),
  tunnel: (p) => (<S hue="violet" {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.5" /><circle cx="12" cy="12" r="2.2" /></S>),
  waves: (p) => (<S hue="teal" {...p}><path d="M2 9c2.5-3 5-3 7.5 0s5 3 7.5 0 3.5-2 5-1" /><path d="M2 15c2.5-3 5-3 7.5 0s5 3 7.5 0 3.5-2 5-1" /></S>),
  galaxy: (p) => (<S hue="violet" {...p}><path d="M12 12c3-3 7-1 7 2s-4 6-8 5-7-6-4-10 9-4 11 0" /><circle cx="12" cy="12" r="1" fill="currentColor" /></S>),
  cubes: (p) => (<S hue="blue" {...p}><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></S>),
  helix: (p) => (<S hue="green" {...p}><path d="M8 3c0 4 8 5 8 9s-8 5-8 9" /><path d="M16 3c0 4-8 5-8 9s8 5 8 9" /><path d="M9 6.5h6M9 17.5h6" /></S>),
  knot: (p) => (<S hue="pink" {...p}><path d="M12 4c4 0 6 3 4 6s-8 2-8 6 6 5 8 2-2-6-4-8-6-6 0-6z" /></S>),
  sphere: (p) => (<S hue="teal" {...p}><circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="3.5" ry="8.5" /><path d="M3.5 12h17" /></S>),
  bubbles: (p) => (<S hue="blue" {...p}><circle cx="8" cy="15" r="4" /><circle cx="16" cy="8" r="3" /><circle cx="17" cy="16.5" r="1.6" /></S>),
  snow: (p) => (<S hue="teal" {...p}><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="m9.5 4.5 2.5 2 2.5-2M9.5 19.5l2.5-2 2.5 2" /></S>),
  fireflies: (p) => (<S hue="amber" {...p}><circle cx="7" cy="8" r="1.6" fill="currentColor" /><circle cx="16" cy="6" r="1.1" fill="currentColor" /><circle cx="14" cy="15" r="2" fill="currentColor" /><circle cx="6" cy="17" r="1" fill="currentColor" /><circle cx="14" cy="15" r="4.5" /></S>),
  constellation: (p) => (<S hue="indigo" {...p}><path d="m4 17 5-6 4 3 4-8 3 4" /><circle cx="4" cy="17" r="1.3" /><circle cx="9" cy="11" r="1.3" /><circle cx="13" cy="14" r="1.3" /><circle cx="17" cy="6" r="1.3" /><circle cx="20" cy="10" r="1.3" /></S>),
  aurora: (p) => (<S hue="green" {...p}><path d="M3 15c3-6 6-6 9-2s6 3 9-4" /><path d="M5 19v-4M9 19v-6M13 19v-4M17 19v-7M21 19V9" /></S>),
  hexgrid: (p) => (<S hue="orange" {...p}><path d="m7 4 4 2.3v4.6L7 13.2 3 10.9V6.3zM17 4l4 2.3v4.6l-4 2.3-4-2.3V6.3zM12 12.8l4 2.3v4.6L12 22l-4-2.3v-4.6z" /></S>),
  orbits: (p) => (<S hue="red" {...p}><ellipse cx="12" cy="12" rx="9.5" ry="3.8" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(60 12 12)" /><ellipse cx="12" cy="12" rx="9.5" ry="3.8" transform="rotate(-60 12 12)" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /></S>),
  terrain: (p) => (<S hue="green" {...p}><path d="m2 18 5-7 4 4 3-5 8 8z" /><path d="m14 10 2-3 2 3" /></S>),
  ink: (p) => (<S hue="indigo" {...p}><path d="M12 3c2.5 3.2 4 5.3 4 7.2A4 4 0 0 1 8 10.2C8 8.3 9.5 6.2 12 3z" /><ellipse cx="12" cy="18.5" rx="8.5" ry="2.5" /><ellipse cx="12" cy="18.5" rx="4" ry="1.1" /></S>),
};

// Books standing on a shelf: the library of favorites.
export const IconLibrary = (p) => (
  <S hue="orange" {...p}><path d="M3 21h18" /><rect x="4" y="5" width="4" height="16" rx="0.8" /><rect x="9" y="3" width="4" height="18" rx="0.8" /><path d="m14.5 6.2 3.7-1 3.6 14.8-3.7 1z" /><path d="M4 9h4M9 7h4" /></S>
);
export const IconTiles = (p) => (
  <S hue="teal" {...p}><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="8" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /><rect x="13" y="13" width="8" height="8" rx="1.5" /></S>
);
export const IconDetails = (p) => (
  <S hue="slate" {...p}><path d="M3 5h18M3 10h18M3 15h18M3 20h18M9 5v15" /></S>
);
export const IconPlus = (p) => (<S hue="green" {...p}><path d="M12 5v14M5 12h14" /></S>);
export const IconGrid = (p) => (
  <S hue="teal" {...p}><rect x="3" y="3" width="7" height="8" rx="1" /><rect x="14" y="3" width="7" height="8" rx="1" /><rect x="3" y="13" width="7" height="8" rx="1" /><rect x="14" y="13" width="7" height="8" rx="1" /></S>
);
// One sheet with lines: a single page, not a blank frame.
export const IconPageSingle = (p) => (
  <S hue="blue" {...p}><rect x="6.5" y="3.5" width="11" height="17" rx="1.5" /><path d="M9.5 8.5h5M9.5 12h5M9.5 15.5h3.5" /></S>
);
// A sheet you scroll through: lines plus a scrollbar, not the reading-menu bars.
export const IconPageContinuous = (p) => (
  <S hue="blue" {...p}><rect x="5" y="3" width="12" height="18" rx="1.5" /><path d="M8 7.5h6M8 11h6M8 14.5h4" /><path d="M19 5v14M19 5l-1.2 1.6M19 5l1.2 1.6M19 19l-1.2-1.6M19 19l1.2-1.6" /></S>
);
export const IconPageSpread = (p) => (
  <S hue="blue" {...p}>
    <rect x="2.5" y="4.5" width="8.5" height="15" rx="1.5" />
    <rect x="13" y="4.5" width="8.5" height="15" rx="1.5" />
    <path d="M12 3.5v17" />
  </S>
);
export const IconEffectNone = (p) => (
  <S hue="slate" {...p}><rect x="6" y="3" width="12" height="18" rx="1.5" /><path d="M4 6l16 12" /></S>
);
export const IconEffectFade = (p) => (
  <S hue="violet" {...p}><rect x="4" y="5" width="10" height="14" rx="1.2" /><rect x="10" y="5" width="10" height="14" rx="1.2" /></S>
);
export const IconEffectSlide = (p) => (
  <S hue="teal" {...p}><rect x="3" y="5" width="10" height="14" rx="1.2" /><path d="M15 12h6M18 9l3 3-3 3" /></S>
);
export const IconEffectFlip = (p) => (
  <S hue="pink" {...p}><path d="M6 4h8v16H6z" /><path d="M14 4c4 2.2 5.6 5.2 5.6 8s-1.6 5.8-5.6 8" /></S>
);
// Tree disclosure arrow: points right when closed, down when open (rotated by
// the `open` class so the change animates).
export const IconChevron = ({ className = '', ...p }) => (
  <S {...p} className={`chev ${className}`}><path d="m9 5 7 7-7 7" /></S>
);
export const IconExpandAll = (p) => (
  <S hue="indigo" {...p}><path d="m7 9 5 5 5-5" /><path d="m7 4 5 5 5-5" /></S>
);
export const IconCollapseAll = (p) => (
  <S hue="indigo" {...p}><path d="m7 15 5-5 5 5" /><path d="m7 20 5-5 5 5" /></S>
);
export const IconExtract = (p) => (
  <S hue="green" {...p}><rect x="4" y="3" width="16" height="11" rx="1.5" /><path d="M12 10v11M9 18l3 3 3-3" /></S>
);
// Export: a book page with an arrow leaving it, to another format.
export const IconExport = (p) => (
  <S hue="teal" {...p}><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-2" /><path d="M13 3v5h4" /><path d="M10 13h11M18 10l3 3-3 3" /></S>
);
// Printer: paper feeding out of the top of the machine.
export const IconPrint = (p) => (
  <S hue="indigo" {...p}><path d="M7 9V4h10v5" /><path d="M7 18H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" /><rect x="7" y="14" width="10" height="7" rx="1" /></S>
);
// Overflow menu: the rest of the toolbar, behind one button.
export const IconMore = (p) => (
  <S {...p}><circle cx="5" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="19" cy="12" r="1.4" fill="currentColor" /></S>
);
export const IconCheck = (p) => (<S hue="green" {...p}><path d="m5 12.5 4.5 4.5L19 7" /></S>);
export const IconMinimize = (p) => (<S {...p} size={p.size || 14}><path d="M5 12h14" /></S>);
export const IconMaximize = (p) => (<S {...p} size={p.size || 14}><rect x="5" y="5" width="14" height="14" rx="1.5" /></S>);
export const IconRestore = (p) => (
  <S {...p} size={p.size || 14}><rect x="4" y="8" width="12" height="12" rx="1.5" /><path d="M8 8V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3" /></S>
);

// Menu bar titles.
export const IconEdit = (p) => (
  <S hue="orange" {...p}><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></S>
);
export const IconEye = (p) => (
  <S hue="blue" {...p}><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></S>
);
export const IconGoTo = (p) => (
  <S hue="teal" {...p}><path d="M4 12h12M12 7l5 5-5 5" /><path d="M20 5v14" /></S>
);
export const IconTools = (p) => (
  <S hue="violet" {...p}><path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5a4 4 0 0 0-2-2z" /><path d="M14.5 6.5 17 4l3 3-2.5 2.5" /></S>
);

// Popup-window buttons.
export const IconCancel = (p) => (
  <S hue="slate" {...p}><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></S>
);
export const IconMail = (p) => (
  <S hue="blue" {...p}><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></S>
);
export const IconBold = (p) => (
  <S hue="slate" {...p}><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z" strokeWidth="2.4" /><path d="M7 12h7a3.5 3.5 0 0 1 0 7H7z" strokeWidth="2.4" /></S>
);
export const IconItalic = (p) => (<S hue="slate" {...p}><path d="M10 5h8M6 19h8M15 5l-6 14" /></S>);
export const IconUnderline = (p) => (<S hue="slate" {...p}><path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14" /></S>);
export const IconReset = (p) => (
  <S hue="red" {...p}><path d="M4 4v6h6" /><path d="M5.5 15a7.5 7.5 0 1 0 1.8-7.8L4 10" /></S>
);
export const IconMoon = (p) => (<S hue="indigo" {...p}><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></S>);
export const IconSun = (p) => (
  <S hue="amber" {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></S>
);
