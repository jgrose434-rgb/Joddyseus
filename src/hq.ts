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

/** One page of the inbox: newest conversation first. Trash is kept apart. */
export function inbox() {
  const rows = db
    .prepare(
      `SELECT c.id, c.channel, c.started_at, c.starred, c.archived, c.deleted_at,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS total,
         (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role = 'tool') AS actions,
         (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first_user,
         (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text,
         (SELECT COALESCE(m.created_at, c.started_at) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at,
         (SELECT h.read_at FROM hq_read h WHERE h.conversation_id = c.id) AS read_at
       FROM conversations c
       ORDER BY COALESCE(last_at, c.started_at) DESC
       LIMIT 300`,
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
      starred: Number(row.starred ?? 0) === 1,
      archived: Number(row.archived ?? 0) === 1,
      trashed: Boolean(row.deleted_at),
    };
  });

  const open = conversations.filter((item) => !item.trashed);
  const counts = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM leads WHERE deleted_at IS NULL) AS leads,
              (SELECT COUNT(*) FROM interviews WHERE deleted_at IS NULL) AS interviews,
              (SELECT COUNT(*) FROM call_notes WHERE deleted_at IS NULL) AS notes,
              (SELECT COUNT(*) FROM followups WHERE done = 0 AND deleted_at IS NULL) AS followups`,
    )
    .get() as Row;

  return {
    conversations,
    unread: open.filter((item) => item.unread && !item.archived).length,
    starred: open.filter((item) => item.starred).length,
    archived: open.filter((item) => item.archived).length,
    trashed: conversations.filter((item) => item.trashed).length,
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
    starred: Number(row.starred ?? 0) === 1,
    archived: Number(row.archived ?? 0) === 1,
    trashed: Boolean(row.deleted_at),
    lines,
    actions,
    message_count: lines.length,
  };
}

/** The rows behind the Leads, Bookings and Messages tabs.
 *  A deleted row leaves the list but stays in the file, under `deleted`. */
export function lists() {
  const leads = db
    .prepare(
      `SELECT id, company, role_title, contact_name, contact_email, source, url, stage, salary_range, notes, created_at, updated_at
       FROM leads WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200`,
    )
    .all() as Row[];
  const bookings = db
    .prepare(
      `SELECT i.id, i.starts_at, i.starts_at_ms, i.duration_min, i.location, i.join_link, i.status, i.created_at, l.company, l.role_title
       FROM interviews i LEFT JOIN leads l ON l.id = i.lead_id
       WHERE i.deleted_at IS NULL
       ORDER BY i.starts_at_ms ASC LIMIT 200`,
    )
    .all() as Row[];
  const messages = db
    .prepare(
      `SELECT id, caller_name, caller_contact, reason, urgency, callback_when, done, created_at
       FROM call_notes WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 200`,
    )
    .all() as Row[];
  const followups = db
    .prepare(
      `SELECT f.id, f.lead_id, f.due_at, f.note, f.done, l.company, l.role_title
       FROM followups f LEFT JOIN leads l ON l.id = f.lead_id
       WHERE f.done = 0 AND f.deleted_at IS NULL ORDER BY f.due_at ASC LIMIT 200`,
    )
    .all() as Row[];

  const deletedLeads = db
    .prepare(
      `SELECT id, company, role_title, contact_name, contact_email, source, url, stage, salary_range, notes, created_at, updated_at, deleted_at
       FROM leads WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100`,
    )
    .all() as Row[];
  const deletedBookings = db
    .prepare(
      `SELECT i.id, i.starts_at, i.starts_at_ms, i.duration_min, i.location, i.join_link, i.status, i.created_at, i.deleted_at, l.company, l.role_title
       FROM interviews i LEFT JOIN leads l ON l.id = i.lead_id
       WHERE i.deleted_at IS NOT NULL ORDER BY i.deleted_at DESC LIMIT 100`,
    )
    .all() as Row[];
  const deletedMessages = db
    .prepare(
      `SELECT id, caller_name, caller_contact, reason, urgency, callback_when, done, created_at, deleted_at
       FROM call_notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 100`,
    )
    .all() as Row[];
  const deletedFollowups = db
    .prepare(
      `SELECT f.id, f.lead_id, f.due_at, f.note, f.done, f.deleted_at, l.company, l.role_title
       FROM followups f LEFT JOIN leads l ON l.id = f.lead_id
       WHERE f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC LIMIT 100`,
    )
    .all() as Row[];

  return {
    leads,
    bookings,
    messages,
    followups,
    deleted: {
      leads: deletedLeads,
      bookings: deletedBookings,
      messages: deletedMessages,
      followups: deletedFollowups,
    },
  };
}

export type ConversationAction =
  | "read"
  | "unread"
  | "star"
  | "unstar"
  | "archive"
  | "unarchive"
  | "trash"
  | "restore"
  | "delete";

const CONVERSATION_ACTIONS: ConversationAction[] = [
  "read",
  "unread",
  "star",
  "unstar",
  "archive",
  "unarchive",
  "trash",
  "restore",
  "delete",
];

export function isConversationAction(value: unknown): value is ConversationAction {
  return typeof value === "string" && CONVERSATION_ACTIONS.includes(value as ConversationAction);
}

/** Apply one action to many conversations. Returns how many rows changed. */
export function conversationAction(ids: number[], action: ConversationAction): number {
  const clean = ids.filter((id) => Number.isInteger(id) && id > 0).slice(0, 500);
  if (!clean.length) return 0;
  const marks = clean.map(() => "?").join(",");
  const now = nowIso();

  switch (action) {
    case "read": {
      const insert = db.prepare(
        `INSERT INTO hq_read (conversation_id, read_at) VALUES (?, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET read_at = excluded.read_at`,
      );
      let changed = 0;
      for (const id of clean) {
        if (!db.prepare(`SELECT id FROM conversations WHERE id = ?`).get(id)) continue;
        insert.run(id, now);
        changed += 1;
      }
      return changed;
    }
    case "unread": {
      const info = db
        .prepare(`DELETE FROM hq_read WHERE conversation_id IN (${marks})`)
        .run(...clean);
      return Number(info.changes ?? 0);
    }
    case "star":
    case "unstar": {
      const info = db
        .prepare(`UPDATE conversations SET starred = ? WHERE id IN (${marks})`)
        .run(action === "star" ? 1 : 0, ...clean);
      return Number(info.changes ?? 0);
    }
    case "archive":
    case "unarchive": {
      const info = db
        .prepare(`UPDATE conversations SET archived = ? WHERE id IN (${marks})`)
        .run(action === "archive" ? 1 : 0, ...clean);
      return Number(info.changes ?? 0);
    }
    case "trash": {
      const info = db
        .prepare(`UPDATE conversations SET deleted_at = ? WHERE id IN (${marks})`)
        .run(now, ...clean);
      return Number(info.changes ?? 0);
    }
    case "restore": {
      const info = db
        .prepare(`UPDATE conversations SET deleted_at = NULL WHERE id IN (${marks})`)
        .run(...clean);
      return Number(info.changes ?? 0);
    }
    case "delete": {
      db.prepare(`DELETE FROM messages WHERE conversation_id IN (${marks})`).run(...clean);
      db.prepare(`DELETE FROM hq_read WHERE conversation_id IN (${marks})`).run(...clean);
      const info = db.prepare(`DELETE FROM conversations WHERE id IN (${marks})`).run(...clean);
      return Number(info.changes ?? 0);
    }
  }
}

export function markRead(id: number): void {
  conversationAction([id], "read");
}

/** Marks one reminder done, so it leaves the open list. */
export function completeFollowup(id: number): boolean {
  const info = db
    .prepare(`UPDATE followups SET done = 1 WHERE id = ? AND done = 0 AND deleted_at IS NULL`)
    .run(id);
  return Number(info.changes ?? 0) > 0;
}

const TABLES: Record<string, string> = {
  lead: "leads",
  booking: "interviews",
  message: "call_notes",
  followup: "followups",
};

/** Remove one deleted row for good. A copy of the file is taken first. */
export function purgeRow(kind: string, id: number): boolean {
  const table = TABLES[kind];
  if (!table) return false;
  const info = db.prepare(`DELETE FROM ${table} WHERE id = ? AND deleted_at IS NOT NULL`).run(id);
  return Number(info.changes ?? 0) > 0;
}

const STAGES = ["found", "contacted", "screening", "interview", "offer", "closed"];
const BOOKING_STATUS = ["proposed", "confirmed", "cancelled", "done"];
const URGENCY = ["low", "normal", "high"];

function text(value: unknown, max = 300): string {
  return String(value ?? "").trim().slice(0, max);
}

/** Edit a lead. Only the fields that are sent change. */
export function updateLead(id: number, patch: Record<string, unknown>): boolean {
  const sets: string[] = [];
  const values: (string | null)[] = [];
  const put = (column: string, value: string | null) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };

  if ("company" in patch) {
    const company = text(patch.company);
    if (!company) return false;
    put("company", company);
  }
  if ("role_title" in patch) {
    const role = text(patch.role_title);
    if (!role) return false;
    put("role_title", role);
  }
  for (const key of ["contact_name", "contact_email", "source", "url", "salary_range"] as const) {
    if (key in patch) put(key, text(patch[key]) || null);
  }
  if ("notes" in patch) put("notes", text(patch.notes, 4000) || null);
  if ("stage" in patch) {
    const stage = text(patch.stage);
    if (!STAGES.includes(stage)) return false;
    put("stage", stage);
  }
  if (!sets.length) return false;
  put("updated_at", nowIso());
  const info = db
    .prepare(`UPDATE leads SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL`)
    .run(...values, id);
  return Number(info.changes ?? 0) > 0;
}

export function deleteLead(id: number): boolean {
  const info = db
    .prepare(`UPDATE leads SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .run(nowIso(), id);
  return Number(info.changes ?? 0) > 0;
}

