// What the context menus ask the assistant: requests written from what is selected, so that the AI knows which things are meant without being told.
// Pure: the menus show `label` and hand `text` to the assistant; `send` false leaves the words in the box for the user to finish.
import { activeObject, getObject } from '../core/doc.js';

const KINDS = {
  MESH: ['mesh', '메시'], CURVE: ['curve', '커브'], SURFACE: ['surface', '서피스'], TEXT: ['text', '텍스트'], META: ['metaball', '메타볼'], LIGHT: ['light', '조명'],
  CAMERA: ['camera', '카메라'], EMPTY: ['empty', '엠프티'], ARMATURE: ['armature', '아마추어'], GPENCIL: ['drawing', '그리기'], CURVES: ['hair', '헤어'],
  VOLUME: ['volume', '볼륨'], POINTCLOUD: ['point cloud', '포인트 클라우드'], LATTICE: ['lattice', '래티스'], SPEAKER: ['speaker', '스피커'], LIGHT_PROBE: ['light probe', '라이트 프로브'],
};
/** What kind of thing an object is, in words. */
export const kindName = (type, ko = false) => (KINDS[type] ?? [String(type ?? '').toLowerCase(), String(type ?? '').toLowerCase()])[ko ? 1 : 0];

/** The selected objects, the active one first. */
export function selectionOf(doc) {
  const all = (doc.selected ?? []).map((id) => getObject(doc, id)).filter(Boolean);
  const active = activeObject(doc);
  return active && all.includes(active) ? [active, ...all.filter((o) => o !== active)] : all;
}

/** The selection for the head of a menu: `Cube · Mesh`, or `3 objects · Cube`. */
export function selectionTitle(doc, ko = false) {
  const all = selectionOf(doc);
  if (!all.length) return ko ? '선택한 것 없음' : 'Nothing selected';
  const kind = kindName(all[0].type, ko);
  if (all.length === 1) return `${all[0].name} · ${ko ? kind : kind[0].toUpperCase() + kind.slice(1)}`;
  return ko ? `${all.length}개 · ${all[0].name}` : `${all.length} objects · ${all[0].name}`;
}

/** The selected things named for the AI: names are kept as they are, quoted, so that a script finds them with bpy.data.objects[...]. */
export function selectionWords(doc, limit = 8) {
  const all = selectionOf(doc);
  const named = all.slice(0, limit).map((o) => `"${o.name}" (${kindName(o.type)})`);
  const rest = all.length - named.length;
  if (!named.length) return '';
  const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
  return rest > 0 ? `${list} and ${rest} more selected ${rest === 1 ? 'object' : 'objects'}` : list;
}

/**
 * The requests that fit what is selected: [{ id, label: [en, ko], text, send, question }]. With nothing selected, requests about the whole scene.
 * `ko`: the user's language, which the words to the AI are written in too. In edit mode the requests are about the selected parts of the active object.
 */
