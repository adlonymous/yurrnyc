"""Publish a private, read-only analytics projection of a persisted local D1 release."""

import gzip
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path


def build(db, source, market):
    db.execute("ATTACH ? AS src", (source.resolve().as_uri() + "?mode=ro",))
    db.execute("PRAGMA main.journal_mode=OFF")
    db.execute("PRAGMA main.cache_size=-128000")
    db.execute("BEGIN")
    db.execute("CREATE TABLE releases(name TEXT PRIMARY KEY, metadata TEXT)")

    def publish(name, metadata, select, args, indexes=()):
        print("Building", name, flush=True)
        db.execute(f'CREATE TABLE "{name}" AS {select}', args)
        for field in indexes:
            db.execute(f'CREATE INDEX {name}_{field} ON "{name}"({field})')
        count = db.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0]
        if not count:
            raise ValueError(f"Empty city index: {name}")
        if "rows" in metadata and count != metadata["rows"]:
            raise ValueError(f"City row count mismatch: {name}")
        db.execute(
            "INSERT INTO releases VALUES (?,?)",
            (name, json.dumps({**metadata, "rows": count})),
        )

    def release(prefix, datasets, key="snapshot"):
        pin, raw = db.execute(
            f"SELECT {key},manifest FROM src.{prefix}_releases ORDER BY revision DESC LIMIT 1"
        ).fetchone()
        manifest = json.loads(raw)
        info = {
            k: manifest[k]
            for k in (
                "fromInclusive",
                "toExclusive",
                "transformVersion",
                "retrievedAt",
                "importedAt",
                "stats",
                "plutoVersion",
            )
            if k in manifest
        }
        dates = [
            f["retrievedAt"] for f in manifest.get("files", []) if "retrievedAt" in f
        ]
        if dates:
            info["retrievedRange"] = [min(dates), max(dates)]
        return pin, dict(info, snapshotId=pin, datasets=datasets)

    address, points = release("address", ["uf93-f8nk", "5zhs-2jue"], "version")
    publish(
        "addresses",
        points,
        """
        SELECT point_id AS addressPointId,payload->>'address' AS address,payload->>'zip' AS zip,
          payload->>'bin' AS bin,payload->>'$.location.latitude' AS latitude,
          payload->>'$.location.longitude' AS longitude,payload->>'$.alias.method' AS aliasMethod,
          payload->'footprints' AS footprints FROM src.address_points WHERE version=?
        """,
        (address,),
        ("bin", "zip"),
    )
    prop, properties = release("property", ["64uk-42ks", "tesw-yqqr", "feu5-w2e2"])
    publish(
        "lots",
        properties,
        """
        SELECT bbl,payload->>'yearBuilt' AS yearBuilt,payload->>'residentialUnits' AS residentialUnits,
          payload->>'totalUnits' AS totalUnits,payload->>'buildings' AS buildings,
          payload->>'buildingClass' AS buildingClass,payload->>'ownerOrganization' AS ownerOrganization
        FROM src.property_lots WHERE snapshot=?
        """,
        (prop,),
        ("bbl", "ownerOrganization"),
    )
    # Require a unique registration and a verified footprint lot, as in lookupProperty.
    registration_pin = hashlib.sha256((prop + address).encode()).hexdigest()
    publish(
        "organizations",
        {
            **properties,
            "addressRelease": points,
            "propertySnapshotId": prop,
            "snapshotId": registration_pin,
        },
        """
        WITH verified AS (
          SELECT r.bin,r.payload->0 AS reg FROM src.property_registrations r
          WHERE r.snapshot=? AND json_array_length(r.payload)=1 AND r.payload->>'$[0].sharedId'=0
          AND EXISTS (SELECT 1 FROM addresses a WHERE a.bin=r.bin AND
            ((SELECT CASE WHEN count(DISTINCT value->>'baseBbl')=1 THEN min(value->>'baseBbl') END
              FROM json_each(a.footprints))=r.payload->>'$[0].bbl' OR
             (SELECT CASE WHEN count(DISTINCT value->>'mapPlutoBbl')=1 THEN min(value->>'mapPlutoBbl') END
              FROM json_each(a.footprints))=r.payload->>'$[0].bbl')))
        SELECT bin,reg->>'bbl' AS bbl,reg->>'buildingId' AS buildingId,
          reg->>'registrationId' AS registrationId,reg->>'registered' AS registered,
          reg->>'ends' AS ends,role.key AS role,label.value AS organization
        FROM verified,json_each(reg) role,json_each(CASE WHEN role.type='array' THEN role.value END) label
        WHERE role.key IN ('agents','corporateOwners')
        """,
        (prop,),
        ("bin", "organization"),
    )
    hpd, housing = release("hpd", ["kj4p-ruqc", "ygpa-z7cr", "wvxf-dwi5"])
    # Keep links outermost so SQLite probes the history primary key per building.
    publish(
        "housing",
        housing,
        """
        WITH links AS (SELECT bin,min(building) AS building FROM src.hpd_buildings
          WHERE snapshot=? GROUP BY bin HAVING count(*)=1)
        SELECT bin,h.building AS buildingId,e.value->>'sourceId' AS sourceId,
          e.value->>'kind' AS kind,substr(e.value->>'date',1,10) AS date,
          e.value->>'complaintId' AS complaintId,e.value->>'major' AS major,
          e.value->>'minor' AS minor,e.value->>'code' AS code,e.value->>'duplicate' AS duplicate,
          e.value->>'violationClass' AS violationClass,e.value->>'violationStatus' AS violationStatus
        FROM links CROSS JOIN src.hpd_history h USING(building),json_each(h.payload) e WHERE h.snapshot=?
        """,
        (hpd, hpd),
        ("bin", "complaintId"),
    )
    for name, prefix, dataset, fields in [
        (
            "requests",
            "service_request",
            "erm2-nwe9",
            """e.value->>'sourceId' AS sourceId,
         e.value->>'createdAt' AS date,e.value->>'topic' AS topic,e.value->>'agency' AS agency,
         e.value->>'complaintType' AS complaintType,e.value->>'status' AS status""",
        ),
        (
            "inspections",
            "inspection",
            "p937-wjvj",
            """e.value->>0 AS sourceId,
         e.value->>1 AS date,e.value->>2 AS result""",
        ),
    ]:
        pin, info = release(prefix, [dataset])
        publish(
            name,
            info,
            f"""
            SELECT p.value->>0 AS latitude,p.value->>1 AS longitude,{fields}
            FROM src.{prefix}_cells c,json_each(c.payload) p,json_each(p.value->2) e
            WHERE c.snapshot=?
            """,
            (pin,),
            ("latitude",),
        )
    seen = set()
    for layer, pin, raw in db.execute(
        "SELECT layer,snapshot,manifest FROM src.neighborhood_releases ORDER BY revision DESC"
    ):
        if layer in seen or layer not in (
            "transit",
            "recreation",
            "parking",
            "construction",
            "roadwork",
            "incidents",
            "amenities",
        ):
            continue
        seen.add(layer)
        publish(
            layer,
            {**json.loads(raw), "snapshotId": pin},
            """
            SELECT value->>'sourceId' AS sourceId,value->>'source' AS source,
              value->>'latitude' AS latitude,value->>'longitude' AS longitude,
              value->>'title' AS title,value->>'detail' AS detail,value->>'date' AS date
            FROM src.neighborhood_cells c,json_each(c.payload) WHERE c.snapshot=?
            """,
            (pin,),
            ("latitude",),
        )
    if (market / "manifest.json").exists():
        manifest = json.loads((market / "manifest.json").read_text())
        db.execute("CREATE TABLE market(report,area,month,value)")
        for item in manifest["inventory"]:
            report = item["name"]
            if not report.replace("_", "").isalnum():
                raise ValueError("Invalid StreetEasy report")
            with gzip.open(market / (report + ".bin")) as f:
                data = json.load(f)
            db.executemany(
                "INSERT INTO market VALUES (?,?,?,?)",
                (
                    (report, area, month, value)
                    for area, values in data["rows"].items()
                    for month, value in zip(data["months"], values, strict=True)
                    if value is not None and value >= 0
                ),
            )
        db.execute("CREATE INDEX market_report ON market(report,month)")
        db.execute(
            "INSERT INTO releases VALUES ('market',?)",
            (
                json.dumps(
                    {
                        "source": "StreetEasy",
                        "url": manifest["source"][0],
                        "snapshotId": manifest["source"][1],
                        "through": manifest["through"],
                        "rows": db.execute("SELECT count(*) FROM market").fetchone()[0],
                    }
                ),
            ),
        )
    db.commit()


if __name__ == "__main__":
    os.umask(0o077)
    root = Path(__file__).resolve().parents[1]
    output = root / ".alchemy/city-index.sqlite"
    output.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        path = Path(tmp) / "city.sqlite"
        connection = sqlite3.connect(path, uri=True)
        try:
            build(
                connection,
                Path(sys.argv[1]),
                root / "apps/api/dist/public/nyc/streeteasy/history",
            )
        finally:
            connection.close()
        path.replace(output)
    print(output)