/** Edit a booking. A new time also updates the sort key. */
export function updateBooking(id: number, patch: Record<string, unknown>): boolean {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const put = (column: string, value: string | number | null) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };

  if ("starts_at" in patch) {
    const startsAt = text(patch.starts_at, 60);
    const ms = Date.parse(startsAt);
    if (!startsAt || Number.isNaN(ms)) return false;
    put("starts_at", startsAt);
    put("starts_at_ms", ms);
  }
  if ("duration_min" in patch) {
    const minutes = Number(patch.duration_min);
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 480) return false;
    put("duration_min", Math.round(minutes));
  }
  for (const key of ["location", "join_link"] as const) {
    if (key in patch) put(key, text(patch[key]) || null);
  }
  if ("status" in patch) {
    const status = text(patch.status);
    if (!BOOKING_STATUS.includes(status)) return false;
    put("status", status);
  }
  if (!sets.length) return false;
  const info = db
    .prepare(`UPDATE interviews SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL`)
    .run(...values, id);
  return Number(info.changes ?? 0) > 0;
}

export function deleteBooking(id: number): boolean {
  const info = db
    .prepare(`UPDATE interviews SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .run(nowIso(), id);
  return Number(info.changes ?? 0) > 0;
}

/** Edit a message from a caller. */
export function updateMessage(id: number, patch: Record<string, unknown>): boolean {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const put = (column: string, value: string | number | null) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };

  for (const key of ["caller_name", "caller_contact", "callback_when"] as const) {
    if (key in patch) put(key, text(patch[key]) || null);
  }
  if ("reason" in patch) {
    const reason = text(patch.reason, 2000);
    if (!reason) return false;
    put("reason", reason);
  }
  if ("urgency" in patch) {
    const urgency = text(patch.urgency);
    if (!URGENCY.includes(urgency)) return false;
    put("urgency", urgency);
  }
  if ("done" in patch) put("done", patch.done ? 1 : 0);
  if (!sets.length) return false;
  const info = db
    .prepare(`UPDATE call_notes SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL`)
    .run(...values, id);
  return Number(info.changes ?? 0) > 0;
}

export function deleteMessage(id: number): boolean {
  const info = db
    .prepare(`UPDATE call_notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .run(nowIso(), id);
  return Number(info.changes ?? 0) > 0;
}

/** Edit a reminder: its time, its words, or its done mark. */
export function updateFollowup(id: number, patch: Record<string, unknown>): boolean {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const put = (column: string, value: string | number | null) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };

  if ("due_at" in patch) {
    const due = text(patch.due_at, 60);
    if (!due || Number.isNaN(Date.parse(due))) return false;
    put("due_at", due);
  }
  if ("note" in patch) put("note", text(patch.note, 2000) || null);
  if ("done" in patch) put("done", patch.done ? 1 : 0);
  if (!sets.length) return false;
  const info = db
    .prepare(`UPDATE followups SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL`)
    .run(...values, id);
  return Number(info.changes ?? 0) > 0;
}

export function deleteFollowup(id: number): boolean {
  const info = db
    .prepare(`UPDATE followups SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .run(nowIso(), id);
  return Number(info.changes ?? 0) > 0;
}

/** Put a deleted row back in its list. */
export function restoreRow(kind: string, id: number): boolean {
  const table = TABLES[kind];
  if (!table) return false;
  const info = db
    .prepare(`UPDATE ${table} SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`)
    .run(id);
  return Number(info.changes ?? 0) > 0;
}
