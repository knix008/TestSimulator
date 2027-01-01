// Words in two languages, written where they are used: L('한국어', 'English').
let language = 'ko';
export const setLanguage = (v) => { language = v === 'en' ? 'en' : 'ko'; document.documentElement.lang = language; };
export const lang = () => language;
export const L = (ko, en) => (language === 'en' ? en : ko);
/** The name of something that has `ko` and `en`. */
export const nameOf = (o) => (o ? L(o.ko, o.en) : '');

/** Numbers as people of the language write them. */
export const num = (v, digits = 0) => Number(v).toLocaleString(language === 'en' ? 'en-GB' : 'ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** Lengths, areas and volumes in a fitting unit; `units` is 'm' or 'ft'. */
let units = 'm';
export const setUnits = (u) => { units = u === 'ft' ? 'ft' : 'm'; };
export const unitNow = () => units;
export function length(m, digits) {
  if (units === 'ft') { const f = m / 0.3048; return Math.abs(f) < 5280 ? `${num(f, digits ?? 0)} ft` : `${num(f / 5280, digits ?? 2)} mi`; }
  return Math.abs(m) < 1000 ? `${num(m, digits ?? (Math.abs(m) < 10 ? 1 : 0))} m` : `${num(m / 1000, digits ?? 2)} km`;
}
export const height = (m) => (units === 'ft' ? `${num(m / 0.3048)} ft` : `${num(m)} m`);
export function area(a) {
  if (units === 'ft') { const f = a / 0.09290304; return f < 1e6 ? `${num(f)} ft²` : `${num(a / 2589988.11, 3)} mi²`; }
  return a < 1e6 ? `${num(a)} m²` : `${num(a / 1e6, 3)} km²`;
}
export const volume = (v) => (units === 'ft' ? (v / 0.028316847 < 1e6 ? `${num(v / 0.028316847)} ft³` : `${num(v / 764554.858, 2)} M yd³`) : v < 1e6 ? `${num(v)} m³` : `${num(v / 1e6, 2)} × 10⁶ m³`);
/** 37.56650° N, 126.97800° E */
export const spot = (lon, lat, d = 5) => `${Math.abs(lat).toFixed(d)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(d)}° ${lon < 0 ? 'W' : 'E'}`;
const WINDS = [['북', 'N'], ['북동', 'NE'], ['동', 'E'], ['남동', 'SE'], ['남', 'S'], ['남서', 'SW'], ['서', 'W'], ['북서', 'NW']];
export const wind = (deg) => L(...WINDS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]);

const ERRORS = {
  'the height tile cannot be read': ['고도 타일을 읽을 수 없습니다.', 'The height tile cannot be read.'], 'the area needs too many tiles': ['영역이 너무 넓습니다. 줄이거나 정밀도를 낮추세요.', 'The area is too large. Make it smaller or less detailed.'],
  'the address starts with http': ['주소는 http:// 또는 https:// 로 시작해야 합니다.', 'The address starts with http:// or https://.'], 'the address needs {z}': ['주소에 {z}, {x}, {y} 가 있어야 합니다.', 'The address needs {z}, {x} and {y}.'],
  'there is no land yet': ['먼저 3D 지형을 만드세요.', 'Make the 3D land first.'], 'more points are needed': ['점이 더 필요합니다.', 'More points are needed.'],
  'this map projection is not known': ['모르는 좌표계입니다. WGS 84, 웹 지도, UTM, 한국 TM 좌표계를 읽습니다.', 'This projection is not known. WGS 84, web map, UTM and Korean TM are read.'],
  'the picture does not say where it lies': ['파일에 위치 정보가 없습니다. GeoTIFF 로 저장된 파일이 필요합니다.', 'The file does not say where it lies. It has to be a GeoTIFF.'], 'this GeoTIFF is a picture': ['고도가 아니라 사진이 든 GeoTIFF 입니다.', 'This GeoTIFF is a picture, not heights.'], 'the GeoTIFF file cannot be read': ['GeoTIFF 파일을 읽을 수 없습니다.', 'The GeoTIFF file cannot be read.'],
  'the height file is broken': ['고도 파일이 손상되었습니다.', 'The height file is broken.'], 'the name of an HGT file': ['HGT 파일 이름에 위치가 있어야 합니다. 예: N37E127.hgt', 'The name of an HGT file says its place, such as N37E127.hgt.'], 'the ASCII grid has to be in degrees': ['ASCII 격자는 경위도 좌표여야 합니다.', 'The ASCII grid has to be in degrees.'],
  'this kind of': ['이 형식의 파일은 읽지 못합니다.', 'This kind of file is not read.'], 'the file cannot be read': ['파일을 읽을 수 없습니다.', 'The file cannot be read.'], 'there is nothing to show': ['파일에 표시할 내용이 없습니다.', 'There is nothing to show in the file.'], 'there are no heights': ['파일에 고도가 없습니다.', 'There are no heights in the file.'],
  'this file was not chosen': ['이 파일은 열기 창에서 다시 골라 주세요.', 'Choose this file again with Open.'], 'cannot be reached': ['서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.', 'The service cannot be reached. Check the connection.'], 'Failed to fetch': ['서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.', 'The service cannot be reached. Check the connection.'],
  'HTTP 401': ['서비스가 키를 받아들이지 않습니다.', 'The service does not accept the key.'], 'HTTP 403': ['서비스가 요청을 거절했습니다. 키를 확인하세요.', 'The service refused. Check the key.'], 'HTTP 429': ['요청이 너무 많습니다. 잠시 뒤 다시 해 보세요.', 'Too many requests. Try again in a while.'],
  'the answer has no plan': ['AI의 답에 계획이 없습니다. 다시 하거나 다른 모델을 골라 보세요.', 'The answer of the AI holds no plan. Try again or choose another model.'], 'the answer is not a plan': ['AI의 답을 읽을 수 없습니다. 다시 하거나 다른 모델을 골라 보세요.', 'The answer of the AI cannot be read. Try again or choose another model.'], 'the wish names no place': ['어느 곳인지 알 수 없습니다. 장소 이름을 넣어 보세요.', 'It is not clear which place is meant. Name one.'],
  'not a map file': ['MyGeography 지도 파일이 아닙니다.', 'This is not a MyGeography map.'], 'made by a newer version': ['더 새로운 버전에서 만든 파일입니다.', 'This file was made by a newer version.'], 'no heights came': ['고도 자료를 하나도 받지 못했습니다. 인터넷 연결이나 고도 자료의 종류를 확인하세요.', 'No heights arrived. Check the connection or choose another source.'],
  'The printer is not available': ['프린터를 사용할 수 없습니다. 전원과 연결을 확인하세요.', 'The printer is not available. Check that it is on and connected.'], 'Printing failed': ['인쇄하지 못했습니다.', 'Printing failed.'], 'The printer did not answer': ['프린터가 응답하지 않습니다.', 'The printer did not answer.'], 'PDF failed': ['PDF를 만들지 못했습니다. 그 파일이 열려 있는지 확인하세요.', 'The PDF could not be written. Check that it is not open.'],
};
/** An error of the engine or of a service in the language of the page. */
export const problem = (e) => {
  const m = String(e?.message ?? e);
  const k = Object.keys(ERRORS).filter((x) => m.startsWith(x)).sort((a, b) => b.length - a.length)[0];
  return k ? L(...ERRORS[k]) : m;
};
