// The names of the choices the window's operators offer, where the program's general names say something else.
import { getOp } from '../core/ops.js';

const AXIS = { NEGATIVE_X: ['-X', '-X'], NEGATIVE_Y: ['-Y', '-Y'], NEGATIVE_Z: ['-Z', '-Z'] };
const COLORS = { SRGB: ['sRGB', 'sRGB'], LINEAR: ['Linear', '선형'] };
const TURN = { PREV: ['Previous', '이전'], NEXT: ['Next', '다음'] };
const GO = { FILE_TOP: ['Start of Text', '글 처음'], FILE_BOTTOM: ['End of Text', '글 끝'] };
const NAMES = {
  'screen.area_split': { direction: { HORIZONTAL: ['One above the Other', '위아래로'], VERTICAL: ['Side by Side', '좌우로'] } },
  'screen.region_toggle': { region_type: { WINDOW: ['Editor', '에디터'], HEADER: ['Header', '머리글'], UI: ['Side Panel', '옆 패널'], TOOLS: ['Toolbar', '도구 모음'] } },
  'screen.space_context_cycle': { direction: TURN },
  'screen.workspace_cycle': { direction: TURN },
  'screen.space_type_set_or_cycle': { space_type: {
    VIEW_3D: ['3D Viewport', '3D 뷰포트'], IMAGE_EDITOR: ['Image and UV Editor', '이미지·UV 에디터'], NODE_EDITOR: ['Node Editor', '노드 에디터'], SEQUENCE_EDITOR: ['Video Sequencer', '비디오 시퀀서'], CLIP_EDITOR: ['Movie Clip Editor', '무비 클립 에디터'], DOPESHEET_EDITOR: ['Dope Sheet', '도프 시트'],
    GRAPH_EDITOR: ['Graph Editor', '그래프 에디터'], NLA_EDITOR: ['Nonlinear Animation', '비선형 애니메이션'], TEXT_EDITOR: ['Text Editor', '텍스트 에디터'], CONSOLE: ['Console', '콘솔'], INFO: ['Info', '정보'], OUTLINER: ['Outliner', '아웃라이너'], PROPERTIES: ['Properties', '속성'], FILE_BROWSER: ['Asset Browser', '애셋 브라우저'], SPREADSHEET: ['Spreadsheet', '스프레드시트'],
  } },
  'screen.userpref_show': { section: { INTERFACE: ['Interface', '인터페이스'], VIEWPORT: ['3D View', '3D 뷰'], ADDONS: ['Add-ons', '애드온'], THEMES: ['Themes', '테마'], INPUT: ['Mouse and Selection', '마우스와 선택'], NAVIGATION: ['Navigation', '내비게이션'], KEYMAP: ['Keymap', '단축키'], SYSTEM: ['System', '시스템'], SAVE_LOAD: ['Save and Load', '저장과 열기'], FILE_PATHS: ['Files', '파일'] } },
  'text.comment_toggle': { type: { COMMENT: ['Comment', '주석으로'], UNCOMMENT: ['Uncomment', '주석 풀기'] } },
  'text.convert_whitespace': { type: { SPACES: ['To Spaces', '공백으로'], TABS: ['To Tabs', '탭으로'] } },
  'text.move': { type: GO },
  'text.move_select': { type: GO },
  'text.resolve_conflict': { resolution: { RELOAD: ['Reload', '다시 읽기'], SAVE: ['Save', '저장'], MAKE_INTERNAL: ['Keep in This File', '이 파일 안에 두기'] } },
  'console.scrollback_append': { type: { OUTPUT: ['Output', '출력'], INPUT: ['Input', '입력'], INFO: ['Info', '정보'], ERROR: ['Error', '오류'] } },
  'info.select_box': { mode: { SET: ['Set', '새로 선택'], ADD: ['Extend', '더하기'], SUB: ['Subtract', '빼기'] } },
  'ui.eyedropper_driver': { mapping_type: { SINGLE_MANY: ['All from One Target', '모두 대상 하나에서'], DIRECT: ['Single from Target', '하나씩 대상에서'], MATCH: ['Match Indices', '차례대로 짝짓기'], NONE_ALL: ['Manually for All', '모두 나중에 정하기'], NONE_SINGLE: ['Manually for One', '하나만 나중에 정하기'] } },
  'wm.clear_recent_files': { remove: { ALL: ['All Items', '모두'], MISSING: ['Items Not Found', '없는 파일만'] } },
  'wm.obj_export': { export_eval_mode: { DAG_EVAL_RENDER: ['Render', '렌더'], DAG_EVAL_VIEWPORT: ['Viewport', '뷰포트'] } },
  'wm.fbx_import': { import_colors: COLORS },
  'wm.ply_import': { import_colors: COLORS },
  'wm.ply_export': { export_colors: COLORS },
  'wm.previews_clear': { id_type: { SHADING: ['All Shading Types', '셰이딩 종류 모두'], GEOMETRY: ['All Geometry Types', '지오메트리 종류 모두'], SCENE: ['Scenes', '장면'] } },
  'wm.properties_edit': {
    property_type: { FLOAT_ARRAY: ['Float Array', '실수 배열'], INT: ['Integer', '정수'], INT_ARRAY: ['Integer Array', '정수 배열'], BOOL: ['Boolean', '켜고 끄기'], BOOL_ARRAY: ['Boolean Array', '켜고 끄기 배열'], DATA_BLOCK: ['Data-Block', '데이터 블록'], PYTHON: ['Python', '파이썬'] },
    subtype: { PIXEL: ['Pixel', '픽셀'], PERCENTAGE: ['Percentage', '퍼센트'], FACTOR: ['Factor', '비율'], POWER: ['Power', '전력'], TEMPERATURE: ['Temperature', '온도'], COLOR: ['Linear Color', '선형 색'], COLOR_GAMMA: ['Gamma-Corrected Color', '감마 보정 색'], TRANSLATION: ['Translation', '이동'], VELOCITY: ['Velocity', '속도'], ACCELERATION: ['Acceleration', '가속도'], EULER: ['Euler Angles', '오일러 각'], AXISANGLE: ['Axis-Angle', '축과 각'] },
  },
  'wm.redraw_timer': { type: { DRAW: ['Draw Editor', '에디터 그리기'], DRAW_SWAP: ['Draw Editor and Show', '에디터 그리고 보이기'], DRAW_WIN: ['Draw Window', '창 그리기'], DRAW_WIN_SWAP: ['Draw Window and Show', '창 그리고 보이기'], ANIM_STEP: ['Animation Step', '프레임 넘기기'], ANIM_PLAY: ['Play Animation', '애니메이션 재생'], UNDO: ['Undo and Redo', '실행 취소와 다시 실행'] } },
};
for (const kind of ['obj', 'stl', 'ply']) for (const way of ['import', 'export']) { const to = (NAMES[`wm.${kind}_${way}`] ??= {}); to.forward_axis = AXIS; to.up_axis = AXIS; }

/** Gives the operators these names; after all of them are registered. */
export function nameChoices() {
  for (const [id, props] of Object.entries(NAMES)) for (const [name, names] of Object.entries(props)) { const p = getOp(id)?.props.find((x) => x.name === name); if (p) p.names = { ...names, ...p.names }; }
}
