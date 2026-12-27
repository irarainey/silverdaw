import { copyFileSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { FileTagDatabase } from '@main/fileTagDatabase'
import { openTagDatabase } from '@main/fileTagSchema'
import { fileTagRequest, type TagRequest } from '@shared/fileTags'

let root: string
let path: string
let db: DatabaseSync
let tags: FileTagDatabase
let a: string
let b: string

function open(): void {
  db = openTagDatabase(path)
  tags = new FileTagDatabase(db)
}

beforeEach(() => {
  // Match identifyFile's native expansion of Windows 8.3 TEMP aliases.
  root = mkdtempSync(join(realpathSync.native(tmpdir()), 'silverdaw-tags-'))
  path = join(root, 'test.sqlite')
  a = join(root, 'first.wav')
  b = join(root, 'second.wav')
  writeFileSync(a, 'original')
  writeFileSync(b, 'second')
  open()
})

afterEach(() => {
  if (db.isOpen) db.close()
  rmSync(root, { recursive: true })
})

function run(request: TagRequest, roots = [root]) {
  return tags.execute(fileTagRequest.parse(request), { roots, extensions: ['wav'] })
}

function batch(): Extract<TagRequest, { action: 'apply' }> {
  const { revision, files } = run({ action: 'capture', paths: [a, b] })
  files[0].choice = { genre: [], tags: [' House ', 'FX'] }
  files[1].choice = { genre: ['House'], tags: ['fx'] }
  return { action: 'apply', files, revision }
}

it('persists explicit empty choices independently of the index and keeps only session undo', () => {
  const edit = run(batch())
  expect(edit.undoCount).toBe(2)
  expect(edit.files[1].choice.tags).toEqual(['FX'])
  const undo = run({ action: 'undo', revision: edit.revision })
  expect(undo.files.map(f => f.choice.genre)).toEqual([null, null])
  run(batch())
  db.close()
  open()
  expect(() => run({ action: 'read', paths: [a] }, [])).toThrow()
  const restored = run({ action: 'read', paths: [a, b] })
  expect(restored.files.map(f => f.choice.genre)).toEqual([[], ['House']])
  expect(restored.undoCount).toBeNull()
  expect(readFileSync(a, 'utf8')).toBe('original')
})

it('revalidates even unchanged targets and rolls back a failed write including undo', () => {
  run(batch())
  const edit = batch()
  edit.files[0].choice.tags = ['new']
  writeFileSync(b, 'changed')
  expect(() => run(edit)).toThrow(/changed/)
  const retry = batch()
  for (const file of retry.files) file.choice.tags = ['new']
  db.exec(`CREATE TRIGGER fail BEFORE INSERT ON assignments WHEN
    (SELECT COUNT(*) FROM assignments WHERE label = NEW.label) > 0
    BEGIN SELECT RAISE(ABORT, 'write failure'); END`)
  expect(() => run(retry)).toThrow(/write failure/)
  expect(run({ action: 'list' }).values?.some(v => v.name === 'new')).toBe(false)
  expect(run({ action: 'undo', revision: edit.revision }).files.every(f => !f.choice.tags.length)).toBe(true)
})

it('rejects revoked or non-audio targets without disturbing the previous edit', () => {
  const { revision } = run(batch())
  const edit = batch()
  edit.files[0].choice.tags.push('New')
  const revoked = new Int32Array(new SharedArrayBuffer(4))
  Atomics.store(revoked, 0, 1)
  expect(() => tags.execute(edit, { roots: [root], extensions: ['wav'], revoked })).toThrow(/access changed/)
  expect(() => run({ action: 'capture', paths: [path] })).toThrow()
  expect(run({ action: 'undo', revision }).files).toHaveLength(2)
})

it('loads files starting with dots alongside other files but still rejects parent paths', () => {
  const intro = join(root, '..Intro.wav')
  writeFileSync(intro, 'intro')
  const paths = [a, intro, b]
  expect(run({ action: 'read', paths }).files.map(file => file.path)).toEqual(paths)
  expect(() => run({ action: 'read', paths: [join(root, '..', 'outside.wav')] })).toThrow(/outside/)
})

it('upgrades bare IDs and old timestamp keys, retaining the latest edit after metadata changes', () => {
  const { files } = run({ action: 'capture', paths: [a, b] })
  const id = files[0].stamp.split('|')[1]
  const stamp = files[1].stamp
  const older = stamp.replace(/\|[^|]+$/, '|1:1')
  db.exec(`PRAGMA user_version = 2;
    INSERT INTO labels VALUES (1, 'tags', 'Intro', 'INTRO', 1), (2, 'genre', 'House', 'HOUSE', 2)`)
  const insertFile = db.prepare('INSERT INTO files VALUES (?, ?, ?)')
  const assign = db.prepare('INSERT INTO assignments VALUES (?, ?, 0)')
  insertFile.run(id, a, 0)
  assign.run(id, 1)
  insertFile.run(older, b, 0)
  assign.run(older, 1)
  insertFile.run(stamp, b, 1)
  assign.run(stamp, 2)
  db.close()
  writeFileSync(b, 'updated metadata')
  open()
  expect(run({ action: 'read', paths: [a, b] }).files.map(file => file.choice)).toEqual([
    { genre: null, tags: ['Intro'] }, { genre: ['House'], tags: [] }
  ])
  expect(run({ action: 'list' }).values?.map(label => label.count)).toEqual([1, 1])
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(readdirSync(root).some(name => name.endsWith('.bak'))).toBe(true)
})

it('counts retained records, merges within a field and undoes deletes without restoring embedded genres', () => {
  run(batch())
  const { values, revision } = run({ action: 'list' }, [])
  expect(values?.find(v => v.name === 'FX')?.count).toBe(2)
  const id = values!.find(v => v.field === 'tags' && v.name === 'House')!.id
  const renamed = run({ action: 'manage', revision, id, name: 'Clean' })
  expect(renamed.files[0].choice.tags).toEqual(['Clean', 'FX'])
  const merged = run({ action: 'manage', revision: renamed.revision, id, name: 'fx' })
  expect(merged.files[0].choice.tags).toEqual(['FX'])
  const undo = run({ action: 'undo', revision: merged.revision })
  expect(undo.files[0].choice.tags).toEqual(['Clean', 'FX'])
  const genre = values!.find(v => v.field === 'genre')!
  const deleted = run({ action: 'manage', revision: undo.revision, id: genre.id, name: null })
  expect(deleted.files[0].choice.genre).toEqual([])
  expect(run({ action: 'undo', revision: deleted.revision }).files[0].choice.genre).toEqual(['House'])
})

it('leaves moved files and replacements without personal tags or genre overrides', () => {
  run(batch())
  const moved = join(root, 'moved.wav')
  renameSync(a, moved)
  copyFileSync(moved, a)
  const empty = { genre: null, tags: [] }
  expect(run({ action: 'read', paths: [a, moved] }).files.map(file => file.choice)).toEqual([empty, empty])
  const { revision, files } = run({ action: 'capture', paths: [moved] })
  expect(files[0].choice).toEqual(empty)
  files[0].choice.tags = ['New']
  const saved = run({ action: 'apply', revision, files })
  expect(saved.files[0].choice.tags).toEqual(['New'])
  expect(run({ action: 'undo', revision: saved.revision }).files[0].choice).toEqual(empty)
})

it('backs up before a failed migration and refuses to replace an unreadable database', () => {
  run(batch())
  db.exec('PRAGMA user_version = 1')
  db.close()
  expect(() => open()).toThrow(/duplicate column/)
  const backup = readdirSync(root).find(name => name.endsWith('.bak'))!
  for (const source of [path, join(root, backup)]) {
    const copy = new DatabaseSync(source, { readOnly: true })
    expect(copy.prepare('SELECT count(*) AS n FROM files').get()?.n).toBe(2)
    expect(copy.prepare('PRAGMA user_version').get()?.user_version).toBe(1)
    copy.close()
  }
  writeFileSync(path, 'not a database')
  expect(() => open()).toThrow()
  expect(readFileSync(path, 'utf8')).toBe('not a database')
})
