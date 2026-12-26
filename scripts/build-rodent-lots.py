"""Join the frozen map's DOHMH visits to DOF Digital Tax Map polygons by exact BBL."""

import gzip
import hashlib
import json
import os
import shutil
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from math import floor
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

cache = Path(".alchemy/rodent-lots")
cache.mkdir(parents=True, exist_ok=True)
root = Path("apps/api/dist/public/nyc")
sources = {
    "p937-wjvj": {
        "$select": ":id,inspection_date,result,latitude,longitude,bbl,boro_code,block,lot",
        "$where": "inspection_date >= '2025-12-01' and inspection_date < '2026-12-01' and latitude between 40.45 and 40.95 and longitude between -74.30 and -73.65",
    },
    "i38t-6if2": {"$select": "bbl,boro,block,lot,the_geom"},
}


def fetch(dataset, params):
    url = f"https://data.cityofnewyork.us/resource/{dataset}.json"
    key = hashlib.sha256(json.dumps(params, sort_keys=True).encode()).hexdigest()
    path = cache / f"{dataset}-{key}.gz"
    if not path.exists():
        with requests.Session() as session:
            session.mount(
                "https://",
                HTTPAdapter(
                    max_retries=Retry(
                        total=4,
                        backoff_factor=1,
                        status_forcelist=[429, 500, 502, 503, 504],
                    )
                ),
            )
            response = session.get(url, params=params, timeout=120)
            response.raise_for_status()
            if not isinstance(response.json(), list):
                raise TypeError("Invalid NYC Open Data response")
            path.write_bytes(gzip.compress(response.content, compresslevel=2, mtime=0))
    return path


def download(dataset):
    params = sources[dataset]
    count_file = fetch(dataset, {**params, "$select": "count(*)"})
    count = int(json.loads(gzip.decompress(count_file.read_bytes()))[0]["count"])
    size = 20000

    def page(offset):
        file = fetch(
            dataset, {**params, "$order": ":id", "$limit": size, "$offset": offset}
        )
        if len(json.loads(gzip.decompress(file.read_bytes()))) != min(
            size, count - offset
        ):
            raise ValueError(f"Truncated {dataset} page at {offset}")
        return file

    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(page, range(0, count, size)))


def rows(files):
    for file in files:
        yield from json.loads(gzip.decompress(file.read_bytes()))


def verified_bbl(row, borough):
    bbl = row.get("bbl", "")
    parts = [row.get(k, "") for k in (borough, "block", "lot")]
    if not all(p.isdigit() and int(p) > 0 for p in parts):
        return None
    b, block, lot = map(int, parts)
    if 1 <= b <= 5 and len(bbl) == 10 and bbl == f"{b}{block:05}{lot:04}":
        return bbl


def build(pages):
    catalog = json.loads((root / "layers/index.json").read_text())["rodents"]
    visits = {}
    for tile in catalog["tiles"]:
        for y, x, date, result, source in rows([root / f"layers/rodents/{tile}.bin"]):
            visits[source.split(" · ")[1]] = (y, x, date, result)
    if len(visits) != catalog["records"]:
        raise ValueError("Incomplete or duplicate inspection IDs in map release")
    matches = defaultdict(list)
    skipped = Counter()
    seen = set()
    for row in rows(pages["p937-wjvj"]):
        key = row[":id"]
        if key in seen:
            raise ValueError(f"Duplicate DOHMH record {key}")
        seen.add(key)
        event = visits.pop(key, None)
        if not event:
            continue
        if event != (
            float(row["latitude"]),
            float(row["longitude"]),
            row["inspection_date"],
            row["result"],
        ):
            skipped["changed"] += 1
            continue
        bbl = verified_bbl(row, "boro_code")
        if not bbl:
            skipped["missing_or_inconsistent_bbl"] += 1
            continue
        matches[bbl].append((*event, key))
    skipped["not_in_refresh"] = len(visits)
    lots = {}
    for row in rows(pages["i38t-6if2"]):
        bbl = verified_bbl(row, "boro")
        if bbl not in matches:
            continue
        geom = row.get("the_geom") or {}
        if bbl in lots or geom.get("type") != "MultiPolygon":
            lots[bbl] = None
        else:
            lots[bbl] = geom["coordinates"]
    tiles = defaultdict(list)
    mapped = 0
    unique = 0
    for bbl, events in sorted(matches.items()):
        polygons = lots.get(bbl)
        if not polygons:
            skipped["missing_or_ambiguous_polygon"] += len(events)
            continue
        xs, ys = zip(*(point for poly in polygons for ring in poly for point in ring))
        w, s, e, n = min(xs), min(ys), max(xs), max(ys)
        if not (-74.4 < w < e < -73.5 and 40.3 < s < n < 41.1):
            skipped["invalid_bounds"] += len(events)
            continue
        history = []
        for y, x, date, result, key in events:
            # Reject obvious spatial conflicts. Never assign to a nearer parcel.
            if (
                max(w - x, x - e, 0) * 84000 > 100
                or max(s - y, y - n, 0) * 111000 > 100
            ):
                skipped["coordinate_conflict"] += 1
                continue
            history.append([date, result, key])
        if not history:
            continue
        mapped += len(history)
        unique += 1
        item = [bbl, [w, s, e, n], polygons, sorted(history, reverse=True)]
        for lat in range(floor(s * 40), floor(n * 40) + 1):
            for lon in range(floor(w * 40), floor(e * 40) + 1):
                tiles[f"{lat}_{lon}"].append(item)
    if not mapped or mapped + sum(skipped.values()) != catalog["records"]:
        raise ValueError("Inspection reconciliation failed")
    out = root / "rodent-lots"
    temp = cache / f"output-{os.getpid()}"
    temp.mkdir()
    hashes = {}
    for tile, items in sorted(tiles.items()):
        data = gzip.compress(
            json.dumps(items, separators=(",", ":")).encode(), compresslevel=5, mtime=0
        )
        if len(data) > 25 * 1024 * 1024:
            raise ValueError(f"Oversize lot tile {tile}")
        hashes[tile] = hashlib.sha256(data).hexdigest()
        (temp / f"{tile}.bin").write_bytes(data)
    manifest = {
        "snapshot": catalog["snapshot"],
        "records": mapped,
        "lots": unique,
        "excluded": skipped,
    }
    print(manifest, flush=True)
    manifest["tiles"] = hashes
    manifest["inputs"] = {
        dataset: [
            {
                "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
                "retrieved": datetime.fromtimestamp(
                    file.stat().st_mtime, UTC
                ).isoformat(),
            }
            for file in files
        ]
        for dataset, files in pages.items()
    }
    (temp / "index.json").write_text(json.dumps(manifest, sort_keys=True))
    if out.exists():
        shutil.rmtree(out)
    temp.rename(out)


if __name__ == "__main__":
    build({d: download(d) for d in sources})
