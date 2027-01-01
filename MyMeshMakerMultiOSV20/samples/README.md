# 예제 파일 / Samples

프로그램의 시작 화면 **예제** 목록과 파일 메뉴에서 바로 열 수 있습니다.
The start screen's **Examples** list and the File menu open them directly.

`index.json` 은 프로그램이 읽는 목록입니다.

| 명령 | 하는 일 |
| --- | --- |
| `cargo xtask samples plain` | 단순한 그림 5장과 형식별 3D 파일을 다시 만듭니다 (Edge · Chrome 필요) |
| `cargo xtask samples make` | 예제 40개를 엔진으로 만듭니다: 글 → 그림 → 3D 모델, 4개는 동영상까지. 있는 파일은 그대로 둡니다 |
| `cargo xtask samples thumbs` | 시작 화면의 작은 미리 보기를 다시 만듭니다 |
| `cargo xtask samples index` | 목록만 새로 씁니다 |

## images/*.webp · results/ · videos/ — 예제 40개 / the 40 examples

모두 이 프로그램으로 `xtask/page/samples/examples.json` 의 글에서 만들었습니다. 그림은 FLUX.2 klein 4B, 3D 모델은 TRELLIS.2 로 만들었습니다.
All made with this program from the words in `xtask/page/samples/examples.json`: pictures with FLUX.2 klein 4B, 3D models with TRELLIS.2.

- `images/<이름>.webp` 글로 그린 그림 / the picture drawn from the words (1024 px)
- `results/<이름>.glb` 그 그림으로 만든 3D 모델 / the 3D model made from it
- `videos/<이름>.mp4` 그 모델의 둘레를 도는 동영상 / a video that goes round the model

### 직접 만든 그림 (MIT) / made here from three.js primitives

투명 배경 PNG(1024 × 1024). `xtask/page/samples/sample-scenes.js` 로 만듭니다.

| 파일 | 내용 |
| --- | --- |
| `robot.png` | 로봇 / robot |
| `mug.png` | 머그컵 / mug |
| `pawn.png` | 체스 폰 / chess pawn |
| `tree.png` | 나무 / tree |
| `toy-car.png` | 장난감 자동차 / toy car |

## models/ — 3D 파일 (형식마다 하나) / one 3D file per format

| 파일 | 형식 | 비고 |
| --- | --- | --- |
| `robot.glb` | glTF Binary | 재질 색 포함 |
| `shapes.gltf` | glTF (JSON, 데이터 내장) | 도형 다섯 개 |
| `mug.obj` + `mug.mtl` | OBJ + MTL | 데스크톱은 같은 폴더의 MTL 을 자동으로, 웹은 두 파일을 함께 선택 |
| `pawn.stl` | STL (바이너리) | 색 없음 — 3D 프린팅용 |
| `tree.ply` | PLY (바이너리) | |
| `toy-car.usdz` | USDZ | Apple AR Quick Look |

저장소 최상위 `.gitignore` 가 `*.obj`(컴파일러 산출물)를 무시하므로 이 폴더의 `.gitignore` 예외(`!/samples/models/*.obj`)로 `mug.obj` 를 추적합니다.
