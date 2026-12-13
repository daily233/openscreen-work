"""One JSON path per line, one UTF-8 JSON response per image."""
import contextlib
import json
import sys

import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

output = sys.stdout
with contextlib.redirect_stdout(sys.stderr):
    engine = RapidOCR(intra_op_num_threads=4, inter_op_num_threads=1)
    if "--check" in sys.argv:
        engine(np.full((80, 320, 3), 255, dtype=np.uint8))
        sys.exit(0)

    for request in sys.stdin.buffer:
        try:
            image = cv2.imdecode(np.fromfile(json.loads(request), dtype=np.uint8), 1)
            h, w = image.shape[:2]
            if max(h, w) <= 1200:
                image = cv2.resize(image, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
            if image.mean() < 105:
                image = cv2.bitwise_not(image)
            h, w = image.shape[:2]
            result, _ = engine(image, use_cls=False)
            lines = []
            for points, text, score in result or []:
                bounds = np.clip(np.array(points) / [w, h], 0, 1)
                x, y = bounds.min(axis=0)
                right, bottom = bounds.max(axis=0)
                lines.append(dict(text=text, box=dict(x=x, y=y, width=right-x, height=bottom-y)))
            print(json.dumps(lines), file=output, flush=True)
        except Exception:
            print("null", file=output, flush=True)
