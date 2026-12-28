# What a map color means

**Target specification v1 · NYC.** A record can color only the geography its source supports. If a complaint is linked to one building, it contributes nothing to the color of the building next door. This rule also applies when zooming out, blending layers and inspecting an address.

The [layer policy](../apps/api/src/map-layer-policy.ts) assigns every selectable [map layer](../apps/api/src/map-layers.ts) a geometry and measure. Only the four report density layers participate in blending in the picker. Earlier amenity links still work. See the [deferred overlay catalog](overlay-backlog.md) for proposed additions.

## What to draw

| Layer | What the map measures | Display and limits |
| --- | --- | --- |
| Fire stations `firehouses` | FDNY firehouse addresses | Inventory points. No response times. |
| Police stations `precincts` | NYPD precinct directory addresses | Matched sites only. No jurisdiction or safety inference. |
| Hospitals `hospitals` | NYS Health hospital facility IDs | No implied emergency care. |
| Emergency departments `emergency` | NYS Health Emergency Department service certifications | Facility location, not the ER entrance or current capacity. |
| Clinics `clinics` | Diagnostic and treatment centers and fixed extension clinics | Excludes mobile and school-based records. Services and access vary. |
| Noise `noise` | Distinct 311 requests by creation date | Continuous report density. Repeat calls count. No decibel or indoor noise estimate. |
| Sanitation `sanitation` | Distinct sanitation requests by creation date | Continuous report density. Show complaint types on inspection. No cleanliness grade. |
| Illegal parking `illegal_parking` | Distinct illegal parking requests by creation date | Continuous report density. Neither spaces nor tickets are counted. |
| Reported incidents `incidents` | Distinct NYPD reports by report day | Continuous report density. Keep locations coarse. Never associate a report with a building. Disclose the September 2026 cutoff. |
| HPD complaints `complaints` | Distinct complaint IDs per verified BIN by receipt date | Shade only matched footprints. Show filings and problem counts separately. |
| HPD violations `violations` | Distinct violation IDs per verified BIN by inspection date | Shade only matched footprints. Show class and status separately, including open at extraction. |
| Rodent inspections `rodents` | Visits by date and exact DOHMH result | Shade verified tax lots by latest visit. Distinguish rat findings, other failures, passes and treatment/monitoring. Leave unmatched records off the map. |
| Construction permits `construction` | DOB issuances by issue date at the reported site | Group by site; preserve permit, sequence and renewal information. An issuance does not establish active disruption. |
| Street & sidewalk `street_conditions` | Distinct 311 requests by creation date at the reported location | Use a location or verified segment. Do not paint an entire street from one report. |
| Street work `roadwork` | DOT authorizations by issue date | Draw verified work geometry when available. Label inferred locations approximate. A permit cannot establish a closure. |
| Parking signs `parking` | Current mapped sign records | Short street-aligned marks at sign locations. Group co-located signs, preserving wording. No inferred curb spans or availability. |
| Bus stops `bus` | MTA revenue stops allowing boarding | One dot per stop, with route names and stop ID. Schedule inventory only. |
| Bus routes `busRoutes` | MTA bus route shapes | Lines along published paths. Shared segments list services. |
| Bike lanes `bikeLanes` | Current DOT segments with protected or painted facilities in either direction | Green for protected lanes and paths, blue for conventional, curbside and buffered lanes. Protected takes priority on mixed segments. |
| Dedicated bus lanes `busLanes` | DOT segments classified as Bus Lane | Thick violet lines. Hours vary. Shared and unclassified segments excluded. Hide during stop selection. |
| Metered parking `meterZones` | DOT ParkNYC block faces | Purple lines at zoom 15+. Inspect rate and vehicle restrictions; never infer occupancy. |
| Citi Bike `citiBike` | NYC District stations and recent GBFS counts | Blue for open docks, red for full, gray for unavailable. |
| Baseball `baseball` | NYC Parks baseball fields | Primary sport. |
| Basketball `basketball` | NYC Parks basketball facilities | Primary or additional sport. |
| Bocce `bocce` | NYC Parks bocce courts | Primary or additional sport. |
| Cricket `cricket` | NYC Parks cricket fields | Primary sport. |
| Flag football `flagFootball` | NYC Parks flag football fields | Separate primary sport from football. |
| Football `football` | NYC Parks football fields | Primary sport. |
| Handball `handball` | NYC Parks handball courts | Primary or additional sport. |
| Hockey `hockey` | NYC Parks hockey facilities | Primary sport. |
| Multi-purpose play area `multiPurpose` | NYC Parks multi-purpose play areas | No inferred sport. |
| Netball `netball` | NYC Parks netball courts | Primary or additional sport. |
| Rugby `rugby` | NYC Parks rugby fields | Primary sport. |
| Soccer `soccer` | NYC Parks soccer fields | Primary sport. |
| Softball `softball` | NYC Parks softball fields | Primary sport. |
| Track `track` | NYC Parks tracks | Primary sport. |
| Tennis `tennis` | NYC Parks tennis facilities | Primary or additional sport. |
| Pickleball `pickleball` | NYC Parks pickleball facilities | Primary or additional sport. |
| Volleyball `volleyball` | NYC Parks volleyball facilities | Primary or additional sport. |
| Subway routes `subwayRoutes` | MTA subway and Staten Island Railway service lines | Service-colored paths included with Subway. |
| Subway `transit` | Entry-allowed MTA entrances and station points | Show scheduled departures by station ID. Label the 2024 entrance vintage. Count a station once when reporting station choices. |
| Parks & recreation `recreation` | Parks properties and athletic facilities, separately | Show verified property boundaries and facility locations. Current interior points are approximate; they cannot establish entrances or public access. |
| Everyday essentials `amenities` | Mapped destinations by category and source ID | Separate groceries, pharmacies and laundry. Distinguish confirmed self-service tags. Keep OSM credit and license visible. No inference about in-building laundry. |

