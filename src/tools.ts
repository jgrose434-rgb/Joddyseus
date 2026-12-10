// tools.ts: the only actions the assistant can take. It cannot touch the
// database directly: every change goes through one of these functions.
import { db, logMessage, nowIso } from "./db.ts";
import { loadProfile } from "./persona.ts";
import { alertOwner } from "./notify.ts";

export type ToolDef = {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  policy?: Record<string, unknown>;
};

const STAGES = ["found", "contacted", "screening", "interview", "offer", "closed"];

export const toolDefs: ToolDef[] = [
  {
    type: "function",
    name: "get_profile",
    description:
      "Returns the boss's facts: target roles, locations, skills, notice period, salary, work permit and FAQ answers.",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    type: "function",
    name: "save_lead",
    description:
      "Saves a job opportunity or a company worth tracking. Use it when a caller offers a role, or when the boss asks to note one.",
    parameters: {
      type: "object",
      properties: {
        company: { type: "string", description: "Company name." },
        role_title: { type: "string", description: "Job title." },
        contact_name: { type: "string" },
        contact_email: { type: "string" },
        source: { type: "string", description: "Where it came from: call, email, job board." },
        url: { type: "string" },
        salary_range: { type: "string" },
        notes: { type: "string" },
      },
      required: ["company", "role_title"],
    },
    annotations: { destructiveHint: true },
  },
  {
    type: "function",
    name: "set_stage",
    description: "Moves a saved lead to a new stage in the job pipeline.",
    parameters: {
      type: "object",
      properties: {
        lead_id: { type: "integer" },
        stage: { type: "string", enum: STAGES },
      },
      required: ["lead_id", "stage"],
    },
    annotations: { destructiveHint: true },
  },
  {
    type: "function",
    name: "book_interview",
    description:
      "Books an interview or a call for the boss. Read the date, time and timezone back to the caller before you call it.",
    parameters: {
      type: "object",
      properties: {
        lead_id: { type: "integer" },
        starts_at: { type: "string", description: "ISO 8601 with an offset, e.g. 2026-12-15T10:00:00+00:00" },
        duration_min: { type: "integer" },
        location: { type: "string" },
        join_link: { type: "string" },
      },
      required: ["lead_id", "starts_at"],
    },
    annotations: { destructiveHint: true },
    policy: { confirm: true },
  },
  {
    type: "function",
    name: "list_interviews",
    description: "Lists booked interviews between two ISO dates.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "ISO date, e.g. 2026-12-01" },
        to: { type: "string", description: "ISO date, e.g. 2026-12-31" },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    type: "function",
    name: "take_message",
    description: "Saves a message from a caller for the boss to read later.",
    parameters: {
      type: "object",
      properties: {
        caller_name: { type: "string" },
        reason: { type: "string", description: "Why they called, in their words." },
        urgency: { type: "string", enum: ["low", "normal", "high"] },
        callback_when: { type: "string", description: "When they want a reply." },
      },
      required: ["reason"],
    },
    annotations: { destructiveHint: true },
    policy: { confirm: true },
  },
  {
    type: "function",
    name: "add_followup",
    description: "Sets a reminder to follow up on a lead.",
    parameters: {
      type: "object",
      properties: {
        lead_id: { type: "integer" },
        due_at: { type: "string", description: "ISO 8601 date or date-time." },
        note: { type: "string" },
      },
      required: ["lead_id", "due_at"],
    },
    annotations: { destructiveHint: true },
  },
  {
    type: "function",
    name: "escalate",
    description:
      "Marks the conversation for the boss to answer in person. Use it when a fact is missing or the caller needs a human.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        summary: { type: "string" },
      },
      required: ["reason"],
    },
    annotations: { destructiveHint: true },
  },
];

type Args = Record<string, unknown>;

function str(args: Args, key: string): string | null {
  const value = args[key];
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

function int(args: Args, key: string): number | null {
  const value = args[key];
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value);
  return null;
}

function fail(message: string) {
  return { error: { message } };
}

