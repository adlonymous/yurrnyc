"""Publish an immutable city index to a private staging Iceberg namespace."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import requests

import pyarrow as pa
from pyiceberg.catalog.rest import RestCatalog


bucket = "yurrnyc-mcp-staging"
account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
token = os.environ["CITY_BASIN_PUBLISH_TOKEN"]
sql_token = os.environ.get("CITY_BASIN_SQL_TOKEN", token)
if not re.fullmatch("[a-f0-9]{32}", account):
    raise ValueError("Invalid Cloudflare account")
index = Path(os.environ.get("YURRNYC_INDEX", ".alchemy/city-index.sqlite")).resolve()
with index.open("rb") as stream:
    namespace = "city_v1_" + hashlib.file_digest(stream, "sha256").hexdigest()[:24]
db = sqlite3.connect(index.as_uri() + "?mode=ro&immutable=1", uri=True)
catalog = RestCatalog(
    name="city",
    warehouse=f"{account}_{bucket}",
    uri=f"https://catalog.cloudflarestorage.com/{account}/{bucket}",
    token=token,
)
catalog.create_namespace_if_not_exists(namespace)
tables = []


def check_count(name, expected):
    response = requests.post(
        f"https://api.sql.cloudflarestorage.com/api/v1/accounts/{account}/basin-sql/query/{bucket}",
        json={"query": f'SELECT count(*) AS n FROM {namespace}."{name}"'},
        timeout=60,
        headers={"Authorization": f"Bearer {sql_token}", "Content-Type": "application/json"},
    )
    response.raise_for_status()
    rows = response.json()["result"]["rows"]
    if int(rows[0]["n"]) != expected:
        raise ValueError(f"Basin count mismatch for {name}")


for name, raw in db.execute("SELECT name, metadata FROM releases ORDER BY name"):
    if not re.fullmatch("[a-z]+", name):
        raise ValueError("Unexpected city table")
    release = json.loads(raw)
    rows = db.execute(f'SELECT rowid AS city_row_id, * FROM "{name}"')
    fields = [c[0] for c in rows.description]
    types = {"latitude": pa.float64(), "longitude": pa.float64(), "value": pa.float64()}
    for key in ("city_row_id", "duplicate", "yearBuilt", "residentialUnits", "totalUnits", "buildings"):
        types[key] = pa.int64()
    schema = pa.schema([(key, types.get(key, pa.string())) for key in fields])
    identifier = (namespace, name)
    table = catalog.create_table_if_not_exists(identifier, schema=schema)
    if table.current_snapshot() is None:
        print("Publishing", name, flush=True)
        with table.transaction() as transaction:
            while batch := rows.fetchmany(150000):
                arrays = [pa.array(values, type=field.type) for field, values in zip(schema, zip(*batch))]
                transaction.append(pa.Table.from_arrays(arrays, schema=schema))
    check_count(name, release["rows"])
    print("Verified", name, release["rows"], flush=True)
    tables.append(dict(name=name, fields=fields[1:], release=release))

if not tables:
    raise ValueError("Empty city index")
output = Path(".alchemy/city-basin.json")
temp = output.with_suffix(".tmp")
temp.write_text(json.dumps(dict(namespace=namespace, tables=tables)))
temp.replace(output)
