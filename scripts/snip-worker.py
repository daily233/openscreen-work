"""One JSON path per line, one UTF-8 JSON response per image."""
import contextlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

models = Path(__file__).resolve().parent / "models"


def recognize(engine, image):
    h, w = image.shape[:2]
    if max(h, w) <= 480:
        image = cv2.resize(image, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
    h, w = image.shape[:2]
    pad = 24
    image = cv2.copyMakeBorder(image, pad, pad, pad, pad, cv2.BORDER_REPLICATE)
    result, _ = engine(image, use_cls=False)
    lines = []
    for points, text, _ in result or []:
        # Normalizing against the scaled, unpadded size also cancels the 2x zoom.
        bounds = np.clip((np.asarray(points, dtype=float) - pad) / [w, h], 0, 1)
        x, y = bounds.min(axis=0).tolist()
        right, bottom = bounds.max(axis=0).tolist()
        if right > x and bottom > y:
            lines.append(dict(text=text, box=dict(x=x, y=y, width=right-x, height=bottom-y)))
    return lines


def check(engine):
    if not engine.text_rec.session.have_key("character"):
        raise RuntimeError("Missing embedded PP-OCRv5 recognition dictionary")
    # Exercise detection and recognition on real glyphs, including a dark UI.
    for width, background in [(480, 255), (960, 0)]:
        image = np.full((144, width, 3), background, dtype=np.uint8)
        cv2.putText(image, "TEST 123", (20, 95), cv2.FONT_HERSHEY_SIMPLEX,
                    2, (255 - background,) * 3, 4, cv2.LINE_AA)
        lines = recognize(engine, image)
        if "123" not in "".join(line["text"] for line in lines).replace(" ", ""):
            raise RuntimeError(f"PP-OCRv5 recognition failed at width {width}: {lines}")
        for line in lines:
            box = line["box"]
            for axis, size in [("x", "width"), ("y", "height")]:
                if not 0 <= box[axis] < box[axis] + box[size] <= 1.000001:
                    raise RuntimeError(f"Invalid OCR bounds: {box}")


output = sys.stdout
with contextlib.redirect_stdout(sys.stderr):
    engine = RapidOCR(
        det_model_path=str(models / "ch_PP-OCRv5_mobile_det.onnx"),
        rec_model_path=str(models / "ch_PP-OCRv5_mobile_rec.onnx"),
        # RapidOCR 1.4.4 also uses adaptive detector buckets in max mode.
        max_side_len=1280,
        det_limit_side_len=1280,
        det_limit_type="max",
        det_unclip_ratio=1.6,
        det_box_thresh=0.5,
        text_score=0.5,
        intra_op_num_threads=4,
        inter_op_num_threads=1,
    )
    if "--check" in sys.argv:
        check(engine)
        sys.exit(0)

    for request in sys.stdin.buffer:
        try:
            image = cv2.imdecode(np.fromfile(json.loads(request), dtype=np.uint8), 1)
            lines = recognize(engine, image)
            print(json.dumps(lines), file=output, flush=True)
        except Exception:
            print("null", file=output, flush=True)