function parseTime(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function leadExists(id: number): boolean {
  return Boolean(db.prepare(`SELECT id FROM leads WHERE id = ?`).get(id));
}

/** Runs one tool call. Returns the result the assistant speaks from. */
export function runTool(name: string, args: Args, conversationId: number | null) {
  logMessage(conversationId, "tool", JSON.stringify(args), name);

  switch (name) {
    case "get_profile": {
      const profile = loadProfile();
      return {
        owner: profile.owner,
        faq: profile.faq,
        timezone: profile.rules.timezone,
        today: new Date().toISOString(),
      };
    }

    case "save_lead": {
      const company = str(args, "company");
      const role = str(args, "role_title");
      if (!company || !role) return fail("company and role_title are required");

      // A deleted lead stays deleted. A new call makes a new row.
      const existing = db
        .prepare(
          `SELECT id FROM leads
           WHERE lower(company) = lower(?) AND lower(role_title) = lower(?) AND deleted_at IS NULL`,
        )
        .get(company, role) as { id: number } | undefined;

      const stamp = nowIso();
      if (existing) {
        db.prepare(
          `UPDATE leads SET notes = COALESCE(?, notes), stage = stage, updated_at = ? WHERE id = ?`,
        ).run(str(args, "notes"), stamp, existing.id);
        return { ok: true, lead_id: existing.id, updated: true, company, role_title: role };
      }

      const info = db
        .prepare(
          `INSERT INTO leads (company, role_title, contact_name, contact_email, source, url, stage, salary_range, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'found', ?, ?, ?, ?)`,
        )
        .run(
          company,
          role,
          str(args, "contact_name"),
          str(args, "contact_email"),
          str(args, "source"),
          str(args, "url"),
          str(args, "salary_range"),
          str(args, "notes"),
          stamp,
          stamp,
        );
      return { ok: true, lead_id: Number(info.lastInsertRowid), company, role_title: role, stage: "found" };
    }

    case "set_stage": {
      const id = int(args, "lead_id");
      const stage = str(args, "stage");
      if (!id) return fail("lead_id is required");
      if (!stage || !STAGES.includes(stage)) return fail(`stage must be one of: ${STAGES.join(", ")}`);
      if (!leadExists(id)) return fail(`no lead with id ${id}`);
      db.prepare(`UPDATE leads SET stage = ?, updated_at = ? WHERE id = ?`).run(stage, nowIso(), id);
      return { ok: true, lead_id: id, stage };
    }

    case "book_interview": {
      const id = int(args, "lead_id");
      const startsAt = str(args, "starts_at");
      const ms = parseTime(startsAt);
      if (!id) return fail("lead_id is required");
      if (!leadExists(id)) return fail(`no lead with id ${id}. Save the lead first.`);
      if (!startsAt || ms === null) return fail("starts_at must be an ISO 8601 date-time with an offset");
      if (ms < Date.now() - 60_000) return fail("that time is in the past");

      const duration = int(args, "duration_min") ?? 30;
      const info = db
        .prepare(
          `INSERT INTO interviews (lead_id, starts_at, starts_at_ms, duration_min, location, join_link, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?)`,
        )
        .run(id, startsAt, ms, duration, str(args, "location"), str(args, "join_link"), nowIso());
      db.prepare(`UPDATE leads SET stage = 'interview', updated_at = ? WHERE id = ?`).run(nowIso(), id);
      const lead = db
        .prepare(`SELECT company, role_title FROM leads WHERE id = ?`)
        .get(id) as { company: string; role_title: string } | undefined;
      const where = str(args, "location");
      alertOwner("Interview booked through the site", [
        `Company: ${lead?.company ?? "unknown"}`,
        `Role: ${lead?.role_title ?? "unknown"}`,
        `When: ${startsAt} (${duration} minutes)`,
        where ? `Where: ${where}` : "",
      ]);
      return {
        ok: true,
        interview_id: Number(info.lastInsertRowid),
        lead_id: id,
        starts_at: startsAt,
        duration_min: duration,
      };
    }

    case "list_interviews": {
      const from = parseTime(str(args, "from")) ?? 0;
      const to = parseTime(str(args, "to")) ?? Date.now() + 365 * 86_400_000;
      const rows = db
        .prepare(
          `SELECT i.id, i.starts_at, i.duration_min, i.location, i.status, l.company, l.role_title
           FROM interviews i LEFT JOIN leads l ON l.id = i.lead_id
           WHERE i.starts_at_ms BETWEEN ? AND ? ORDER BY i.starts_at_ms ASC LIMIT 20`,
        )
        .all(from, to);
      return { ok: true, count: rows.length, interviews: rows };
    }

    case "take_message": {
      const reason = str(args, "reason");
      if (!reason) return fail("reason is required");
      const urgency = str(args, "urgency") ?? "normal";
      if (!["low", "normal", "high"].includes(urgency)) return fail("urgency must be low, normal or high");
      const info = db
        .prepare(
          `INSERT INTO call_notes (caller_name, caller_contact, reason, urgency, callback_when, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          str(args, "caller_name"),
          str(args, "caller_contact"),
          reason,
          urgency,
          str(args, "callback_when"),
          nowIso(),
        );
      // No contact details in the result: a phone number can end the call.
      const caller = str(args, "caller_name") ?? "Someone";
      const contact = str(args, "caller_contact");
      const when = str(args, "callback_when");
      alertOwner(`New message from ${caller}`, [
        `Name: ${caller}`,
        contact ? `Contact: ${contact}` : "Contact: not given",
        `Urgency: ${urgency}`,
        when ? `Wants a reply: ${when}` : "",
        "",
        `Reason: ${reason}`,
      ]);
      return { ok: true, note_id: Number(info.lastInsertRowid), urgency };
    }

    case "add_followup": {
      const id = int(args, "lead_id");
      const due = str(args, "due_at");
      if (!id) return fail("lead_id is required");
      if (!leadExists(id)) return fail(`no lead with id ${id}`);
      if (!due || parseTime(due) === null) return fail("due_at must be an ISO date or date-time");
      const info = db
        .prepare(`INSERT INTO followups (lead_id, due_at, note, created_at) VALUES (?, ?, ?, ?)`)
        .run(id, due, str(args, "note"), nowIso());
      return { ok: true, followup_id: Number(info.lastInsertRowid), due_at: due };
    }

    case "escalate": {
      const reason = str(args, "reason");
      if (!reason) return fail("reason is required");
      const info = db
        .prepare(
          `INSERT INTO call_notes (caller_name, caller_contact, reason, urgency, callback_when, created_at)
           VALUES (NULL, NULL, ?, 'high', NULL, ?)`,
        )
        .run(`ESCALATION: ${reason} ${str(args, "summary") ?? ""}`.trim(), nowIso());
      alertOwner("Sonia needs you on a call", [
        `Reason: ${reason}`,
        str(args, "summary") ? `Summary: ${str(args, "summary")}` : "",
      ]);
      return { ok: true, escalated: true, note_id: Number(info.lastInsertRowid) };
    }

    default:
      return fail(`unknown tool ${name}`);
  }
}
