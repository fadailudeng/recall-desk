import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const COMMON = new Set(['你好', '请问', '能不', '不能', '能否', '帮我', '帮忙', '一下', '一下子',
  '什么', '怎么', '如何', '这是', '那个', '这个', '可以', '现在', '以前', '之前', '上次',
  '还有', '记得', '告诉', '诉我', '最后', '确认', '我们', '的是', '是哪', '是否', '说过',
  'please', 'the', 'and', 'what', 'that', 'with', 'this'])

// Recall Desk uses Chinese character pairs and both whole and split filenames.
export function terms(text) {
  const normalized = text.normalize('NFKC').toLowerCase()
  const words = normalized.match(/[a-z0-9][a-z0-9_.\\/:+-]*/g) ?? []
  const result = [...words, ...words.flatMap(word => word.split(/[_.\\/:+-]+/).filter(part => part.length > 1))]
  for (const run of normalized.match(/\p{Script=Han}+/gu) ?? []) {
    const chars = [...run]
    if (chars.length === 1) result.push(run)
    for (let i = 1; i < chars.length; i++) result.push(chars[i - 1] + chars[i])
  }
  return [...new Set(result.filter(word => word.length > 1 && word.length <= 256 && !COMMON.has(word)))]
}

export function ftsTerms(content) {
  // Encode terms so SQLite does not split exact filenames again.
  return terms(content).map(word => 'x' + Buffer.from(word).toString('hex'))
}

export function excerpt(text, query, limit) {
  if (text.length <= limit) return text
  const lower = text.toLowerCase()
  const needles = [query.trim().toLowerCase(), ...terms(query).sort((a, b) => b.length - a.length)]
  const hit = needles.filter(Boolean).map(needle => lower.indexOf(needle)).find(position => position >= 0) ?? 0
  const start = Math.min(Math.max(0, hit - Math.floor(limit / 4)), text.length - limit)
  return (start > 0 ? '…' : '') + text.slice(start, start + limit) + (start + limit < text.length ? '…' : '')
}

// A conversation title can be the first (now hidden) question.
export const visibleTitle = `CASE WHEN EXISTS(SELECT 1 FROM turns ht JOIN rd_hidden h ON h.turn_id=ht.id
  WHERE ht.session=s.id) THEN '' ELSE s.title END AS title`

