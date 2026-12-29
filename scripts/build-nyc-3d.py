"""Mirror the New York portion of the Tiltshift SDK 0.1.1 release."""
import hashlib
import json
import struct
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import requests

digest = "2d78e076b2b0a7fe7bc538fc1e7e92a3eaeb6f74ac6764350802850829017f3d"
release = digest[:16]
base = "https://tiles.tiltshiftmaps.com/p/"
output = Path("apps/api/dist/public/nyc/tiltshift")
cache = Path(".alchemy/tiltshift") / release
workers = threading.local()


def read_checked(name, path, expected):
    local = cache / name
    local.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(4):
        try:
            if local.exists():
                data = local.read_bytes()
            else:
                if not hasattr(workers, "session"):
                    workers.session = requests.Session()
                response = workers.session.get(base + path, timeout=40)
                response.raise_for_status()
                data = response.content
                if name == "new-york/city.json" and data.startswith(b'{"store":'):
                    # Remove the upstream mirror routing prefix before checking the release.
                    data = b"{" + data[1 - index["files"][name][1]:]
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("Tiltshift checksum mismatch: " + name)
            if not local.exists():
                local.write_bytes(data)
            return data
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


index = json.loads(read_checked("index.json", release + ".json", digest))


def include(name):
    return name == "catalog.json" or name.startswith("new-york/")


def mirror(name):
    sha, _, *folder = index["files"][name]
    prefix = index["folders"][folder[0] if folder else 0] or release
    data = read_checked(name, prefix + "/" + name, sha)
    if name == "catalog.json":
        catalog = json.loads(data)
        catalog["cities"] = [c for c in catalog["cities"] if c["id"] == "new-york"]
        data = json.dumps(catalog).encode()
    if name == "new-york/city.json":
        city = json.loads(data)
        # Tiltshift resolves survey blocks via the Worker. Landmark models stay static.
        city["store"] = {
            "folders": ["/v1/map/3d/", "./"],
            "files": {key.removeprefix("new-york/"): 1 for key in names
                      if key.startswith("new-york/") and not key.endswith(".bkt")},
        }
        data = json.dumps(city).encode()
    if name.endswith(".bkt"):
        return
    target = output / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)


names = [name for name in index["files"] if include(name)]
with ThreadPoolExecutor(16) as pool:
    list(pool.map(mirror, names))
print("New York files verified:", len(names))

# Four neighboring tiles per file: five little-endian byte offsets, then the
# original gzipped tile payloads in row-major order. Empty slots repeat an offset.
groups = {}
for name in names:
    if name.endswith(".bkt"):
        _, level, filename = name.split("/")
        x, y = map(int, filename.removesuffix(".bkt").split("_"))
        slots = groups.setdefault((level, x // 2, y // 2), [None] * 4)
        slots[2 * (y % 2) + x % 2] = name
for (level, x, y), slots in groups.items():
    tiles = [(cache / name).read_bytes() if name else b"" for name in slots]
    offsets = [20]
    for tile in tiles:
        offsets.append(offsets[-1] + len(tile))
    if offsets[-1] > 2**20:
        raise ValueError("Oversized NYC survey block")
    target = output / "blocks" / level / f"{x}_{y}.bin"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(struct.pack("<5I", *offsets) + b"".join(tiles))
print("NYC survey blocks:", len(groups))


def write_overview_pack(filename, entries):
    """Keep original file bytes behind a length-prefixed JSON offset table."""
    offsets = {}
    payload = bytearray()
    for url, name in sorted(entries):
        data = (cache / name).read_bytes()
        offsets[url] = [len(payload), len(data)]
        payload.extend(data)
    header = json.dumps(offsets, separators=(",", ":")).encode()
    (output / filename).write_bytes(struct.pack("<I", len(header)) + header + payload)


write_overview_pack("ground.bin", [
    (name.removeprefix("new-york/"), name) for name in names
    if name.startswith("new-york/0/") and name.endswith(".bkt")
])
landmarks = json.loads((cache / "new-york/city.json").read_bytes())["landmarks"]
write_overview_pack("landmarks.bin", [
    (path, "new-york/" + path)
    for path in {model.get("overview", model["file"]) for model in landmarks}
])
