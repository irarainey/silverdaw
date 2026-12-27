import { existsSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const VERSION = 2
const schema = `
  CREATE TABLE files (
    identity TEXT PRIMARY KEY, path TEXT NOT NULL, override INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, field TEXT NOT NULL CHECK(field IN ('genre','tags')),
    name TEXT NOT NULL, normalized TEXT NOT NULL, UNIQUE(field, normalized)
  ) STRICT;
  CREATE TABLE assignments (
    identity TEXT NOT NULL REFERENCES files ON DELETE CASCADE,
    label INTEGER NOT NULL REFERENCES labels, position INTEGER NOT NULL,
    PRIMARY KEY(identity, label)
  ) STRICT;
  CREATE INDEX by_label ON assignments(label);
  CREATE TABLE state (revision INTEGER NOT NULL) STRICT;
  INSERT INTO state VALUES(0);
`

/** SQLite's snapshot includes committed changes even after an interrupted write. */
export function openTagDatabase(path: string): DatabaseSync {
  const existing = existsSync(path)
  if (existing && !statSync(path).size) throw new Error('Empty personal tags database.')
  const db = new DatabaseSync(path)
  try {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (existing && (version < 1 || version > VERSION)) throw new Error('Unknown personal tags database.')
    if (version < VERSION) {
      if (existing) db.prepare('VACUUM INTO ?').run(`${path}.v${version}-${Date.now()}.bak`)
      db.exec('BEGIN IMMEDIATE')
      if (!existing) db.exec(schema)
      if (version < 2) db.exec('ALTER TABLE labels ADD COLUMN recent INTEGER NOT NULL DEFAULT 0')
      db.exec(`PRAGMA user_version = ${VERSION}; COMMIT`)
    }
    // TEMP tables participate in rollback but never become persistent undo history.
    db.exec(`
      CREATE TEMP TABLE affected (identity TEXT PRIMARY KEY, path TEXT NOT NULL);
      CREATE TEMP TABLE old_files AS SELECT * FROM files LIMIT 0;
      CREATE TEMP TABLE old_labels AS SELECT * FROM labels LIMIT 0;
      CREATE TEMP TABLE old_assignments AS SELECT * FROM assignments LIMIT 0;
      CREATE TEMP TABLE undo (count INTEGER);
    `)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function checkpoint(db: DatabaseSync, count: number): void {
  db.exec(`
    DELETE FROM old_files; DELETE FROM old_labels; DELETE FROM old_assignments; DELETE FROM undo;
    INSERT INTO old_files SELECT * FROM files WHERE identity IN (SELECT identity FROM affected);
    INSERT INTO old_assignments SELECT * FROM assignments WHERE identity IN (SELECT identity FROM affected);
    INSERT INTO old_labels SELECT * FROM labels;
  `)
  db.prepare('INSERT INTO undo VALUES (?)').run(count)
}

export function restoreCheckpoint(db: DatabaseSync): void {
  db.exec(`
    PRAGMA defer_foreign_keys = ON;
    DELETE FROM files WHERE identity IN (SELECT identity FROM affected);
    DELETE FROM labels;
    INSERT INTO labels SELECT * FROM old_labels;
    INSERT INTO files SELECT * FROM old_files;
    INSERT INTO assignments SELECT * FROM old_assignments;
    DELETE FROM undo;
  `)
}
