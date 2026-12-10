// simli.ts: makes the short session token the face needs. The Simli key stays
// in this process and never goes to the page.

const API = process.env.SIMLI_API_URL ?? "https://api.simli.ai";
const API_KEY = process.env.SIMLI_API_KEY;
const FACE_ID = process.env.SIMLI_FACE_ID ?? "14c60d62-6ebf-424d-b626-1f4f91c33b04";
const MAX_SECONDS = Number(process.env.SIMLI_MAX_SECONDS ?? 300);
// A page that dies without saying goodbye holds its place until this passes.
const MAX_IDLE = Number(process.env.SIMLI_MAX_IDLE ?? 60);

/** How many sessions the account has open right now. The free plan allows 1. */
export async function activeSessions(): Promise<number> {
  if (!API_KEY) return 0;
  try {
    const response = await fetch(`${API}/ratelimiter/sessions`, {
      headers: { "x-simli-api-key": API_KEY },
    });
    if (!response.ok) return 0;
    const data = (await response.json()) as { currentUsage?: number };
    return Number(data.currentUsage ?? 0);
  } catch {
    return 0;
  }
}

export async function simliToken(): Promise<string> {
  if (!API_KEY) {
    const error = new Error("The Simli key is missing. Put SIMLI_API_KEY in .env.") as Error & {
      status: number;
    };
    error.status = 503;
    throw error;
  }

  // Do not ask for a token when the one place is taken: a refused start
  // still counts, and it makes the wait longer.
  const open = await activeSessions();
  if (open > 0) {
    const error = new Error(
      `Simli still has an open session (${open} of 1). Wait up to a minute, then press Start once.`,
    ) as Error & { status: number };
    error.status = 429;
    throw error;
  }

  const response = await fetch(`${API}/compose/token`, {
    method: "POST",
    headers: {
      "x-simli-api-key": API_KEY,
      "Content-Type": "application/json",
    },
    // The raw endpoint takes the fields at the top level.
    body: JSON.stringify({
      faceId: FACE_ID,
      maxSessionLength: MAX_SECONDS,
      maxIdleTime: MAX_IDLE,
      // Keep the face alive between sentences; audio arrives in bursts.
      handleSilence: true,
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    const error = new Error(`Simli answered ${response.status}: ${detail.slice(0, 300)}`) as Error & {
      status: number;
    };
    error.status = response.status === 401 ? 401 : 502;
    throw error;
  }

  const data = (await response.json()) as {
    session_token?: string;
    sessionToken?: string;
    token?: string;
  };
  const token = data.session_token ?? data.sessionToken ?? data.token;
  if (!token) throw new Error("Simli did not return a session token.");
  return token;
}
