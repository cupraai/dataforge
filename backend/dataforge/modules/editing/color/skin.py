"""Faces and the skin on them, so the wand exposes for people and keeps skin believable."""

from __future__ import annotations

import threading

import numpy as np

from dataforge.modules.editing.color.adjust import srgb_to_linear, to_oklab

#: Smaller faces are mostly false hits, and would steer too little to matter.
FACE_MIN_SIDE = 0.06
FACE_NEIGHBOURS = 5
FACE_SCALE_STEP = 1.1
#: Oklab gates, loose enough that a face under a colored light still passes.
SKIN_HUE = (10.0, 100.0)
SKIN_CHROMA = (0.012, 0.22)
SKIN_LIGHTNESS = (0.18, 0.95)
#: Share of a face's inner ellipse that must pass the gates.
SKIN_SHARE = 0.5
#: Eyes and brows darken a real face's upper band; a textured patch rarely has them.
EYE_ROWS = (0.25, 0.45)
CHEEK_ROWS = (0.5, 0.65)
EYE_DEPTH = 0.06

_local = threading.local()


def _detector():
    """A cascade keeps per-call state, so each thread gets its own."""
    if not hasattr(_local, "cascade"):
        import cv2
        import cv2.data

        # detectMultiScale probes OpenCL even on CPU arrays; initializing an OpenCL ICD on a
        # worker thread can deadlock Windows process exit during DLL teardown.
        cv2.ocl.setUseOpenCL(False)
        path = cv2.data.haarcascades + "haarcascade_frontalface_alt2.xml"
        _local.cascade = cv2.CascadeClassifier(path)
        _local.clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    return _local.cascade, _local.clahe


def face_boxes(rgb: np.ndarray) -> list[tuple[int, int, int, int]]:
    """``(x, y, width, height)`` of each face in an ``(h, w, 3)`` sRGB frame in 0..1."""
    import cv2

    cascade, clahe = _detector()
    grey = cv2.cvtColor(np.round(rgb * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)
    side = max(16, round(FACE_MIN_SIDE * min(grey.shape)))
    found = cascade.detectMultiScale(
        clahe.apply(grey), FACE_SCALE_STEP, FACE_NEIGHBOURS, minSize=(side, side)
    )
    return [(int(x), int(y), int(w), int(h)) for x, y, w, h in found]


def _has_eyes(lightness: np.ndarray) -> bool:
    """``lightness`` is the face box; the cheeks sit either side of the nose."""
    height, width = lightness.shape
    eyes = lightness[round(EYE_ROWS[0] * height) : round(EYE_ROWS[1] * height)]
    cheeks = lightness[round(CHEEK_ROWS[0] * height) : round(CHEEK_ROWS[1] * height)]
    cheeks = np.concatenate(
        [
            cheeks[:, round(0.15 * width) : round(0.3 * width)],
            cheeks[:, round(0.7 * width) : round(0.85 * width)],
        ],
        axis=1,
    )
    if eyes.size == 0 or cheeks.size == 0:
        return False
    return float(np.percentile(eyes, 10)) < float(np.median(cheeks)) - EYE_DEPTH


def skin_map(rgb: np.ndarray) -> np.ndarray:
    """1 on the skin of each believable face in an ``(h, w, 3)`` sRGB frame, else 0."""
    height, width = rgb.shape[:2]
    skin = np.zeros((height, width))
    boxes = face_boxes(rgb)
    if not boxes:
        return skin

    lab = to_oklab(srgb_to_linear(rgb))
    lightness = lab[..., 0]
    chroma = np.hypot(lab[..., 1], lab[..., 2])
    hue = np.degrees(np.arctan2(lab[..., 2], lab[..., 1]))
    gate = (
        (SKIN_HUE[0] < hue)
        & (hue < SKIN_HUE[1])
        & (SKIN_CHROMA[0] < chroma)
        & (chroma < SKIN_CHROMA[1])
        & (SKIN_LIGHTNESS[0] < lightness)
        & (lightness < SKIN_LIGHTNESS[1])
    )
    rows, columns = np.mgrid[0:height, 0:width]
    for x, y, w, h in boxes:
        # Cheeks and forehead: no hair, background or chin shadow.
        inner = ((columns - (x + w / 2)) / (0.3 * w)) ** 2 + (
            (rows - (y + 0.55 * h)) / (0.36 * h)
        ) ** 2 <= 1
        if gate[inner].mean() < SKIN_SHARE or not _has_eyes(lightness[y : y + h, x : x + w]):
            continue
        skin[inner & gate] = 1.0
    return skin
