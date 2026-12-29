"""Deploy the verified MCP bundle to private staging only. Dry run unless --apply."""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys

import requests


os.umask(0o077)
name = "yurrnyc-mcp-staging"
account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
if not re.fullmatch("[0-9a-f]{32}", account):
    raise ValueError("Invalid Cloudflare account")
base = f"https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts/"
headers = {"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]}


def cloudflare(method, path, **kwargs):
    result = requests.request(method, base + path, headers=headers, timeout=90, **kwargs)
    if not result.ok:
        errors = result.json().get("errors", [])
        for error in errors:
            print(error["code"], re.sub(r"[\w-]{26,}", "<redacted>", error["message"])[:240])
        raise RuntimeError(f"City Worker operation failed: {result.status_code}")
    return result.json()["result"]


root = Path(".alchemy")
state = root / "state/YurrNYCPrivate/staging-5d7c0639e6272a17/Api.json"
api = json.loads(state.read_text())["attr"]["workerName"]
if not api.startswith("yurrnycprivate-api-staging-"):
    raise ValueError("Expected the private staging API")
service_key = (root / "private-staging-local/service-key").read_text().strip()
settings = cloudflare("GET", api + "/settings")
pins = {b["name"]: b.get("text") for b in settings["bindings"]}
if hashlib.sha256(service_key.encode()).hexdigest() != pins["STAGING_KEY_SHA256"]:
    raise ValueError("Private staging service key mismatch")
script = subprocess.check_output(["node", "scripts/build-city-worker.ts"])
source = root / "city-basin-read"
if source.stat().st_mode & 0o077:
    raise ValueError("Expected private Basin credentials")
print(name, "bundle bytes", len(script), "sha256", hashlib.sha256(script).hexdigest())
if sys.argv[1:] != ["--apply"]:
    sys.exit("Expected --apply or no arguments" if sys.argv[1:] else 0)
credential = root / "city-mcp-token"
if not credential.exists():
    with credential.open("x") as stream:
        stream.write(secrets.token_urlsafe(32))
if credential.stat().st_mode & 0o077 or not re.fullmatch("[A-Za-z0-9_-]{43}", credential.read_text()):
    raise ValueError("Invalid MCP credential")
metadata = {
    "main_module": "worker.mjs",
    "compatibility_date": "2026-12-01",
    "compatibility_flags": ["nodejs_compat"],
    "bindings": [
        {"type": "worker_loader", "name": "LOADER"},
        {"type": "service", "name": "API", "service": api},
        {"type": "plain_text", "name": "ACCOUNT", "text": account},
        {"type": "secret_text", "name": "SERVICE_KEY", "text": service_key},
        {"type": "secret_text", "name": "MCP_TOKEN", "text": credential.read_text()},
        {"type": "secret_text", "name": "BASIN_TOKEN", "text": source.read_text().strip()},
    ],
}
cloudflare("PUT", name, files={
    "metadata": (None, json.dumps(metadata), "application/json"),
    "worker.mjs": ("worker.mjs", script, "application/javascript+module"),
})
cloudflare("POST", name + "/subdomain", json={"enabled": True, "previews_enabled": False})
print("City MCP staging deployment complete")
