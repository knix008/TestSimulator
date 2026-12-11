"""MyYOLOWorks worker: one job (train, val, export) run with Ultralytics in the program's Python.

The program (src-tauri/src/pyenv.rs) starts it as ``python -u yoloworks_worker.py <job.json>`` and reads
its standard output, one JSON object per line:

    {"type": "log", "text": "...", "level": "info" | "warn" | "error"}
    {"type": "progress", "text": "...", "fraction": 0.4}
    {"type": "epoch", "epoch": 3, "epochs": 10, "metrics": {"train/box_loss": 1.2, "metrics/mAP50(B)": 0.41, ...}}
    {"type": "result", "result": {...}}
    {"type": "error", "message": "...", "detail": "traceback"}

Anything else Ultralytics prints goes to standard error, which the program shows in its Log panel.
The job file holds the job's fields (see the views: src/views/train.js, validate.js, export.js) plus
``runs_dir`` and ``models_dir`` (where results and converted models go).
"""

import json
import math
import os
import shutil
import sys
import traceback

_STDOUT = sys.stdout
# Everything printed by the libraries goes to standard error; standard output is only our events.
sys.stdout = sys.stderr


def emit(kind, **fields):
    fields["type"] = kind
    _STDOUT.write(json.dumps(fields, default=_plain, ensure_ascii=False) + "\n")
    _STDOUT.flush()


def _plain(value):
    """Numbers from torch / numpy, paths and the like as JSON."""
    try:
        if hasattr(value, "item"):
            return value.item()
        if hasattr(value, "tolist"):
            return value.tolist()
    except Exception:  # noqa: BLE001 - anything else becomes text
        pass
    return str(value)


