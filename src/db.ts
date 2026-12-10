// db.ts: the local database. One SQLite file, no server, no account.
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

// A host mounts a disk at DATA_DIR, so the database survives a deploy.
const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), "data");
export const DB_PATH = process.env.DB_PATH || join(DATA_DIR, "app.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

/** Close the file cleanly, so a host can stop the app without losing writes. */
export function closeDb(): void {
  db.close();
}

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel TEXT NOT NULL DEFAULT 'web',
    started_at TEXT NOT NULL,
    summary TEXT
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_name TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company TEXT NOT NULL,
    role_title TEXT NOT NULL,
    contact_name TEXT,
    contact_email TEXT,
    source TEXT,
    url TEXT,
    stage TEXT NOT NULL DEFAULT 'found',
    salary_range TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS interviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER,
    starts_at TEXT NOT NULL,
    starts_at_ms INTEGER NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 30,
    location TEXT,
    join_link TEXT,
    status TEXT NOT NULL DEFAULT 'proposed',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS call_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    caller_name TEXT,
    caller_contact TEXT,
    reason TEXT NOT NULL,
    urgency TEXT NOT NULL DEFAULT 'normal',
    callback_when TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER,
    due_at TEXT NOT NULL,
    note TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

/** Add a column only when the file is older than the code. */
function addColumn(table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

// The inbox works like mail: star, archive and trash, and a message can be done.
addColumn("conversations", "starred", "starred INTEGER NOT NULL DEFAULT 0");
addColumn("conversations", "archived", "archived INTEGER NOT NULL DEFAULT 0");
addColumn("conversations", "deleted_at", "deleted_at TEXT");
// A secret for each chat, so one visitor cannot write into another's history.
addColumn("conversations", "session_key", "session_key TEXT");
addColumn("call_notes", "done", "done INTEGER NOT NULL DEFAULT 0");

// A delete in HQ only marks the row, so the owner can put it back.
addColumn("leads", "deleted_at", "deleted_at TEXT");
addColumn("interviews", "deleted_at", "deleted_at TEXT");
addColumn("call_notes", "deleted_at", "deleted_at TEXT");
addColumn("followups", "deleted_at", "deleted_at TEXT");

export function nowIso(): string {
  return new Date().toISOString();
}

export function logMessage(
  conversationId: number | null,
  role: "user" | "assistant" | "tool",
  content: string,
  toolName?: string,
): void {
  db.prepare(
    `INSERT INTO messages (conversation_id, role, content, tool_name, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(conversationId, role, content, toolName ?? null, nowIso());
}

export function startConversation(channel = "web"): number {
  const info = db
    .prepare(`INSERT INTO conversations (channel, started_at, session_key) VALUES (?, ?, ?)`)
    .run(channel, nowIso(), randomBytes(16).toString("hex"));
  return Number(info.lastInsertRowid);
}

/** The secret for one conversation, or null when it is gone. */
export function conversationKey(id: number): string | null {
  const row = db
    .prepare(`SELECT session_key FROM conversations WHERE id = ? AND deleted_at IS NULL`)
    .get(id) as { session_key?: string | null } | undefined;
  return row?.session_key ?? null;
}

/** True only when the id and its secret belong together. */
export function conversationMatches(id: number, key: string): boolean {
  if (!Number.isInteger(id) || id <= 0 || !key) return false;
  const stored = conversationKey(id);
  if (!stored || stored.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(stored), Buffer.from(key));
}

export function snapshot() {
  const leads = db
    .prepare(`SELECT * FROM leads ORDER BY updated_at DESC LIMIT 50`)
    .all();
  const interviews = db
    .prepare(
      `SELECT i.*, l.company, l.role_title
       FROM interviews i LEFT JOIN leads l ON l.id = i.lead_id
       ORDER BY i.starts_at_ms ASC LIMIT 50`,
    )
    .all();
  const notes = db
    .prepare(`SELECT * FROM call_notes ORDER BY id DESC LIMIT 50`)
    .all();
  const followups = db
    .prepare(`SELECT * FROM followups WHERE done = 0 ORDER BY due_at ASC LIMIT 50`)
    .all();
  return { leads, interviews, notes, followups };
}
