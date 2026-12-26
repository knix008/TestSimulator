# The two networks

Both come unchanged from the [OpenCV model zoo](https://github.com/opencv/opencv_zoo) and are built into the camera program.

| File | What it does | Licence | SHA-256 |
|---|---|---|---|
| `yunet.onnx` | finds faces (YuNet, `face_detection_yunet_2023mar.onnx`) | MIT, [yunet.LICENSE](yunet.LICENSE) | `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4` |
| `sface.onnx` | turns a face into 128 numbers (SFace, `face_recognition_sface_2021dec.onnx`) | Apache 2.0, [sface.LICENSE](sface.LICENSE) | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |
