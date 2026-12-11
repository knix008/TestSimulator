// What can be downloaded and installed (Settings › Packages, Models, Datasets):
//   runtime   the Python environment that trains, validates and exports (desktop only):
//             a relocatable Python, PyTorch (CPU or CUDA), Ultralytics with the ONNX exporter;
//   models    YOLOv8 … YOLO26 weights from the Ultralytics release (.pt, SHA-256 pinned); the desktop app
//             turns each into ONNX for the inference engine once the Python environment is there;
//   bundled   ONNX models that come with the program (also on the web, where they can be kept offline);
//   datasets  small YOLO-format datasets for validation and training (bundled ones and downloads).
import { MODEL_ROWS } from './catalog-data.js';

export const ULTRALYTICS_VERSION = '8.4.33';
const ASSETS = 'https://github.com/ultralytics/assets/releases/download';

export const FAMILY_LABELS = { yolov8: 'YOLOv8', yolov9: 'YOLOv9', yolov10: 'YOLOv10', yolo11: 'YOLO11', yolo12: 'YOLO12', yolo26: 'YOLO26' };
export const SCALE_ORDER = ['t', 'n', 's', 'm', 'b', 'c', 'l', 'e', 'x'];

/** Every downloadable model. */
export const MODELS = MODEL_ROWS.map(([id, family, task, scale, bytes, sha256]) => ({
  id, family, task, scale, bytes, sha256,
  file: `${id}.pt`,
  url: `${ASSETS}/v8.4.0/${id}.pt`,
  label: `${FAMILY_LABELS[family]}${scale}${task === 'detect' ? '' : `-${task === 'segment' ? 'seg' : task === 'classify' ? 'cls' : task}`}`,
  // Classification models take 224 px pictures; everything else 640 px.
  imgsz: task === 'classify' ? 224 : 640,
  // v10 and 26 come out end-to-end (no NMS); the others need NMS.
  end2end: family === 'yolov10' || family === 'yolo26',
}));

export const modelById = (id) => MODELS.find((m) => m.id === id) ?? null;

/** ONNX models shipped with the program (models/). */
export const BUNDLED_MODELS = [
  { id: 'yolo26n', task: 'detect', file: 'yolo26n.onnx' },
  { id: 'yolo26n-seg', task: 'segment', file: 'yolo26n-seg.onnx' },
  { id: 'yolo26n-pose', task: 'pose', file: 'yolo26n-pose.onnx' },
  { id: 'yolo26n-cls', task: 'classify', file: 'yolo26n-cls.onnx' },
  { id: 'yolo26n-obb', task: 'obb', file: 'yolo26n-obb.onnx' },
  { id: 'yolo11n', task: 'detect', file: 'yolo11n.onnx' },
];

/** Sample pictures shipped with the program (samples/images/). */
export const SAMPLE_IMAGES = [
  { file: 'bus.jpg', tasks: ['detect', 'segment', 'pose', 'classify'] },
  { file: 'zidane.jpg', tasks: ['detect', 'segment', 'pose', 'classify'] },
  { file: 'aerial.jpg', tasks: ['obb'] },
];

/** Sample videos (samples/videos/): real highway traffic (1920×1080), a shorter 1280×720 part and an upright 9:16 part of it. */
export const SAMPLE_VIDEOS = [
  { file: 'highway-traffic.mp4', id: 'highway' },
  { file: 'people-snow.mp4', id: 'snow' },
  { file: 'cats-playing.mp4', id: 'cats' },
  { file: 'bird-portrait.mp4', id: 'bird' },
];

/**
 * Datasets. `bundled`: in samples/datasets/ (web and desktop). Others download (desktop) from the
 * Ultralytics release; their data.yaml comes from catalog/datasets/.
 */