export class Archive {
  constructor(path) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, workspace TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS turns (
        id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id),
        number INTEGER NOT NULL, time INTEGER NOT NULL, question TEXT NOT NULL,
        reply TEXT NOT NULL, interrupted INTEGER NOT NULL, note TEXT NOT NULL,
        UNIQUE(session, number)
      );
      CREATE INDEX IF NOT EXISTS sessions_workspace ON sessions(workspace, updated DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(raw, note);
      CREATE TABLE IF NOT EXISTS vectors (
        turn_id INTEGER NOT NULL REFERENCES turns(id), model TEXT NOT NULL,
        vector TEXT NOT NULL, PRIMARY KEY(turn_id, model)
      );
      CREATE TABLE IF NOT EXISTS rd_hidden(turn_id INTEGER PRIMARY KEY REFERENCES turns(id));
    `)
  }

  close() {
    this.db.close()
  }

  transaction(write) {
    // Allow recordBatch inside a larger transaction (e.g. record + suppress).
    if (this.db.isTransaction) return write()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  record(record) {
    return this.recordBatch([record]) > 0
  }

  recordBatch(records) {
    return this.transaction(() => {
      const addSession = this.db.prepare('INSERT OR IGNORE INTO sessions VALUES (?, ?, ?, ?)')
      const sessionPath = this.db.prepare('SELECT workspace FROM sessions WHERE id=?')
      const addTurn = this.db.prepare(
        'INSERT OR IGNORE INTO turns(session, number, time, question, reply, interrupted, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      const indexTurn = this.db.prepare('INSERT INTO search_index(rowid, raw, note) VALUES (?, ?, ?)')
      const updateSession = this.db.prepare('UPDATE sessions SET updated = max(updated, ?) WHERE id = ?')
      let added = 0
      for (const { session, workspace, title, turn, time, question, reply, interrupted, note = '' } of records) {
        const label = (title || question || reply).replace(/\s+/g, ' ').slice(0, 72)
        addSession.run(session, workspace, label, time)
        if (sessionPath.get(session).workspace!==workspace) throw new Error('Session workspace mismatch')
        const inserted = addTurn.run(session, turn, time, question, reply, Number(interrupted), note)
        if (inserted.changes === 0) continue
        indexTurn.run(inserted.lastInsertRowid, ftsTerms(question + '\n' + (interrupted ? '' : reply)).join(' '),
          ftsTerms(note).join(' '))
        updateSession.run(time, session)
        added += 1
      }
      return added
    })
  }

  list(workspace, limit = 10) {
    return this.db.prepare(`
        SELECT s.id AS session, s.workspace, ${visibleTitle}, s.updated, COUNT(t.id) AS turns
        FROM sessions s JOIN turns t ON t.session = s.id
        WHERE (? IS NULL OR s.workspace = ?)
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
        GROUP BY s.id ORDER BY s.updated DESC LIMIT ?
      `).all(workspace, workspace, limit)
  }

  read(workspace, session, first, last) {
    return this.db.prepare(`
      SELECT t.number AS turn, t.time, t.question, t.reply, t.interrupted, t.note
      FROM turns t JOIN sessions s ON s.id = t.session
      WHERE (? IS NULL OR s.workspace = ?) AND t.session = ? AND t.number BETWEEN ? AND ?
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY t.number
    `).all(workspace, workspace, session, first, last)
  }

  keywords(workspace, query, exclude = '', limit = 16) {
    const words = ftsTerms(query).slice(0, 90)
    if (words.length === 0) return []
    return this.db.prepare(`
      SELECT t.id, bm25(search_index, 1.0, 0.55) AS score
      FROM search_index JOIN turns t ON t.id = search_index.rowid
      JOIN sessions s ON s.id = t.session
      WHERE search_index MATCH ? AND (? IS NULL OR s.workspace = ?) AND s.id <> ?
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY score, t.time DESC, t.id DESC LIMIT ?
    `).all(words.join(' OR '), workspace, workspace, exclude, limit).map(row => row.id)
  }

  matches(workspace, ids, query) {
    const read = this.db.prepare(`
      SELECT t.id, t.session, t.number AS turn, t.time, t.question, t.reply, t.interrupted, t.note, ${visibleTitle}, s.workspace
      FROM turns t JOIN sessions s ON s.id = t.session WHERE t.id = ? AND (? IS NULL OR s.workspace = ?)
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
    `)
    return ids.map(id => read.get(id, workspace, workspace)).filter(Boolean).map(item => ({
      ...item,
      question: excerpt(item.question, query, 260),
      reply: item.interrupted ? '' : excerpt(item.reply, query, 410),
      note: item.note ? excerpt(item.note, query, 180) : '',
    }))
  }

  pendingVectors(workspace, model, exclude, limit) {
    return this.db.prepare(`
      SELECT t.id, t.question, t.reply, t.interrupted
      FROM turns t JOIN sessions s ON s.id = t.session
      LEFT JOIN vectors v ON t.id = v.turn_id AND v.model = ?
      WHERE (? IS NULL OR s.workspace = ?) AND s.id <> ? AND v.turn_id IS NULL
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
      ORDER BY t.time DESC LIMIT ?
    `).all(model, workspace, workspace, exclude, limit)
  }

  saveVectors(model, rows, vectors) {
    const write = this.db.prepare(`INSERT OR IGNORE INTO vectors
      SELECT ?, ?, ? WHERE NOT EXISTS(SELECT 1 FROM rd_hidden WHERE turn_id=?)`)
    this.transaction(() => rows.forEach((row, i) => write.run(row.id, model, JSON.stringify(vectors[i]),row.id)))
  }

  semantic(workspace, model, query, exclude, limit) {
    const vectors = this.db.prepare(`
      SELECT t.id, v.vector FROM vectors v JOIN turns t ON t.id = v.turn_id
      JOIN sessions s ON s.id = t.session
      WHERE v.model = ? AND (? IS NULL OR s.workspace = ?) AND s.id <> ?
        AND t.id NOT IN (SELECT turn_id FROM rd_hidden)
    `).iterate(model, workspace, workspace, exclude)
    const qnorm = Math.hypot(...query)
    if (!qnorm) return []
    const scored = []
    for (const row of vectors) {
      const vector = JSON.parse(row.vector)
      if (vector.length !== query.length) continue
      let dot = 0
      let length = 0
      for (let i = 0; i < query.length; i++) {
        dot += vector[i] * query[i]
        length += vector[i] * vector[i]
      }
      const score = dot / (qnorm * Math.sqrt(length))
      if (score >= 0.4) scored.push({ id: row.id, score })
    }
    return scored.sort((a, b) => b.score - a.score || b.id - a.id).slice(0, limit).map(row => row.id)
  }
}
