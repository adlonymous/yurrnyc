"""Build NYC development tiles from frozen NYC Finance boundaries and Planning records."""

import gzip
import hashlib
import json
import math
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

cache = Path(".alchemy/development")
cache.mkdir(exist_ok=True, parents=True)
fields = {
    "64uk-42ks": "bbl,address,yearbuilt,unitsres,lotarea,numfloors,numbldgs,builtfar,landuse,version",
    "fdkv-4t4z": "bbl,zoning_district_1,zoning_district_2,zoning_district_3,zoning_district_4,commercial_overlay_1,commercial_overlay_2,special_district_1,special_district_2,special_district_3,limited_height_district,zoning_map_number",
}


def fetch(dataset, params):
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
            response = session.get(
                f"https://data.cityofnewyork.us/resource/{dataset}.json",
                params=params,
                timeout=100,
            )
            response.raise_for_status()
            path.write_bytes(gzip.compress(response.content, compresslevel=2, mtime=0))
    return path


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def download(dataset):
    def revision():
        return requests.get(
            f"https://data.cityofnewyork.us/api/views/{dataset}", timeout=30
        ).json()["rowsUpdatedAt"]

    version = revision()
    count = int(
        read(fetch(dataset, {"$select": "count(*)", "$where": f"{version}={version}"}))[
            0
        ]["count"]
    )
    size = 20000

    def page(offset):
        path = fetch(
            dataset,
            {
                "$select": fields[dataset],
                "$where": f"{version}={version}",
                "$order": ":id",
                "$limit": size,
                "$offset": offset,
            },
        )
        if len(read(path)) != min(size, count - offset):
            raise ValueError(f"Truncated {dataset} page at {offset}")
        return path

    with ThreadPoolExecutor(max_workers=5) as pool:
        paths = list(pool.map(page, range(0, count, size)))
    if revision() != version:
        raise ValueError(f"Source changed during extraction: {dataset}")
    print(dataset, version, count, flush=True)
    return paths, version


def records(paths):
    for path in paths:
        yield from read(path)


def number(row, key, minimum=0):
    value = float(row.get(key) or -1)
    if value >= minimum and math.isfinite(value):
        return int(value) if value.is_integer() else value


def build():
    pluto, revision = download("64uk-42ks")
    zoning, zoning_revision = download("fdkv-4t4z")
    boundaries = sorted(Path(".alchemy/rodent-lots").glob("i38t-6if2-*.gz"))
    (count,) = [
        rows[0]["count"]
        for path in boundaries
        if path.stat().st_size < 200
        for rows in [read(path)]
        if "count" in rows[0]
    ]
    boundaries = [path for path in boundaries if path.stat().st_size >= 200]
    facts = {}
    versions = set()
    for row in records(pluto):
        bbl = row.get("bbl", "").split(".")[0]
        if len(bbl) != 10 or not bbl.isdigit():
            continue
        if bbl in facts:
            raise ValueError(f"Duplicate PLUTO lot {bbl}")
        versions.add(row["version"])
        facts[bbl] = [
            row.get("address"),
            number(row, "yearbuilt", 1),
            number(row, "unitsres"),
            number(row, "lotarea", 1),
            number(row, "numfloors", 0.1),
            number(row, "numbldgs"),
            number(row, "builtfar"),
            number(row, "landuse", 1),
        ]
    (version,) = versions
    zones = {}
    for row in records(zoning):
        bbl = row["bbl"]
        if bbl in zones:
            raise ValueError(f"Duplicate zoning lot {bbl}")
        zones[bbl] = [
            [row[key] for key in fields["fdkv-4t4z"].split(",")[1:-1] if row.get(key)],
            row.get("zoning_map_number"),
        ]
    tiles = defaultdict(list)
    counts = Counter(row.get("bbl") for row in records(boundaries))
    seen = set()
    matched = zoned = total = 0
    for row in records(boundaries):
        total += 1
        bbl = row.get("bbl")
        if (
            not bbl
            or bbl != f"{int(row['boro'])}{int(row['block']):05}{int(row['lot']):04}"
            or not row.get("the_geom")
        ):
            continue
        if counts[bbl] != 1:
            continue
        seen.add(bbl)
        geom = row["the_geom"]
        assert geom["type"] == "MultiPolygon"
        polygons = [
            [[[round(x, 6), round(y, 6)] for x, y in ring] for ring in poly]
            for poly in geom["coordinates"]
        ]
        xs, ys = zip(*(p for poly in polygons for ring in poly for p in ring))
        bounds = [min(xs), min(ys), max(xs), max(ys)]
        matched += bbl in facts
        zoned += bbl in zones
        parcel = [
            bbl,
            *facts.get(bbl, [None] * 8),
            *zones.get(bbl, [[], None]),
            bounds,
            polygons,
        ]
        for x in range(math.floor(bounds[0] * 100), math.floor(bounds[2] * 100) + 1):
            for y in range(
                math.floor(bounds[1] * 100), math.floor(bounds[3] * 100) + 1
            ):
                tiles[f"{y}_{x}"].append(parcel)
    if total != int(count) or min(matched, zoned) < total * 0.90:
        raise ValueError(f"Check boundary coverage {total} {matched} {zoned}")
    root = Path("apps/api/dist/public/nyc/development")
    root.mkdir(parents=True, exist_ok=True)
    hashes = {}
    for key, parcels in sorted(tiles.items()):
        content = gzip.compress(
            json.dumps(parcels, separators=(",", ":")).encode(),
            compresslevel=5,
            mtime=0,
        )
        hashes[key] = hashlib.sha256(content).hexdigest()
        (root / f"{key}.bin").write_bytes(content)
    manifest = dict(
        pluto=version,
        plutoRevision=revision,
        zoningRevision=zoning_revision,
        boundaries=total,
        mapped=len(seen),
        matched=matched,
        zoned=zoned,
        tiles=hashes,
    )
    manifest["snapshot"] = hashlib.sha256(
        json.dumps(manifest, sort_keys=True).encode()
    ).hexdigest()
    (root / "index.json").write_text(json.dumps(manifest))
    print(version, len(seen), matched, zoned, len(tiles), manifest["snapshot"])


if __name__ == "__main__":
    build()
