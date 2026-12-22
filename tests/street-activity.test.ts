import { expect, test } from "vitest"
import { dotCoordinates } from "../scripts/download-street-activity.ts"
import { streetQueries } from "../scripts/street-activity-sources.ts"

test("DOT State Plane feet agree with proj4 EPSG:2263 reference points", () => {
  expect(dotCoordinates(987569, 172062)).toEqual({ latitude: 40.638946, longitude: -73.988041 })
  expect(dotCoordinates(1031501, 258434)).toEqual({ latitude: 40.875889, longitude: -73.829141 })
  expect(dotCoordinates(913000, 132000)).toEqual({ latitude: 40.528699, longitude: -74.256302 })
})

test("NYPD projects only a key, report day, categories and rounded positions", () => {
  for (const feed of [streetQueries.current, streetQueries.historic]) {
    expect(feed[1]).toBe(
      "cmplnt_num,rpt_dt,ofns_desc,law_cat_cd,round(latitude,3) as lat,round(longitude,3) as lon",
    )
  }
})
