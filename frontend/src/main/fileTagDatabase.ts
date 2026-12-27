import { relative } from 'node:path'
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import {
  sameChoice, tagKey, type TagChoice, type TagFile, type TagRequest, type TagResult, type TagValue
} from '../shared/fileTags'
import { withinRoots } from './browserRoots'
import { checkAccess, identifyFile, requireFile, type TagAccess, type TagIdentity } from './fileTagIdentity'
import { checkpoint, restoreCheckpoint } from './fileTagSchema'

type Stored = { identity: string; path: string }

export class FileTagDatabase {
  private readonly statements = new Map<string, StatementSync>()

  constructor(private readonly db: DatabaseSync) {}

  private sql(query: string): StatementSync {
    let prepared = this.statements.get(query)
    if (!prepared) {
      prepared = this.db.prepare(query)
      this.statements.set(query, prepared)
    }
    return prepared
  }

  private read(files: TagIdentity[]): TagFile[] {
    const results = files.map(({ path, stamp }): TagFile => ({ path, stamp, choice: { genre: null, tags: [] } }))
    const rows = this.sql(`SELECT j.key AS idx, f.path, f.override, l.field, l.name
      FROM json_each(?) j JOIN files f ON f.identity = j.value
      LEFT JOIN assignments a ON a.identity = f.identity LEFT JOIN labels l ON l.id = a.label
      ORDER BY j.key, a.position`).all(JSON.stringify(files.map(file => file.key)))
    for (const row of rows) {
      const { choice, path } = results[Number(row.idx)]
      // A rename can preserve the Windows file ID, but not the tag assignment.
      if (row.path !== path && relative(String(row.path), path) !== '') continue
      if (row.override) choice.genre ??= []
      if (row.field === 'genre') choice.genre?.push(String(row.name))
      if (row.field === 'tags') choice.tags.push(String(row.name))
    }
    return results
  }

  private save(file: TagIdentity, choice: TagChoice, revision: number, before: TagChoice): void {
    this.sql('DELETE FROM files WHERE identity = ?').run(file.key)
    if (choice.genre === null && !choice.tags.length) return
    this.sql('INSERT INTO files VALUES (?, ?, ?)').run(file.key, file.path, Number(choice.genre !== null))
    for (const field of ['genre', 'tags'] as const) {
      const existing = new Set(before[field]?.map(tagKey))
      for (const [position, name] of (choice[field] ?? []).entries()) {
        const key = tagKey(name)
        const label = existing.has(key)
          ? this.sql('SELECT id FROM labels WHERE field = ? AND normalized = ?').get(field, key)!
          : this.sql(`INSERT INTO labels(field, name, normalized, recent) VALUES (?, ?, ?, ?)
            ON CONFLICT(field, normalized) DO UPDATE SET recent = excluded.recent RETURNING id`)
            .get(field, name, key, revision)!
        this.sql('INSERT INTO assignments VALUES (?, ?, ?)').run(file.key, label.id, position)
      }
    }
  }

  private apply(request: Extract<TagRequest, { action: 'apply' }>, access: TagAccess): TagFile[] {
    const seen = new Set<string>()
    const files = request.files.map(({ path, stamp }) => {
      const file = requireFile(path, access, stamp)
      if (seen.has(file.key)) throw new Error('Duplicate file.')
      seen.add(file.key)
      return file
    })
    const before = this.read(files)
    const changes = files.flatMap((file, index) => {
      const { choice } = request.files[index]
      const previous = before[index].choice
      return sameChoice(previous, choice) ? [] : [{ ...file, choice, previous }]
    })
    if (!changes.length) throw new Error('No changes to save.')
    this.db.exec('DELETE FROM affected')
    for (const { key, path } of changes) this.sql('INSERT INTO affected VALUES (?, ?)').run(key, path)
    checkpoint(this.db, changes.length)
    for (const file of changes) this.save(file, file.choice, request.revision + 1, file.previous)
    return this.read(changes)
  }

  private manage(id: number, name: string | null): void {
    const label = this.sql('SELECT field, name FROM labels WHERE id = ?').get(id)
    if (!label || label.name === name) throw new Error('Review the selected value.')
    this.db.exec('DELETE FROM affected')
    const { changes } = this.sql(`INSERT INTO affected SELECT identity, path FROM files
      JOIN assignments USING(identity) WHERE label = ?`).run(id)
    checkpoint(this.db, Number(changes))
    const target = name && this.sql('SELECT id FROM labels WHERE field = ? AND normalized = ?')
      .get(label.field, tagKey(name))
    if (name && (!target || target.id === id)) {
      this.sql('UPDATE labels SET name = ?, normalized = ? WHERE id = ?').run(name, tagKey(name), id)
      return
    }
    if (target) this.sql('UPDATE OR IGNORE assignments SET label = ? WHERE label = ?').run(target.id, id)
    this.sql('DELETE FROM assignments WHERE label = ?').run(id)
    this.sql('DELETE FROM labels WHERE id = ?').run(id)
    this.db.exec(`DELETE FROM files WHERE override = 0 AND identity IN (SELECT identity FROM affected)
      AND NOT EXISTS (SELECT 1 FROM assignments WHERE assignments.identity = files.identity)`)
  }

  private affected(access: TagAccess): TagFile[] {
    const result: TagIdentity[] = []
    for (const row of this.sql('SELECT * FROM affected').all() as Stored[]) {
      if (!withinRoots(row.path, access.roots)) continue
      const file = identifyFile(row.path, access)
      if (file?.key === row.identity) result.push(file)
    }
    return this.read(result)
  }

  execute(request: TagRequest, access: TagAccess): TagResult {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const revision = Number(this.sql('SELECT revision FROM state').get()!.revision)
      const result: TagResult = { files: [], revision, undoCount: null }
      if ('revision' in request && revision !== request.revision) throw new Error('Tags changed. Reopen the editor.')
      switch (request.action) {
        case 'read':
        case 'capture': {
          const targets: TagIdentity[] = []
          for (const path of request.paths) {
            const file = request.action === 'capture' ? requireFile(path, access) : identifyFile(path, access)
            if (file) targets.push(file)
            else result.incomplete = true
          }
          result.files = this.read(targets)
          break
        }
        case 'apply':
          result.files = this.apply(request, access)
          break
        case 'manage':
          this.manage(request.id, request.name)
          break
        case 'undo':
          if (!this.sql('SELECT count FROM undo').get()) throw new Error('No tag edit to undo.')
          restoreCheckpoint(this.db)
          break
      }
      if ('revision' in request) {
        if (request.action !== 'apply') result.files = this.affected(access)
        this.db.exec('UPDATE state SET revision = revision + 1')
        result.revision++
      }
      if (request.action === 'list' || request.action === 'capture') {
        result.values = this.sql(`SELECT id, field, name, COUNT(identity) AS count
          FROM labels LEFT JOIN assignments ON label = id GROUP BY id ORDER BY recent DESC, id DESC`)
          .all() as unknown as TagValue[]
      }
      const undo = this.sql('SELECT count FROM undo').get()
      if (undo) result.undoCount = Number(undo.count)
      checkAccess(access)
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
