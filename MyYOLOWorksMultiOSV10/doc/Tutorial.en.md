# MyYOLOWorks Tutorial

This tutorial takes about 30 minutes. It starts by finding objects in a picture with a built-in model, then tries all five tasks, processes a video and a batch of pictures, measures accuracy, compares two models and finally trains a model of your own. Menu and button names are written exactly as the program shows them. The [User's guide](UsersGuide.en.md) has the details.

> 한국어판: [튜토리얼](Tutorial.md)

## Step 1 — First start

1. Start MyYOLOWorks. The **Welcome to MyYOLOWorks** window opens.
2. Press **Run a demo**. The built-in YOLO26n model finds the people and the bus in a bus picture.

![The welcome window](images/en/02-welcome.png)

If you closed the welcome window, **Try it now** on the start page runs the same demo. The **Task demos** card on the start page has a one-click demo for every task.

![The start page](images/en/01-start.png)

## Step 2 — Reading a detection result

1. Boxes and labels (the class name and the score) are drawn on the picture.
2. Click a row in the **Results** tab on the right: the object is highlighted in the picture.
3. The **Log** panel at the bottom records the model, the number of objects and the time taken.
4. In the **Parameters** tab on the left, raise the **Confidence threshold** to 0.5. Objects with low scores disappear.

![Object detection](images/en/03-detect.png)

![Results and the log](images/en/04-results.png)

## Step 3 — The five tasks

Go back to the start page (the **Start** button) and try the **Task demos** one after another. The model and the picture change together.

| Demo | What you see |
| --- | --- |
| **Segmentation** | A mask painted in the shape of each object |
| **Pose** | 17 keypoints and the skeleton of each person |
| **Classification** | The top 5 classes for the whole picture |
| **Oriented boxes** | Rotated boxes around ships and vehicles in an aerial picture |

![Segmentation](images/en/05-segment.png)

![Pose](images/en/06-pose.png)

![Classification](images/en/07-classify.png)

![Oriented boxes](images/en/08-obb.png)

## Step 4 — Changing and inspecting the model

1. Open **Model › Choose a model** and pick **YOLO11n** among the built-in models. YOLO11 needs NMS, so the IoU threshold in **Parameters** applies.
2. Open the **Model** view tab to see the input size, the output shapes, the class names and the metadata.

![Choose a model](images/en/10-models-menu.png)

![Model information](images/en/09-model.png)

## Step 5 — Tracking and counting in a video

1. Press **Video tracking** in the **Task demos** on the start page. The sample video plays and each object gets a number.
2. In the tool row above the video, press **Count line** and draw a line on the video. Objects crossing it are counted per direction.
3. **Reset the counts** sets the numbers back to 0.
4. Try the other inputs: put an IP camera or video address in **Web address** (`https://…/clip.mp4`, `http://camera/video.mjpg`, and in the desktop app `rtsp://camera:554/stream1` too), or detect on the whole screen or one window with **Screen**.

![Video tracking](images/en/11-video.png)

## Step 6 — Many pictures at once

1. Open the **Batch** tab.
2. Press **Sample pictures**, then **Run all**.
3. The top shows the pictures, the objects found and the mean time. **Export the results** saves them as CSV or COCO JSON.

![Batch](images/en/12-batch.png)

## Step 7 — A dataset and accuracy (mAP)

1. In the **Dataset** tab, choose the built-in **coco8** dataset: its pictures appear with the ground-truth labels and the count of each class.
2. Press **Validate on it** to go to the **Validate** tab.
3. Press **Validate**. After a few seconds, mAP50, mAP50-95, the per-class results and the confusion matrix appear.

![Dataset](images/en/13-dataset.png)

![Validation](images/en/14-validate.png)

## Step 8 — Timing and comparing two models

1. In the **Benchmark** tab, choose models and backends and press **Start**. Bars show the inference time and frames per second of each backend.
2. In the **Compare** tab, choose YOLO11n as **Model B**. YOLO26n (A) and YOLO11n (B) are drawn side by side on the same picture, with the objects found by both and by only one of them.

![Benchmark](images/en/15-benchmark.png)

![Compare](images/en/16-compare.png)

## Step 9 — Installing packages (desktop app)

Training and export need Python, PyTorch and Ultralytics.

1. Open **Tools › Install and manage packages…**.
2. Choose the **PyTorch build**: CUDA if you have an NVIDIA GPU, otherwise CPU.
3. Press **Install all**. The progress appears under each row, and you can stop at any time.

![Packages](images/en/19-packages.png)

## Step 10 — Training

1. Open the **Train** tab.
2. Leave the **Starting model** at YOLO26n and the **Dataset** at coco8, and set **Epochs** to 10.
3. Press **Start training**. The losses and mAP are charted for every epoch.
4. When it is done, press **Load and try** to run the trained model on a picture.

![Training](images/en/17-train.png)

## Step 11 — Export

1. In the **Export** tab, choose the model you just trained or an installed `.pt` model as the **Source model**.
2. Choose a **Format** such as ONNX, TorchScript, OpenVINO or TFLite and press **Export**.

![Export](images/en/18-export.png)

## What next

- Download other models from YOLOv8 to YOLO26 in **Settings › Models** and compare them.
- **Settings › Inference** sets the default backend and what is shown.
- To print a result, use **File › Print…**. This tutorial and the user's guide print from the **Print** button at the top of their window.

![Settings › Models](images/en/20-models.png)
