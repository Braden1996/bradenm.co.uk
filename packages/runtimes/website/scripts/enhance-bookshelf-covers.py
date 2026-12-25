"""Make cover scans stand up to being held: redraw the small ones and develop the dim ones.

Most scans the catalogue can find are about 500px tall, and a book in the hand is shown at
more than twice that. This runs each small scan through Real-ESRGAN's general model (BSD-3)
and blends the result with the scan itself, trusting the model less the less it had to go on.
Some shops draw a hairline frame round their scans, which reads as a black border on a book, so it
is trimmed first. Photographed covers that came out dark are brought up until their lightest parts are light.
Nothing is generated beyond that: no scan, no cover. The scan is kept beside the result, and
recorded as `scan` in the manifest, so a better one can still replace both.

    pip install numpy pillow onnx onnxruntime
    python3 scripts/enhance-bookshelf-covers.py
    bun run bookshelf:covers        # derives the smaller sizes and removes superseded files
"""

import collections
import hashlib
import io
import json
import pickle
import re
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import onnxruntime
from onnx import TensorProto, helper, numpy_helper
from PIL import Image

WEBSITE = Path(__file__).resolve().parent.parent
MANIFEST = WEBSITE / "../../libraries/pure/bookshelf/src/data/bookshelf-covers.json"
COVERS = WEBSITE / "public/bookshelf/covers"
RELEASE = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/"
# The sharp model and its noise-keeping twin, mixed evenly: sharper lettering without waxy paper.
WEIGHTS = {
    "realesr-general-x4v3.pth": "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292",
    "realesr-general-wdn-x4v3.pth": "1641f8c4464b9f097c9fdda5589273713f67cf59f3d909e0bd688f0cee269dca",
}
MODEL = "realesr-general-x4v3"
SCALE = 4
SMALL = 1000
TARGET_HEIGHT = 1200
QUALITY = 84
# A cover whose brightest pixels fall below DIM was underexposed; bring them up to LIT.
DIM = 185
LIT = 228
# Shops are sent the artwork itself, so a dark cover from one of them is meant to be dark.
ARTWORK = {"apple-books", "google-books"}


def read_weights(name):
    """The tensors in a PyTorch checkpoint, read without PyTorch and without running its pickle."""
    data = urllib.request.urlopen(RELEASE + name, timeout=60).read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != WEIGHTS[name]:
        raise SystemExit(f"{name} is not the file this script expects: {digest}")
    archive = zipfile.ZipFile(io.BytesIO(data))
    root = archive.namelist()[0].split("/")[0]

    def rebuild(storage, offset, size, stride, *_):
        steps = [step * storage.itemsize for step in stride]
        return np.lib.stride_tricks.as_strided(storage[offset:], size, steps).copy()

    allowed = {"_rebuild_tensor_v2": rebuild, "OrderedDict": collections.OrderedDict, "FloatStorage": np.float32}

    class Reader(pickle.Unpickler):
        def find_class(self, module, name):
            return allowed[name]

        def persistent_load(self, key):
            return np.frombuffer(archive.read(f"{root}/data/{key[2]}"), key[1])

    state = Reader(archive.open(f"{root}/data.pkl")).load()
    return state.get("params", state)


def build_model():
    """A stack of convolutions whose output is added to the enlarged scan."""
    sharp, noise = (read_weights(name) for name in WEIGHTS)
    state = {key: (sharp[key] + noise[key]) / 2 for key in sharp}
    nodes, values, last = [], [], "scan"
    for index in sorted({int(key.split(".")[1]) for key in state}):
        weight, output = state[f"body.{index}.weight"], f"layer{index}"
        if weight.ndim == 4:
            values += [
                numpy_helper.from_array(weight, f"weight{index}"),
                numpy_helper.from_array(state[f"body.{index}.bias"], f"bias{index}"),
            ]
            nodes.append(helper.make_node("Conv", [last, f"weight{index}", f"bias{index}"], [output], pads=[1] * 4))
        else:
            values.append(numpy_helper.from_array(weight.reshape(-1, 1, 1), f"weight{index}"))
            nodes.append(helper.make_node("PRelu", [last, f"weight{index}"], [output]))
        last = output
    values.append(numpy_helper.from_array(np.array([1, 1, SCALE, SCALE], np.float32), "scale"))
    nodes += [
        helper.make_node("DepthToSpace", [last], ["detail"], blocksize=SCALE, mode="CRD"),
        helper.make_node(
            "Resize",
            ["scan", "", "scale"],
            ["enlarged"],
            mode="nearest",
            coordinate_transformation_mode="asymmetric",
            nearest_mode="floor",
        ),
        helper.make_node("Add", ["detail", "enlarged"], ["print"]),
    ]
    image = lambda name, *size: helper.make_tensor_value_info(name, TensorProto.FLOAT, [1, 3, *size])
    graph = helper.make_graph(nodes, MODEL, [image("scan", "h", "w")], [image("print", "H", "W")], values)
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=9)
    return onnxruntime.InferenceSession(model.SerializeToString(), providers=["CPUExecutionProvider"])


