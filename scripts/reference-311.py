"""Independent exhaustive 311 reference. Requires geographiclib 2.1."""
import csv
import hashlib
import json
import os
from collections import Counter
from pathlib import Path

from geographiclib.geodesic import Geodesic

directory = Path(os.environ["NYC_311_DIR"])
origins = json.loads(Path("catalog/research/nyc-spatial-reference.json").read_text())["origins"]
keys = set()
for path in sorted(directory.glob("hpd-keys-*.csv")):
    with path.open() as source:
        keys.update(r["unique_key"] for r in csv.DictReader(source))
assert keys
matches = {(o["bin"], radius): [] for o in origins for radius in (100, 250, 500)}
for path in sorted(directory.glob("311-*.csv")):
    with path.open() as source:
        for row in csv.DictReader(source):
            if row["unique_key"] in keys or not row["latitude"] or not row["longitude"]:
                continue
            lat, lon = float(row["latitude"]), float(row["longitude"])
            for o in origins:
                if abs(lat - o["latitude"]) > 0.01 or abs(lon - o["longitude"]) > 0.01:
                    continue
                meters = Geodesic.WGS84.Inverse(o["latitude"], o["longitude"], lat, lon)["s12"]
                topic = {"DSNY": "sanitation", "DOT": "street_conditions"}.get(
                    row["agency"], "illegal_parking" if row["complaint_type"] == "Illegal Parking" else "noise"
                )
                for radius in (100, 250, 500):
                    if meters <= radius:
                        matches[o["bin"], radius].append((row["unique_key"], topic))
cases = []
for (building, radius), rows in matches.items():
    ids = sorted(key for key, _ in rows)
    assert len(ids) == len(set(ids))
    cases.append(dict(bin=building, radius=radius, count=len(ids),
                      topics=Counter(topic for _, topic in rows),
                      sha256=hashlib.sha256("\n".join(ids).encode()).hexdigest()))
print(json.dumps(cases, indent=2))
