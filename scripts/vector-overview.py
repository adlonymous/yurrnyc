"""Build the always-resident NYC overview from the same blocks as PMTiles."""

import gzip
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw


root = Path(sys.argv[1])
# Bounds in zoom-9 tile coordinates. Keep the entire image inside one
# zoom-8 tile so MapLibre can retain it across all NYC camera positions.
west, north = 150.25, 192
extent = 1.125
size = 2048


def project(point):
    lng, lat = point
    x = (lng + 180) / 360 * 512
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * 256
    return round((x - west) * size / extent), round((y - north) * size / extent)


def block(key):
    with gzip.open(root / f"{key}.bin") as stream:
        return json.load(stream)


water = "#a5d5ee"
image = Image.new("RGB", (size, size), water)
draw = ImageDraw.Draw(image)
for outer, *holes in block("land"):
    draw.polygon(list(map(project, outer)), fill="#f1f0ea")
    for hole in holes:
        draw.polygon(list(map(project, hole)), fill=water)

roads = []
seen = set()
for key in sorted(json.loads((root / "streets.json").read_text())):
    for feature, kind, _, width, shape in block(f"streets-{key}"):
        if feature in seen:
            continue
        seen.add(feature)
        points = list(map(project, shape[0]))
        if kind == "park":
            draw.polygon(points, fill="#bddfb4")
        elif kind == "road":
            roads.append((points, width))
for points, width in roads:
    draw.line(points, fill="white", width=2 if width >= 70 else 1)
image.convert("P", palette=Image.Palette.ADAPTIVE, colors=4).save(
    root / "overview.png", bits=2, optimize=True
)
