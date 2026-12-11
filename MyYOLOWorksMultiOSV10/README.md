# MyYOLOWorks

Windows · macOS · Linux · 웹에서 쓰는 YOLO 시험 프로그램입니다. YOLOv8 · YOLOv9 · YOLOv10 · YOLO11 · YOLO12 · YOLO26 모델로 사진 · 폴더 · 동영상 · 카메라에서 객체 검출 · 인스턴스 분할 · 자세 추정 · 분류 · 회전 상자를 실행하고, 동영상에서 객체를 추적 · 세고, 데이터셋으로 mAP를 검증하고, 백엔드와 모델의 속도를 재고, 두 모델을 비교하고, 학습시키고, 다른 형식으로 내보냅니다. 추론은 ONNX Runtime Web(WebAssembly · WebGPU · WebGL · WebNN)으로 브라우저와 데스크톱 앱에서 똑같이 돌고, 학습 · 내보내기 · Ultralytics 검증은 데스크톱 앱이 스스로 설치하는 Python · PyTorch · Ultralytics로 합니다. UI는 빌드 도구 없이 도는 JavaScript(ES 모듈), 데스크톱 백엔드는 Tauri 2(Rust)이고, 빌드 · 시험 · 문서 생성은 모두 Rust(`cargo xtask`)로 합니다. **Node.js는 필요 없습니다.**

![아이콘](assets/icon-256.png)

- 버전: 1.0.0
- 사용법: [doc/UsersGuide.md](doc/UsersGuide.md) (English: [doc/UsersGuide.en.md](doc/UsersGuide.en.md))
- 튜토리얼: [doc/Tutorial.md](doc/Tutorial.md) (English: [doc/Tutorial.en.md](doc/Tutorial.en.md))
- 구조: [ARCHITECTURE.md](ARCHITECTURE.md)

## 주요 기능

- **다섯 작업** — 검출 · 분할(마스크) · 자세(관절 17개) · 분류(상위 5개) · 회전 상자. 출력 형식(NMS 필요 · end-to-end · 분류)은 모델 파일에서 스스로 알아냄
- **내장 모델** — YOLO26n 다섯 작업과 YOLO11n. 결과가 Ultralytics와 같은지 단위 시험이 기준값과 비교
- **입력** — 사진 · 붙여넣기 · 끌어 놓기 · 폴더(여러 장) · 동영상 · 카메라 · 화면 · 웹 주소(동영상 파일 · MJPEG · 정지 사진 카메라 · HLS). 데스크톱에서는 RTSP · RTMP · UDP · SRT 스트림과 AVI · WMV · FLV · MPG · TS 같은 형식도 디코더(Python)로 읽음
- **동영상** — 객체 추적(번호와 이동 경로), 통과 선 세기, 구역 안 개수, 프레임 저장
- **데이터셋 · 검증** — YOLO 형식 데이터셋 보기, 프로그램 안 mAP50 · mAP50-95 · 클래스별 · 혼동 행렬 · 곡선, 데스크톱에서는 Ultralytics 결과와 나란히
- **속도 · 비교** — 모델 × 백엔드별 전처리 · 추론 · 후처리 시간과 FPS, 두 모델을 같은 사진에서 비교
- **학습 · 내보내기 (데스크톱)** — 에포크마다 손실 · mAP 그래프, 멈추기, 불러와서 시험. ONNX · TorchScript · OpenVINO · TFLite · TF SavedModel · CoreML · NCNN · TensorRT로 내보내기
- **패키지 자동 설치 (데스크톱)** — **설정 › 패키지**에서 Python 3.12 · PyTorch(CPU · CUDA · MPS) · Ultralytics를 설치 · 다시 설치 · 지우기. 모든 것은 사용자 데이터 폴더 한 곳에
- **모델 · 데이터셋 관리** — YOLOv8부터 YOLO26까지 공식 모델 전체 목록(버전 · 작업으로 거르기), SHA-256 확인
- **결과 저장** — PNG · JSON · CSV · YOLO 라벨 · COCO JSON, 클립보드 복사, 독립 인쇄 창
- **화면** — 시작 페이지(카드 끌어 옮기기), 왼쪽 · 오른쪽 · 아래 패널, 테마 · 글꼴 · 움직이는 배경 · 3D 화면 전환, 한국어 · English

## 명령

| 명령 | 하는 일 |
| --- | --- |
| `cargo xtask start` | 데스크톱 앱을 소스에서 실행 (새로 고침하면 고친 내용이 보임) |
| `cargo xtask serve` | 웹 앱을 브라우저에서 (`--dist`: 빌드한 `dist/`) |
| `cargo xtask web` | 웹 빌드 → `dist/` |
| `cargo xtask build win` | Windows 설치 프로그램(NSIS) → `release/`와 프로젝트 폴더 |
| `cargo xtask build mac` | macOS `.dmg` (macOS에서) |
| `cargo xtask build linux` | `.deb` · `.rpm` · `.AppImage` (Linux에서) |
| `cargo xtask build web` | 웹 배포 ZIP |
| `cargo xtask build all` | 이 OS에서 만들 수 있는 모든 것 |
| `cargo xtask test` | 모든 시험과 요약 (`--only js,web` · `--skip desktop` · `--quick` · `--installer`) |
| `cargo xtask docs` | `doc/*.md` → `docs/*.html` (프로그램 안 도움말 창) |
| `cargo xtask icons` | `assets/*.svg` → 모든 아이콘과 설치 프로그램 그림 |
| `cargo xtask tutorial docs` | 실제 앱을 몰아 문서의 화면 그림을 `doc/images/`에 다시 찍음 |
| `cargo xtask clean` | 빌드와 시험이 남긴 것 지우기 (`--all`, `--dry-run`) |

`run.cmd` · `run-web.cmd` · `build-win.cmd` · `test.cmd` · `clean.cmd`(macOS · Linux는 `.sh`)는 위 명령을 부르는 바로 가기입니다.

## 필요한 것

- Rust (stable)와 Tauri 2가 요구하는 OS 도구(웹뷰 런타임, C++ 빌드 도구)
- 시험: DevTools 프로토콜을 쓰는 브라우저 (헤드리스로 웹 앱을 몰아 봄)
- 학습 · 내보내기를 쓸 때만: 인터넷 연결 (데스크톱 앱이 Python 환경을 내려받아 설치)

## 폴더

| 경로 | 내용 |
| --- | --- |
| `src/` | UI (ES 모듈). `yolo/` 추론 · 후처리 · 지표 · 추적, `views/` 작업 보기, `ui/` 패널 · 시작 페이지 |
| `src-tauri/` | 데스크톱 백엔드 (창 · 파일 · 인쇄 · Python 환경과 작업) |
| `python/` | 학습 · 검증 · 내보내기를 하는 작업 프로그램 |
| `models/` · `samples/` · `catalog/` | 내장 모델, 예제 사진 · 동영상 · 데이터셋, 내려받기 목록 |
| `vendor/ort/` | ONNX Runtime Web (MIT) |
| `doc/` · `docs/` | 설명서 · 튜토리얼 원본과 그림, 앱에 들어가는 HTML |
| `test/` · `xtask/` | 시험과 프로젝트 도구 |

## 라이선스

ONNX Runtime Web은 MIT 라이선스입니다(`vendor/ort/LICENSE`). Python · PyTorch · Ultralytics는 프로그램에 들어 있지 않고, 사용자가 **설정 › 패키지**에서 설치할 때 각 배포처에서 내려받습니다.