Sources and extraction rules: [311](service-requests.md), [HPD](hpd-history.md), [DOHMH](inspection-results.md), [DOB, DOT and NYPD](street-activity-extraction.md), [MTA, Parks and OSM](places-extraction.md).

## Building comparison

1. Join a unique HPD building to its Building Identification Number (BIN) and all footprint parts with that BIN. Use structured keys, never a nearest point, parsed display label, shared tax lot or street address alone. Count each ID once across footprint parts and aliases. Ambiguous links stay unshaded and are included in coverage totals.
2. The initial measure is **filing volume**. Show the count, dates, citywide percentile among uniquely linked buildings with positive counts for that measure, and the comparison population size. Label it “complaint count” or “violation count.” Larger buildings can have more filings. Do not treat volume as a housing quality score.
3. A verified, covered building with no matching records gets a distinct zero state. Unknown linkage, unavailable dates and missing coverage get an unavailable state. A missing row in a positive-only export cannot establish zero. Show the distinction in the legend and on selection.
4. A future **per 100 residential units** view requires `100 × distinct IDs / verified residential units` for the same building and period. [PLUTO](properties.md) counts describe a lot. Require a verified one-building lot or a separate building-level count. Exclude missing, zero or ambiguous denominators from the rate and its comparison group. Keep raw counts available. Never mix counts and rates in one scale.
5. Heat, hot water, pests and maintenance are filters on HPD problems. Count distinct complaint IDs within each filter. A filing can appear in several filters. Preserve the dated problems and agency outcomes underneath. Building age belongs to property context; identify approximate lot years and never spread them across neighboring lots.

The [footprint builder](../scripts/build-hpd-footprints.ts) reads pinned HPD links with structured BIN, IDs, dates and coverage, plus a matching footprint release. The explorer bypasses legacy approximate HPD points. Keep the selected building outline visible over its fill.

## Area measurement and blending

- For the four area layers, retain the [existing density kernel](map-explorer.md): sum monthly counts at 1/400° cell centers within about 500 m, weighting by `(1 − (distance / 500 m)²)⁴`. This is a smoothing distance, not an impact boundary. Keep the address investigation radius independent.
- Rank positive NYC land samples from 1–100 for the same source, measure and period. Ties share a rank. Never recalculate against the viewport. Preserve raw counts, supporting records and effective coverage dates. No supporting records means unranked.
- Only **area** selections occupy the two blend axes. Use the most recent two eligible selections, keeping other selections available. Purple increases rightward, green upward, navy means both high. Show the two ranks separately. Leave a missing axis unshaded and explain which rank is unavailable on tap.
- Compare dated layers over their common covered interval. Show the effective dates when shortened. If there is no overlap, disable the blend and explain why. Keep inventory vintages independent of the date picker.
- A future rat finding layer would need a separate measure: visits with either `Failed for Rat Activity` result divided by visits with a pass or an explicit failure. Exclude treatments, monitoring and unknown results. Show numerator, denominator and repeat visits. Validate minimum sample support and inspection selection bias before publishing any area rank. A construction disruption layer similarly requires evidence of work in progress.

## Destinations and access

Use straight-line meters to the nearest qualifying mapped destination and list alternatives within the existing 500 m inventory. Identify representative points. A missing destination within range does not establish absence citywide. Do not turn entrance counts, park centroids or mixed business counts into access scores.

Walking distance requires a versioned pedestrian network, verified public entrances, crossings and barriers. Report the shortest reachable route in meters per category. Keep unreachable, unknown and outside search range distinct. If a relative access view is introduced, define its eligible origins and rank shorter distances higher. Keep it separate from report density.

## Mixed selections

For **noise + housing violations + subway + parking**, keep the purple noise surface. Put violations on individual footprints, subway routes at entrances and sign information at its verified location. Adding a building or place must leave every noise rank and the noise legend unchanged.

- Draw the area surface beneath streets. Keep footprint fills inside building outlines, street evidence on its geometry, and destination symbols above it. Preserve labels, selected outlines and pins. Use a separate keyed legend for each active measure.
- At wide zooms, suppress unreadable footprints and street details with a visible zoom hint. Group dense symbols by type with counts and drill-down. Never substitute a smoothed surface for hidden features. At street scale, restore the actual geometry and allow selection of each overlapping source.
- For multiple measures on one footprint, show one fill at a time with an explicit measure switch. Keep both counts in the building panel. Do not average or stack their colors.
- Preserve selected IDs, displayed measures, axis order, viewport and dates through search, close and shared links. A fresh address search still opens on the building alone unless the user explicitly selected layers.

## Release checks

1. Two adjacent BINs share a lot. Put every filing on A. B's value must remain unchanged at every zoom on both renderers. Neither building inherits the full lot denominator.
2. At 1911 Albemarle Road for December 2025 through November 2026, reconcile the pinned building history: 9 complaints, 12 problems, 12 violations, 2 open at extraction. The five pest problems represent four complaints. Verify matching snapshots before comparing map and investigation results.
3. Check covered zero, ambiguous link, absent geometry and unavailable dates independently. Confirm no inferred street center becomes a verified segment and no park interior point becomes a gate.
4. Add transit between two area selections. Verify the same two ranks and contributing IDs before and after adding HPD. Remove one area layer and confirm the surviving surface matches its single-layer view.
5. Record source and geometry snapshots, transformation version, period, units, exclusions and comparison population with derived data. Reconcile evidence IDs against the pinned sources. Check desktop and mobile legends, record access without color, gesture performance and replay on Leaflet and MapLibre.
