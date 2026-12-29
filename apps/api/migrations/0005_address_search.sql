CREATE INDEX IF NOT EXISTS address_by_bin ON address_points(version,json_extract(payload,'$.bin'),point_id);
