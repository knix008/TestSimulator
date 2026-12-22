// The top of the 3D view's context menu in object mode: what is selected, the few things one does most with that kind of object, and requests to
// the AI about it. The full list of object tools follows below it (view3d.js). With nothing selected: adding, pasting, selecting, and the AI.
import { activeObject } from '../core/doc.js';
import { MODIFIERS } from '../core/modifiers.js';
import { getOp } from '../core/ops.js';
import { LIGHT_KINDS, holdsMaterials } from '../core/selectionops.js';
import { aiRequests, selectionTitle } from '../ai/requests.js';
import { enumName, getLanguage, t } from './i18n.js';

/** The modifiers one adds most, in the order the Add Modifier menu lists them. */
const QUICK_MODIFIERS = [['SUBSURF', 'mod-subsurf'], ['BEVEL', 'mod-bevel'], ['MIRROR', 'mod-mirror'], ['ARRAY', 'mod-array'], ['SOLIDIFY', 'mod-solidify'], ['BOOLEAN', 'mod-boolean'], ['DECIMATE', 'mod-decimate'], ['WEIGHTED_NORMAL', 'mod-normal']];
const EDITABLE = new Set(['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META', 'LATTICE', 'ARMATURE', 'GPENCIL', 'CURVES']);
const MATERIALS_SHOWN = 24;

/** `opItem(id, props, label, opts)`: a menu row for an operator (view3d.js). `addItems()`: the Add menu. */
export function createSelectionMenu(app, { opItem, addItems }) {
  const ko = () => getLanguage() === 'ko';
  // A row only for operators there are: add-ons and builds can leave some out.
  const op = (id, props, label, opts) => (getOp(id) ? opItem(id, props, label, opts) : null);
  // Rows that are there: a null in a menu is a separator, so a missing operator must leave no gap.
  const rows = (...items) => items.filter(Boolean);
  const testid = (item, id) => (item ? { ...item, testid: id } : null);
  const modeItem = (mode, label, icon) => (getOp('object.mode_set') ? { ...opItem('object.mode_set', { mode }, label, { icon }), checked: app.doc.mode === mode, testid: `quick-mode-${mode}` } : null);

  const aiItems = () => aiRequests(app.doc, ko()).map((r) => ({
    label: r.label[ko() ? 1 : 0], icon: r.question ? 'help' : r.send ? 'ai' : 'ed-text', testid: `ai-ask-${r.id}`,
    onClick: () => app.askAssistant?.(r.text, { send: r.send }),
  }));
  const aiMenu = () => ({ label: t('Ask the AI', 'AI에게 맡기기'), icon: 'ai', testid: 'menu-ai', items: aiItems });

  const materialMenu = () => ({
    label: t('Material', '재질'), icon: 'material', testid: 'quick-material', items: () => {
      const o = activeObject(app.doc);
      const used = new Set(o?.materials ?? []);
      const shown = app.doc.materials.slice(0, MATERIALS_SHOWN).map((m) => ({ ...op('object.material_assign_selected', { material: m.id }, m.name, { icon: 'material' }), checked: used.has(m.id), testid: `quick-material-${m.name}` }));
      return [...rows(testid(op('material.new'), 'quick-material-new')), ...(shown.length ? [null, ...shown] : [])];
    },
  });
  const modifierMenu = () => ({
    label: t('Add Modifier', '모디파이어 추가'), icon: 'modifier', testid: 'quick-modifier',
    items: () => rows(...QUICK_MODIFIERS.filter(([type]) => MODIFIERS[type]).map(([type, icon]) => testid(op('object.modifier_add', { type }, enumName(type), { icon }), `quick-modifier-${type}`))),
  });
  const lightItems = () => {
    const o = activeObject(app.doc);
    return rows(
      { label: t('Light Type', '조명 종류'), icon: 'light', testid: 'quick-light-type', items: () => LIGHT_KINDS.map((type) => ({ ...op('object.light_type_set', { type }, enumName(type), { icon: type === 'SUN' ? 'sun' : 'light' }), checked: o?.data?.kind === type, testid: `quick-light-${type}` })) },
      testid(op('object.light_power_scale', { factor: 2 }, t('Twice as Bright', '두 배 밝게'), { icon: 'bulb' }), 'quick-light-brighter'),
      testid(op('object.light_power_scale', { factor: 0.5 }, t('Half as Bright', '절반으로 어둡게'), { icon: 'bulb' }), 'quick-light-dimmer'),
    );
  };

  /** The rows that fit the kind of the active object. */
  const kindItems = (o) => {
    const list = [];
    if (EDITABLE.has(o.type)) list.push(modeItem('EDIT', t('Edit Mode', '편집 모드'), 'mesh'));
    if (o.type === 'MESH') list.push(modeItem('SCULPT', t('Sculpt Mode', '조각 모드'), 'tool-brush'));
    if (o.type === 'ARMATURE') list.push(modeItem('POSE', t('Pose Mode', '포즈 모드'), 'armature'));
    if (o.type === 'GPENCIL') list.push(modeItem('PAINT_GPENCIL', t('Draw Mode', '그리기 모드'), 'gpencil'));
    if (holdsMaterials(o)) list.push(materialMenu());
    if (o.type === 'MESH') list.push(modifierMenu());
    if (['CURVE', 'SURFACE', 'TEXT', 'META'].includes(o.type)) list.push(op('object.convert_mesh'));
    if (o.type === 'LIGHT') list.push(...lightItems());
    if (o.type === 'CAMERA') list.push(testid(op('view3d.object_as_camera', undefined, t('Make Active Camera', '활성 카메라로')), 'quick-camera-active'), testid(op('view3d.view_camera', undefined, t('Look Through Camera', '카메라로 보기')), 'quick-camera-view'));
    return rows(...list);
  };

  return {
    /** The rows above the object tools when something is selected. */
    selected() {
      const o = activeObject(app.doc) ?? app.doc.objects.find((x) => app.doc.selected.includes(x.id));
      return rows(
        { heading: selectionTitle(app.doc, ko()) },
        ...(o ? kindItems(o) : []),
        o ? { label: t('Rename...', '이름 바꾸기...'), icon: 'rename', shortcut: 'F2', testid: 'quick-rename', onClick: () => app.callPanel?.('TOPBAR_PT_name') } : null,
        testid(op('view3d.view_selected', undefined, t('Frame Selected', '선택 맞춤'), { icon: 'frame-selected' }), 'quick-frame'),
        aiMenu(),
      );
    },
    /** The whole menu when nothing is selected. */
    nothing() {
      const add = addItems();
      return [
        ...rows({ heading: selectionTitle(app.doc, ko()) },
        add.length ? { label: t('Add', '추가'), icon: 'add', testid: 'quick-add', items: addItems } : null,
        op('view3d.pastebuffer'),
        testid(op('object.select_all', { action: 'SELECT' }, t('Select All', '모두 선택'), { icon: 'select-all' }), 'quick-select-all'),
        testid(op('view3d.view_all', undefined, t('Frame All', '전체 맞춤'), { icon: 'frame-all' }), 'quick-frame-all')),
        null,
        aiMenu(),
      ];
    },
    /** The AI's sub-menu alone, for the menus of the other modes. */
    ai: aiMenu,
  };
}
