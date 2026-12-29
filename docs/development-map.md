# Development map

Open `/development` to start near Dorchester Road in Brooklyn, or switch from `/map` to keep the current camera and address. Lots appear at Leaflet zoom 16 or MapLibre zoom 15. At broader scales use **Zoom to see lots**. The date range controls reports; property and zoning records use their own snapshots.

Select a lot, open **Analysis**, choose **Pin to compare**, then select another lot. For example, compare 1725 and 1715 Dorchester Road. The table shows 24 and 2 recorded homes respectively. Both lots have a primary district of R4A. Explaining the difference requires additional evidence such as historical zoning, permits and alterations.

In 3D, each model’s ground anchor selects a single tax lot for both building color and roof clicks. The ground retains its original appearance. Yellow highlights the selected lot’s buildings and dark ink marks a pinned comparison. Unmatched or ambiguous anchors retain the original materials. Check the address, lot identifier and 2D boundary for sites with several buildings or structures that cross lot lines. The color represents the whole lot; it cannot verify a building identifier or allocate homes among buildings. Use 2D to see vacant lots.

The pinned Tiltshift build adapter in `apps/api/build.mjs` adds a lookup to the existing mesh tint pass. On SDK upgrades verify the geographic conversion, packed color format and invalidation of loaded and incoming meshes. Check both a parcel comparison and switching back to Explore.

Expand **Year built in view**, **Floor area calculator** or **Sources** below the lot facts. The year chart counts tax lots with known construction years in the map bounding box. It cannot measure housing production. The FAR slider multiplies one hypothetical floor area ratio by the selected tax lot area. It does not calculate permitted density, available development rights or feasible homes. A map link shares the view and lens; it omits comparison pins and slider settings.

## Build and verify

Use Python 3 with `requests`. Restore the frozen `.alchemy/rodent-lots/i38t-6if2-*.gz` Digital Tax Map pages from `scripts/build-rodent-lots.py`, including the count response. Use a single complete extract. Run `python scripts/build-development.py` from the project root before archiving `apps/api/dist`. The builder checks revision timestamps and page sizes and caches responses under `.alchemy/development`. Preserve the generated `public/nyc/development` directory with the release. Run `DEVELOPMENT=1 SMOKE_URL=http://127.0.0.1:8794 pnpm exec playwright test development` against a full local preview.

| Dataset | Use |
| --- | --- |
| [NYC Finance Digital Tax Map](https://data.cityofnewyork.us/d/i38t-6if2) | Unique boundaries with consistent borough, block and lot identifiers. Omit ambiguous duplicates. |
| [NYC Planning PLUTO](https://data.cityofnewyork.us/d/64uk-42ks) | Lot-level homes, area, approximate year, floors, land use, building count and built FAR. Homes per acre = residential units × 43,560 ÷ lot square feet, rounded. |
| [NYC Planning Zoning Tax Lot Database](https://data.cityofnewyork.us/d/fdkv-4t4z) | Color by primary district family. Show district codes, overlays, special districts and map sheet on inspection where listed. |

Join by exact BBL only. Condo billing lots can differ from physical lots. Missing matches remain unknown. The first release maps 857,896 tax lots with 846,002 PLUTO matches and 857,852 zoning matches. These are independent counts. The manifest includes tile hashes and the source revisions. The same geometry can appear in adjacent tiles; deduplicate by BBL before counting.
