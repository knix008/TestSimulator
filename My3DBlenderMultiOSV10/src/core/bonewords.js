// What the choices of the bone tools are called: [English, Korean].
export const BONE_WORDS = {
  NEGATIVE_X: ['-X to +X', '-X → +X'], POSITIVE_X: ['+X to -X', '+X → -X'],
  POS_X: ['Local +X Tangent', '로컬 +X 접선'], POS_Z: ['Local +Z Tangent', '로컬 +Z 접선'], GLOBAL_POS_X: ['Global +X Axis', '글로벌 +X축'], GLOBAL_POS_Y: ['Global +Y Axis', '글로벌 +Y축'], GLOBAL_POS_Z: ['Global +Z Axis', '글로벌 +Z축'],
  NEG_X: ['Local -X Tangent', '로컬 -X 접선'], NEG_Z: ['Local -Z Tangent', '로컬 -Z 접선'], GLOBAL_NEG_X: ['Global -X Axis', '글로벌 -X축'], GLOBAL_NEG_Y: ['Global -Y Axis', '글로벌 -Y축'], GLOBAL_NEG_Z: ['Global -Z Axis', '글로벌 -Z축'],
  ACTIVE: ['Active Bone', '활성 본'], VIEW: ['View Axis', '뷰 축'], CURSOR: ['Cursor', '3D 커서'], CONNECTED: ['Connected', '이어서'], OFFSET: ['Keep Offset', '떨어진 채로'], CLEAR: ['Clear Parent', '부모 지우기'], DISCONNECT: ['Disconnect Bone', '이음만 끊기'],
  XAXIS: ['X-Axis', 'X축 (왼쪽/오른쪽)'], YAXIS: ['Y-Axis', 'Y축 (앞/뒤)'], ZAXIS: ['Z-Axis', 'Z축 (위/아래)'],
  CHILDREN: ['Children', '자식 모두'], CHILDREN_IMMEDIATE: ['Immediate Children', '바로 아래 자식'], SIBLINGS: ['Siblings', '형제'], SIBILINGS: ['Siblings', '형제'], PARENT: ['Parents', '부모'], CHILD: ['Children', '자식'], LENGTH: ['Length', '길이'], DIRECTION: ['Direction (Y Axis)', '방향 (Y축)'],
  PREFIX: ['Prefix', '이름 앞부분'], SUFFIX: ['Suffix', '이름 뒷부분'], BONE_COLLECTION: ['Bone Collection', '본 컬렉션'], COLLECTION: ['Collection', '컬렉션'], COLOR: ['Color', '색'], SHAPE: ['Shape', '지정 모양'], KEYINGSET: ['Keying Set', '키잉 세트'],
  QUATERNION: ['Quaternion (WXYZ)', '쿼터니언 (WXYZ)'], XYZ: ['XYZ Euler', 'XYZ 오일러'], XZY: ['XZY Euler', 'XZY 오일러'], YXZ: ['YXZ Euler', 'YXZ 오일러'], YZX: ['YZX Euler', 'YZX 오일러'], ZXY: ['ZXY Euler', 'ZXY 오일러'], ZYX: ['ZYX Euler', 'ZYX 오일러'], AXIS_ANGLE: ['Axis Angle', '축과 각도'],
  ALL: ['All Properties', '모두'], LOC: ['Location', '위치'], ROT: ['Rotation', '회전'], SIZE: ['Scale', '크기'], BBONE: ['Bendy Bone', '휘는 본'], CUSTOM: ['Custom Properties', '사용자 속성'], FREE: ['Free', '없음'],
  NEXT_KEY: ['To Next Keyframe', '다음 키프레임까지'], LAST_KEY: ['To Last Keyframe', '마지막 키프레임에'], BEFORE_FRAME: ['Before Frame', '끝 프레임 앞까지'], BEFORE_END: ['Before Last Keyframe', '마지막 키프레임 앞까지'], SELECTED_KEYS: ['On Selected Keyframes', '선택한 키프레임에'], SELECTED_MARKERS: ['On Selected Markers', '선택한 마커에'],
  LOCAL: ['Current File', '현재 파일'], USER: ['My Library', '내 라이브러리'], ADJUST: ['Adjust', '있는 채널만 맞추기'], REPLACE: ['Replace with Selection', '선택으로 바꾸기'], ADD: ['Add Selected Bones', '선택한 본 더하기'], REMOVE: ['Remove Selected Bones', '선택한 본 빼기'],
  FULL: ['Full', '그대로'], FIX_SHEAR: ['Fix Shear', '기울어짐 바로잡기'], ALIGNED: ['Aligned', '축 맞춰'], AVERAGE: ['Average', '평균'], NONE: ['None', '없음'], NONE_LEGACY: ['None (Legacy)', '없음 (옛 방식)'],
  AUTO: ['Automatic', '자동'], ABSOLUTE: ['Absolute', '그 본의 자리로'], RELATIVE: ['Relative', '움직인 만큼'], TANGENT: ['Tangent', '그 본의 방향으로'],
  ARMATURE_DEFINED: ['Armature Defined', '아마추어 설정대로'], OCTAHEDRAL: ['Octahedral', '팔면체'], STICK: ['Stick', '막대'], ENVELOPE: ['Envelope', '엔벨로프'], WIRE: ['Wire', '선'], EDIT: ['Bone', '본'], POSE: ['Pose Bone', '포즈 본'], UP: ['Up', '위로'], DOWN: ['Down', '아래로'],
};
const only = (options) => { const names = Object.fromEntries(options.filter((o) => BONE_WORDS[o]).map((o) => [o, BONE_WORDS[o]])); return Object.keys(names).length ? names : null; };
/** Gives an operator's choices these names; `more` are names its own choices have. */
export function withWords(op, more = null) {
  return { ...op, props: (op.props ?? []).map((p) => { const names = p.options && !p.names ? { ...only(p.options), ...more } : null; return names && Object.keys(names).length ? { ...p, names } : p; }) };
}
