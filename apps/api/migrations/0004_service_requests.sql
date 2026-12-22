CREATE TABLE IF NOT EXISTS service_request_releases (revision INTEGER PRIMARY KEY, snapshot TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS service_request_cells (snapshot TEXT NOT NULL, cell TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(snapshot,cell,part)) WITHOUT ROWID;
