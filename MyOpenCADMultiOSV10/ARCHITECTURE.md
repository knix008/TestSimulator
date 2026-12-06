# MyOpenCAD 구조

코드를 고치거나 기능을 더하려는 개발자를 위한 문서입니다.

## 한눈에

```
src/
  main.js            창 종류(메인·팝업·문서)에 따라 app.js / popup.js / viewer.js 를 불러옴
  app.js             메인 창: 제목 줄·메뉴·툴바(워크벤치별)·모델 트리·작업 패널·속성 편집기·3D 보기·보고서/콘솔·상태 줄
  core/              DOM 없는 문서 모델 (Node 단위 테스트)
    document.js      CadDocument: 객체·속성·링크 그래프·재계산(캐시)·트랜잭션/실행 취소·파일(JSON)
    types.js         defineType / P(속성 정의) / VIEW_PROPS / coerce / linkNames
    expr.js          수식(=Box.Length*2, 단위, 함수, <<라벨>>, Sheet.A1:B3 범위)
    units.js         길이 mm · 각도 deg 기준, 단위 글 읽기/쓰기
    placement.js     배치 { base, axis, angle } 수학, frameOf, placeShape
    geom.js          커널 도우미: polygonFace, polyhedron, makeCone, makeWedge, revolveFace, prism, refine, BREP 글, measureShape
  wb/                워크벤치 (타입 + 명령 + 툴바 + 메뉴)
    registry.js      defineCommand / defineWorkbench / createCommand
    part.js          파트, sketcher.js 스케처, partdesign.js, draft.js, scad.js, mesh.js, points.js, spreadsheet.js …
    surface.js       곡면 · arch*.js 건축 BIM · reverse*.js 역설계 · assembly*.js 어셈블리(조인트 솔버)
    techdraw*.js     기술 도면(페이지·뷰·치수·주석, SVG/DXF/PDF 출력) · cam*.js CAM(공구 경로·G-code)
    fem*.js          FEM(메시·하중·해석·결과) · material*.js 재료 라이브러리 · inspection*.js 검사 · robot*.js 로봇(6축 DH 또는 URDF 관절 사슬, 역기구학)
    index.js         모든 워크벤치를 불러옴 (app 과 테스트가 이것만 import)
  io/formats.js      파일 형식 표: defineFormat(id, { ext, import, export })
  io/ifc.js          IFC2X3·IFC4 읽기·쓰기(STEP 물리 파일 파서 포함)
  ui/                props.js 속성 편집기, tree.js 모델 트리, task.js 작업 패널, sheet-view.js 표, page-view.js 도면 페이지 편집기, startpage.js 시작 화면
  icons.js · icons-cad.js · icons-wb/   컬러 아이콘(명령마다 다른 그림, test/unit/icons.test.js 가 검사)
  samples/           코드로 만드는 시작 화면 예제
  cad/               OpenCASCADE(replicad) 커널, 스케치 솔버, SCAD 해석기(manifold), 형식 코덱(DWG·XT·메시), FEM·CFD·CAM 엔진
  view/              viewport.js(three.js 3D 보기), sketcher.js(스케치 편집기), orbit.js
```

## 문서 모델 (core/document.js)

- 객체: `{ name, type, label, props, expr, view }`. `name` 은 영문(수식에서 씀, `Box`, `Box001`), `label` 은 화면 이름.
- `doc.addObject(type, { props, label, view, expr })`, `doc.setProp(name, key, value)`, `doc.setExpression(name, key, '=Box.Length*2')`, `doc.removeObjects([names])`, `doc.renameObject(from, to)`.
- 링크 속성(`link`·`linkList`·`linkSub`·`linkSubList`)과 수식 참조가 의존 그래프. `await doc.recompute({ kernel: rep })` 가 위상 순서로 `type.build(obj, ctx)` 를 부르고 결과를 `doc.results` 에 둠(입력이 같으면 캐시).
- 실행 취소: `doc.transact(label, fn)` 또는 `openTransaction/commitTransaction/abortTransaction`. 트랜잭션 밖의 편집은 하나씩 단계가 됨.
- 파일: `doc.toJSON()` / `CadDocument.fromJSON(data)` (`.myocad`, JSON).

### 결과(result) 모양

