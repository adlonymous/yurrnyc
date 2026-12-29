"""Project reviewed NYC PAD 26C into bounded, parity-aware building aliases."""
import csv
import gzip
import hashlib
import io
import json
import re
import sys
import zipfile
from pathlib import Path

archive, output = map(Path, sys.argv[1:3])
if hashlib.sha256(archive.read_bytes()).hexdigest() != "7d37fd4d1d194cbe29e37069ac402bc4e99344fa6a05d6ed4688b68b1e23d21a":
    raise ValueError("Unreviewed NYC PAD archive; expected 26C")

# Fixture mode keeps every competing street and BIN for the sampled house numbers.
numbers = None
if len(sys.argv) == 4:
    numbers = {r["address"].split()[0] for r in json.loads(Path(sys.argv[3]).read_text())}


def expand(low, high, parity):
    if low == high:
        return [low]
    a = re.fullmatch(r"(\d+-)?(\d+)", low)
    b = re.fullmatch(r"(\d+-)?(\d+)", high)
    if not a or not b or a[1] != b[1]:
        return []
    start, end = int(a[2]), int(b[2])
    if not 0 < end - start <= 200 or end % 2 != start % 2 or parity != str(2 - start % 2):
        return []
    width = len(a[2]) if a[1] else 0
    return [(a[1] or "") + str(n).zfill(width) for n in range(start, end + 1, 2)]


with zipfile.ZipFile(archive) as z, output.open("xb") as target, gzip.GzipFile(
    filename="", mode="wb", fileobj=target, mtime=0
) as compressed, io.TextIOWrapper(compressed, encoding="utf8") as stream:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(["borough", "number", "street", "bin", "bbl", "zip", "kind"])
    rows = csv.reader(io.TextIOWrapper(z.open("bobaadr.txt"), encoding="latin1"))
    next(rows)
    for row in rows:
        kind = row[16].strip()
        if kind not in ("", "V") or row[21] not in ("1", "2"):
            continue
        low, high = row[4].strip(), row[8].strip()
        for number in expand(low, high, row[21]):
            if numbers is not None and number not in numbers:
                continue
            writer.writerow([row[0], number, " ".join(row[15].split()), row[3],
                             "".join(row[:3]), row[24].strip(),
                             "vanity" if kind == "V" else "single" if low == high else "range"])
