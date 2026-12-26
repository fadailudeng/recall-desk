import { wordKey, topicKey, meaningKey } from './matching.js'
import { consistency, intactQuote } from './grounding.js'
import { validity } from './lifetime.js'
import { ftsTerms } from './store.js'

// A representative for each series is selected *before* truncating the index.
// Exact evidence and individual numbered records always remain searchable.
export function familyKey(body) {
  return body.normalize('NFKC').toLowerCase()
    .replace(/第\s*[0-9一二三四五六七八九十百千万两]+\s*(?=个|次|章|页|轮|节|课|组|项|关|天|套|道|题|份|场|条|期)/g,'第#')
    .replace(/(修订号|批次|第几版|版本号|revision|build)\s*[:：#-]?\s*\d+(?:\.\d+)*/gi,'$1#')
    .replace(/\s+/g,' ').trim()
}

// Additive upgrade. Keep the v0.2 archive, rowids, notes, FTS and vectors intact.
export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rd_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS rd_user_index USING fts5(words);
    CREATE TABLE IF NOT EXISTS rd_processed(
      turn_id INTEGER PRIMARY KEY REFERENCES turns(id),
      pending TEXT, batch TEXT, model_input INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS rd_queue ON rd_processed(batch, turn_id) WHERE batch IS NOT NULL;
    CREATE TABLE IF NOT EXISTS rd_decisions(
      turn_id INTEGER PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
      workspace TEXT NOT NULL,codes TEXT NOT NULL,reported TEXT,via TEXT NOT NULL,status TEXT NOT NULL,
      reason TEXT NOT NULL,updated INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,
      lease TEXT NOT NULL DEFAULT '',lease_until INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS rd_last_decision ON rd_decisions(workspace,turn_id DESC);
    CREATE INDEX IF NOT EXISTS rd_pending_decisions ON rd_decisions(workspace,turn_id) WHERE status='review';
    CREATE TABLE IF NOT EXISTS rd_framed(
      turn_id INTEGER PRIMARY KEY REFERENCES turns(id), remaining INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rd_batches(
      workspace TEXT PRIMARY KEY, turns INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL DEFAULT 0,
      last INTEGER NOT NULL, due INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS rd_facts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workspace TEXT NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL,
      body TEXT NOT NULL, fingerprint TEXT NOT NULL, slot TEXT NOT NULL, speaker TEXT NOT NULL,
      score INTEGER NOT NULL, confidence INTEGER NOT NULL DEFAULT 70, observations INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
      permanent INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, activated INTEGER NOT NULL,
      boosts INTEGER NOT NULL DEFAULT 0, expires INTEGER, replaced_by INTEGER,
      tags TEXT NOT NULL, scenes TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS rd_find ON rd_facts(workspace,project,fingerprint);
    CREATE INDEX IF NOT EXISTS rd_slot ON rd_facts(workspace,project,slot,status);
    CREATE INDEX IF NOT EXISTS rd_age ON rd_facts(workspace,status,activated DESC);
    CREATE INDEX IF NOT EXISTS rd_rank ON rd_facts(workspace,status,kind,pinned DESC,score DESC,activated DESC);
    CREATE INDEX IF NOT EXISTS rd_shared ON rd_facts(shared,status,score DESC) WHERE shared=1;
    CREATE INDEX IF NOT EXISTS rd_personal ON rd_facts(kind,updated DESC)
      WHERE status='active' AND shared=0 AND project='' AND speaker='user' AND confidence>=90;
    CREATE INDEX IF NOT EXISTS rd_project ON rd_facts(workspace,project,status,updated DESC);
    CREATE INDEX IF NOT EXISTS rd_expiry ON rd_facts(expires) WHERE status='watch';
    CREATE TABLE IF NOT EXISTS rd_origins(
      fact_id INTEGER NOT NULL REFERENCES rd_facts(id) ON DELETE CASCADE,
      turn_id INTEGER NOT NULL REFERENCES turns(id), speaker TEXT NOT NULL,
      PRIMARY KEY(fact_id,turn_id,speaker)
    );
    CREATE INDEX IF NOT EXISTS rd_origin_turn ON rd_origins(turn_id,fact_id);
    CREATE TABLE IF NOT EXISTS rd_mentions(
      fact_id INTEGER NOT NULL REFERENCES rd_facts(id) ON DELETE CASCADE,
      turn_id INTEGER NOT NULL REFERENCES turns(id), word_key TEXT NOT NULL,
      start INTEGER NOT NULL, length INTEGER NOT NULL, occurrence INTEGER NOT NULL DEFAULT 0, event_type INTEGER,
      PRIMARY KEY(fact_id,turn_id)
    );
    CREATE INDEX IF NOT EXISTS rd_mentioned ON rd_mentions(word_key,fact_id);
    CREATE INDEX IF NOT EXISTS rd_mention_turn ON rd_mentions(turn_id);
    CREATE TABLE IF NOT EXISTS rd_tags(
      fact_id INTEGER NOT NULL REFERENCES rd_facts(id) ON DELETE CASCADE,
      label TEXT NOT NULL, PRIMARY KEY(fact_id,label)
    );
    CREATE INDEX IF NOT EXISTS rd_by_tag ON rd_tags(label,fact_id DESC);
    CREATE VIRTUAL TABLE IF NOT EXISTS rd_fact_index USING fts5(words);
    CREATE TABLE IF NOT EXISTS rd_projects(
      workspace TEXT NOT NULL, name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]',
      goal TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL,
      PRIMARY KEY(workspace,name)
    );
    CREATE TABLE IF NOT EXISTS rd_focus(
      session TEXT PRIMARY KEY, workspace TEXT NOT NULL, project TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rd_turn_projects(
      turn_id INTEGER PRIMARY KEY REFERENCES turns(id),workspace TEXT NOT NULL,project TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS rd_project_turns ON rd_turn_projects(workspace,project,turn_id DESC);
    CREATE TABLE IF NOT EXISTS rd_blocks(
      id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, created INTEGER NOT NULL,
      mode TEXT NOT NULL, root INTEGER
    );
    CREATE TABLE IF NOT EXISTS rd_block_turns(
      block_id INTEGER NOT NULL REFERENCES rd_blocks(id) ON DELETE CASCADE,
      turn_id INTEGER NOT NULL REFERENCES turns(id), PRIMARY KEY(block_id,turn_id)
    );
    CREATE INDEX IF NOT EXISTS rd_turn_block ON rd_block_turns(turn_id);
    CREATE TABLE IF NOT EXISTS rd_block_facts(
      block_id INTEGER NOT NULL REFERENCES rd_blocks(id) ON DELETE CASCADE,
      fact_id INTEGER NOT NULL REFERENCES rd_facts(id) ON DELETE CASCADE,
      was TEXT NOT NULL, PRIMARY KEY(block_id,fact_id)
    );
    CREATE INDEX IF NOT EXISTS rd_fact_block ON rd_block_facts(fact_id);
    CREATE TABLE IF NOT EXISTS rd_block_projects(
      block_id INTEGER NOT NULL REFERENCES rd_blocks(id) ON DELETE CASCADE,
      workspace TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY(block_id,workspace,project)
    );
    CREATE TABLE IF NOT EXISTS rd_block_keys(
      block_id INTEGER NOT NULL REFERENCES rd_blocks(id) ON DELETE CASCADE,
      digest TEXT NOT NULL, width INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(block_id,digest)
    );
    CREATE INDEX IF NOT EXISTS rd_block_match ON rd_block_keys(digest);
    CREATE TABLE IF NOT EXISTS rd_usage(
      workspace TEXT PRIMARY KEY, session TEXT NOT NULL, time INTEGER NOT NULL, cost INTEGER NOT NULL,
      budget INTEGER NOT NULL, fact_count INTEGER NOT NULL, turn_count INTEGER NOT NULL,
      rounds INTEGER NOT NULL, ms REAL NOT NULL, replaced INTEGER NOT NULL, selected TEXT NOT NULL
    );
  `)
  // Support the development snapshots that preceded confidence scoring.
  const columns = new Set(db.prepare('PRAGMA table_info(rd_facts)').all().map(x=>x.name))
  // The existing occurrence INTEGER is already suitable for per-turn
  // increments. NULL leaves historical relationship labels unspecified.
  if (!db.prepare('PRAGMA table_info(rd_mentions)').all().some(x=>x.name==='event_type')) {
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!db.prepare('PRAGMA table_info(rd_mentions)').all().some(x=>x.name==='event_type'))
        db.exec('ALTER TABLE rd_mentions ADD COLUMN event_type INTEGER')
      db.exec('COMMIT')
    } catch(e) { db.exec('ROLLBACK');throw e }
  }
  if (!db.prepare('PRAGMA table_info(rd_decisions)').all().some(x=>x.name==='reported')) db.exec('ALTER TABLE rd_decisions ADD COLUMN reported TEXT')
  if (!db.prepare('PRAGMA table_info(rd_block_keys)').all().some(x=>x.name==='width')) db.exec('ALTER TABLE rd_block_keys ADD COLUMN width INTEGER NOT NULL DEFAULT 0')
  if (!columns.has('confidence')) db.exec('ALTER TABLE rd_facts ADD COLUMN confidence INTEGER NOT NULL DEFAULT 70')
  if (!columns.has('observations')) db.exec('ALTER TABLE rd_facts ADD COLUMN observations INTEGER NOT NULL DEFAULT 1')
  // These columns belong to the fact, so deletion cannot leave a second
  // plaintext directory or a detached copy of the user's profile.
  const usage=new Set(db.prepare('PRAGMA table_info(rd_usage)').all().map(x=>x.name))
  const extra={depth:'INTEGER NOT NULL DEFAULT 0',cue:"TEXT NOT NULL DEFAULT ''",
    topic:"TEXT NOT NULL DEFAULT ''",family:"TEXT NOT NULL DEFAULT ''",
    uses:'INTEGER NOT NULL DEFAULT 0',used_at:'INTEGER NOT NULL DEFAULT 0',
    curated:'INTEGER NOT NULL DEFAULT 0',baseline:'INTEGER NOT NULL DEFAULT 0',
    valid_until:'INTEGER',phase:"TEXT NOT NULL DEFAULT ''",guarded:'INTEGER NOT NULL DEFAULT 0',
    word_key:"TEXT NOT NULL DEFAULT ''",topic_key:"TEXT NOT NULL DEFAULT ''",meaning_key:"TEXT NOT NULL DEFAULT ''"}
  if (Object.keys(extra).some(key=>!columns.has(key)) || !usage.has('calls')) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const current=new Set(db.prepare('PRAGMA table_info(rd_facts)').all().map(x=>x.name))
      for (const [key,type] of Object.entries(extra)) {
        if (!current.has(key)) db.exec('ALTER TABLE rd_facts ADD COLUMN '+key+' '+type)
      }
      if (!current.has('family')) {
        const put=db.prepare('UPDATE rd_facts SET family=? WHERE id=?')
        const page=db.prepare('SELECT id,fingerprint FROM rd_facts WHERE id>? ORDER BY id LIMIT 256')
        let last=0,rows
        while ((rows=page.all(last)).length) for (const row of rows) {
          put.run(familyKey(row.fingerprint),row.id)
          last=row.id
        }
      }
      if (!current.has('word_key')) {
        const put=db.prepare(`UPDATE rd_facts SET word_key=?,topic_key=?,meaning_key=?,valid_until=?,
          cue=?,topic=?,guarded=?,tags=? WHERE id=?`)
        const page=db.prepare('SELECT * FROM rd_facts WHERE id>? ORDER BY id LIMIT 256')
        const drop=db.prepare('DELETE FROM rd_fact_index WHERE rowid=?')
        const reindex=db.prepare('INSERT INTO rd_fact_index(rowid,words) VALUES (?,?)')
        const untag=db.prepare('DELETE FROM rd_tags WHERE fact_id=? AND label=?')
        const sources=db.prepare(`SELECT t.question FROM rd_origins o JOIN turns t ON t.id=o.turn_id
          WHERE o.fact_id=? AND o.speaker='user' AND t.id NOT IN (SELECT turn_id FROM rd_hidden)`)
        let last=0,rows
        while ((rows=page.all(last)).length) for (const f of rows) {
          // Earlier versions accepted a literal suffix with a missing "not".
          // Keep its source, but require review before it can act as a fact.
          const quotes=f.curated && f.speaker==='user' ? sources.all(f.id) : []
          const broken=quotes.length && !quotes.some(s=>intactQuote(s.question,f.body))
          const {cue,topic,guarded}=broken?{cue:'',topic:'',guarded:2}:consistency(f.body,f.cue,f.topic)
          const end=validity(f.body,f.state,null,f.created)
          let tags=f.tags
          if (guarded) {
            if (f.topic && !topic) {
              tags=JSON.stringify(JSON.parse(tags).filter(t=>t!==f.topic))
              untag.run(f.id,f.topic)
            }
            drop.run(f.id)
            if (f.status!=='paused') reindex.run(f.id,ftsTerms([f.body,topic,f.project,...JSON.parse(tags),
              ...JSON.parse(f.scenes)].join(' ')).join(' '))
          }
          put.run(wordKey(f.body),topicKey(topic),meaningKey(topic,cue),end,cue,topic,+guarded,tags,f.id)
          last=f.id
        }
      }
      const existing=new Set(db.prepare('PRAGMA table_info(rd_usage)').all().map(x=>x.name))
      for (const key of ['depth','first_cost','calls']) {
        if (!existing.has(key)) db.exec('ALTER TABLE rd_usage ADD COLUMN '+key+' INTEGER NOT NULL DEFAULT 0')
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS rd_series ON rd_facts(workspace,status,kind,project,family);
    CREATE INDEX IF NOT EXISTS rd_word ON rd_facts(workspace,project,word_key);
    CREATE INDEX IF NOT EXISTS rd_meaning ON rd_facts(workspace,project,meaning_key);
    CREATE INDEX IF NOT EXISTS rd_topic ON rd_facts(workspace,project,topic_key,updated DESC);
    CREATE INDEX IF NOT EXISTS rd_until ON rd_facts(workspace,valid_until) WHERE valid_until IS NOT NULL;
    CREATE TABLE IF NOT EXISTS rd_review(
      workspace TEXT PRIMARY KEY, last INTEGER NOT NULL, fingerprint TEXT NOT NULL
    );
  `)
}
