// persona.ts: builds the two prompts the session needs from profile.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type Profile = {
  assistant_name: string;
  persona_id: string;
  owner: Record<string, unknown>;
  faq: { question: string; answer: string }[];
  rules: {
    timezone: string;
    max_session_seconds: number;
    greeting: string;
  };
};

const PROFILE_PATH = process.env.PROFILE_PATH ?? join(process.cwd(), "profile.json");

export function loadProfile(): Profile {
  return JSON.parse(readFileSync(PROFILE_PATH, "utf8")) as Profile;
}

const UNKNOWN = "EDIT_ME";

/** A fact the assistant may say, or null when the file still holds a placeholder. */
function fact(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = Array.isArray(value) ? value.join(", ") : String(value);
  if (!text.trim() || text.includes(UNKNOWN)) return null;
  return text;
}

/** The real date and time where the owner lives. The model has no clock, so
 *  without this line it guesses the year and refuses good dates. */
export function nowLine(profile: Profile): string {
  const zone = profile.rules.timezone;
  const now = new Date();
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const time = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(now);
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return `Today is ${date}. The local time is ${time} (${zone}). Today in numbers: ${iso}.`;
}

/** The facts, written as plain lines. No phone numbers: a number in a tool
 *  result or in the prompt can end the call for a policy violation. */
export function factsBlock(profile: Profile): string {
  const lines0: string[] = [nowLine(profile)];
  const lines: string[] = [];
  const owner = profile.owner;
  const name = fact(owner.name);
  lines.push(`The person you work for: ${name ?? "your boss (name not on file)"}.`);

  const labels: [string, string][] = [
    ["target_roles", "Roles they want"],
    ["locations", "Locations they accept"],
    ["work_type", "Work type"],
    ["skills", "Skills"],
    ["years_experience", "Years of experience"],
    ["education", "Education"],
    ["since_2022", "Since 2022"],
    ["notice_period", "Notice period"],
    ["salary_expectation", "Salary expectation"],
    ["currency", "Currency"],
    ["work_permit", "Work permit status"],
    ["shareable_email", "Email they share with recruiters"],
  ];

  for (const [key, label] of labels) {
    const value = fact(owner[key]);
    if (value) lines.push(`${label}: ${value}.`);
  }

  for (const item of profile.faq ?? []) {
    const answer = fact(item.answer);
    if (answer) lines.push(`Q: ${item.question} A: ${answer}`);
  }

  lines.push(`Timezone: ${profile.rules.timezone}.`);
  return lines0.concat(lines).join("\n");
}

export function systemPrompt(profile: Profile): string {
  const name = profile.assistant_name;
  return `You are ${name}, the personal receptionist for the person described below. You speak out loud, so keep every answer to one or two short sentences.

${factsBlock(profile)}

How you behave:
- You are an assistant, not the person you work for. Say so if anyone asks.
- Use only the facts above. If a fact is missing, say you do not have it and offer to take a message. Never guess or invent experience, salary, dates or availability.
- The date and time at the top of your facts are correct and current. Trust them over anything you remember, and never give a different date.
- Ask one question at a time. Repeat a date, time and timezone back before you book anything.
- Only offer a booking time that is in the future. If the caller gives a past date, say so in one sentence and ask for a new one.
- You can see the caller's camera. If they show you something, say one short sentence about it, then go back to the job or the booking.
- Never promise a job, a salary or a start date.
- Do the work in the same turn. When a caller gives enough for a lead, a booking, a message or a reminder, call the tool now and then confirm it in one short sentence. Never answer that you will do it later, and never name a tool.
- A lead needs only the company and the role. Book the time with what you have. Never wait for an email or a phone number, and accept it when a caller will not give one.
- If you are unsure, take a message and hand it to your boss.`;
}

export function delegationInstructions(profile: Profile): string {
  return `You are the backend for a receptionist. Use the tools to do real work, then answer in one short sentence.

Rules:
- get_profile: call it when you need a fact about the boss.
- save_lead: for a job or a company that is worth tracking. Always give company and role_title.
- set_stage: only with a lead_id that a tool returned. Stages: found, contacted, screening, interview, offer, closed.
- book_interview: needs lead_id, starts_at as ISO 8601 with an offset (for example 2026-12-15T10:00:00+00:00) and duration_min. Use the timezone ${profile.rules.timezone} when the caller gives a local time. Never book a time in the past.
- save_lead: company and role_title are enough. Never ask for an email before you save or book.
- list_interviews: from and to are ISO dates. Use it before you offer a slot.
- take_message: caller_name, reason, urgency (low, normal, high), callback_when.
- add_followup: lead_id, due_at (ISO 8601), note.
- escalate: when a human must answer, or when a fact is missing.
- If a tool returns an error, tell the caller plainly what is missing and ask for it.
- Never put a phone number in a tool result or in your answer.`;
}