export function aiRequests(doc, ko = false) {
  const L = (en, k) => (ko ? k : en);
  const all = selectionOf(doc);
  const r = (id, label, text, more = {}) => ({ id, label, text, send: true, question: false, ...more });
  if (doc.mode === 'EDIT' && all[0]) {
    const what = `"${all[0].name}"`;
    return [
      r('edit-explain', ['Explain the Selected Parts', '선택한 부분 설명'], L(`In edit mode on ${what}: what are the selected vertices, edges or faces, and what could I do with them?`, `${what} 편집 모드에서 선택한 꼭짓점·모서리·면은 무엇이고 무엇을 할 수 있는지 알려 줘.`), { question: true }),
      r('edit-detail', ['Add Detail to the Selected Parts', '선택한 부분에 디테일 추가'], L(`In edit mode on ${what}, add fitting detail to the selected parts only, with bmesh: keep the rest of the mesh as it is.`, `${what} 편집 모드에서 선택한 부분에만 bmesh로 어울리는 디테일을 더해 줘. 나머지 메시는 그대로 둬.`)),
      r('edit-ask', ['Ask About the Selected Parts...', '선택한 부분에 대해 묻기...'], L(`In edit mode on ${what}, with the selected parts: `, `${what} 편집 모드에서 선택한 부분으로 `), { send: false }),
    ];
  }
  if (!all.length) {
    return [
      r('scene-explain', ['Explain This Scene', '이 장면 설명'], L('What is in this scene, and what would make it better?', '이 장면에 무엇이 있고 무엇을 더하면 좋을지 알려 줘.'), { question: true }),
      r('scene-stage', ['Set Up Lights and Camera', '조명과 카메라 준비'], L('Light the scene with a key, a fill and a rim light, and aim the active camera at what is in it so that all of it is in the picture.', '키·필·림 조명으로 장면을 비추고, 활성 카메라가 장면 전체를 담도록 맞춰 줘.')),
      r('scene-ground', ['Add a Ground and a Sky', '바닥과 하늘 추가'], L('Add a large ground plane under everything with a matte material, and give the world a soft sky colour.', '모든 것 아래에 무광 재질의 넓은 바닥을 깔고, 월드에 부드러운 하늘색을 줘.')),
      r('scene-make', ['Make Something...', '무언가 만들기...'], L('Make ', '만들어 줘: '), { send: false }),
    ];
  }
  const sel = selectionWords(doc);
  // Korean particles follow the last sound of a word: they follow 오브젝트 here, whatever the names are.
  const K = `선택한 오브젝트(${sel})`;
  const many = all.length > 1;
  const type = all[0].type;
  const list = [
    r('explain', ['Explain', '설명'], L(`What is ${sel}, and what could I do to improve it? Do not change anything.`, `${K}는 무엇이고 어떻게 더 좋게 만들 수 있는지 알려 줘. 아무것도 바꾸지 마.`), { question: true }),
  ];
  if (['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META'].includes(type)) {
    list.push(
      r('material', ['Give a Fitting Material', '어울리는 재질 주기'], L(`Give ${sel} a fitting, realistic material made with the Principled BSDF. Keep their shapes and places.`, `${K}에 Principled BSDF로 어울리는 사실적인 재질을 줘. 모양과 위치는 그대로 둬.`)),
      r('detail', ['Add Detail', '디테일 추가'], L(`Add detail to ${sel}: bevel hard edges, add the smaller parts such a thing has, keep its overall size and place.`, `${K}에 디테일을 더해 줘. 날카로운 모서리는 베벨하고, 그런 물건에 있을 작은 부품을 더하되 전체 크기와 위치는 그대로 둬.`)),
      r('variations', ['Make Variations Beside It', '옆에 변형 만들기'], L(`Make 3 variations of ${sel} in a row beside ${many ? 'them' : 'it'}, each a little different in shape and colour. Leave the original as it is.`, `${K}의 변형 3개를 옆에 나란히 만들어 줘. 모양과 색을 조금씩 다르게 하고 원본은 그대로 둬.`)),
    );
  }
  if (type === 'LIGHT') list.push(r('light-mood', ['Make the Light Warmer and Softer', '빛을 더 따뜻하고 부드럽게'], L(`Make ${sel} warmer and softer: a lower colour temperature, a larger size, a little less power.`, `${K}를 더 따뜻하고 부드럽게 해 줘. 색온도는 낮게, 크기는 크게, 세기는 조금 약하게.`)));
  if (type === 'CAMERA') list.push(r('camera-frame', ['Frame the Scene With It', '이 카메라로 장면 담기'], L(`Aim ${sel} at the main objects of the scene so that they fill the picture well, and make it the active camera.`, `${K}가 장면의 주요 오브젝트를 잘 담도록 겨누고 활성 카메라로 만들어 줘.`)));
  if (type === 'ARMATURE') list.push(r('rig-pose', ['Make a Pose', '포즈 만들기'], L(`Pose the bones of ${sel} in a natural, relaxed pose, and key it on the current frame.`, `${K}의 뼈를 자연스럽고 편안한 포즈로 잡고 현재 프레임에 키를 넣어 줘.`)));
  list.push(r('animate', ['Animate', '애니메이션'], L(`Animate ${sel} with a simple motion that loops from frame ${doc.frameStart} to ${doc.frameEnd}.`, `${K}가 ${doc.frameStart}프레임부터 ${doc.frameEnd}프레임까지 반복되는 간단한 움직임을 갖게 해 줘.`)));
  if (many) list.push(r('arrange', ['Arrange Neatly', '가지런히 놓기'], L(`Arrange ${sel} neatly side by side on the ground (z = 0), evenly spaced, without changing their sizes.`, `${K}를 크기는 그대로 두고 바닥(z = 0)에 같은 간격으로 가지런히 놓아 줘.`)));
  list.push(r('ask', ['Ask About the Selection...', '선택한 것에 대해 묻기...'], L(`About ${sel}: `, `${K}에 대해: `), { send: false }));
  return list;
}
