CREATE TABLE IF NOT EXISTS neighborhood_releases (revision INTEGER PRIMARY KEY, layer TEXT NOT NULL, snapshot TEXT UNIQUE NOT NULL, manifest TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS neighborhood_latest ON neighborhood_releases(layer,revision);
CREATE TABLE IF NOT EXISTS neighborhood_cells (snapshot TEXT NOT NULL, cell TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(snapshot,cell,part)) WITHOUT ROWID;
