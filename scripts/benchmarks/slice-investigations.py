"""Build offline Worker inputs from reviewed city extracts without querying the Worker."""
import csv
import hashlib
import json
import sys
from pathlib import Path

addresses, hpd = map(Path, sys.argv[1:])
root = Path("catalog/evaluation")
out = root / "sources"
out.mkdir(exist_ok=True)
cases = json.loads((root / "listings.json").read_text())
bins = {c["bin"] for c in cases}
buildings = {c["building"] for c in cases}
numbers = {(c["bin"][0], c["address"].split()[0]) for c in cases}


def extract(path, include, width=None):
    with path.open() as stream, (out / path.name).open("w") as target:
        rows = csv.reader(stream)
        writer = csv.writer(target, lineterminator="\n")
        writer.writerow(next(rows)[:width])
        count = 0
        for row in rows:
            if include(row):
                writer.writerow(row[:width])
                count += 1
    return count


# Keep competitors with the same house number, including suffix variants.
extract(addresses / "uf93-f8nk.csv", lambda r: r[6] in bins or (r[1], r[2]) in numbers)
extract(addresses / "5zhs-2jue.csv", lambda r: r[0] in bins)
manifest = []
for file in json.loads((hpd / "manifest.json").read_text()):
    name = file["file"]
    if name[10:20] < "2025-12-01":
        continue
    path = hpd / name
    if hashlib.sha256(path.read_bytes()).hexdigest() != file["sha256"]:
        raise ValueError(name)
    if name.startswith("kj4p"):
        count = extract(path, lambda r: r[1] in bins)
    elif name.startswith("wvxf"):
        count = extract(path, lambda r: r[1] in buildings, 9)
    else:
        count = extract(path, lambda r: r[2] in buildings)
    digest = hashlib.sha256((out / name).read_bytes()).hexdigest()
    manifest.append(dict(file=name, rows=count, sha256=digest, retrievedAt=file["retrievedAt"]))
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
