import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

// SQLite المدمج في Electron (node:sqlite). نفس قاعدة SQLite التي يقترحها الـ PDF،
// بدون مكتبة أصلية تحتاج بناء لكل نسخة Electron.

let db: DatabaseSync | null = null

export function database(): DatabaseSync {
  if (!db) throw new Error('database not open')
  return db
}

const MIGRATIONS: string[] = [
  `
  CREATE TABLE profiles(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'api',
    default_model TEXT NOT NULL DEFAULT '',
    models_json TEXT NOT NULL DEFAULT '[]',
    budget_day INTEGER,
    budget_week INTEGER,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE groups(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL DEFAULT '',
    default_profile_id TEXT,
    folder_path TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE threads(
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    origin TEXT,
    external_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX threads_external ON threads(origin, external_id);
  CREATE INDEX threads_group ON threads(group_id, updated_at);
  CREATE TABLE runs(
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    profile_a TEXT NOT NULL,
    profile_b TEXT NOT NULL,
    max_rounds INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE messages(
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    profile_id TEXT,
    provider TEXT,
    model TEXT,
    content TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'live',
    status TEXT NOT NULL DEFAULT 'done',
    error TEXT,
    auto INTEGER NOT NULL DEFAULT 0,
    handoff_from TEXT,
    run_id TEXT,
    round INTEGER,
    lane TEXT,
    external_id TEXT,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_thread ON messages(thread_id, seq);
  CREATE TABLE summaries(
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    up_to_seq INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(thread_id, up_to_seq)
  );
  CREATE TABLE prompts(scope TEXT NOT NULL, scope_id TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY(scope, scope_id));
  CREATE TABLE routes(from_profile TEXT PRIMARY KEY, to_profile TEXT, then_action TEXT NOT NULL DEFAULT 'wait');
  CREATE TABLE jobs(
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    group_id TEXT,
    thread_id TEXT,
    profile_id TEXT,
    schedule TEXT,
    prompt TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    next_run INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE usage(profile_id TEXT NOT NULL, day TEXT NOT NULL, tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(profile_id, day));
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE imports(file_key TEXT PRIMARY KEY, path TEXT NOT NULL, kind TEXT, threads INTEGER, messages INTEGER, imported_at INTEGER NOT NULL);
  `,
  // حسابات الاشتراك (Claude Code): kind = 'plan'.
  `
  ALTER TABLE profiles ADD COLUMN email TEXT;
  ALTER TABLE profiles ADD COLUMN plan TEXT;
  ALTER TABLE profiles ADD COLUMN plan_usage TEXT;
  ALTER TABLE profiles ADD COLUMN signed_in INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE plan_sessions(
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    last_seq INTEGER NOT NULL,
    PRIMARY KEY(thread_id, profile_id)
  );
  `,
  // الإضافات والموصلات لحسابات الاشتراك.
  `ALTER TABLE profiles ADD COLUMN tools INTEGER NOT NULL DEFAULT 0;`,
  // مستوى الجهد (effort) لكل حساب.
  `ALTER TABLE profiles ADD COLUMN effort TEXT;`,
  // فريق الوكلاء: أعضاء كل جولة بأدوارهم.
  `ALTER TABLE runs ADD COLUMN members TEXT;`,
  // «الأخيرة»: مكان المحادثات الجديدة قبل ما تنحط في مجموعة، والتثبيت.
  `INSERT OR IGNORE INTO groups(id, name, prompt, position, created_at) VALUES('inbox', 'الأخيرة', '', -1, 0);
  ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`
]

export function openDatabase(): DatabaseSync {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  db = new DatabaseSync(join(dir, 'jisr.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(() => {
      database().exec(MIGRATIONS[v])
      database().exec(`PRAGMA user_version = ${v + 1}`)
    })
  }
  return db
}

export function closeDatabase(): void {
  db?.close()
  db = null
}

type Params = Record<string, SQLInputValue>

export function all<T>(sql: string, params: Params = {}): T[] {
  return database().prepare(sql).all(params) as T[]
}

export function get<T>(sql: string, params: Params = {}): T | undefined {
  return database().prepare(sql).get(params) as T | undefined
}

export function run(sql: string, params: Params = {}): number {
  return Number(database().prepare(sql).run(params).changes)
}

let depth = 0

/** معاملة واحدة؛ المتداخلة تنضم للخارجية. */
export function transaction<T>(fn: () => T): T {
  const d = database()
  if (depth > 0) return fn()
  d.exec('BEGIN')
  depth++
  try {
    const out = fn()
    d.exec('COMMIT')
    return out
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  } finally {
    depth--
  }
}

export const now = (): number => Date.now()
export const uuid = (): string => crypto.randomUUID()
