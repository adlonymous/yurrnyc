"""Build self-hosted DOT lines, Citi Bike stations, MTA timetables and Parks sites."""

import csv
import gzip
import hashlib
import io
import json
import zipfile
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from pathlib import Path

import requests

cache = Path(".alchemy/mobility")
cache.mkdir(parents=True, exist_ok=True)
root = Path("apps/api/dist/public/nyc")
output = root / "mobility"
output.mkdir(exist_ok=True)
inputs = {}
inventory = {}


def source(name, url):
    path = cache / name
    if not path.exists():
        response = requests.get(url, timeout=120)
        response.raise_for_status()
        path.write_bytes(response.content)
    data = path.read_bytes()
    inputs[name] = {
        "url": url,
        "sha256": hashlib.sha256(data).hexdigest(),
        "retrieved": datetime.fromtimestamp(path.stat().st_mtime, UTC).isoformat(),
    }
    return data


def save(name, rows, note):
    if not rows:
        raise ValueError(f"Empty overlay: {name}")
    data = json.dumps(rows, separators=(",", ":"), ensure_ascii=False).encode()
    (output / f"{name}.bin").write_bytes(gzip.compress(data, mtime=0))
    inventory[name] = {
        "snapshot": hashlib.sha256(data).hexdigest(),
        "records": len(rows),
        "note": note,
    }
    print(name, len(rows), flush=True)


def label(*values):
    return " · ".join(str(v) for v in values if v and v != "N/A")


for dataset, name, note in [
    (
        "mzxg-pwib",
        "bikeLanes",
        "NYC DOT · Current protected and painted lanes in at least one direction, including protected paths. Protected takes precedence on mixed segments.",
    ),
    (
        "ycrg-ses3",
        "busLanes",
        "NYC DOT · Segments classified as Bus Lane. Hours vary. Shared and unclassified segments excluded.",
    ),
    (
        "e7yp-wx55",
        "meterZones",
        "NYC DOT · ParkNYC metered block faces. Check posted signs, vehicle rules and temporary restrictions.",
    ),
]:
    rows = []
    records = json.loads(
        source(
            dataset,
            f"https://data.cityofnewyork.us/resource/{dataset}.json?$limit=50000",
        )
    )
    if len(records) >= 50000:
        raise ValueError(f"Potentially truncated DOT inventory: {dataset}")
    for r in records:
        lane = None
        if name == "bikeLanes":
            facilities = [r.get("ft_facilit"), r.get("tf_facilit")]
            painted = {
                "Conventional",
                "Conventional Buffered",
                "Curbside",
                "Curbside Buffered",
            }
            if r["status"] != "Current":
                continue
            if "Protected" in facilities:
                lane = "Protected"
            elif painted.intersection(facilities):
                lane = "Painted"
            else:
                continue
            title = label(
                r.get("street"),
                "Off-street" if r.get("onoffst") == "OFF" else "On-street",
                r.get("fromstreet"),
                r.get("tostreet"),
                f"{lane} both ways"
                if all(
                    f == "Protected" if lane == "Protected" else f in painted
                    for f in facilities
                )
                else f"{lane} in one direction",
                *dict.fromkeys(f for f in facilities if f and f != "Protected"),
            )
        elif name == "busLanes":
            if r.get("lane_type1") != "Bus Lane":
                continue
            lane = "Bus"
            title = label(
                r.get("street"),
                r.get("lane_type1"),
                r.get("lane_type"),
                r.get("days"),
                r.get("hours"),
            )
        else:
            rules = []
            for vehicle, limit, hours, rates in [
                ("All vehicles", "all_vehicl", "all_vehi_1", "all_vehi_2"),
                (
                    "Commercial only"
                    if r["vehicle_ty"].startswith("Dual")
                    else r["vehicle_ty"],
                    "commercial",
                    "commerci_1",
                    "commerci_2",
                ),
            ]:
                if any(r.get(k) not in (None, "N/A") for k in (limit, hours, rates)):
                    rules.append(
                        {
                            "vehicle": vehicle,
                            "limit": r.get(limit),
                            "hours": r.get(hours),
                            "rates": r.get(rates),
                        }
                    )
            if not rules:
                raise ValueError(f"Missing ParkNYC rules: {r['pay_by_cel']}")
            title = {
                "street": r["on_street"],
                "side": r["side_of_st"],
                "from": r.get("from_stree"),
                "to": r.get("to_street"),
                "zone": r["pay_by_cel"],
                "rules": rules,
            }
        for line in r["the_geom"]["coordinates"]:
            if len(line) < 2 or not all(
                -74.4 < x < -73.5 and 40.3 < y < 41.1 for x, y in line
            ):
                raise ValueError(f"Invalid DOT geometry: {dataset}")
            rows.append(
                [
                    [[round(y, 6), round(x, 6)] for x, y in line],
                    title,
                    label(dataset, r.get("segmentid") or r.get("pay_by_cel")),
                    lane,
                ]
            )
    save(name, rows, note)

