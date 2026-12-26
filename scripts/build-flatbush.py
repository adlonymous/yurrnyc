"""Mirror the Flatbush portion of the Tiltshift SDK 0.1.1 release."""
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import requests

digest = "2d78e076b2b0a7fe7bc538fc1e7e92a3eaeb6f74ac6764350802850829017f3d"
release = digest[:16]
base = "https://tiles.tiltshiftmaps.com/p/"
output = Path("apps/api/dist/public/nyc/flatbush")
cache = Path(".alchemy/tiltshift") / release


def read_checked(name, path, expected):
    local = cache / name
    local.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(4):
        try:
            if local.exists():
                data = local.read_bytes()
            else:
                response = requests.get(base + path, timeout=40)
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


index = json.loads(read_checked("index.json", release + ".json", digest))


def include(name):
    if name == "catalog.json":
        return True
    if not name.startswith("new-york/"):
        return False
    if name.count("/") == 1:
        return True
    match = re.fullmatch(r"new-york/(0|1|2|3|paint)/(-?\d+)_(-?\d+)\.bkt", name)
    if not match:
        return False
    level, x, y = match.groups()
    size = {"0": 8192, "1": 2048, "2": 1024, "3": 512, "paint": 512}[level]
    # Local east/north metres from the New York origin, with a buffer for pitched views.
    margin = {"0": 60000, "1": 9000, "2": 5500}.get(level, 3800)
    return (abs((int(x) + .5) * size - 2750) < margin + size / 2
            and abs((int(y) + .5) * size + 10100) < margin + size / 2)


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
        city["landmarks"] = []
        data = json.dumps(city).encode()
    target = output / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)


names = [name for name in index["files"] if include(name)]
with ThreadPoolExecutor(10) as pool:
    list(pool.map(mirror, names))
print("Flatbush tiles verified:", len(names))
