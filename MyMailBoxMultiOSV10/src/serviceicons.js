// A picture for each mail service, so that accounts and services are told apart at a glance. Simple
// drawings of our own in the colours people know them by; any other server gets a server's picture.
const tile = (fill, body, edge = '') => `<rect x="${edge ? 0.5 : 0}" y="${edge ? 0.5 : 0}" width="${edge ? 31 : 32}" height="${edge ? 31 : 32}" rx="8" fill="${fill}"${edge ? ` stroke="${edge}"` : ''}/>${body}`;
const line = (d, width = 3, colour = '#fff') => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const shape = (d, colour = '#fff') => `<path d="${d}" fill="${colour}"/>`;
const envelope = (x, y, w, h, paper, fold) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${paper}"/>${line(`M${x + 1.5} ${y + 2}L${x + w / 2} ${y + h * 0.6}L${x + w - 1.5} ${y + 2}`, 1.8, fold)}`;

const PICTURES = {
  gmail: tile('#fff', shape('M6 11.500V22.500A1.500 1.500 0 0 0 7.500 24H10.500V13.500z', '#4285f4') + shape('M26 11.500V22.500A1.500 1.500 0 0 1 24.500 24H21.500V13.500z', '#34a853') + shape('M21.500 9.700V15.600L26 12.200V10.500C26 8.300 23.600 7.900 22.300 8.900z', '#fbbc04') + shape('M10.500 9.700V15.600L6 12.200V10.500C6 8.300 8.400 7.900 9.700 8.900z', '#c5221f') + shape('M10.500 9.500L16 13.700L21.500 9.500V15.600L16 19.800L10.500 15.600z', '#ea4335'), '#d5d8dd'),
  microsoft: tile('#0f6cbd', envelope(11, 9, 16, 14, '#cfe7fb', '#2f8ede') + '<rect x="4.500" y="10.500" width="12" height="12" rx="2.500" fill="#0a4a86"/><ellipse cx="10.500" cy="16.500" rx="2.800" ry="3.200" fill="none" stroke="#fff" stroke-width="2"/>'),
  naver: tile('#03c75a', shape('M9 8.500H13.600L18.400 15.500V8.500H23V23.500H18.400L13.600 16.500V23.500H9z')),
  daum: tile('#fff', line('M15 7.500V22.500', 4, '#4b89f7') + '<path d="M15 13.500A5 5 0 1 0 15 20.500" fill="none" stroke="#2bb673" stroke-width="4"/>' + '<circle cx="21.500" cy="21.500" r="2.600" fill="#ffc21c"/><circle cx="21.500" cy="13" r="2.600" fill="#f4504d"/>', '#d5d8dd'),
  nate: tile('#e6002d', line('M10.500 23V11M10.500 15.500C11.500 12.500 14 11 16.500 11C20 11 21.500 13.300 21.500 16.500V23', 4)),
  icloud: tile('#3b9cf5', shape('M10.500 22.500A4.700 4.700 0 0 1 9.600 13.200A6.300 6.300 0 0 1 21.500 11.600A5.500 5.500 0 0 1 21.700 22.500z')),
  yahoo: tile('#5f01d1', line('M7.500 10L13 17.500M18.500 10L11.500 24.500', 3.6) + line('M23.800 8.500L22.300 17', 3.6) + '<circle cx="21.400" cy="22.200" r="2.200" fill="#fff"/>'),
  fastmail: tile('#0067b9', envelope(11, 10, 16, 12.5, '#fff', '#0067b9') + line('M4.500 12.500H8.500M6 16.300H8.500M4.500 20H8.500', 1.8, '#9fd0f5')),
  zoho: tile('#fff', '<rect x="5.500" y="11.500" width="7.500" height="9" rx="1.500" fill="none" stroke="#e42527" stroke-width="2.200" transform="rotate(-8 9 16)"/><rect x="12" y="10.500" width="7.500" height="9" rx="1.500" fill="none" stroke="#089949" stroke-width="2.200" transform="rotate(10 16 15)"/><rect x="19" y="11.500" width="7.500" height="9" rx="1.500" fill="none" stroke="#226db4" stroke-width="2.200" transform="rotate(-6 23 16)"/>', '#d5d8dd'),
  yandex: tile('#fc3f1d', line('M18.800 24.500V7.800H16.300C13.300 7.800 11.700 9.500 11.700 12C11.700 14.300 12.900 15.500 15 17L11 24.500', 3)),
  gmx: tile('#1c449b', envelope(7, 9.5, 18, 13.500, '#fff', '#1c449b') + '<circle cx="24" cy="22" r="4.500" fill="#7ab51d" stroke="#1c449b" stroke-width="1.500"/>'),
  qq: tile('#12b7f5', '<ellipse cx="16" cy="17" rx="7" ry="8.500" fill="#1b2430"/><ellipse cx="16" cy="19.500" rx="4.800" ry="5" fill="#fff"/><circle cx="13.700" cy="12.500" r="1.700" fill="#fff"/><circle cx="18.300" cy="12.500" r="1.700" fill="#fff"/><ellipse cx="16" cy="15.600" rx="2.600" ry="1.200" fill="#ffb400"/><path d="M10 18.500Q16 21.500 22 18.500" fill="none" stroke="#eb1c26" stroke-width="2.200"/>'),
  netease: tile('#d8232a', envelope(6.5, 9, 19, 14, '#fff', '#d8232a') + '<circle cx="16" cy="19.500" r="2" fill="#d8232a"/>'),
};
/** Any other server, in the account's own colour. */
const other = (colour) => tile(colour, '<rect x="7" y="8" width="18" height="6.500" rx="2" fill="none" stroke="#fff" stroke-width="2"/><rect x="7" y="17.500" width="18" height="6.500" rx="2" fill="none" stroke="#fff" stroke-width="2"/><circle cx="11" cy="11.250" r="1.200" fill="#fff"/><circle cx="11" cy="20.750" r="1.200" fill="#fff"/><path d="M15 11.250H21M15 20.750H21" stroke="#fff" stroke-width="1.600" stroke-linecap="round"/>');

const HOSTS = [['gmail', /gmail|google/], ['naver', /naver/], ['daum', /daum|kakao|hanmail/], ['nate', /nate\.com/], ['icloud', /icloud|\bme\.com|\bmac\.com/], ['microsoft', /outlook|office365|hotmail|live\.com/], ['yahoo', /yahoo|aol\.com/], ['fastmail', /fastmail/], ['zoho', /zoho/], ['yandex', /yandex/], ['gmx', /gmx\./], ['qq', /\bqq\.com/], ['netease', /\b(163|126)\.com|yeah\.net/]];
/** The service an account belongs to, by its servers: "gmail", "naver" … or "". */
export const serviceOf = (a) => HOSTS.find(([, test]) => test.test(`${a?.incoming?.host ?? ''} ${a?.outgoing?.host ?? ''}`.toLowerCase()))?.[0] ?? '';

/** The picture of a service by its id; unknown ones as a server in `colour`. */
export const servicePicture = (id, colour = '#64748b') => `<svg class="service-icon" data-service="${PICTURES[id] ? id : 'other'}" viewBox="0 0 32 32" aria-hidden="true">${PICTURES[id] ?? other(colour)}</svg>`;
