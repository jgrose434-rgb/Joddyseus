// hq.ts: the private inbox for Sonia. One passcode, local data only.
// Nothing here is public: every function is called after a session check.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { db, nowIso } from "./db.ts";

const PASSCODE = (process.env.HQ_PASSCODE ?? "").trim();
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILS = 6;
const FAIL_WINDOW_MS = 10 * 60 * 1000;

const fails = new Map<string, { count: number; until: number }>();

db.exec(`
  CREATE TABLE IF NOT EXISTS hq_read (
    conversation_id INTEGER PRIMARY KEY,
    read_at TEXT NOT NULL
  );
`);

/** The passcode is missing from .env, so nobody can enter. */
export function passcodeIsSet(): boolean {
  return PASSCODE.length >= 6;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function checkPasscode(input: string): boolean {
  if (!passcodeIsSet()) return false;
  return timingSafeEqual(digest(input.trim()), digest(PASSCODE));
}

/** True while the address may still try. A wrong passcode blocks it for a while. */
export function loginAllowed(address: string): boolean {
  const entry = fails.get(address);
  if (!entry) return true;
  if (Date.now() > entry.until) {
    fails.delete(address);
    return true;
  }
  return entry.count < MAX_FAILS;
}

export function recordFail(address: string): void {
  // A public server can see many addresses. Keep the map small.
  if (fails.size > 1000) fails.clear();
  const entry = fails.get(address) ?? { count: 0, until: Date.now() + FAIL_WINDOW_MS };
  entry.count += 1;
  entry.until = Date.now() + FAIL_WINDOW_MS;
  fails.set(address, entry);
}

/** A signed token, so a server restart does not log the owner out. */
function sign(value: string): string {
  return createHmac("sha256", PASSCODE).update(value).digest("base64url");
}

export function newSession(): string {
  const until = String(Date.now() + SESSION_MS);
  return `${until}.${sign(until)}`;
}

/** The cookie is dropped by the browser; the token itself cannot be revoked. */
export function dropSession(token: string | undefined): void {
  void token;
}

export function sessionValid(token: string | undefined): boolean {
  if (!token) return false;
  const [until, signature] = token.split(".");
  if (!until || !signature) return false;
  const expected = sign(until);
  if (signature.length !== expected.length) return false;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  return Number(until) > Date.now();
}

/** The session token from a Cookie header, or undefined. */
export function sessionFromCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== "hq_session") continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      // A broken cookie is the same as no cookie.
      return undefined;
    }
  }
  return undefined;
}

function clip(text: string | null | undefined, max = 140): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

type Row = Record<string, unknown>;

