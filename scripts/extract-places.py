# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0"]
# ///
"""Geometry processing for download-places.ts. Emit only public place attributes."""

import hashlib
import json
import sys
from pathlib import Path

import osmium
from shapely import from_wkb, prepare
from shapely.geometry import Point, shape


def records(dataset):
    return json.loads((root / f"{dataset}.json").read_bytes())


def emit(source, key, point, title, detail):
    print(
        json.dumps(
            {
                "source": source,
                "sourceId": key,
                "latitude": point.y,
                "longitude": point.x,
                "title": title,
                "detail": detail,
            }
        )
    )


def interior_point(geometry):
    return max(geometry.geoms, key=lambda part: part.area).representative_point()


def amenity_type(tags):
    shop = tags.get("shop")
    if tags.get("amenity") == "pharmacy" or shop == "pharmacy":
        return "Pharmacy"
    if shop in ("supermarket", "grocery", "convenience", "greengrocer"):
        return f"Grocery · {shop}"
    if shop == "laundry" and tags.get("self_service") != "no":
        return (
            "Laundromat"
            if tags.get("self_service") == "yes"
            else "Laundry · self-service unknown"
        )
    return None


def extract_amenities():
    boroughs = {row["boroname"]: shape(row["the_geom"]) for row in records("gthc-hcne")}
    if set(boroughs) != {"Brooklyn", "Manhattan", "Queens", "Bronx", "Staten Island"}:
        raise ValueError("Incomplete borough boundaries")
    for geometry in boroughs.values():
        prepare(geometry)
    entrances = {}
    factory = osmium.geom.WKBFactory()
    features = (
        osmium.FileProcessor(root / "new-york.osm.pbf")
        .with_areas()
        .with_filter(osmium.filter.KeyFilter("entrance", "shop", "amenity"))
    )
    coverage = set()
    for feature in features:
        tags = feature.tags
        if tags.get("access") in ("no", "private") or tags.get("disused") == "yes":
            continue
        if feature.is_node() and tags.get("entrance") in ("yes", "main", "shop"):
            entrances[feature.id] = (tags["entrance"] != "main", feature.id)
        category = amenity_type(tags)
        if not category:
            continue
        if feature.is_node():
            key = f"node/{feature.id}"
            point = Point(feature.location.lon, feature.location.lat)
            precision = "mapped point"
        elif feature.is_area():
            key = ("way/" if feature.from_way() else "relation/") + str(
                feature.orig_id()
            )
            doors = [
                (entrances[n.ref], n.lon, n.lat)
                for ring in feature.outer_rings()
                for n in ring
                if n.ref in entrances
            ]
            if doors:
                _, lon, lat = min(doors)
                point = Point(lon, lat)
                precision = "mapped entrance"
            else:
                point = interior_point(from_wkb(factory.create_multipolygon(feature)))
                precision = "approximate area point"
        else:
            continue
        for name, boundary in boroughs.items():
            if boundary.covers(point):
                coverage.add(name)
                emit(
                    "osm-new-york",
                    key,
                    point,
                    tags.get("name") or category.split(" · ")[0],
                    f"{category} · {precision}",
                )
                break
    if coverage != set(boroughs):
        raise ValueError("Missing borough in OSM extract")


SPORTS = {
    "HDB": "Handball court",
    "BKB": "Basketball court",
    "TNS": "Tennis court",
    "SFB": "Softball field",
    "SCR": "Soccer field",
    "BSB": "Baseball field",
    "VLB": "Volleyball court",
    "TRK": "Track",
    "MPPA": "Multi-purpose play area",
    "FTB": "Football field",
    "BOC": "Bocce court",
    "CRK": "Cricket field",
    "PKB": "Pickleball court",
    "HKY": "Hockey",
    "NTB": "Netball court",
    "RBY": "Rugby field",
    "FFB": "Flag football field",
    None: "Athletic facility",
}


def extract_recreation():
    parks = {}
    for row in records("enfh-gkve"):
        if row["retired"]:
            continue
        key = row["gispropnum"]
        parks[key] = row["signname"]
        emit(
            "enfh-gkve",
            key,
            interior_point(shape(row["multipolygon"])),
            parks[key],
            f"{row['typecategory']} · approximate area point",
        )
    for row in records("qnem-b8re"):
        if row["featurestatus"] != "Active":
            continue
        geometry = shape(row["multipolygon"])
        key = (
            row.get("system") or "geometry-" + hashlib.sha256(geometry.wkb).hexdigest()
        )
        sport = SPORTS[row.get("primary_sport")]
        park = parks.get(row.get("gispropnum"))
        title = f"{park} · {sport}" if park else sport
        courts = [
            k.title()
            for k in (
                "basketball",
                "handball",
                "pickleball",
                "tennis",
                "volleyball",
                "bocce",
                "netball",
            )
            if row.get(k) and k not in sport.lower()
        ]
        emit(
            "qnem-b8re",
            key,
            interior_point(geometry),
            title,
            " · ".join([sport, *courts, "approximate area point"]),
        )


root = Path(sys.argv[1])
extract_recreation()
extract_amenities()
