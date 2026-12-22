import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app } from 'electron'
import type { Activity, ChatMessage, Conversation, Memory } from '../shared/types'

let db: DatabaseSync

export function openDatabase(): void {
  db = new DatabaseSync(join(app.getPath('userData'), 'sage.db'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages(conversation_id);
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY, text TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY, tool TEXT NOT NULL, label TEXT NOT NULL, status TEXT NOT NULL,
      started_at INTEGER NOT NULL, ended_at INTEGER, error TEXT
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY, text TEXT NOT NULL, due_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  // Anything still marked running was cut off when the app last closed.
  db.prepare(
    `UPDATE activity SET status = 'failed', error = 'Sage was closed', ended_at = started_at
     WHERE status = 'running'`
  ).run()
}

export function closeDatabase(): void {
  db?.close()
}

type Row = Record<string, string | number | null>
const all = (sql: string, ...args: (string | number | null)[]): Row[] =>
  db.prepare(sql).all(...args) as Row[]
const run = (sql: string, ...args: (string | number | null)[]): number =>
  Number(db.prepare(sql).run(...args).lastInsertRowid)
const like = (search: string): string => `%${search.replace(/[\\%_]/g, '\\$&')}%`

export const conversations = {
  create(title: string): number {
    return run('INSERT INTO conversations (title, updated_at) VALUES (?, ?)', title, Date.now())
  },
  /** Matches the title or anything said in the conversation. */
  list(search: string): Conversation[] {
    return all(
      `SELECT id, title, updated_at AS updatedAt FROM conversations c
       WHERE title LIKE ?1 ESCAPE '\\' OR EXISTS (
         SELECT 1 FROM messages WHERE conversation_id = c.id AND text LIKE ?1 ESCAPE '\\')
       ORDER BY updated_at DESC LIMIT 200`,
      like(search)
    ) as unknown as Conversation[]
  },
  latest(): number | null {
    return (
      (all('SELECT id FROM conversations ORDER BY updated_at DESC LIMIT 1')[0]?.['id'] as number) ??
      null
    )
  },
  exists: (id: number): boolean => all('SELECT 1 FROM conversations WHERE id = ?', id).length > 0,
  delete: (id: number): void => void run('DELETE FROM conversations WHERE id = ?', id),
  clear: (): void => void run('DELETE FROM conversations')
}

export const messages = {
  add(conversationId: number, role: ChatMessage['role'], text: string): ChatMessage {
    const createdAt = Date.now()
    const id = run(
      'INSERT INTO messages (conversation_id, role, text, created_at) VALUES (?, ?, ?, ?)',
      conversationId,
      role,
      text,
      createdAt
    )
    run('UPDATE conversations SET updated_at = ? WHERE id = ?', createdAt, conversationId)
    return { id, role, text, createdAt }
  },
  list(conversationId: number): ChatMessage[] {
    return all(
      `SELECT * FROM (SELECT id, role, text, created_at AS createdAt FROM messages
         WHERE conversation_id = ? ORDER BY id DESC LIMIT 400) ORDER BY id`,
      conversationId
    ) as unknown as ChatMessage[]
  }
}

export const memories = {
  list: (search = ''): Memory[] =>
    all(
      `SELECT id, text, updated_at AS updatedAt FROM memories
       WHERE text LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 500`,
      like(search)
    ) as unknown as Memory[],
  add: (text: string): number =>
    run('INSERT INTO memories (text, updated_at) VALUES (?, ?)', text, Date.now()),
  update: (id: number, text: string): void =>
    void run('UPDATE memories SET text = ?, updated_at = ? WHERE id = ?', text, Date.now(), id),
  delete: (id: number): void => void run('DELETE FROM memories WHERE id = ?', id)
}

export const activityLog = {
  save(a: Activity): void {
    run(
      `INSERT INTO activity (id, tool, label, status, started_at, ended_at, error)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, ended_at = excluded.ended_at,
         error = excluded.error`,
      a.id,
      a.tool,
      a.label,
      a.status,
      a.startedAt,
      a.endedAt,
      a.error
    )
  },
  recent: (): Activity[] =>
    all(
      `SELECT id, tool, label, status, started_at AS startedAt, ended_at AS endedAt, error
       FROM activity ORDER BY started_at DESC LIMIT 100`
    ) as unknown as Activity[],
  clear: (): void => void run(`DELETE FROM activity WHERE status != 'running'`)
}

export interface Reminder {
  id: number
  text: string
  dueAt: number
}

export const reminders = {
  list: (): Reminder[] =>
    all('SELECT id, text, due_at AS dueAt FROM reminders ORDER BY due_at') as unknown as Reminder[],
  add: (text: string, dueAt: number): number =>
    run('INSERT INTO reminders (text, due_at) VALUES (?, ?)', text, dueAt),
  delete: (id: number): boolean =>
    db.prepare('DELETE FROM reminders WHERE id = ?').run(id).changes > 0
}

export const storedSettings = {
  read: (): Record<string, unknown> =>
    Object.fromEntries(
      all('SELECT key, value FROM settings').map((r) => [r['key'], JSON.parse(String(r['value']))])
    ),
  write: (key: string, value: unknown): void =>
    void run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value)
    )
}
