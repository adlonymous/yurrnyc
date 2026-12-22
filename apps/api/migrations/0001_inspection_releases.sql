CREATE TABLE IF NOT EXISTS inspection_releases (revision INTEGER PRIMARY KEY, snapshot TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS inspection_cells (snapshot TEXT NOT NULL, cell TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(snapshot,cell));
