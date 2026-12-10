// server.ts: serves the pages, mints session tokens, and runs tool calls.
// The API key stays in this process and never reaches the browser.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadProfile, systemPrompt, delegationInstructions } from "./persona.ts";
import { toolDefs, runTool } from "./tools.ts";
import {
  snapshot,
  startConversation,
  logMessage,
  closeDb,
  conversationMatches,
  conversationKey,
} from "./db.ts";
import {
  inbox,
  lists,
  conversation,
  conversationAction,
  isConversationAction,
  completeFollowup,
  updateLead,
  deleteLead,
  updateBooking,
  deleteBooking,
  updateMessage,
  deleteMessage,
  updateFollowup,
  deleteFollowup,
  restoreRow,
  purgeRow,
  markRead,
  checkPasscode,
  loginAllowed,
  recordFail,
  newSession,
  dropSession,
  sessionValid,
  sessionFromCookie,
  passcodeIsSet,
} from "./hq.ts";
import { answer } from "./llm.ts";
import { matchJob } from "./match.ts";
import { buildResumePdf } from "./resume-pdf.ts";
import { renderResumePrint, renderWorkRows, renderSummary, renderSkills, renderTraining } from "./resume-print.ts";
import { simliToken } from "./simli.ts";
import { speak } from "./voice.ts";
import { alertsReady } from "./notify.ts";
import { backupNow, dailyBackup } from "./backup.ts";

// A host gives the port and needs a public bind. A local run stays on loopback.
// An empty or zero port means the same as no port: use 3000.
const PORT = Number(process.env.PORT || process.env.APP_PORT || 3000) || 3000;
const HOST = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const NUANCE_API = process.env.NUANCE_API_URL ?? "https://api.nuancelabs.ai";
const API_KEY = process.env.NUANCE_API_KEY;

if (!API_KEY) {
  console.warn("NUANCE_API_KEY is missing. The pages still load, but Sonia cannot start a call.");
}

/** The caller's address. Behind a proxy, set TRUST_PROXY=true, or every
 *  visitor looks like the proxy and shares one set of limits.
 *  The proxy writes the address it saw as the last entry, so read the last
 *  one: a caller can type the first entry, but cannot type the last. */
function clientAddress(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = String(req.headers["x-forwarded-for"] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const last = forwarded[forwarded.length - 1];
    if (last) return last;
  }
  return req.socket.remoteAddress || "unknown";
}

/** The site is public, so each caller gets a small number of calls a minute. */
const LIMITS: Record<string, number> = {
  "/api/chat": 30,
  "/api/match": 20,
  "/api/nuance-token": 10,
  "/api/simli-token": 10,
  "/api/voice": 60,
  "/api/tools": 60,
};
const hits = new Map<string, { count: number; reset: number }>();

/** Drop the counters whose minute is over. No blanket clear: that would hand
 *  every caller a fresh set of limits at the worst moment. */
function prune(now: number): void {
  for (const [key, row] of hits) {
    if (row.reset <= now) hits.delete(key);
  }
}

/** Count one call. Each route has its own bucket, so a busy call cannot use up
 *  the allowance of another. */
function tooMany(req: IncomingMessage, route: string, limit: number): boolean {
  const key = `${clientAddress(req)} ${route}`;
  const now = Date.now();
  if (hits.size > 2000) prune(now);
  const row = hits.get(key);
  if (!row || now > row.reset) {
    hits.set(key, { count: 1, reset: now + 60_000 });
    return false;
  }
  row.count += 1;
  return row.count > limit;
}

/** Add Secure to the HQ cookie when the site runs on HTTPS. */
function secureFlag(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY !== "true") return "";
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  return proto === "https" ? "; Secure" : "";
}

const PUBLIC_DIR = join(process.cwd(), "public");

const STATIC: Record<string, [string, string]> = {
  "/": ["site.html", "text/html; charset=utf-8"],
  "/live": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/free": ["free.html", "text/html; charset=utf-8"],
  "/free.js": ["free.js", "text/javascript; charset=utf-8"],
  "/face": ["face.html", "text/html; charset=utf-8"],
  "/face.js": ["face.js", "text/javascript; charset=utf-8"],
  "/session.js": ["session.js", "text/javascript; charset=utf-8"],
  "/hero.jpg": ["hero.jpg", "image/jpeg"],

  "/about": ["about.html", "text/html; charset=utf-8"],
  "/experience": ["experience.html", "text/html; charset=utf-8"],
  "/fit": ["fit.html", "text/html; charset=utf-8"],
  "/contact": ["contact.html", "text/html; charset=utf-8"],
  "/sonia": ["face.html", "text/html; charset=utf-8"],
  "/jg.css": ["jg.css", "text/css; charset=utf-8"],
  "/img/hero.jpg": ["img/hero.jpg", "image/jpeg"],
  "/img/warehouse.jpg": ["img/warehouse.jpg", "image/jpeg"],
  "/img/framing.jpg": ["img/framing.jpg", "image/jpeg"],
  "/img/workstation.jpg": ["img/workstation.jpg", "image/jpeg"],
  "/img/office.jpg": ["img/office.jpg", "image/jpeg"],
  "/img/waterjet.jpg": ["img/waterjet.jpg", "image/jpeg"],
  "/theme.css": ["theme.css", "text/css; charset=utf-8"],
  "/theme.js": ["theme.js", "text/javascript; charset=utf-8"],
};

