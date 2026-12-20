// What can be dropped on a node editor: things of the file and assets, and the node (or the change) they become in each kind of tree.
const SURFACE = { IMAGE: 'node.add_image', NODETREE: 'node.add_group' };
/** By the kind of tree and the kind of thing: the operator that takes it, by its id. */
export const TREE_TAKES = {
  // A shader tree is that of the active object's material: another material becomes that.
  SHADER: { ...SURFACE, MATERIAL: 'object.drop_named_material' },
  WORLD: { ...SURFACE, WORLD: 'asset.use' }, LIGHT: SURFACE, LINESTYLE: SURFACE,
  COMPOSITOR: { ...SURFACE, MASK: 'node.add_mask' },
  GEOMETRY: { ...SURFACE, MATERIAL: 'node.add_material', OBJECT: 'node.add_object', COLLECTION: 'node.add_collection' },
};
/** What an editor takes: `tree`, the kind of the tree it shows; `shown`, the kind it is set to. Without a tree the object can still be given a material. */
export const takesIn = (tree, shown) => (tree ? TREE_TAKES[tree] ?? {} : shown === 'SHADER' ? { MATERIAL: TREE_TAKES.SHADER.MATERIAL } : {});
const NAMES = { IMAGE: ['images', '이미지'], NODETREE: ['node groups', '노드 그룹'], MATERIAL: ['materials', '재질'], WORLD: ['worlds', '월드'], MASK: ['masks', '마스크'], OBJECT: ['objects', '오브젝트'], COLLECTION: ['collections', '컬렉션'] };
/** Why a tree does not take something: { code, en, ko }. */
export function refusal(tree) {
  const kinds = Object.keys(TREE_TAKES[tree] ?? {}).map((k) => NAMES[k]);
  const [en, ko] = [0, 1].map((i) => kinds.map((n) => n[i]).join(', '));
  return kinds.length ? { code: 'TREE', en: `This node tree takes ${en}`, ko: `이 노드 트리에는 ${ko}만 넣을 수 있습니다` } : { code: 'TREE', en: 'There is no node tree here yet', ko: '여기에는 아직 노드 트리가 없습니다' };
}
/** The thing a row of the outliner stands for, as [kind, id], when a node tree could take it. */
export function thingOfRow(row) {
  const kind = { object: 'OBJECT', collection: 'COLLECTION' }[row.kind] ?? (row.kind === 'id' ? row.idKind : null);
  const id = row.item?.id ?? row.id;
  return kind in NAMES && kind !== 'WORLD' && !row.root && id ? [kind, id] : null;
}