| 필드 | 뜻 |
|---|---|
| `shape` | replicad 모양(전역 좌표, 배치 적용됨). 다른 객체는 `ctx.shape(name)` 으로 **복사본**을 받음(연산이 입력을 지우므로) |
| `faces()` | 스케치·2D 객체: 채운 면을 새로 만들어 주는 함수(돌출·회전·패드가 씀) |
| `lines` | 3D 보기에 그릴 선 `[{ points: [[x,y,z],…], construction }]` |
| `points` | 점 `[[x,y,z], …]` |
| `mesh` | 메시 `{ vertices: Float32Array|number[], triangles: Uint32Array|number[] }` (메시 워크벤치) |
| `frame` / `placement` / `normal` | 평면 객체의 좌표계 |
| `error` | 실패 메시지(문자열) — 트리에 빨간 표시 |

### 타입 정의 (core/types.js)

```js
defineType('part.box', {
  wb: 'part', icon: 'partBox', ko: '직육면체', en: 'Cube', base: 'Box',      // base = 새 객체 이름
  props: [P('Length', 'length', 10, { group: 'Box', ko: '길이', en: 'Length', min: 1e-7 })],
  placement: true,                          // 기본 true: Placement 속성이 앞에 붙음
  build: (obj, ctx) => ({ shape: placeShape(ctx.R.makeBox(...), obj.props.Placement) }),
  children: (obj, doc) => [이름…],          // 트리에서 아래에 보일 객체(불리언의 Base/Tool 등)
  hides: (obj) => [이름…],                  // 만들 때 숨길 입력
  resolve: (obj, parts, doc) => 값 | undefined,   // 수식 경로를 직접 풀 때(스프레드시트 셀)
  onCreate / onLoad / onRemove,
});
```

`ctx`: `{ doc, obj, R (replicad), result(name), shape(name), shapes(names), subShapes(linkSub), has(name), warn(text), language }`. 오류는 `codeError(code, detail)` 로 던짐.

속성 종류: `length`(mm) `angle`(deg) `float` `int` `percent` `bool` `string` `text` `enum`(options) `vector` `placement` `color` `file` `link` `linkList` `linkSub`({obj, subs:['Face1']}) `linkSubList` `floatList` `vectorList` `stringList` `data`(숨김 JSON) `material`.

## 명령과 워크벤치 (wb/registry.js)

```js
defineCommand('part.cut', { icon, ko, en, tipKo, tipEn, enabled: (app) => bool, checked: (app) => bool, run: (app, context) => … });
createCommand('part.box', 'part.box', { from: (app) => ({ Base: … }), needs: (app) => bool, hide: (props) => [names], task: true });
defineWorkbench('part', { icon, ko, en, order, toolbars: [{ id, ko, en, items: ['part.box', '-', { flyout: [ids], icon, ko, en }] }], menus: [{ id, ko, en, items: [ids, '-', { sub: { ko, en, icon, items } }] }] });
```

명령이 쓰는 앱 API(`app`): `hasDoc()` `doc()` `create(type, { props, task, hide, label })` `selection()`→`[{ obj, sub, point }]` `selectedObjects()` `selectionLink('Edge'|'Face')`→`{ obj, subs }` `hasShape(name)` `transact(label, fn)` `recompute()` `notify(kind, text)` `lang()` `select(list)` `prompt({ title, label, value })` `openFiles({ accept, multiple })`→`[{ name, bytes, text() }]` `saveFile(name, data, mime)` `report(text)` `openSheet(name)` `openPage(name)` `editText(name, prop)`.

## 파일 형식 (io/formats.js)

```js
defineFormat('step', { ext: ['step', 'stp'], ko, en, binary: false,
  import: async (data, { doc, R, name }) => [만든 객체 이름…],
  export: async (names, { doc, R }) => 글 | Uint8Array });
```

## 규칙

- 다른 CAD 제품의 이름(본뜬 제품 포함)은 코드·주석·UI·문서·테스트에 쓰지 않습니다. 파일 형식 이름과 확장자(STEP, IGES, FCStd, SCAD …)는 됩니다.
- UI 글은 한국어·영어 짝. 타입·명령은 정의에 `ko`/`en` 을 함께 씁니다.
- 길이는 mm, 각도는 도(degree). Z 가 위.
- 테스트 출력은 영어.
