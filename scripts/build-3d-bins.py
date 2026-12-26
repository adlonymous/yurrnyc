"""Cross-check the pinned Tiltshift sources against the NYC vector map inputs."""

import gzip
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from tiltshift_sources import (
    ARCHIVES,
    INDEX_SHA,
    RELEASE,
    REVISION,
    build_records,
    checked,
)

nyc = Path("apps/api/dist/public/nyc")
root = nyc / "tiltshift"
output = root / "bins"
anchors = ARCHIVES / "anchors.jsonl"
if not anchors.exists():
    build_records()
checked(
    anchors.read_bytes(),
    "763b8530efd5ff40e5a8781b2fad750e173d6e6bf9d9841054dc2b3f646b0b34",
    anchors,
)
vector = json.loads((nyc / "vector.json").read_bytes())
if vector["sources"] != json.loads((nyc / "build.json").read_bytes()):
    raise ValueError("NYC vector map and footprint sources differ")
city = json.loads((root / "new-york/city.json").read_bytes())
lon, lat = city["origin"]
sx, sy = city["scale"]
footprints = {}
by_bin = {}
features = set()
for key in json.loads((nyc / "buildings.json").read_bytes()):
    for feature, _, number, _, rings, identifier in json.loads(
        gzip.decompress((nyc / f"buildings-{key}.bin").read_bytes())
    ):
        # The basemap copies a polygon into every grid cell it touches.
        if feature in features:
            continue
        features.add(feature)
        if not identifier or not number:
            continue
        fid, number = int(identifier), int(number)
        xs, ys = zip(*rings[0])
        bounds = (
            (min(xs) - lon) * sx,
            (min(ys) - lat) * sy,
            (max(xs) - lon) * sx,
            (max(ys) - lat) * sy,
        )
        footprints[fid] = (number, bounds) if fid not in footprints else None
        by_bin[number] = fid if number not in by_bin else None
if len(features) != vector["counts"]["building"]:
    raise ValueError("NYC footprint inventory incomplete")


def validate(number, fid, x, y):
    if not 1000000 < number < 6000000 or number % 1000000 == 0:
        return "placeholder"
    if fid not in footprints:
        return "missingFootprint"
    if not footprints[fid] or by_bin.get(number) is None:
        return "multipleFootprints"
    local, (west, south, east, north) = footprints[fid]
    if local != number:
        return "conflict"
    # Rounding to six decimal degrees plus 1/16 m command quantization.
    if not (west - 0.1 <= x <= east + 0.1 and south - 0.1 <= y <= north + 0.1):
        return "outsideBounds"
    return "accepted"


status = Counter()
districts = defaultdict(list)
accepted = set()
boroughs = Counter()
seen = Counter()
with anchors.open() as source:
    for line in source:
        x, y, seed, *_ = json.loads(line)
        seen[x, y, seed] += 1
with anchors.open() as source:
    for line in source:
        x, y, seed, tx, ty, ordinal, fid, number = json.loads(line)
        if not fid:
            reason = "outsideNYC"
        elif seen[x, y, seed] != 1:
            reason = "duplicateAnchor"
        else:
            reason = validate(number, fid, x / 16, y / 16)
        status[reason] += 1
        if reason == "accepted":
            accepted.add(number)
            boroughs[number // 1000000] += 1
            districts[f"{x // 32768}_{y // 32768}"].append(
                [x, y, seed, number, fid, tx, ty, ordinal]
            )

landmarks = {}
for model in city["landmarks"]:
    name = model["id"]
    doc = json.loads((root / f"new-york/landmarks/{name}/source.json").read_bytes())
    records = [
        s["record"] for s in doc["sources"] if s.get("dataset") == "nyc-footprints"
    ]
    if doc["id"] != f"new-york/{name}" or len(records) != 1:
        continue
    # Accept only explicit, single-building citations; avoid parsing lists or ranges.
    match = re.fullmatch(
        r"(?:(?:NYC )?OTI,? )?(?:DOITT (\d+), )?BIN ([1-5]\d{6})(?:, DOITT (\d+))?"
        r"(?:, (?:nyc-buildings-\d+\.csv line \d+|(?:base[ _]|mappluto_)?[bB][bB][lL] \d{10}|object \d+))?"
        r"(?: \(tile 3/-?\d+_-?\d+(?: command |/)\d+\))?",
        records[0],
    )
    if not match or (match[1] and match[3]):
        continue
    number = int(match[2])
    fid = int(match[1] or match[3] or by_bin.get(number) or 0)
    if validate(number, fid, *model["position"][:2]) == "accepted":
        landmarks[name] = [number, fid]

output.mkdir(exist_ok=True)
hashes = {}
for key, rows in districts.items():
    data = gzip.compress(json.dumps(rows, separators=(",", ":")).encode(), mtime=0)
    hashes[key] = hashlib.sha256(data).hexdigest()
    (output / f"{key}.bin").write_bytes(data)
audit = {
    "survey": status,
    "boroughs": boroughs,
    "uniqueSurveyBins": len(accepted),
    "landmarks": len(landmarks),
    "excludedLandmarks": len(city["landmarks"]) - len(landmarks),
}
manifest = {
    "version": 1,
    "release": RELEASE,
    "revision": REVISION,
    "indexSha256": INDEX_SHA,
    "geometry": vector["sha256"],
    "origin": city["origin"],
    "scale": city["scale"],
    "audit": audit,
    "landmarks": landmarks,
    "districts": hashes,
}
(output / "manifest.json").write_text(json.dumps(manifest, sort_keys=True))
print(audit, "districts:", len(hashes), "Flatiron:", landmarks.get("flatiron"))
