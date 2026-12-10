// notify.ts: emails the owner when a visitor leaves a message or books a call.
// It never blocks the call and never throws. With no key it does nothing.
import { loadProfile } from "./persona.ts";

const API = process.env.EMAIL_API_URL || "https://api.resend.com/emails";
const KEY = process.env.RESEND_API_KEY || "";
const FROM = process.env.ALERT_FROM || "Sonia <onboarding@resend.dev>";
const OWNER_EMAIL = loadProfile().owner.shareable_email;

// A stranger can call the tools again and again, so the emails have a cap.
// Every message is still saved: the /hq inbox always holds the full list.
const MAX_HOUR = Number(process.env.ALERT_MAX_PER_HOUR || 10) || 10;
const MAX_DAY = Number(process.env.ALERT_MAX_PER_DAY || 30) || 30;
const TIMEOUT_MS = Number(process.env.ALERT_TIMEOUT_MS || 8000) || 8000;

let hourStart = 0;
let hourCount = 0;
let dayStart = 0;
let dayCount = 0;
let capped = false;

/** Counts one email. False means the cap is reached. */
function allowed(now: number): boolean {
  if (!hourStart || now - hourStart > 3_600_000) {
    hourStart = now;
    hourCount = 0;
    capped = false;
  }
  if (!dayStart || now - dayStart > 86_400_000) {
    dayStart = now;
    dayCount = 0;
    capped = false;
  }
  if (hourCount >= MAX_HOUR || dayCount >= MAX_DAY) {
    if (!capped) {
      console.warn(
        `Alert email skipped: the cap is reached (${hourCount} this hour, ${dayCount} today). Messages are still saved for /hq.`,
      );
      capped = true;
    }
    return false;
  }
  hourCount += 1;
  dayCount += 1;
  return true;
}

function recipient(): string {
  return (process.env.ALERT_TO || OWNER_EMAIL || "").trim();
}

/** True when an alert can be sent. The server logs this once at start. */
export function alertsReady(): boolean {
  return Boolean(KEY && recipient());
}

/** Send one alert. The answer does not wait for it. */
export function alertOwner(subject: string, lines: string[]): void {
  const to = recipient();
  if (!KEY || !to) return;
  if (!allowed(Date.now())) return;

  const body = `${lines.filter((line) => line.trim()).join("\n")}\n\nSent by Sonia, the receptionist on the site.\n`;

  fetch(API, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: FROM,
      to: [to],
      subject: subject.slice(0, 180),
      text: body.slice(0, 5000),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) {
        console.warn(`Alert email failed: ${response.status} ${(await response.text()).slice(0, 200)}`);
        return;
      }
      console.log(`Alert email sent: ${subject}`);
    })
    .catch((error: Error) => {
      const reason =
        error.name === "TimeoutError" || error.name === "AbortError"
          ? `no answer in ${TIMEOUT_MS} ms`
          : error.message;
      console.warn(`Alert email failed: ${reason}`);
    });
}
