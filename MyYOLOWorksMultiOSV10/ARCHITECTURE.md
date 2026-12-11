# MyYOLOWorks 구조

이 문서는 코드를 고치거나 기능을 더하려는 개발자를 위한 것입니다. 사용법은 [doc/UsersGuide.md](doc/UsersGuide.md)를 보세요.

## 한눈에

```text
┌──────────────────────────── 메인 창 (label "main") ─────────────────────────────┐
│ src/app.js  메뉴 줄 · 툴바 · 보기 탭 · 왼쪽/오른쪽/아래 패널 · 상태 표시줄 · 시작 페이지 │
│   ├ views/*.js     사진 · 동영상 · 여러 장 · 데이터셋 · 검증 · 학습 · 속도 · 비교 ·    │
│   │                내보내기 · 모델 (보기 하나 = 클래스 하나, mount/unmount)        │
│   ├ yolo/engine.js     ONNX Runtime Web 세션 (WebAssembly · WebGPU · WebGL · WebNN)  │
│   ├ yolo/preprocess.js · postprocess.js · draw.js · metrics.js · tracker.js         │
│   └ platform/popups.js  PopupHost: 팝업을 열고 결과 · 액션을 받음                   │
└──────────────┬─────────────────────────────────────────────┬────────────────────┘
               │ invoke (Tauri IPC) / emit · listen           │ localStorage + 메시지
┌──────────────▼──────────────────────┐      ┌────────────────▼───────────────────┐
│ src-tauri/src (Rust)                │      │ 팝업 창 (label "popup-<kind>")       │
│  lib.rs     명령 · 창 · 패닉 훅      │      │ src/popup.js                         │
│  pyenv.rs   Python 환경 · 작업 ·     │      │ settings about confirm error         │
│             모델 · 데이터셋 내려받기 │      │ progress recent print menu           │
│  files.rs   파일 입출력 · 진행률     │      │ welcome prompt                       │
│  stream.rs  동영상 주소 중계 · 디코더│
│  printing.rs fonts.rs window_state.rs│      └──────────────────────────────────────┘
│  instance.rs i18n.rs                │
└──────────────┬──────────────────────┘
               │ python -u yoloworks_worker.py job.json   (한 줄에 JSON 하나)
┌──────────────▼──────────────────────┐
│ python/yoloworks_worker.py          │
│  train · val · export (Ultralytics) │
└─────────────────────────────────────┘
```

하나의 번들(`index.html` + `src/main.js`)이 모든 창을 맡습니다. `main.js`는 창 라벨(데스크톱) 또는 `?popup=<kind>` · `?viewer=<kind>`(웹)를 보고 `app.js`, `popup.js` 또는 `viewer.js`(설명서 창)를 불러옵니다. 첫 그리기 전에 언어 · 테마 · 글꼴을 적용해 창이 잘못된 색으로 깜빡이지 않습니다.

## 추론의 흐름

```text
사진 · 프레임 ─ preprocess.js ─▶ Float32 CHW ─ engine.js (ORT) ─▶ 출력 텐서 ─ postprocess.js ─▶ 결과 ─ draw.js
                letterbox                                          decode · NMS · 마스크 · 관절 · OBB
```

- **preprocess.js** — Ultralytics의 `LetterBox`와 같게: 비율을 지켜 줄이고 114 회색으로 채움. 크기 변경은 OpenCV `INTER_LINEAR`의 고정 소수점 계산을 그대로 흉내 낸 `resizeLinear`(캔버스 보간을 쓰면 점수가 조금씩 달라짐).
- **models.js** — `onnxmeta.js`가 읽은 메타데이터(`task`, `names`, `imgsz`, `kpt_shape`, `end2end`)와 출력 모양으로 작업과 출력 형식(고전 `[1, 4+nc(+extra), N]`, end-to-end `[1, N, 6+extra]`, 분류)을 정함.
- **postprocess.js** — 형식별 decode, 클래스별 NMS(회전 상자는 probiou), 마스크(proto × 계수 → 상자 안 격자만 남기고 logit을 bilinear로 키운 뒤 `> 0`, Ultralytics `process_mask`와 같음), 관절, 각도.
- **engine.js** — 런타임 하나를 모든 세션이 같이 쓰므로 세션 만들기 · 실행 · 해제를 모듈 전체의 차례 줄(`exclusive`)로 한 번에 하나씩. 실행을 기다리는 동안 모델이 바뀌면 새 모델로 다시 준비함.
- **metrics.js** — IoU 10단계(0.50–0.95) 매칭, 101점 보간 AP, 혼동 행렬, 곡선. 분할은 마스크 IoU, 자세는 OKS.
- **tracker.js** — ByteTrack 방식(높은 점수 먼저, 남은 트랙에 낮은 점수), 칼만 없는 등속 예측.

