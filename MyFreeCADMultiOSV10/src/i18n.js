// Words in two languages, written where they are used: L('한국어', 'English').
let language = 'ko';
export const setLanguage = (v) => { language = v === 'en' ? 'en' : 'ko'; if (globalThis.document) document.documentElement.lang = language; };
export const lang = () => language;
export const L = (ko, en) => (language === 'en' ? en : ko);
/** The name of something that has `ko` and `en`. */
export const nameOf = (o) => (o ? L(o.ko, o.en) : '');
/** An error in words. */
export const problem = (e) => String(e?.message ?? e);

export const KINDS = {
  point: ['점', 'Point'], line: ['선', 'Line'], circle: ['원', 'Circle'], arc: ['호', 'Arc'], ellipse: ['타원', 'Ellipse'], poly: ['폴리라인', 'Polyline'], spline: ['스플라인', 'Spline'], fit: ['점 스플라인', 'Spline through points'],
  text: ['글', 'Text'], dim: ['치수', 'Dimension'], leader: ['지시선', 'Leader'], hatch: ['해치', 'Hatch'], solid: ['채운 다각형', 'Filled polygon'], insert: ['블록 삽입', 'Block insert'], image: ['그림', 'Picture'],
};
export const kindName = (k) => (KINDS[k] ? L(...KINDS[k]) : k);
export const LINE_WORDS = { continuous: ['실선', 'Continuous'], dot: ['점선', 'Dots'], dash: ['파선', 'Dashes'], dashdot: ['1점 쇄선', 'Dash dot'], divide: ['2점 쇄선', 'Dash dot dot'], center: ['중심선', 'Centre'], border: ['테두리선', 'Border'] };
const SIZES = { tiny: ['아주 작게', 'tiny'], small: ['작게', 'small'], large: ['크게', 'large'] };
export const lineName = (id) => { const [k, s] = id.split('-'); return `${L(...(LINE_WORDS[k] ?? [k, k]))}${s ? ` (${L(...SIZES[s])})` : ''}`; };
export const SNAPS = { end: ['끝점', 'End point'], middle: ['중간점', 'Middle'], center: ['중심', 'Centre'], quadrant: ['사분점', 'Quadrant'], cross: ['교점', 'Crossing'], entity: ['객체 위', 'On entity'], distance: ['끝에서 거리', 'Distance'], perpendicular: ['수직', 'Perpendicular'], tangent: ['접점', 'Tangent'], grid: ['격자', 'Grid'], hold: ['방향 고정', 'Held'] };