let conversationId: number | null = null;

/** The private HQ page and its data need a passcode session. */
function hqSession(req: IncomingMessage): string | undefined {
  return sessionFromCookie(req.headers.cookie);
}

function requireHq(req: IncomingMessage, res: ServerResponse): boolean {
  if (sessionValid(hqSession(req))) return true;
  sendJson(res, 401, { error: { message: "Locked. Enter the passcode." } });
  return false;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    const error = new Error("The body is not valid JSON.") as Error & { status: number };
    error.status = 400;
    throw error;
  }
}

/** Asks Nuance for a single-use session token that carries the prompt and tools. */
async function mintToken(camera: boolean): Promise<{ token: string; warnings: unknown }> {
  const profile = loadProfile();
  console.log(`mint token, camera ${camera ? "on" : "off"}`);

  const body = {
    interface: "nuance_live",
    personality: {
      persona_id: profile.persona_id,
      system_prompt: systemPrompt(profile),
    },
    interface_setup: {
      delegation: {
        type: "responses",
        responses: {
          model: "default",
          instructions: delegationInstructions(profile),
          tools: toolDefs,
          reasoning: { effort: "low" },
        },
      },
      runtime_tools: { end_call: true, call_time: true },
      // true: the persona looks at the caller's camera (a phone camera works).
      video: { input: { camera } },
    },
    end_user_id: "owner",
  };

  const response = await fetch(`${NUANCE_API}/session-tokens`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    let detail = `Nuance answered ${response.status}: ${text}`;
    let code = "";
    let renewsAt = "";
    try {
      const parsed = JSON.parse(text) as { detail?: string; code?: string; renews_at?: string };
      detail = parsed.detail ?? detail;
      code = parsed.code ?? "";
      renewsAt = parsed.renews_at ?? "";
    } catch {
      // Not JSON: keep the plain text.
    }
    // Keep the status and the reason, so the page can say what to do.
    const error = new Error(detail) as Error & { status: number; code: string; renewsAt: string };
    error.status = response.status;
    error.code = code;
    error.renewsAt = renewsAt;
    throw error;
  }

  const data = (await response.json()) as { token: string; warnings?: unknown };
  if (Array.isArray(data.warnings) && data.warnings.length) {
    console.warn("Token warnings:", JSON.stringify(data.warnings));
  }
  return { token: data.token, warnings: data.warnings ?? [] };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`);

  try {
    const limit = LIMITS[url.pathname];
    if (req.method === "POST" && limit && tooMany(req, url.pathname, limit)) {
      sendJson(res, 429, { error: { message: "Too many requests. Wait a minute and try again." } });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/nuance-token") {
      if (!API_KEY) {
        sendJson(res, 503, { error: { message: "Sonia is not set up on this server: the Nuance key is missing." } });
        return;
      }
      const camera = url.searchParams.get("camera") !== "0";
      const { token, warnings } = await mintToken(camera);
      conversationId = startConversation("web");
      logMessage(conversationId, "assistant", "conversation started");
      sendJson(res, 200, { token, warnings });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tools") {
      const body = await readJson(req);
      const name = typeof body.name === "string" ? body.name : "";
      const args = (body.arguments ?? {}) as Record<string, unknown>;
      if (!name) {
        sendJson(res, 400, { error: { message: "name is required" } });
        return;
      }
      const result = runTool(name, args, conversationId);
      console.log(`tool ${name} ->`, JSON.stringify(result).slice(0, 300));
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const body = await readJson(req);
      const raw = Array.isArray(body.messages) ? body.messages : [];
      const history = raw
        .slice(-12)
        .map((item: { role?: string; content?: unknown }) => ({
          role: item?.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: String(item?.content ?? ""),
        }))
        .filter((turn) => turn.content.trim());

      if (!history.length) {
        sendJson(res, 400, { error: { message: "messages is empty" } });
        return;
      }

      // The browser sends back the id and the secret it was given, so one
      // visitor writes one conversation. Without both, this turn starts a new one.
      const asked = Number(body.conversation_id ?? 0);
      const chatKey = String(body.conversation_key ?? "");
      const chatId = conversationMatches(asked, chatKey) ? asked : startConversation("free");
      logMessage(chatId, "user", history[history.length - 1].content);
      const { reply, used } = await answer(history, chatId);
      console.log(`free chat ${chatId}: tools ${used.length ? used.join(", ") : "none"}`);
      sendJson(res, 200, {
        reply,
        conversation_id: chatId,
        conversation_key: conversationKey(chatId),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/match") {
      const body = await readJson(req);
      const job = String(body.job ?? "").trim();
      if (job.length < 80) {
        sendJson(res, 400, { error: { message: "Paste a little more of the job ad." } });
        return;
      }
      const result = await matchJob(job);
      console.log(`match: score ${result.score}, ${result.verdict}`);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/simli-token") {
      const token = await simliToken();
      sendJson(res, 200, { session_token: token });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/voice") {
      const body = await readJson(req);
      const text = String(body.text ?? "").trim().slice(0, 1200);
      if (!text) {
        sendJson(res, 400, { error: { message: "text is empty" } });
        return;
      }
      const audio = await speak(text);
      res
        .writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(audio.length),
          "Cache-Control": "no-store",
        })
        .end(audio);
      return;
    }

    if (req.method === "GET" && url.pathname === "/hq") {
      const page = await readFile(join(PUBLIC_DIR, "hq.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
      return;
    }

    if (req.method === "GET" && url.pathname === "/admin") {
      res.writeHead(302, { Location: "/hq" }).end();
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/login") {
      const address = clientAddress(req);
      if (!passcodeIsSet()) {
        sendJson(res, 503, { error: { message: "No passcode is set. Put HQ_PASSCODE in .env, then start the server again." } });
        return;
      }
      if (!loginAllowed(address)) {
        sendJson(res, 429, { error: { message: "Too many tries. Wait ten minutes, then try again." } });
        return;
      }
      const body = await readJson(req);
      const code = String(body.passcode ?? "");
      if (!checkPasscode(code)) {
        recordFail(address);
        sendJson(res, 401, { error: { message: "That passcode is not right." } });
        return;
      }
      const token = newSession();
      res
        .writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": `hq_session=${token}; HttpOnly; SameSite=Strict; Path=/${secureFlag(req)}; Max-Age=43200`,
        })
        .end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/logout") {
      dropSession(hqSession(req));
      res
        .writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": `hq_session=; HttpOnly; SameSite=Strict; Path=/${secureFlag(req)}; Max-Age=0`,
        })
        .end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/hq/inbox") {
      if (!requireHq(req, res)) return;
      sendJson(res, 200, inbox());
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/hq/lists") {
      if (!requireHq(req, res)) return;
      sendJson(res, 200, lists());
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/hq/conversation") {
      if (!requireHq(req, res)) return;
      const id = Number(url.searchParams.get("id") ?? "0");
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: { message: "id is required" } });
        return;
      }
      const found = conversation(id);
      if (!found) {
        sendJson(res, 404, { error: { message: "No conversation with that id." } });
        return;
      }
      sendJson(res, 200, found);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/followup/done") {
      if (!requireHq(req, res)) return;
      const body = await readJson(req);
      const id = Number(body.id ?? 0);
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: { message: "id is required" } });
        return;
      }
      const changed = completeFollowup(id);
      console.log(`follow-up ${id} ${changed ? "done" : "not open"}`);
      sendJson(res, 200, { ok: true, changed });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/read") {
      if (!requireHq(req, res)) return;
      const body = await readJson(req);
      const id = Number(body.id ?? 0);
      if (Number.isInteger(id) && id > 0) markRead(id);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/conversations") {
      if (!requireHq(req, res)) return;
      const body = await readJson(req);
      if (!isConversationAction(body.action)) {
        sendJson(res, 400, { error: { message: "Unknown action." } });
        return;
      }
      const ids = Array.isArray(body.ids) ? body.ids.map((id: unknown) => Number(id)) : [];
      if (!ids.length) {
        sendJson(res, 400, { error: { message: "ids is empty" } });
        return;
      }
      // "Delete forever" cannot be undone, so take a copy of the whole file first.
      if (body.action === "delete") backupNow("delete conversations");
      const changed = conversationAction(ids, body.action);
      console.log(`hq: ${body.action} ${changed} conversation(s)`);
      sendJson(res, 200, { ok: true, changed });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/restore") {
      if (!requireHq(req, res)) return;
      const body = await readJson(req);
      const id = Number(body.id ?? 0);
      const kind = String(body.kind ?? "");
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: { message: "id is required" } });
        return;
      }
      const changed = restoreRow(kind, id);
      console.log(`hq: restore ${kind} ${id} (${changed})`);
      sendJson(res, changed ? 200 : 404, { ok: changed, changed });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/hq/purge") {
      if (!requireHq(req, res)) return;
      const body = await readJson(req);
      const id = Number(body.id ?? 0);
      const kind = String(body.kind ?? "");
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: { message: "id is required" } });
        return;
      }
      backupNow(`purge ${kind}`);
      const changed = purgeRow(kind, id);
      console.log(`hq: purge ${kind} ${id} (${changed})`);
      sendJson(res, changed ? 200 : 404, { ok: changed, changed });
      return;
    }

    // One editor for each list: PATCH changes the row, DELETE removes it.
    const editRoutes: Record<string, { update: (id: number, patch: Record<string, unknown>) => boolean; remove: (id: number) => boolean }> = {
      "/api/hq/lead": { update: updateLead, remove: deleteLead },
      "/api/hq/booking": { update: updateBooking, remove: deleteBooking },
      "/api/hq/message": { update: updateMessage, remove: deleteMessage },
      "/api/hq/followup": { update: updateFollowup, remove: deleteFollowup },
    };
    const editRoute = editRoutes[url.pathname];
    if (editRoute && (req.method === "PATCH" || req.method === "DELETE")) {
      if (!requireHq(req, res)) return;
      const body = req.method === "PATCH" ? await readJson(req) : {};
      const id = Number(req.method === "PATCH" ? body.id : url.searchParams.get("id"));
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: { message: "id is required" } });
        return;
      }
      if (req.method === "DELETE") {
        // A copy first, so even a wrong delete is one file away from return.
        backupNow(`delete ${url.pathname.replace("/api/hq/", "")}`);
        const removed = editRoute.remove(id);
        console.log(`hq: deleted ${url.pathname} ${id} (${removed})`);
        sendJson(res, 200, { ok: true, changed: removed });
        return;
      }
      const patch = { ...body };
      delete patch.id;
      const changed = editRoute.update(id, patch);
      if (!changed) {
        sendJson(res, 400, { error: { message: "Nothing changed. Check the fields and try again." } });
        return;
      }
      console.log(`hq: edited ${url.pathname} ${id}`);
      sendJson(res, 200, { ok: true, changed });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      if (!requireHq(req, res)) return;
      const profile = loadProfile();
      sendJson(res, 200, {
        assistant_name: profile.assistant_name,
        owner_name: profile.owner.name,
        timezone: profile.rules.timezone,
        ...snapshot(),
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/resume.pdf") {
      const pdf = buildResumePdf();
      res
        .writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Length": String(pdf.length),
          "Content-Disposition": 'inline; filename="Jorden-Grose-Resume.pdf"',
          "Cache-Control": "public, max-age=3600",
        })
        .end(Buffer.from(pdf));
      return;
    }

    if (req.method === "GET" && url.pathname === "/resume-print") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(renderResumePrint());
      return;
    }

    // The dark viewer keeps its shell, but the resume text inside it comes from resume-data.ts.
    if (req.method === "GET" && url.pathname === "/resume") {
      const page = await readFile(join(PUBLIC_DIR, "resume.html"), "utf8");
      const html = page
        .replace("<!--SUMMARY-->", renderSummary())
        .replace("<!--WORK_HISTORY-->", renderWorkRows())
        .replace("<!--SKILLS-->", renderSkills())
        .replace("<!--TRAINING-->", renderTraining());
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("User-agent: *\nAllow: /\nDisallow: /hq\nDisallow: /admin\n");
      return;
    }

    const file = STATIC[url.pathname];
    if (req.method === "GET" && file) {
      const body = await readFile(join(PUBLIC_DIR, file[0]));
      res.writeHead(200, { "Content-Type": file[1] }).end(body);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  } catch (error) {
    const known = error as Error & { status?: number; code?: string; renewsAt?: string };
    const status = known.status ?? 502;
    // A caller's bad request is not a server fault: keep the log short for it.
    if (status >= 500) console.error(error);
    else console.warn(`${status}: ${known.message}`);
    sendJson(res, status, {
      error: {
        message: String(known.message ?? error),
        code: known.code ?? null,
        renews_at: known.renewsAt ?? null,
      },
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Receptionist ready on ${HOST}:${PORT}`);
  console.log(`Sonia HQ (private): /hq`);
  dailyBackup();
  if (!passcodeIsSet()) console.warn("HQ_PASSCODE is missing. The HQ page stays locked.");
  if (!alertsReady()) console.warn("Email alerts are off. Set RESEND_API_KEY and ALERT_TO.");
});

// A host stops the app with SIGTERM. Close the server and the database file cleanly.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    console.log(`${signal}: closing.`);
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  });
}