## 디렉터리

| 경로 | 역할 |
| --- | --- |
| `src/yolo/` | 추론과 결과: `engine` · `preprocess` · `postprocess` · `models` · `onnxmeta` · `draw` · `metrics` · `tracker` · `dataset`(data.yaml · 라벨) · `formats`(JSON · CSV · YOLO · COCO) · `source`(파일 · 내장 자원 읽기) · `feed`(MJPEG · 정지 사진 주소를 캔버스 스트림으로) · `catalog`(내려받기 목록, `catalog-data.js`는 공식 릴리스에서 만든 크기 · SHA-256) |
| `src/views/` | 작업 보기. `picture.js`는 확대 · 이동하는 캔버스, `common.js`는 보기 위 단추 줄과 양식 행 |
| `src/ui/` | 패널 HTML, 시작 페이지(카드 보드 `startlayout` · `startboard`), 차트(SVG), 배경, 화면 전환, 드롭다운, 툴팁 |
| `src/domain/` | 설정(`settings.js`, localStorage), 최근 파일, 도움말 문서 |
| `src/platform/` | `native.js`(데스크톱이면 Tauri 명령, 웹이면 브라우저 API), `popups.js`(데스크톱은 OS 창, 웹은 페이지 안 창), `idb.js`(웹의 내 모델 저장) |
| `src/i18n/` | `ko.js` · `en.js` (키와 `{자리}`가 같은지 단위 시험이 확인) |
| `src-tauri/` | Tauri 2 백엔드. `tauri.conf.json`의 `beforeBuildCommand`는 `cargo xtask web --desktop` |
| `python/` | `yoloworks_worker.py`: 작업 하나를 받아 Ultralytics로 실행하고 진행 · 에포크 · 결과를 JSON 줄로 알림. `yoloworks_decode.py`: 페이지가 재생하지 못하는 동영상 · 스트림을 OpenCV로 읽어 JPEG 프레임(길이 4바이트 + 데이터)을 stdout으로 보냄 |
| `models/` · `samples/` · `catalog/` | 내장 모델(YOLO26n 다섯 작업, YOLO11n), 예제 사진 · 동영상 · 데이터셋. 데스크톱은 설치 폴더의 자원으로(`read_resource`), 웹은 `dist/`에 복사 |
| `vendor/ort/` | ONNX Runtime Web (MIT) |
| `doc/` | 설명서 · 튜토리얼 원본(한 · 영)과 `images/<언어>/` 그림. `cargo xtask docs`가 `docs/*.html`로 만들어 앱에 넣음 |
| `test/` | `unit/`(JS 단위, 기준값 `fixtures/golden.json`), `static/`(패키지 · 문서), `e2e/`(웹 · 데스크톱을 DevTools 프로토콜로 몰기), `installer/`(NSIS 훅) |
| `xtask/` | 프로젝트 도구(Rust): 개발 서버, 웹 빌드, 설치 프로그램, 시험 실행과 보고서, 문서, 아이콘, 문서 그림 찍기 |

## 데스크톱의 Python 환경

`pyenv.rs`가 사용자 로컬 앱 데이터의 `packages/` 한 곳에 모두 둡니다.

