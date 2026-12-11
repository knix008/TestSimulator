"""MyYOLOWorks video decoder: reads a video the program's own player cannot (RTSP, RTMP, UDP, SRT, HLS, DASH
streams; AVI, MKV, WMV, FLV, MPEG-TS and other files) with OpenCV and writes its frames to stdout as JPEG,
each one after its length (4 bytes, big-endian). A file plays at its own speed and starts over at its end
when asked to loop; a live stream goes as fast as it comes. Exits when the reader goes away.

    python yoloworks_decode.py <file or address> [loop: 0|1]

Errors go to stderr as one line starting with a code: NO_OPENCV, OPEN_FAILED, NO_FRAMES.
"""
import os
import struct
import sys
import time


def main() -> int:
    if len(sys.argv) < 2:
        sys.stderr.write("OPEN_FAILED no source\n")
        return 2
    source = sys.argv[1]
    loop = len(sys.argv) > 2 and sys.argv[2] == "1"
    # RTSP over TCP: far fewer broken frames than UDP through routers and VPNs.
    os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
    try:
        import cv2  # noqa: PLC0415 - only needed here, and its absence is reported
    except Exception as error:  # noqa: BLE001
        sys.stderr.write(f"NO_OPENCV {error}\n")
        return 3
    # An address that does not answer gives up after 15 s rather than hanging (OpenCV 4.5.2 and later).
    params = []
    for name in ("CAP_PROP_OPEN_TIMEOUT_MSEC", "CAP_PROP_READ_TIMEOUT_MSEC"):
        if hasattr(cv2, name):
            params += [int(getattr(cv2, name)), 15000]
    try:
        capture = cv2.VideoCapture(source, cv2.CAP_FFMPEG, params)
    except Exception:  # noqa: BLE001 - an older OpenCV without the parameter list
        capture = cv2.VideoCapture(source, cv2.CAP_FFMPEG)
    if not capture.isOpened() and "://" not in source:
        capture = cv2.VideoCapture(source)
    if not capture.isOpened():
        sys.stderr.write(f"OPEN_FAILED {source}\n")
        return 4
    fps = capture.get(cv2.CAP_PROP_FPS) or 0
    count = capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    # A stream has no frame count; a file (local or on the web) has one and plays at its own speed.
    live = count <= 0
    step = 1.0 / fps if not live and 0 < fps < 240 else 0.0
    out = sys.stdout.buffer
    quality = [int(cv2.IMWRITE_JPEG_QUALITY), 85]
    start = time.perf_counter()
    shown = 0
    total = 0
    while True:
        ok, frame = capture.read()
        if not ok:
            if loop and not live and shown > 0:
                capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
                start = time.perf_counter()
                shown = 0
                continue
            break
        ok, jpeg = cv2.imencode(".jpg", frame, quality)
        if not ok:
            continue
        data = jpeg.tobytes()
        try:
            out.write(struct.pack(">I", len(data)))
            out.write(data)
            out.flush()
        except (BrokenPipeError, OSError):
            return 0
        shown += 1
        total += 1
        if step:
            wait = start + shown * step - time.perf_counter()
            if wait > 0:
                time.sleep(wait)
    capture.release()
    if total == 0:
        sys.stderr.write(f"NO_FRAMES {source}\n")
        return 5
    return 0


if __name__ == "__main__":
    sys.exit(main())