export const DATASETS = [
  { id: 'coco8', task: 'detect', bundled: true, images: 8, classes: 80 },
  { id: 'coco8-seg', task: 'segment', bundled: true, images: 8, classes: 80 },
  { id: 'coco8-pose', task: 'pose', bundled: true, images: 8, classes: 1 },
  { id: 'dota8', task: 'obb', bundled: true, images: 8, classes: 15 },
  { id: 'imagenet10', task: 'classify', bundled: true, images: 20, classes: 10 },
  { id: 'coco128', task: 'detect', bytes: 6983030, sha256: '61e5e3028863d8ffc3b81d6a514603954889f0edd5e4b44c4ce60b2da99aeb8e', images: 128, classes: 80 },
  { id: 'coco128-seg', task: 'segment', bytes: 7119623, sha256: '8219f78b7d5ec2a164b2f8bca873918c34d275bc94e3bd87cf01b15d97fe1cad', images: 128, classes: 80 },
  { id: 'mnist160', task: 'classify', bytes: 71721, sha256: 'a8f14c6cc850a17f2c280a9ef0f9dafe36efc3f42ea5af5119e62965510a5596', images: 160, classes: 10 },
  { id: 'brain-tumor', task: 'detect', bytes: 4258426, sha256: '25befcebdcc3edd223bc9f650d96446a3aca6f7e31e5f90542c1fc83d137da68', images: 1116, classes: 2 },
  { id: 'medical-pills', task: 'detect', bytes: 29952147, sha256: '63dea275a4cab59558ce198eacc30aafdf589633e50eb3749c147365d303636c', images: 115, classes: 1 },
  { id: 'signature', task: 'detect', bytes: 27625922, sha256: '5c4ba68a24f76190cfa3e2a119157af053a8bb6bb97a81dfb59ef9841b34d923', images: 178, classes: 1 },
  { id: 'african-wildlife', task: 'detect', bytes: 100545026, sha256: '00597c2aee62a2a95336aba7fd5440a8eff68827c026bb40b0af911381146b6a', images: 1504, classes: 4 },
  { id: 'dota128', task: 'obb', bytes: 33156445, sha256: '41b2c1d5a27001418c59613478297e046126726002b6ea8f3c40c94143041ba8', images: 128, classes: 15 },
  { id: 'tiger-pose', task: 'pose', bytes: 51992827, sha256: '834dd66fa14897d563d35d67ca7988af9c2331edaa8c8c96f47cd8847fe4a405', images: 263, classes: 1 },
  { id: 'crack-seg', task: 'segment', bytes: 96089865, sha256: '814b566d61e890024d15f22a3e6b14e252f781ab83f60a8d59e6684817efecdc', images: 4029, classes: 1 },
  { id: 'package-seg', task: 'segment', bytes: 108838220, sha256: 'aa8364832974349fed7d3115adc54a220003bae07e62ffde87b2a80cd5e04fbd', images: 2105, classes: 1 },
  { id: 'carparts-seg', task: 'segment', bytes: 142118627, sha256: '071f2fc627ee0ec755a175fce1db1192346e1eb9596de992c99c58783b5968b2', images: 3833, classes: 23 },
].map((d) => ({ ...d, url: d.bundled ? '' : `${ASSETS}/v0.0.0/${d.id}.zip` }));

export const datasetById = (id) => DATASETS.find((d) => d.id === id) ?? null;

/**
 * The Python environment, installed in steps (each a package of its own in Settings › Packages).
 * Python itself: python-build-standalone 3.12.16 (release 20261210), per platform, SHA-256 pinned.
 */
const PBS = 'https://github.com/astral-sh/python-build-standalone/releases/download/20261210';
export const PYTHON_BUILDS = {
  'windows-x86_64': { file: 'cpython-3.12.16+20261210-x86_64-pc-windows-msvc-install_only.tar.gz', bytes: 47669915, sha256: '837f8ea8a504336c523140a13ddb065572d31f7ed59098595b5dde1b549bc05d' },
  'linux-x86_64': { file: 'cpython-3.12.16+20261210-x86_64-unknown-linux-gnu-install_only.tar.gz', bytes: 59853981, sha256: 'd9f2542139c783f5a26c42fec82b6a3cb0b1a3bef3b3863e3db9e7d67b650122' },
  'linux-aarch64': { file: 'cpython-3.12.16+20261210-aarch64-unknown-linux-gnu-install_only.tar.gz', bytes: 47459055, sha256: '4d9a73041a0e06f8f55673fd6875920b1f7487df8e928ec1f90436c34b3d3da4' },
  'macos-aarch64': { file: 'cpython-3.12.16+20261210-aarch64-apple-darwin-install_only.tar.gz', bytes: 22862819, sha256: '09bc5cc10372eb947395743c722b3521c6e9d951cacda831522029e2d9b1ace7' },
  'macos-x86_64': { file: 'cpython-3.12.16+20261210-x86_64-apple-darwin-install_only.tar.gz', bytes: 22387571, sha256: '0a8aa09ecadf0326222b04b9231f8817cbd83f6f0969633d0d438be22e60b4a1' },
};
export const pythonBuildUrl = (file) => `${PBS}/${encodeURIComponent(file)}`;

/** PyTorch builds the installer can pick (the index pip installs from). macOS uses the default index (MPS on Apple silicon). */
export const TORCH_VARIANTS = [
  { id: 'cpu', index: 'https://download.pytorch.org/whl/cpu', approxMb: 250, os: ['windows', 'linux'] },
  { id: 'cu126', index: 'https://download.pytorch.org/whl/cu126', approxMb: 2800, os: ['windows', 'linux'] },
  { id: 'cu128', index: 'https://download.pytorch.org/whl/cu128', approxMb: 3200, os: ['windows', 'linux'] },
  { id: 'default', index: '', approxMb: 300, os: ['macos'] },
];

/** The packages of Settings › Packages, in install order. */
export const RUNTIME_PACKAGES = [
  { id: 'python', approxMb: 60, desktop: true },
  { id: 'torch', approxMb: 250, desktop: true, needs: ['python'] },
  { id: 'ultralytics', approxMb: 40, desktop: true, needs: ['python', 'torch'], pip: [`ultralytics==${ULTRALYTICS_VERSION}`, 'onnx>=1.17', 'onnxslim>=0.1.71'] },
];

export const formatBytes = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);
