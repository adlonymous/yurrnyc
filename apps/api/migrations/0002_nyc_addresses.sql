CREATE TABLE IF NOT EXISTS address_releases (revision INTEGER PRIMARY KEY, version TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS address_points (version TEXT NOT NULL, lookup TEXT NOT NULL, point_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(version,lookup,point_id)) WITHOUT ROWID;