/** One page of the inbox: newest conversation first. */
export function inbox() {
  const rows = db
    .prepare(
      `SELECT c.id, c.channel, c.started_at,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS total,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role = 'tool') AS actions,
         (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first_user,
         (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text,
         (SELECT COALESCE(m.created_at, c.started_at) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at,
         (SELECT h.read_at FROM hq_read h WHERE h.conversation_id = c.id) AS read_at
       FROM conversations c
       ORDER BY COALESCE(last_at, c.started_at) DESC
       LIMIT 200`,
    )
    .all() as Row[];

  const conversations = rows.map((row) => {
    const channel = String(row.channel ?? "web");
    const first = clip(row.first_user as string, 72);
    return {
      id: Number(row.id),
      channel,
      channel_label: channel === "free" ? "Text chat" : channel === "web" ? "Sonia, voice" : channel,
      started_at: row.started_at,
      last_at: row.last_at ?? row.started_at,
      total: Number(row.total ?? 0),
      actions: Number(row.actions ?? 0),
      title: first || (channel === "free" ? "Text chat with Sonia" : "A call with Sonia"),
      preview:
        channel !== "free" && String(row.last_text ?? "").trim() === "conversation started"
          ? "The voice page was opened. The voice service keeps its own words, so none are saved here."
          : clip(row.last_text as string, 120),
      unread: !row.read_at,
    };
  });

  const unread = conversations.filter((item) => item.unread).length;
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM leads) AS leads,
              (SELECT COUNT(*) FROM interviews) AS interviews,
              (SELECT COUNT(*) FROM call_notes) AS notes,
              (SELECT COUNT(*) FROM followups WHERE done = 0) AS followups`,
    )
    .get() as Row;

  return {
    conversations,
    unread,
    counts: {
      leads: Number(counts.leads ?? 0),
      interviews: Number(counts.interviews ?? 0),
      notes: Number(counts.notes ?? 0),
      followups: Number(counts.followups ?? 0),
    },
  };
}

/** One conversation, with every line in order and its captured actions. */
export function conversation(id: number) {
  const row = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(id) as Row | undefined;
  if (!row) return null;

  const messages = db
    .prepare(
      `SELECT id, role, content, tool_name, created_at FROM messages
       WHERE conversation_id = ? ORDER BY id ASC`,
    )
    .all(id) as Row[];

  const actions: { tool: string; text: string; at: string }[] = [];
  for (const message of messages) {
    if (message.role !== "tool" || !message.tool_name) continue;
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(String(message.content)) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    let text = "";
    switch (message.tool_name) {
      case "save_lead":
        text = `Lead saved: ${parsed.company ?? ""} — ${parsed.role_title ?? ""}`.trim();
        break;
      case "book_interview":
        text = `Interview booked for ${parsed.starts_at ?? "a time"} (${parsed.duration_min ?? 30} min)`;
        break;
      case "take_message":
        text = `Message taken${parsed.urgency && parsed.urgency !== "normal" ? ` (${parsed.urgency})` : ""}`;
        break;
      case "escalate":
        text = "Escalated: needs Jorden";
        break;
      case "set_stage":
        text = `Lead ${parsed.lead_id ?? ""} moved to ${parsed.stage ?? ""}`.trim();
        break;
      case "add_followup":
        text = `Follow-up set for ${parsed.due_at ?? ""}`.trim();
        break;
      case "list_interviews":
        text = `Checked the calendar (${parsed.count ?? 0} booked)`;
        break;
      case "get_profile":
        text = "Read Jorden's details";
        break;
      default:
        text = String(message.tool_name ?? "Action").replace(/_/g, " ");
    }
    if (parsed.ok === false || parsed.error) text += " — did not save";
    // Sonia can call the same tool twice; show the result once.
    if (!actions.some((item) => item.text === text)) {
      actions.push({ tool: String(message.tool_name), text, at: String(message.created_at) });
    }
  }

  const lines = messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      id: Number(message.id),
      role: String(message.role),
      content: String(message.content ?? ""),
      at: message.created_at,
    }));

  return {
    id: Number(row.id),
    channel: String(row.channel ?? "web"),
    started_at: row.started_at,
    summary: row.summary ?? null,
    lines,
    actions,
    message_count: lines.length,
  };
}

/** The rows behind the Leads, Bookings and Messages tabs. */
export function lists() {
  const leads = db
    .prepare(
      `SELECT id, company, role_title, contact_name, contact_email, source, url, stage, salary_range, notes, created_at, updated_at
       FROM leads ORDER BY updated_at DESC LIMIT 200`,
    )
    .all() as Row[];
  const bookings = db
    .prepare(
      `SELECT i.id, i.starts_at, i.starts_at_ms, i.duration_min, i.location, i.join_link, i.status, l.company, l.role_title
       FROM interviews i LEFT JOIN leads l ON l.id = i.lead_id
       ORDER BY i.starts_at_ms ASC LIMIT 200`,
    )
    .all() as Row[];
  const messages = db
    .prepare(
      `SELECT id, caller_name, caller_contact, reason, urgency, callback_when, created_at
       FROM call_notes ORDER BY id DESC LIMIT 200`,
    )
    .all() as Row[];
  const followups = db
    .prepare(
      `SELECT f.id, f.lead_id, f.due_at, f.note, l.company, l.role_title
       FROM followups f LEFT JOIN leads l ON l.id = f.lead_id
       WHERE f.done = 0 ORDER BY f.due_at ASC LIMIT 200`,
    )
    .all() as Row[];
  return { leads, bookings, messages, followups };
}

export function markRead(id: number): void {
  const exists = db.prepare(`SELECT id FROM conversations WHERE id = ?`).get(id);
  if (!exists) return;
  db.prepare(
    `INSERT INTO hq_read (conversation_id, read_at) VALUES (?, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET read_at = excluded.read_at`,
  ).run(id, nowIso());
}
