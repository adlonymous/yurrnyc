"""Join the pinned Tiltshift building commands to their ordinal source records."""

import gzip
import hashlib
import io
import json
import re
import struct
import tarfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

RELEASE = "2d78e076b2b0a7fe"
REVISION = "f5aa2f68cbeb4636b71f71eecb33280d8ca10c56"
INDEX_SHA = "c359288d502da69e6ae91ac483445ce19a9bba7953d388cd4099cd92e414819a"
SOURCE = f"https://raw.githubusercontent.com/tiltshift-maps/tiltshift/{REVISION}/sources/new-york"
CACHE = Path(".alchemy/tiltshift") / RELEASE
ARCHIVES = CACHE / "sources" / REVISION
LOCAL = threading.local()


def checked(data, sha, name):
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError(f"Tiltshift source mismatch: {name}")
    return data


def download(name, sha):
    path = ARCHIVES / name
    if path.exists():
        return checked(path.read_bytes(), sha, name)
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
    for attempt in range(4):
        try:
            response = LOCAL.session.get(f"{SOURCE}/{name}", timeout=60)
            response.raise_for_status()
            data = checked(response.content, sha, name)
            path.write_bytes(data)
            return data
        except requests.RequestException:
            if attempt == 3:
                raise
            time.sleep(2**attempt)


def raw_anchors(data):
    """BK01 has interleaved commands. Only building commands carry a survey anchor."""
    pos = 9

    def count():
        nonlocal pos
        value = struct.unpack_from("<H", data, pos)[0]
        pos += 2
        return value

    def line(varying=False):
        nonlocal pos
        size = count()
        pos += size * (6 if varying else 4)

    while pos < len(data):
        op = data[pos]
        pos += 2
        if op in (1, 6):
            for _ in range(count()):
                line()
        elif op in (2, 9):
            varying = op == 9 and data[pos + 2] & 32
            pos += 7 if op == 9 else 3
            line(varying)
        elif op == 3:
            yield struct.unpack_from("<B3xhh", data, pos)
            pos += 8
            for _ in range(count()):
                varying = count() == 0
                for _ in range(count()):
                    line(varying)
        elif op == 4:
            pos += 7
        elif op == 5:
            pos += 7 + data[pos + 6]
        elif op == 7:
            pos += 14
        elif op == 8:
            size = count()
            pos += 3 * size
        else:
            raise ValueError(f"Unknown Tiltshift command {op}")
    if pos != len(data):
        raise ValueError("Truncated BK01 tile")


def survey_anchors(data, x, y):
    """Read the unmodified seed and signed 1/16 m anchor, in command order."""
    if data[4:9] != struct.pack("<Bhh", 3, x, y):
        raise ValueError("Wrong NYC survey tile coordinates")
    if data[:4] == b"BK01":
        return list(raw_anchors(data))
    if data[:4] != b"BK02":
        raise ValueError("Unsupported NYC survey tile format")
    # BK02 transposes each of the eight metadata bytes into a separate column.
    ends = struct.unpack_from("<9I", data, 13)
    if sorted(ends) != list(ends) or ends[-1] != len(data) or ends[0] < 49:
        raise ValueError("Invalid BK02 column boundaries")
    meta = data[ends[1] : ends[2]]
    n = len(meta) // 8
    if len(meta) != n * 8 or data[49 : ends[0] : 2].count(3) != n:
        raise ValueError("Invalid BK02 building count")
    return [
        (
            meta[i],
            int.from_bytes((meta[4 * n + i], meta[5 * n + i]), "little", signed=True),
            int.from_bytes((meta[6 * n + i], meta[7 * n + i]), "little", signed=True),
        )
        for i in range(n)
    ]


def district_records(pair):
    district, archive = pair
    targets = {}
    for tile, row in archive["tiles"].items():
        x, y = map(int, tile.split("_"))
        if f"{x // 4}_{y // 4}" != district:
            raise ValueError("Wrong survey source district")
        path = CACHE / "new-york/3" / f"{tile}.bkt"
        packed = checked(path.read_bytes(), row["sha256"], path)
        anchors = survey_anchors(gzip.decompress(packed), x, y)
        if len(anchors) != row["count"]:
            raise ValueError(f"Wrong survey record count for {tile}")
        for ordinal, (seed, dx, dy) in enumerate(anchors):
            targets[f"3/{tile}/{ordinal}"] = (
                x * 8192 + 4096 + dx,
                y * 8192 + 4096 + dy,
                seed,
                x,
                y,
                ordinal,
            )
    if not targets:
        return []
    raw = download(district + ".tar.gz", archive["sha256"])
    records = []
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as tar:
        for member in tar:
            if (
                not member.isfile()
                or member.size > 65536
                or not member.name.endswith("/source.json")
            ):
                raise ValueError("Unexpected survey archive member")
            key = member.name.removesuffix("/source.json")
            anchor = targets.pop(key)
            doc = json.load(tar.extractfile(member))
            if doc["id"] != "new-york/" + key or doc["version"] != 1:
                raise ValueError("Mismatched NYC ordinal source")
            rows = [
                s["record"] for s in doc["sources"] if s["dataset"] == "nyc-footprints"
            ]
            if not rows and any(
                s["dataset"].startswith("hudson") for s in doc["sources"]
            ):
                records.append((*anchor, 0, 0))
                continue
            match = (
                re.fullmatch(r"DOITT (\d+), BIN (\d*)", rows[0])
                if len(rows) == 1
                else None
            )
            if not match:
                raise ValueError(f"Unexpected footprint record {doc['id']}: {rows}")
            records.append((*anchor, int(match[1]), int(match[2] or 0)))
    if targets:
        raise ValueError("Incomplete NYC source archive")
    return records


def build_records():
    ARCHIVES.mkdir(parents=True, exist_ok=True)
    index = json.loads(download("index.json", INDEX_SHA))
    checked(
        (CACHE / "new-york/source.json").read_bytes(),
        index["registerSha256"],
        "register",
    )
    output = ARCHIVES / "anchors.jsonl"
    temp = output.with_suffix(".partial")
    total = 0
    with ThreadPoolExecutor(10) as pool, temp.open("w") as target:
        for records in pool.map(district_records, index["archives"].items()):
            for record in records:
                target.write(json.dumps(record, separators=(",", ":")) + "\n")
            total += len(records)
    if total != index["count"]:
        raise ValueError("Incomplete NYC building inventory")
    temp.replace(output)
    print(
        "Verified source records:",
        total,
        hashlib.sha256(output.read_bytes()).hexdigest(),
    )


if __name__ == "__main__":
    build_records()