| 폴더 | 내용 |
| --- | --- |
| `python/` | 옮길 수 있는 CPython 3.12와 pip 패키지(PyTorch · Ultralytics) |
| `weights/` · `models/` | 내려받은 `.pt`와 그것을 바꾼 `.onnx` |
| `datasets/` · `work/` | 내려받은 데이터셋, 학습용으로 복사한 내장 데이터셋 |
| `runs/` · `config/` | 학습 · 검증 결과, Ultralytics 설정 |

무엇을 받을지(주소 · SHA-256 · PyTorch 인덱스)는 페이지의 `catalog.js`가 정해 명령 인자로 넘기므로 둘이 어긋나지 않습니다. 진행은 `pkg-progress`, 작업은 `job-event` 이벤트로 알립니다. 시험은 `MYYOLOWORKS_PACKAGES_DIR`로 임시 폴더를 써서 사용자의 패키지를 건드리지 않습니다.

## 동영상 입력

동영상 보기는 파일 · 웹 주소 · 카메라 · 화면을 받습니다. 프레임으로 오는 입력(MJPEG, 정지 사진, 디코더)은 `yolo/feed.js`가 fetch로 읽어 캔버스에 그리고, 캔버스의 `captureStream()`을 `<video>`에 카메라처럼 넣습니다. 그래서 추적 · 세기 · 프레임 저장은 입력과 관계없이 같은 길을 갑니다.

데스크톱에서는 `stream.rs`가 127.0.0.1의 임의 포트에 작은 서버를 띄웁니다. 주소마다 실행 때마다 새로 만든 토큰이 있어야 답합니다.

| 경로 | 하는 일 |
| --- | --- |
| `/proxy?url=` | 웹 주소를 대신 읽어 `Access-Control-Allow-Origin`을 붙여 돌려줌 (Range 지원). 다른 페이지를 허용하지 않는 카메라 · 사이트도 읽힘 |
| `/decode?src=` | `python/yoloworks_decode.py`를 실행해 그 프레임을 MJPEG(`multipart/x-mixed-replace`)로 보냄. RTSP · RTMP · UDP · SRT · HLS · DASH와 AVI · WMV · FLV 등. 페이지가 읽기를 멈추면 디코더를 끝냄 |

웹 주소는 먼저 프레임(MJPEG · 사진)인지 보고, 아니면 `<video>`로 재생해 보고, 그래도 안 되면(데스크톱) 디코더로 넘깁니다. 디코더 프로세스는 작업 목록에 올라가 프로그램이 끝날 때 함께 끝납니다.

## 시험

`cargo xtask test`는 다음 범주를 차례로 실행하고 색 표 · `test-results/report.txt` · `results.json`으로 요약합니다.

| 범주 | 내용 |
| --- | --- |
| `js` | 단위: letterbox · 출력 형식 · NMS · 마스크 · 관절 · OBB · 메타데이터 · 지표 · 추적 · 데이터셋 · 목록 · 번역 · 아이콘, 그리고 내장 모델 결과를 Ultralytics 기준값과 비교 |
| `package` | 아이콘, 설치 프로그램 언어와 질문, 문서 포함, ONNX Runtime 파일, 문서 링크 |
| `rust` | src-tauri와 xtask의 Rust 단위 시험 |
| `web` | 웹 빌드를 헤드리스 브라우저로: 시작 페이지 정렬 · 모든 보기 · 예제 · 검증 · 설정 · 인쇄 |
| `desktop` | 실제 앱: 창 · 메뉴 · 팝업 창 · 보기 · 패널 · 인쇄 · 설정 |
| `tutorial` | 설명서와 튜토리얼의 모든 화면을 실제 앱에서 오류 없이 |
| `installer` | (`--installer`) 설치 프로그램 빌드 확인과 NSIS 훅 |

## 지켜야 할 것

- 툴바는 창이 좁아도 잘리지 않습니다(최소 창 크기 = 툴바 실측).
- 팝업과 패널의 단추는 가로 · 세로로 줄을 맞춥니다(`test/e2e/align-check.mjs`).
- 문서 그림은 `cargo xtask tutorial docs`로만 다시 찍습니다. 화면을 바꾸면 그림도 다시 찍고 `cargo xtask docs`를 실행합니다.
- 빌드는 경고가 없어야 합니다.
