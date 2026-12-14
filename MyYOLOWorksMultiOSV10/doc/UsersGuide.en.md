# MyYOLOWorks User's Guide

MyYOLOWorks is a program for trying out YOLO models. With YOLOv8, YOLOv9, YOLOv10, YOLO11, YOLO12 and YOLO26 models it runs **object detection, instance segmentation, pose estimation, classification and oriented boxes** on pictures, picture folders, videos and the camera. It also tracks and counts objects in videos, measures accuracy (mAP) on a dataset, times backends and models, compares two models side by side, trains models and exports them to other formats. The desktop app (Windows, macOS, Linux) and the web version show the same screens.

Models run inside the program in ONNX format, so everything works right after installation. Training, model downloads, export to other formats and Ultralytics-style validation use Python, PyTorch and Ultralytics, which the desktop app installs by itself (**Settings › Packages**).

This guide follows the order in which you do things. Menu and button names are written exactly as the program shows them (for example, **Model › Choose a model** is "Choose a model" in the "Model" menu). Shortcuts are given for Windows and Linux; on macOS use `Cmd` instead of `Ctrl`. If you are new, follow the [tutorial](Tutorial.en.md) first.

> 한국어판: [사용 설명서](UsersGuide.md)

## Getting started

### Installation

| Platform | Installer | Notes |
| --- | --- | --- |
| Windows | `MyYOLOWorks-Setup-<version>.exe` | Choose the installer language (한국어 or English) and where shortcuts go |
| macOS | `MyYOLOWorks-<version>.dmg` | The first time you open the camera view, macOS asks for camera access |
| Linux | `.deb` · `.rpm` · `.AppImage` | |
| Web | `MyYOLOWorks-Web-<version>.zip` | Unzip it and put it on any web server |

If an earlier MyYOLOWorks is installed, the Windows installer asks whether to remove it completely and install again. It then asks whether to delete the earlier user data: settings, recent files, installed packages, downloaded models and datasets, training and validation results, and window positions. Choose **No** to keep that data; only the preferences go back to their defaults.

### First start

At the first start the **Welcome to MyYOLOWorks** window opens. **Run a demo** shows a detection demo with a built-in model right away, and **Open the tutorial** opens the tutorial document. Turn off **Show this window at start** at the bottom of the window and it no longer appears; you can turn it back on in **Settings › Start page**.

![The welcome window](images/en/02-welcome.png)

### The start page

