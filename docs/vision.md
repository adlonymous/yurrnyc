# Product vision

The first decision YurrNYC should help a renter make is **“Is this apartment worth the trip, and what should I ask before I go?”**

An apartment listing rarely explains whether heat complaints recur every winter, whether a neighboring lot has a construction permit, or how far you have to walk to reach a basketball court. A renter should be able to investigate these questions in one place and see the evidence behind each answer.

## A typical investigation

1. Enter a listing address. Confirm the matched building, particularly when a tax lot contains several buildings.
2. Review a timeline of complaints, inspections, violations, and recorded corrections. Ask whether a problem recurred after an earlier case closed.
3. Explore the surrounding 100–500 meters. Overlay several map layers, change the dates, and compare equivalent periods.
4. Ask about the visible records, open citations, and follow leads. Selecting a finding in chat should restore its map filters.
5. Save the investigation, compare it with another address, and take specific questions to the broker or viewing.
6. Optionally record what the visit revealed. Keep personal observations distinct from public records.

## Questions to support

| Area | Example question |
| --- | --- |
| Housing | Were heat or hot-water problems reported in more than one winter? Were violations issued? |
| Ownership and rent regulation | Who manages the building? What evidence exists about rent stabilization or rent control? |
| Sanitation | Were rats observed on this lot or only reported elsewhere on the block? |
| Construction and roadwork | Which permits cover adjacent lots or nearby street segments, and when? |
| Public safety | Which incidents were reported nearby, by category and time period? |
| Parking | When would street cleaning require moving a car? Is occupancy data available? |
| Transit and infrastructure | Where is the nearest accessible subway entrance? |
| Parks and recreation | Can I walk to a public basketball court in ten minutes? Is its condition known? |
| Amenities and environment | Are groceries, green space, and flood exposure relevant to my shortlist? |

## What a good answer does

- Establish scope: apartment, building, tax lot, street segment, or surrounding area. Disclose uncertain matches and imprecise locations.
- Distinguish complaints, inspected findings, agency statuses, estimates, and personal observations. A closed complaint alone cannot verify a repair.
- Treat rent control and rent stabilization separately. Building-level evidence alone cannot determine an apartment's legal status.
- Describe reported incidents with dates, coverage, and limitations. Avoid neighborhood safety scores and predictions of personal risk.
- Distinguish a permit from work in progress, legal curb use from available parking, and straight-line distance from a walking route.
- Explain missing, stale, or inaccessible data. Offer a concrete verification step when one is available.

## Map workspaces

YurrNYC helps people understand what it’s like to live in New York and how the city came to be built this way. The product direction is two map workspaces with an optional expanded analysis mode:

- **Explore** (`/map`) starts with everyday questions about a home and its surroundings.
- **[Development](development-map.md)** (`/development`) starts with what exists on a site and its current zoning. Future investigations should trace changes over time and assess design quality alongside the number of homes.

Switching workspaces should keep the selected place, camera and 2D or 3D mode. Each workspace remembers its own layers. **Analysis** keeps the map in view and prioritizes lot facts and side-by-side comparisons. Charts, calculations and sources expand on demand. Closing it should return to the same map selection.

For example, compare the recorded homes, lot areas, construction years and current zoning of 1715 and 1725 Dorchester Road. The difference in home counts raises a question about the block’s history. Answering it takes historical zoning and building records. Keep observed facts, regulatory interpretations and hypothetical designs distinct.

## Longer-term scope

Support personalized discovery across addresses and neighborhoods. A renter can specify priorities such as an accessible station, overnight parking, and an outdoor court. Show tradeoffs and unknowns for each preference.

Keep a catalog of unmet needs. For example, knowing where courts are leaves a separate question about usable hoops. Repeated demand could justify a new public source, a paid integration, or a field survey funded by a bounty. Collection, verification, licensing, and payment rules must be in place before opening a marketplace.

NYC is the first city. Future cities should reuse the investigation, map, catalog, and evaluation systems while defining their own geography, identifiers, and regulatory context.