stations = json.loads(
    source(
        "station_information",
        "https://gbfs.citibikenyc.com/gbfs/en/station_information.json",
    )
)
save(
    "citiBike",
    [
        [s["lat"], s["lon"], s["name"], s["station_id"]]
        for s in stations["data"]["stations"]
        if s.get("region_id") == "71"
    ],
    "Citi Bike · NYC station inventory. Bikes and docks depend on the latest GBFS station report.",
)

layers = json.loads((root / "layers/index.json").read_bytes())
for name in ["recreation", "incidents"]:
    meta = layers[name]
    inputs[name] = {"snapshot": meta["snapshot"]}

    def points(meta=meta, name=name):
        for key in meta["tiles"]:
            yield from json.loads(
                gzip.decompress((root / f"layers/{name}/{key}.bin").read_bytes())
            )

    if name == "recreation":
        # Exact primary labels from extract-places.py; additional court flags are
        # permit categories. Never infer a sport from the park's name.
        facilities = {
            "Baseball field": "baseball",
            "Basketball court": "basketball",
            "Bocce court": "bocce",
            "Cricket field": "cricket",
            "Flag football field": "flagFootball",
            "Football field": "football",
            "Handball court": "handball",
            "Hockey": "hockey",
            "Multi-purpose play area": "multiPurpose",
            "Netball court": "netball",
            "Pickleball court": "pickleball",
            "Rugby field": "rugby",
            "Soccer field": "soccer",
            "Softball field": "softball",
            "Tennis court": "tennis",
            "Track": "track",
            "Volleyball court": "volleyball",
        }
        courts = {v.title(): v for k, v in facilities.items() if k.endswith(" court")}
        rows = []
        for lat, lon, _, title, ref in points():
            tags = []
            if ref.startswith("qnem-b8re"):
                parts = title.split(" · ")[:-1]
                while parts and parts[-1] in courts:
                    tags.append(courts[parts.pop()])
                primary = parts[-1]
                if primary != "Athletic facility":
                    tags.append(facilities[primary])
            rows.append([lat, lon, title, ref, sorted(set(tags))])
        if len(rows) != meta["records"]:
            raise ValueError("Incomplete NYC Parks inventory")
        save(name, rows, meta["note"])
    else:
        counts = defaultdict(lambda: defaultdict(lambda: [0] * 12))
        total = 0
        for lat, lon, date, title, _ in points():
            offense = title.split(" · ")[0]
            cell = (int(lat * 400), int(lon * 400 // 1))
            counts[offense][cell][int(date[5:7]) % 12] += 1
            total += 1
        if total != meta["records"]:
            raise ValueError("Incomplete NYPD overview")
        offenses = {}
        for offense, grid in sorted(counts.items()):
            key = "crime-" + hashlib.sha256(offense.encode()).hexdigest()[:12]
            offenses[offense] = key
            save(key, [[*cell, *months] for cell, months in grid.items()], offense)
        (output / "offenses.json").write_text(
            json.dumps({"snapshot": meta["snapshot"], "offenses": offenses})
        )


def services(z, day, weekday):
    active = {
        r["service_id"]
        for r in table(z, "calendar")
        if r[weekday] == "1" and r["start_date"] <= day <= r["end_date"]
    }
    for r in table(z, "calendar_dates"):
        if r["date"] == day:
            (active.add if r["exception_type"] == "1" else active.discard)(
                r["service_id"]
            )
    if not active:
        raise ValueError(f"MTA feed does not cover {day}")
    return active


def table(z, name):
    return csv.DictReader(
        io.TextIOWrapper(z.open(name + ".txt"), encoding="utf-8-sig", newline="")
    )


stations = json.loads(
    source("stations", "https://data.ny.gov/resource/39hk-dx4f.json?$limit=1000")
)
station_ids = {r["gtfs_stop_id"]: r["station_id"] for r in stations}
if len(station_ids) != len(stations) or len(stations) >= 1000:
    raise ValueError("Check MTA station crosswalk")
save(
    "stations",
    [
        [
            float(r["gtfs_latitude"]),
            float(r["gtfs_longitude"]),
            "",
            label(r["stop_name"], "Station", r.get("daytime_routes")),
            f"39hk-dx4f · {r['station_id']}:{r['gtfs_stop_id']}",
        ]
        for r in stations
    ],
    "MTA Subway Stations · GTFS parent station points and daytime services",
)
calendar = defaultdict(list)
departures = defaultdict(lambda: defaultdict(list))
for feed in ["subway", "b", "bx", "m", "q", "si", "busco"]:
    z = zipfile.ZipFile(
        io.BytesIO(
            source(feed, f"https://rrgtfsfeeds.s3.amazonaws.com/gtfs_{feed}.zip")
        )
    )
    dates = list(table(z, "calendar"))
    day = datetime.strptime(min(r["start_date"] for r in dates), "%Y%m%d")
    while day.strftime("%Y%m%d") <= max(r["end_date"] for r in dates):
        for service in sorted(
            services(z, day.strftime("%Y%m%d"), day.strftime("%A").lower())
        ):
            calendar[day.date().isoformat()].append(feed + ":" + service)
        day += timedelta(days=1)
    routes = {
        r["route_id"]: r["route_short_name"] or r["route_id"]
        for r in table(z, "routes")
    }
    trips = {
        r["trip_id"]: (
            r["service_id"],
            label(routes[r["route_id"]], r.get("trip_headsign")),
        )
        for r in table(z, "trips")
    }
    stops = {
        r["stop_id"]: station_ids.get(r.get("parent_station"))
        if feed == "subway"
        else r["stop_id"]
        for r in table(z, "stops")
    }
    # Do not count the final arrival as a boarding opportunity.
    previous = None
    visited = set()
    for row in table(z, "stop_times"):
        last, previous = previous, row
        if not last or row["trip_id"] != last["trip_id"]:
            if row["trip_id"] in visited:
                raise ValueError(f"Noncontiguous MTA trip in {feed}")
            visited.add(row["trip_id"])
            continue
        if int(row["stop_sequence"]) <= int(last["stop_sequence"]):
            raise ValueError(f"Unordered MTA trip in {feed}")
        if last.get("pickup_type") == "1":
            continue
        service, route = trips[last["trip_id"]]
        hour, minute, second = map(int, last["departure_time"].split(":"))
        stop = stops[last["stop_id"]]
        if not stop or not stop.isdigit() or hour >= 48:
            raise ValueError(f"Unmapped stop or invalid time: {last}")
        key = ("transit" if feed == "subway" else "bus") + ":" + stop
        departures[key][feed + ":" + service, route].append(
            hour * 3600 + minute * 60 + second
        )
    print(feed, len(departures), flush=True)

save("calendar", calendar, "MTA GTFS · New York service dates including exceptions")
shards = defaultdict(dict)
for key, groups in departures.items():
    shards[int(key.split(":")[1]) % 256][key] = [
        [service, route, sorted(times)] for (service, route), times in groups.items()
    ]
for shard, records in shards.items():
    save(
        f"times-{shard}",
        records,
        "MTA GTFS · scheduled boarding times in seconds from service midnight",
    )
(output / "index.json").write_text(
    json.dumps({"inputs": inputs, "layers": inventory}, sort_keys=True)
)
