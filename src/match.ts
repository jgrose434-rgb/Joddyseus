// match.ts: reads a job advertisement and scores the fit for one worker.
// The answer is short JSON, so the page can draw a score and two lists.
import { factsBlock, loadProfile } from "./persona.ts";

const NVIDIA_API = process.env.NVIDIA_API_URL ?? "https://integrate.api.nvidia.com/v1";
const MODEL = process.env.NVIDIA_MODEL ?? "nvidia/nemotron-3-ultra-550b-a55b";
const API_KEY = process.env.NVIDIA_API_KEY;

export type Check = { label: string; status: "ok" | "warn" | "no"; note: string };

export type Match = {
  score: number;
  verdict: "Strong fit" | "Good fit" | "Possible" | "Weak fit";
  summary: string;
  strengths: string[];
  gaps: string[];
  next: string;
  checks: Check[];
};

/** Plain rules on the ad text. No guesses: each line says what the ad asks for
 *  and what the worker has on file. */
export function requirementChecks(job: string): Check[] {
  const text = job.toLowerCase();
  const checks: Check[] = [];

  if (/licen[cs]e|own vehicle|reliable vehicle|must drive/.test(text)) {
    checks.push({ label: "Driver's licence and vehicle", status: "no", note: "No licence and no vehicle. Travel is by Brantford Transit." });
  } else {
    checks.push({ label: "Driver's licence", status: "ok", note: "This ad does not ask for one." });
  }

  if (/forklift|reach truck|counterbalance/.test(text)) {
    checks.push({ label: "Forklift or reach truck", status: "warn", note: "Trained in-house on Raymond reach trucks. No paper ticket on file." });
  }

  if (/degree|bachelor|college diploma/.test(text)) {
    checks.push({ label: "Post-secondary education", status: "warn", note: "High school diploma or GED only." });
  } else if (/diploma|grade 12|high school/.test(text)) {
    checks.push({ label: "High school", status: "ok", note: "High school diploma or GED on file." });
  }

  if (/afternoon|night|rotating|weekend|all shifts|shift work/.test(text)) {
    checks.push({ label: "Shift work", status: "ok", note: "Available for days, afternoons or nights." });
  }

  const years = text.match(/(\d{1,2})\s*\+?\s*years?/);
  if (years) {
    const asked = Number(years[1]);
    checks.push({
      label: `${asked} years of experience`,
      status: asked <= 12 ? "ok" : "warn",
      note: asked <= 12 ? "Has 12+ years of hands-on work." : "Has 12+ years, which is below what this ad asks.",
    });
  }

  const pay = text.match(/\$\s?(\d{1,2}(?:\.\d{1,2})?)/);
  if (pay) {
    const rate = Number(pay[1]);
    checks.push({
      label: `Pay $${rate}`,
      status: rate >= 17 ? "ok" : "warn",
      note: "Accepts minimum wage or higher. The exact rate is for the employer to confirm.",
    });
  }

  if (/brantford|paris|simcoe|cambridge|caledonia|hagersville/.test(text)) {
    checks.push({ label: "Location", status: "ok", note: "Brantford and nearby towns are reachable by transit." });
  }

  return checks.slice(0, 6);
}

const VERDICTS: Match["verdict"][] = ["Strong fit", "Good fit", "Possible", "Weak fit"];

function clean(value: unknown, limit: number): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

function list(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => clean(item, 120))
    .filter(Boolean)
    .slice(0, max);
}

/** The model can wrap JSON in prose or fences, so take the widest braces. */
function readJson(text: string): Record<string, unknown> {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The model did not send a fit score.");
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

export async function matchJob(job: string): Promise<Match> {
  if (!API_KEY) {
    const error = new Error("The NVIDIA key is missing. Put NVIDIA_API_KEY in .env.") as Error & {
      status: number;
    };
    error.status = 503;
    throw error;
  }

  const profile = loadProfile();
  const system = [
    "You score how well one worker fits one job advertisement. You are honest, practical and brief.",
    "Use only the worker facts given. Never invent a skill, a ticket, a licence, a date or a pay figure.",
    "Return JSON only, with these keys:",
    '{"score": number 0-100, "verdict": "Strong fit" | "Good fit" | "Possible" | "Weak fit",',
    '"summary": "one sentence, 20 words at most", "strengths": [3 to 5 short lines],',
    '"gaps": [0 to 3 short lines], "next": "one sentence of advice for the worker"}',
    "Score guide: 85 and up means the worker meets almost every need; 70 to 84 means a good fit with one gap;",
    "50 to 69 means a possible fit with training or a change; below 50 means a weak fit.",
    "A gap is only what the ad asks for and the worker does not have. Say plainly, for example, no driver's licence.",
    "The worker cannot speak on the phone, so never suggest a call. He uses a computer, an assistant and email.",
    "He was trained in-house on reach trucks, so never call him certified or licensed for them.",
    "Never state a lifting limit, a physical test, a licence or a certificate unless the worker facts give it. Say it is not on file instead.",
  ].join(" ");

  const user = `Worker facts:\n${factsBlock(profile)}\n\nJob advertisement:\n${job.slice(0, 6000)}`;

  const response = await fetch(`${NVIDIA_API}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.1,
      max_tokens: 700,
      chat_template_kwargs: { enable_thinking: false },
      stream: false,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`The model answered ${response.status}.`) as Error & { status: number };
    error.status = response.status === 401 ? 401 : 502;
    console.error("match failed:", text.slice(0, 300));
    throw error;
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const raw = data.choices?.[0]?.message?.content ?? "";
  const parsed = readJson(raw);

  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score ?? 0))));
  const verdict = VERDICTS.includes(parsed.verdict as Match["verdict"])
    ? (parsed.verdict as Match["verdict"])
    : score >= 85
      ? "Strong fit"
      : score >= 70
        ? "Good fit"
        : score >= 50
          ? "Possible"
          : "Weak fit";

  return {
    score,
    verdict,
    checks: requirementChecks(job),
    summary: clean(parsed.summary, 200) || "The fit is scored from the facts on file.",
    strengths: list(parsed.strengths, 5),
    gaps: list(parsed.gaps, 3),
    next: clean(parsed.next, 220) || "Send the details to Jorden with the form.",
  };
}