Besides the program card (User's guide, Tutorial document, the Help menu and **Try it now**), the start page has these cards:

| Card | What it does |
| --- | --- |
| **Quick actions** | Open pictures, a video, the camera, a folder, a dataset or a model |
| **Recent files** | Pictures, videos, models and folders opened recently. The button at the right of a row removes it from the list |
| **Task demos** | One-click demos: detection, segmentation, pose, classification, oriented boxes, an NMS model, video tracking, the camera, validation and the benchmark |
| **YOLO versions** | The six versions from YOLOv8 to YOLO26. Click one to open the model list of that version |
| **Screen change effect** · **Moving background** | The 3D effect when the screen changes, and the start page background |

Drag a card by its title row to move it, and drag its corner to resize it. Choose which cards appear in **Settings › Start page**. To come back to the start page, use the **Start** button at the left of the menu bar or **File › Start page** (`Ctrl+Shift+H`).

![The start page](images/en/01-start.png)

### The window

| Area | Contents |
| --- | --- |
| Menu bar | The **File · View · Model · Tools · Help** menus. At the right end, the left, right and bottom panel buttons |
| Toolbar | The commands every view shares. It is never cut off, even in a narrow window (table below) |
| View tabs | **Picture · Video · Batch · Dataset · Validate · Train · Benchmark · Compare · Export · Model** (`Alt+1` to `Alt+9`) |
| Left panel | **Model** (the current model and choosing one) · **Parameters** (thresholds and display) · **Classes** (which classes to find) |
| Right panel | **Results** (the objects found) · **Statistics** (counts per class, score distribution) · **Info** (the picture and the timing) |
| Bottom panel | **Log**: what happened. **Copy the log** · **Clear the log** |
| Status bar | Notices, the current model, the backend, progress |

The toolbar holds the commands used in every view; a view's own bar keeps only the buttons that view alone has. A button with an arrow (▾) opens a list of related choices.

| Toolbar button | What it does |
| --- | --- |
| **Open** ▾ | Opens what the view in front works on (a picture, a video, pictures for Batch, a dataset, a model; `Ctrl+O`). The arrow's list offers a picture, paste, a picture folder, a video, a web address, a camera, screen capture, a dataset, a model file, the sample pictures, the sample videos and recent items |
| **Model** ▾ · backend ▾ | Chooses the model and the inference backend |
| **Run** · **Stop** · **Before the run** | Starts, stops and clears the work of the view in front (detection, Batch, Validate, Benchmark, Train, Export) |
| Zoom · **Fit** ▾ | The scale of pictures and videos and how they fit |
| **Export** · copy · print | Saves the result of the view in front (a picture's result formats, Batch's table, Validate's CSV, the video's current frame) |

| View | Buttons left on its bar |
| --- | --- |
| Picture · Compare | **Sample pictures** ▾ (Compare also chooses model B) |
| Video | Play · pause · one frame, **Tracking**, **Count** ▾ (draw a line · draw a zone · reset the counts), save the current frame |
| Batch | **Add** ▾ (picture files · a folder · the sample pictures), clear the list |
| Benchmark · Train · Export | Their own settings buttons (Run and Stop are on the toolbar) |

## Models

### Built-in models and choosing a model

The program includes YOLO26n models for all five tasks (detection, segmentation, pose, classification, oriented boxes) and the YOLO11n detection model. **Model › Choose a model** (or the model button in the toolbar, or the model name in the status bar) shows the built-in models, the installed models and recent model files in one menu.

![The Choose a model menu](images/en/10-models-menu.png)

**Model › Open a model file…** (`Ctrl+M`) opens an ONNX file (`.onnx`) directly. In the desktop app, opening PyTorch weights (`.pt`) converts them to ONNX first. On the web, a model you open stays in the browser's storage and loads again from **My models (this browser)** in **Settings › Models**.

### Supported models

| Version | Tasks | Output |
| --- | --- | --- |
| YOLOv8 | Detection · segmentation · pose · classification · oriented boxes | Needs NMS |
| YOLOv9 | Detection · segmentation | Needs NMS |
| YOLOv10 | Detection | No NMS (end-to-end) |
| YOLO11 | Detection · segmentation · pose · classification · oriented boxes | Needs NMS |
| YOLO12 | Detection · segmentation · pose · classification · oriented boxes | Needs NMS |
| YOLO26 | Detection · segmentation · pose · classification · oriented boxes | No NMS (end-to-end) |

The program reads the metadata and the output shapes of a model file and works out the task and the output layout by itself. For models that need NMS it runs NMS with the IoU threshold from **Parameters**; end-to-end models' results are used as they are.

### Model information

The **Model** view shows the current model's task, version, input size, output layout, class names, the names, shapes and types of its inputs and outputs, its operator types and its metadata. **Copy the information** copies all of it as text.

![Model information](images/en/09-model.png)

### Inference backend

In **Model › Inference backend**, choose among WebAssembly (CPU), WebGPU, WebGL and WebNN, whichever this computer can use. If the chosen backend cannot load the model, the program runs it on WebAssembly and the status bar says **Running on another backend**. The **Benchmark** view measures which one is faster.

## Finding objects in pictures

### Opening a picture

Open a picture with **Open** on the toolbar (`Ctrl+O`) or **File › Open pictures…**, by dropping it on the window, or with **Paste a picture** (`Ctrl+V`). Opening a picture never runs the model: press **Run** (`F5`). Changing or loading a model never runs it by itself: the previous result is cleared, and **Run** runs the new model. To clear the result and go back to the plain picture, press **Before the run** (`Shift+F5`) on the toolbar or in the **View** menu. A picture is shown in its own proportions, fitted to the window, and fitted again when the window or a panel changes size. Choose how it is fitted with the arrow beside the **Fit** button on the toolbar (or **View › Fit**, or the picture's right-click menu).

| Fit | What you see |
|---|---|
| **Fit to the view (proportions kept)** | The default. All of the picture, in its own proportions, inside the window |
| **Fit the width** | The picture is as wide as the window; drag to see what goes past the top or bottom |
| **Fit the height** | The picture is as tall as the window; drag to see what goes past the sides |
| **Fill the view** | Fills the window in its own proportions; the edges are cut |
| **Stretch** | Fills the window exactly, proportions not kept |
| **Actual size (100%)** | One picture pixel to one screen pixel |

The **Fit** button shows the icon of the fit in use; pressing it (`Ctrl+0`) drops the zoom and the move and shows the picture that way again. The choice is kept, for new pictures and for the **Compare** view too. Zoom with the mouse wheel, and drag to move it once zoomed in (**Actual size (100%)** `Ctrl+1`).

![Object detection](images/en/03-detect.png)

### Reading the results

**Results** in the right panel lists the objects found, best score first. Click a row to highlight the object in the picture, or click an object in the picture to select its row. **Statistics** shows the counts per class and the score distribution; **Info** shows the picture size and the preprocessing, inference and postprocessing times. The **Log** panel at the bottom adds a line for every run.

![The result list and the log](images/en/04-results.png)

### Results per task

| Task | Drawn on the picture | Result list |
| --- | --- | --- |
| Detection | Boxes and labels | Class, score, box size |
| Segmentation | Boxes and object-shaped masks | Class, score, box size |
| Pose | Person boxes, 17 keypoints and the skeleton | Visible keypoints |
| Classification | Bars of the top 5 classes | Class and probability |
| Oriented boxes | Rotated boxes | Class, score, angle |

![Instance segmentation](images/en/05-segment.png)

![Pose estimation](images/en/06-pose.png)

![Classification](images/en/07-classify.png)

![Oriented boxes](images/en/08-obb.png)

### Parameters

**Parameters** in the left panel adjusts the results. With **Run again on change** turned on, changing a value runs the model again at once.

| Setting | Meaning |
| --- | --- |
| **Confidence threshold** | Objects scoring lower are dropped (default 0.25) |
| **IoU threshold (NMS)** | Boxes of the same class that overlap this much are reduced to one (default 0.7) |
| **Max objects** | The most objects kept for one picture |
| **Class-agnostic NMS** | Overlapping boxes are reduced to one even when their classes differ |
| **Show** | Turns boxes, labels, scores, masks, keypoints, the skeleton, track numbers, trails and the ground truth on or off. **Select all** and **Deselect all** below turn them all on or off at once |
| **Line width** · **Label size** · **Mask opacity** · **Keypoint threshold** | How the drawing looks |

The **Classes** tab lets you pick the classes to find and hide the rest. **Select all** turns every class on; **Deselect all** turns them all off so you can turn on just the ones you need. **Found only** keeps the classes found in the current picture.

### Saving and printing results

**File › Export** saves the results as **Result picture (PNG)**, **JSON (all results)**, **CSV (table)**, **YOLO labels (.txt)** or **COCO JSON**. **Copy the results (JSON)** (`Ctrl+Shift+C`) copies them to the clipboard. **File › Print…** (`Ctrl+P`) opens a separate print window where you choose the printer and the paper, look at the preview and print.

![The print window](images/en/24-print.png)

## Videos and the camera

The **Video** view takes the inputs below. Opening a video only shows it (a file stops on its first frame); the model does not run. Press **Run** on the toolbar (`F5`): while the video plays, the model runs on every frame (or as many frames as it can keep up with). **Before the run** (`Shift+F5`) stops the detection and clears the results. **Show** on the bar, or the **Fit** arrow on the toolbar, chooses how the video fills the view: the same six ways as pictures (fit to the view, fit the width, fit the height, fill, stretch, actual size). The video's choice is kept apart from the pictures'. The mouse wheel zooms. Try it at once with the **Sample videos** (a highway at 1080p, people walking in a snowstorm, two cats playing, an upright bird) on the empty view. The sample videos come with the web version and the sources only, not with the installer (an installed program does not show them).

Choose it in the toolbar's **Open** ▾ list (or the **File** menu).

| Item | Input | Web | Desktop app |
| --- | --- | --- | --- |
| **Open a video** (`Ctrl+Shift+O`) | MP4, WebM, MOV, MKV, M4V, OGV files | ○ | ○ |
| | AVI, WMV, FLV, MPG, TS, M2TS, 3GP, VOB, MXF and more | | ○ (decoder) |
| **Web address** | A video file on the web (`https://…/clip.mp4`) | ○ ¹ | ○ |
| | An IP camera's MJPEG stream (`http://camera/video.mjpg`) | ○ ¹ | ○ |
| | A camera's still-picture address (`…/snapshot.jpg`, read again and again) | ○ ¹ | ○ |
| | HLS (`….m3u8`) and DASH (`….mpd`) broadcasts | when the browser plays them | ○ (decoder) |
| | RTSP, RTMP, UDP, SRT and RTP streams (`rtsp://camera:554/stream1`) | | ○ (decoder) |
| **Camera** | A camera on the computer (you pick one when there are several) | ○ | ○ |
| **Screen** | The whole screen or one window (the system asks which) | ○ | ○ |

¹ On the web the site or camera has to let other pages read it. The desktop app reads through its own built-in server, so it has no such limit.

The **decoder** reads the formats and streams the desktop app cannot play, with Python, and hands over the frames. It comes with Python and Ultralytics from **Settings › Packages**. The address window remembers the last 10 addresses and offers them in a list. An address without a scheme such as `http://` opens as `https://`.

- **Object tracking (video)**: the same object keeps the same number from frame to frame, and its trail is drawn. The tracking threshold and how many frames a lost object is kept are set in **Parameters**.
- **Count line**: draw a line on the video and the objects crossing it are counted per direction (in and out).
- **Zone**: draw a polygon and the number of objects inside it is shown per class.
- **Reset the counts** sets the numbers back to 0; **Save this frame** saves the current frame as a picture.

![The video view](images/en/11-video.png)

## Many pictures at once

The **Batch** view processes several pictures or a whole folder one after another. Fill the list with **Add pictures**, **Add a folder** or **Sample pictures**, then press **Run all**. Each picture shows the objects found and the time, and the top of the view sums up **Pictures**, **Objects found**, **Mean time** and **Errors**. Click a picture to open it in the picture view. **Export the results** saves all the results as CSV, JSON, YOLO labels or COCO JSON.

![Batch](images/en/12-batch.png)

## Datasets

The **Dataset** view browses a YOLO-format dataset (`data.yaml` with `images/` and `labels/` folders, or class folders for classification). The program includes coco8, coco8-seg, coco8-pose, dota8 and imagenet10, and in the desktop app **Settings › Datasets** downloads larger ones such as coco128 and medical, signature, wildlife and crack datasets. Open your own dataset with **Open a folder…**.

The ground-truth labels are drawn on each picture, and a bar chart shows the count of each class. **Validate on it** and **Train on it** go to those views with this dataset already chosen.

![Dataset](images/en/13-dataset.png)

## Validation (mAP)

The **Validate** view runs the current model on a dataset and measures its accuracy. Choose the dataset and the split (train or val) and press **Validate**.

- **Engine**: **In the program (ONNX)** computes everything in this program (the web version too). **Ultralytics (Python)** computes it with Ultralytics in the desktop app and shows both results side by side.
- Results: precision (P), recall (R), mAP50 and mAP50-95 (for segmentation also on masks, for pose also on keypoint OKS), plus the **Per class**, **Confusion matrix**, **Curves** (precision-recall and per-confidence curves) and **Per picture** tabs.
- **Save as CSV** saves the per-class results.

![Validation results](images/en/14-validate.png)

## Benchmark

The **Benchmark** view measures preprocessing, inference and postprocessing times (ms) and frames per second for each combination of model and backend. Choose the models and backends, set the **Warm-up runs** and **Runs**, then press **Start**. The results appear as a table and a bar chart. Backends this computer cannot use are marked **Not available on this computer**.

![Benchmark](images/en/15-benchmark.png)

## Comparing two models

The **Compare** view runs the current model (A) and **Model B** on the current picture and draws them side by side. Below are the objects each model found, **Found by both**, **Only A** and **Only B**, the **Mean IoU** and each model's time. For example, compare YOLO26n (no NMS) with YOLO11n (needs NMS) on the same picture.

![Comparing two models](images/en/16-compare.png)

## Training

The **Train** view trains a model with Ultralytics in the desktop app. When packages are missing, the **Packages needed** button takes you to **Settings › Packages**.

| Setting | Meaning |
| --- | --- |
| **Starting model** | The model to start from (pretrained weights). With **Train from scratch** only its structure is used, without the weights |
| **Dataset** | A built-in or installed dataset, or your own `data.yaml` |
| **Epochs** · **Batch size** · **Image size** | How long and how large |
| **Device** | Automatic, CPU or GPU |
| **Optimizer** · **Learning rate** · **Early-stop patience** | How it learns |
| **Mosaic augmentation** · **Left-right flip** · **Cache pictures in memory** · **Mixed precision (AMP)** | Augmentation and speed |
| **Export to ONNX when done** | Converts the best weights to ONNX at the end |

Press **Start training**: the losses and mAP of every epoch are drawn as charts, with the time left. **Stop** stops at any time. When it is done, **Load and try** loads the trained model right away, and **Open the result folder** opens the folder with the weights and the charts.

![Training](images/en/17-train.png)

## Export

The **Export** view in the desktop app converts a PyTorch model (`.pt`) to another format: ONNX, TorchScript, OpenVINO, TFLite, TF SavedModel, CoreML, NCNN or TensorRT. Pick the **Source model** from the list or with **Choose a .pt file…**, set the **Format**, the image size, **FP16 (half precision)**, **Dynamic input size**, **Simplify the graph**, the **ONNX opset** and **Include NMS**, then press **Export**. A model exported to ONNX can be loaded at once.

![Export](images/en/18-export.png)

## Installing packages (desktop app)

Training, export, Ultralytics validation and model downloads need a Python environment. In **Tools › Install and manage packages…** or **Settings › Packages**, install these one by one or all together with **Install all**.

| Package | Contents |
| --- | --- |
| **Python 3.12** | The program's own Python (installed in your user folder; the system is not changed) |
| **PyTorch** | In **PyTorch build**, choose CPU (about 250 MB), CUDA 12.6 or 12.8 (NVIDIA GPUs) or the macOS default (MPS). If there is a GPU, its name is shown |
| **Ultralytics** | The YOLO training, validation and export library, with the ONNX tools |

Each row has **Install**, **Reinstall** and **Remove**, with the progress and the downloaded size below it. An installation can be stopped at any time. Switch **Python** to **My own** to use a Python you already have. With **Install when needed without asking** turned on, missing packages are installed when you start training or another job that needs them.

![Settings › Packages](images/en/19-packages.png)

## Managing models and datasets

**Settings › Models** shows every official model from YOLOv8 to YOLO26, filtered by version and task. **Install** downloads the weights and converts them to ONNX; **Weights only** downloads just the weights. Installed models can be loaded with **Load**, reinstalled with **Reinstall** and removed with **Remove**. Downloaded files are checked with SHA-256. On the web, the page shows the built-in models and the models you opened, and **Keep offline** stores the models and the engine files in the browser so they work without the internet.

![Settings › Models](images/en/20-models.png)

**Settings › Datasets** shows the built-in datasets and the ones you can download (size, pictures, classes), with **Download**, **Reinstall**, **Remove** and **Open the folder**.

![Settings › Datasets](images/en/21-datasets.png)

## Settings

The tabs of **Tools › Settings…** (`Ctrl+,`):

| Tab | Contents |
| --- | --- |
| **General** | Language, asking before removing, the status bar clock, loading the last model again |
| **Start page** | Showing the start page and the welcome window at start, which cards appear, how many recent files |
| **Theme** | Light and dark themes and your own theme |
| **Font** | Font, size, weight and style |
| **Background** | The moving background, a background picture and how it fits, opacity |
| **Screen change** · **Popups** | The 3D screen change effect, the effect when a popup opens, and their speed |
| **Inference** | Backend, running again on change, class-agnostic NMS, what is shown, object tracking |
| **Packages** · **Models** · **Datasets** | See the chapters above |
| **Recent** | The recent files and folders |
| **Shortcuts** | Every shortcut |

![Settings › Inference](images/en/22-inference.png)

![Settings › Theme](images/en/23-appearance.png)

You can also change the language with the flag button in the toolbar or **Switch language** (`Ctrl+Shift+L`).

## The document window

**Help › User's guide** (`F1`) and the **Tutorial document** each open in a window of their own. The bar at the top of the window has:

| Item | What it does |
| --- | --- |
| **Go to chapter** | Jumps to the chosen chapter |
| **Find in document** | Finds and highlights a word (`Ctrl+F`, next `Enter`, previous `Shift+Enter`) |
| **Text size** | Makes the text smaller or larger, from 70% to 200% (`Ctrl+-` · `Ctrl++`). Click the number in the middle to go back to 100% |
| 한국어 · English | Changes the document's language |
| **Print** | Opens the program's print window, a separate window (`Ctrl+P`) |
| **Open in browser** | Opens the same document in your web browser |

![The document window](images/en/25-guide.png)

**Print** opens the same separate print window as printing a result, with the guide laid out on pages of the chosen paper. Choose the printer and copies, the paper, orientation and margins, the **Scale**, the header and footer and their text, then print. Pictures and tables are never cut between pages, and a heading stays on the page with what follows it.

![Printing the guide](images/en/26-guide-print.png)

## Web and desktop app

| Feature | Web | Desktop app |
| --- | --- | --- |
| Pictures, folders, videos, camera, screen, the five tasks, tracking and counting | ○ | ○ |
| Videos, MJPEG and still pictures from a web address | ○ (sites that allow it) | ○ |
| RTSP, RTMP, UDP, SRT, HLS; AVI, WMV, FLV and more | | ○ (decoder) |
| Batch, datasets, validation (in the program), benchmark, compare | ○ | ○ |
| Opening your own ONNX models | ○ (kept in the browser) | ○ |
| Opening `.pt` models, downloading models | | ○ |
| Training, export, Ultralytics validation | | ○ |
| Installing packages automatically | | ○ |
| Popup windows | Windows inside the page | Separate OS windows |

The desktop app can run several times at once; each start opens one more window.

## Shortcuts

| Shortcut | Command |
| --- | --- |
| `Ctrl+O` | Open (what the view in front works on) |
| `Ctrl+Shift+O` | Open a video |
| `Ctrl+M` | Open a model file |
| `Ctrl+R` | Recent files |
| `Ctrl+S` | Save the result picture (PNG) |
| `Ctrl+P` | Print |
| `Ctrl+Shift+C` | Copy the results (JSON) |
| `F5` | Run |
| `Shift+F5` | Before the run |
| `Ctrl+=` · `Ctrl++` | Zoom in |
| `Ctrl+-` | Zoom out |
| `Ctrl+0` | Fit again |
| `Ctrl+1` | Actual size (100%) |
| `Ctrl+,` | Settings |
| `Ctrl+Shift+L` | Switch language |
| `Ctrl+Shift+1` | Left panel |
| `Ctrl+Shift+2` | Right panel |
| `Ctrl+J` | Log panel |
| `Ctrl+Shift+H` | Start page |
| `Ctrl+Shift+B` | Change moving background |
| `F1` | User's guide |
| `Alt+1` to `Alt+9` | The Picture, Video, Batch, Dataset, Validate, Train, Benchmark, Compare and Export views |
| `Ctrl+Q` | Exit |

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The model finds nothing | Lower the **Confidence threshold**, and check in the **Classes** tab that the classes are not turned off |
| Several overlapping boxes | Lower the **IoU threshold (NMS)** (for models that need NMS) |
| Slow | Compare the backends in the **Benchmark** view and choose the fastest. For training on the desktop, use the CUDA build of PyTorch |
| WebGPU cannot be chosen | This computer or browser does not support it. The model runs on WebAssembly |
| The train button asks for packages | Press **Install all** in **Settings › Packages** |
| A package installation fails | Check the internet connection, press **Check again**, then **Reinstall**. The log panel has the details |
| The camera shows nothing | Check that no other program is using the camera and that camera access is allowed |
| A web address "does not let other pages read" | The site blocks reading from other pages. Open it in the desktop app |
| An RTSP address does not open | Check the address, the port, and the user name and password (`rtsp://name:password@camera/…`). It gives up after 15 seconds without an answer |
| "has to be read by the decoder" | Install Python and Ultralytics in **Settings › Packages** |
