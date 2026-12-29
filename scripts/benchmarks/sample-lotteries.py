"""Freeze public advertised rents and building IDs before exercising the resolver."""
import csv
import json
import sys
import time
from collections import defaultdict
from pathlib import Path
from urllib.request import urlopen

source, register = map(Path, sys.argv[1:])
links = defaultdict(list)
for building, bin_id, status in csv.reader(register.open()):
    links[bin_id].append(building)

boroughs = {"SI": "Staten Island", "BX": "Bronx", "BK": "Brooklyn", "MN": "Manhattan", "QN": "Queens"}
rows = json.loads(source.read_text())
cases = []
used = set()
bins = set()
url = "https://a806-housingconnectapi.nyc.gov/HPDPublicAPI/api/Lottery/GetLotteryAdvertisement?lotteryId="
for code, borough in boroughs.items():
    quota = {"SI": 4, "QN": 24, "BK": 24, "BX": 24, "MN": 24}[code]
    for kind in ["Preservation", "New Construction"]:
        limit = quota // 3 if kind == "Preservation" else quota
        for row in sorted(rows, key=lambda r: int(r["lottery_id"]), reverse=True):
            if sum(c["borough"] == borough for c in cases) >= limit:
                break
            if row["borough"] != code or row["development_type"] != "Rental" or row["reporting_construction_type"] != kind:
                continue
            lottery = row["lottery_id"]
            bin_id = row.get("address_buildingidentificationnumber")
            if lottery in used or not bin_id or bin_id in bins or bin_id.endswith("000000") or links[bin_id] != [row.get("hpd_building_id")]:
                continue
            time.sleep(0.3)
            with urlopen(url + lottery, timeout=30) as response:
                ad = json.load(response)
            if not ad or str(ad["lotteryId"]) != lottery:
                continue
            rents = [u["actualRent"] for u in ad["units"] if u.get("actualRent", 0) and u["actualRent"] > 0]
            if not rents:
                continue
            cases.append(dict(lottery=lottery, borough=borough, kind=kind, bin=bin_id,
                              building=row["hpd_building_id"], address=f'{row["house_number"]} {row["street_name"]}, {borough}',
                              rentMin=min(rents), rentMax=max(rents)))
            used.add(lottery)
            bins.add(bin_id)
    print(borough, len(cases), flush=True)
if len(cases) != 100:
    raise ValueError("Insufficient listings for borough quotas")
Path("catalog/evaluation/listings.json").write_text(json.dumps(cases, indent=2) + "\n")