def enhance(session, scan):
    pixels = (np.asarray(scan, np.float32) / 255).transpose(2, 0, 1)[None]
    result = session.run(None, {"scan": pixels})[0][0].clip(0, 1) * 255 + 0.5
    drawn = Image.fromarray(result.astype(np.uint8).transpose(1, 2, 0))
    height = min(TARGET_HEIGHT, scan.height * SCALE)
    size = (round(scan.width * height / scan.height), height)
    # Below about 200px the lettering is a guess, so most of what shows is still the scan.
    trust = float(np.interp(scan.height, [180, 450], [0.4, 0.92]))
    return Image.blend(scan.resize(size, Image.LANCZOS), drawn.resize(size, Image.LANCZOS), trust)


def exposure(scan):
    brightest = float(np.percentile(np.asarray(scan.resize((150, 225))).max(axis=2), 99.5))
    return round(min(2.0, LIT / brightest), 2) if brightest < DIM else 1


def frame(scan):
    """How many pixels of drawn frame to trim from the left, top, right and bottom."""
    grey = np.asarray(scan.convert("L"), np.float32)
    trimmed = []
    for lines in (grey.T, grey, grey.T[::-1], grey[::-1]):
        found = 0
        for at in range(max(2, round(scan.width * 0.015))):
            # A drawn line is even along its length and darker than the cover just inside it.
            step = lines[at + 3] - lines[at]
            if lines[at].std() < 30 and np.median(step) > 25 and (step > 25).mean() > 0.6:
                # One more than the line, for the pixels compression has smeared it into.
                found = at + 2
        trimmed.append(found)
    # Resizing can lose a side or two of a frame. A dark edge on one side alone belongs to the cover.
    return trimmed if sum(side > 0 for side in trimmed) >= 2 else [0, 0, 0, 0]


def main():
    manifest = json.loads(MANIFEST.read_text())
    waiting = []
    for cover in manifest["covers"].values():
        original = cover.get("scan", cover)
        if original["height"] / original["width"] < 1.15:
            continue
        scan = Image.open(COVERS / original["filename"]).convert("RGB")
        gain, trim = 1 if cover["provider"] in ARTWORK else exposure(scan), frame(scan)
        done = "scan" in cover and cover["scan"].get("trimmed", [0, 0, 0, 0]) == trim
        if not done and (original["height"] < SMALL or gain > 1 or any(trim)):
            waiting.append((cover, original, gain, trim))
    session = build_model() if waiting else None
    for index, (cover, original, gain, trim) in enumerate(waiting):
        scan = Image.open(COVERS / original["filename"]).convert("RGB")
        left, top, right, bottom = trim
        scan = scan.crop((left, top, scan.width - right, scan.height - bottom))
        output = io.BytesIO()
        enlarged = scan.height < SMALL
        printed = enhance(session, scan) if enlarged else scan
        printed = printed.point(lambda value: min(255, round(value * gain)))
        printed.save(output, "WEBP", quality=QUALITY, method=6)
        fingerprint = hashlib.sha256(output.getvalue()).hexdigest()[:12]
        filename = re.sub(r"\.[a-f0-9]{12}\.webp$", f".{fingerprint}.webp", original["filename"])
        (COVERS / filename).write_bytes(output.getvalue())
        cover["scan"] = {key: original[key] for key in ("filename", "width", "height")}
        cover["scan"] |= {"enlargedWith": MODEL if enlarged else None, "exposure": gain}
        if any(trim):
            cover["scan"]["trimmed"] = trim
        # Sizes already cut from a scan that needed neither light nor trimming still match it.
        kept = gain == 1 and not any(trim)
        cover["candidates"] = [
            size for size in cover["candidates"] if kept and size["filename"] != original["filename"]
        ]
        cover |= {
            "filename": filename,
            "src": f"/bookshelf/covers/{filename}",
            "width": printed.width,
            "height": printed.height,
        }
        print(f"{index + 1}/{len(waiting)} {cover['title']} {printed.width}x{printed.height}", flush=True)
    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