def number(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def clean_metrics(values):
    out = {}
    for key, value in (values or {}).items():
        v = number(value)
        if v is not None:
            out[str(key)] = round(v, 6)
    return out


def device_of(job):
    device = str(job.get("device") or "auto")
    if device == "auto":
        return None
    if device == "cuda":
        return 0
    return device


def model_for(path):
    from ultralytics import YOLO

    return YOLO(path)


# ───────────────────────── train


def train(job):
    model = model_for(job["model"])
    epochs = int(job.get("epochs") or 10)
    emit("progress", text=f"{os.path.basename(str(job['model']))} → {os.path.basename(str(job['data']))}", fraction=0.0)

    def on_train_epoch_start(trainer):
        emit("progress", text=f"epoch {trainer.epoch + 1} / {trainer.epochs}", fraction=trainer.epoch / max(1, trainer.epochs))

    def on_fit_epoch_end(trainer):
        metrics = {}
        try:
            metrics.update(trainer.label_loss_items(trainer.tloss, prefix="train"))
        except Exception:  # noqa: BLE001 - a trainer without loss names
            pass
        metrics.update(trainer.metrics or {})
        for i, group in enumerate(getattr(trainer.optimizer, "param_groups", [])[:1]):
            metrics[f"lr/pg{i}"] = group.get("lr")
        emit("epoch", epoch=trainer.epoch + 1, epochs=trainer.epochs, metrics=clean_metrics(metrics))

    model.add_callback("on_train_epoch_start", on_train_epoch_start)
    model.add_callback("on_fit_epoch_end", on_fit_epoch_end)
    args = dict(
        data=job["data"],
        epochs=epochs,
        imgsz=int(job.get("imgsz") or 640),
        batch=int(job.get("batch") or 8),
        workers=int(job.get("workers") or 0),
        optimizer=str(job.get("optimizer") or "auto"),
        lr0=float(job.get("lr0") or 0.01),
        patience=int(job.get("patience") or 50),
        cache=bool(job.get("cache")),
        amp=bool(job.get("amp", True)),
        mosaic=float(job.get("mosaic", 1.0)),
        fliplr=float(job.get("fliplr", 0.5)),
        project=job.get("runs_dir"),
        name=job.get("name") or "train",
        exist_ok=False,
        plots=True,
        verbose=True,
    )
    device = device_of(job)
    if device is not None:
        args["device"] = device
    model.train(**args)
    trainer = model.trainer
    save_dir = str(trainer.save_dir)
    best = str(trainer.best) if os.path.exists(str(trainer.best)) else str(trainer.last)
    result = {"best": best, "save_dir": save_dir, "metrics": clean_metrics(getattr(trainer, "metrics", {}) or {})}
    if job.get("export_onnx"):
        emit("progress", text="ONNX…", fraction=1.0)
        onnx = model_for(best).export(format="onnx", imgsz=args["imgsz"], simplify=True)
        result["onnx"] = str(onnx)
    emit("result", result=result)


# ───────────────────────── val


def val(job):
    model = model_for(job["model"])
    emit("progress", text=f"{os.path.basename(str(job['model']))} · {job.get('split') or 'val'}", fraction=None)
    args = dict(
        data=job["data"],
        split=job.get("split") or "val",
        imgsz=int(job.get("imgsz") or 640),
        batch=int(job.get("batch") or 8),
        conf=float(job.get("conf") or 0.001),
        iou=float(job.get("iou") or 0.7),
        project=job.get("runs_dir"),
        name="val",
        plots=True,
        verbose=True,
    )
    device = device_of(job)
    if device is not None:
        args["device"] = device
    results = model.val(**args)
    metrics = clean_metrics(getattr(results, "results_dict", {}) or {})
    speed = clean_metrics(getattr(results, "speed", {}) or {})
    per_class = []
    box = getattr(results, "box", None)
    names = getattr(results, "names", {}) or {}
    if box is not None and hasattr(box, "ap_class_index"):
        try:
            for i, cls in enumerate(list(box.ap_class_index)):
                p, r, ap50, ap = box.class_result(i)
                per_class.append({"class": int(cls), "name": names.get(int(cls), str(cls)), "p": number(p), "r": number(r), "map50": number(ap50), "map": number(ap)})
        except Exception:  # noqa: BLE001 - a result without per-class values
            per_class = []
    emit("result", result={"metrics": metrics, "speed": speed, "per_class": per_class, "save_dir": str(getattr(results, "save_dir", ""))})


# ───────────────────────── export


def export(job):
    source = str(job["model"])
    model = model_for(source)
    fmt = str(job.get("format") or "onnx")
    emit("progress", text=f"{os.path.basename(source)} → {fmt}", fraction=None)
    args = dict(format=fmt, imgsz=int(job.get("imgsz") or 640))
    for key in ("half", "dynamic", "simplify", "nms"):
        if key in job and job[key] is not None:
            args[key] = bool(job[key])
    if job.get("opset"):
        args["opset"] = int(job["opset"])
    path = str(model.export(**args))
    if job.get("into_models") and fmt == "onnx":
        target_dir = job.get("models_dir")
        os.makedirs(target_dir, exist_ok=True)
        stem = os.path.splitext(os.path.basename(source))[0]
        target = os.path.join(target_dir, f"{stem}.onnx")
        shutil.move(path, target)
        path = target
    emit("result", result={"path": path, "format": fmt})


# ───────────────────────── info (the versions and the devices)


def info(job):
    import torch
    import ultralytics

    emit(
        "result",
        result={
            "python": sys.version.split()[0],
            "torch": torch.__version__,
            "ultralytics": ultralytics.__version__,
            "cuda": bool(torch.cuda.is_available()),
            "devices": [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())] if torch.cuda.is_available() else [],
            "mps": bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available()),
        },
    )


JOBS = {"train": train, "val": val, "export": export, "info": info}


def main(argv):
    if len(argv) < 2:
        emit("error", message="usage: yoloworks_worker.py <job.json>")
        return 2
    with open(argv[1], encoding="utf-8") as handle:
        job = json.load(handle)
    run = JOBS.get(job.get("kind"))
    if run is None:
        emit("error", message=f"unknown job {job.get('kind')!r}")
        return 2
    try:
        run(job)
    except KeyboardInterrupt:
        emit("error", message="cancelled")
        return 1
    except Exception as error:  # noqa: BLE001 - every failure goes back to the program
        emit("error", message=f"{type(error).__name__}: {error}", detail=traceback.format_exc())
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
