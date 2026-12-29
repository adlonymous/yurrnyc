CREATE INDEX IF NOT EXISTS address_by_street ON address_points(version, substr(lookup,1,2) || substr(lookup,3+instr(substr(lookup,3),':')));
