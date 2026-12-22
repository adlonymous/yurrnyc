CREATE TABLE IF NOT EXISTS hpd_releases (revision INTEGER PRIMARY KEY, snapshot TEXT UNIQUE NOT NULL, manifest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hpd_buildings (snapshot TEXT NOT NULL, bin TEXT NOT NULL, building TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(snapshot,bin,building)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS hpd_history (snapshot TEXT NOT NULL, building TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(snapshot,building,part)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS hpd_conflicts (snapshot TEXT NOT NULL, building TEXT NOT NULL, excluded INTEGER NOT NULL, PRIMARY KEY(snapshot,building)) WITHOUT ROWID;
