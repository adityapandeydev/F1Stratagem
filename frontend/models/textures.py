"""Packs what the lap explorer's world is painted with into public/world/: trees.webp (see trees.py) and the grounds.

    python models/textures.py <folder of the tree pictures>

The grounds are photographs of Poly Haven (polyhaven.com, CC0: free for any use), made even in brightness so that they repeat unseen; their
colour comes from the circuit's own light and place. The skies are photographs of the same source.
"""
import io
import sys
from pathlib import Path

import numpy as np
from PIL import Image
import requests
from scipy.ndimage import gaussian_filter

OUT = Path(__file__).resolve().parent.parent / "public/world"
GROUNDS = {"asphalt": "clean_asphalt", "grass": "leafy_grass", "gravel": "gravel_floor_02", "sand": "dense_sand"}
CELLS = ["oak", "lime", "ash", "fir", "fir2", "palm", "cypress", "bush"]


def ground(asset):
    files = requests.get(f"https://api.polyhaven.com/files/{asset}", headers={"User-Agent": "f1data/0.1.0"}, timeout=30).json()
    im = Image.open(io.BytesIO(requests.get(files["Diffuse"]["1k"]["jpg"]["url"], headers={"User-Agent": "f1data/0.1.0"}, timeout=60).content)).convert("RGB").resize((512, 512), Image.LANCZOS)
    a = np.asarray(im, float)
    a = a / np.maximum(gaussian_filter(a, (60, 60, 0), mode="wrap"), 1) * 128  # its own mean colour becomes grey 128
    if asset == "leafy_grass":
        a = a.mean(2, keepdims=True) * .8 + a * .2  # its red leaves would show from afar
    return np.clip(a, 0, 255).astype(np.uint8)


def sky(name, asset):
    """The upper half of a photographed sky, its sun turned to the middle, and how bright its horizon is."""
    files = requests.get(f"https://api.polyhaven.com/files/{asset}", headers={"User-Agent": "f1data/0.1.0"}, timeout=30).json()
    im = Image.open(io.BytesIO(requests.get(files["tonemapped"]["url"], headers={"User-Agent": "f1data/0.1.0"}, timeout=120).content)).convert("RGB")
    a = np.asarray(im.resize((4096, 2048), Image.LANCZOS))
    grey = gaussian_filter(a.astype(float).mean(2)[:1024], (24, 24), mode=("nearest", "wrap"))
    y, x = np.unravel_index(grey.argmax(), grey.shape)
    a = np.roll(a, 2048 - x, 1)
    Image.fromarray(a[:1044]).save(OUT / f"sky-{name}.webp", quality=80)
    print(name, "sun at", round(90 - y / 2048 * 180), "degrees, horizon", (a[1000:1020].reshape(-1, 3).mean(0)).round().astype(int))


def trees(folder):
    sheet = Image.new("RGBA", (2048, 1024))
    for i, name in enumerate(CELLS):
        a = np.asarray(Image.open(folder / f"{name}.png").convert("RGBA"), float)
        # the colour runs on under the clear parts, so no dark rim shows round a leaf
        c, w = a[..., :3], a[..., 3:] / 255
        for r in (1.5, 6, 30):
            c = np.where(w > .5, c, gaussian_filter(c * w, (r, r, 0)) / np.maximum(gaussian_filter(w, (r, r, 0)), 1e-3)) if r == 1.5 else np.where(gaussian_filter(w, (1.5, 1.5, 0)) > .02, c, gaussian_filter(a[..., :3] * w, (r, r, 0)) / np.maximum(gaussian_filter(w, (r, r, 0)), 1e-3))
        sheet.paste(Image.fromarray(np.dstack([np.clip(c, 0, 255), a[..., 3]]).astype(np.uint8), "RGBA"), (i % 4 * 512, i // 4 * 512))
    sheet.save(OUT / "trees.webp", quality=82, alpha_quality=80, exact=True)


SKIES = {"day": "kloofendal_48d_partly_cloudy_puresky", "wet": "kloofendal_overcast_puresky", "dusk": "qwantani_dusk_2_puresky"}
OUT.mkdir(parents=True, exist_ok=True)
for name, asset in GROUNDS.items():
    Image.fromarray(ground(asset)).save(OUT / f"{name}.webp", quality=78)
for name, asset in SKIES.items():
    sky(name, asset)
if len(sys.argv) > 1:
    trees(Path(sys.argv[1]))
for f in sorted(OUT.iterdir()):
    print(f.name, f.stat().st_size // 1024, "KB")
