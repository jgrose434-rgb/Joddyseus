// notify.ts: emails the owner when a visitor leaves a message or books a call.
// It never blocks the call and never throws. With no key it does nothing.
import { loadProfile } from "./persona.ts";

const API = process.env.EMAIL_API_URL || "https://api.resend.com/emails";
const KEY = process.env.RESEND_API_KEY || "";
const FROM = process.env.ALERT_FROM || "Sonia <onboarding@resend.dev>";
const OWNER_EMAIL = loadProfile().owner.shareable_email;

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
  })
    .then(async (response) => {
      if (!response.ok) {
        console.warn(`Alert email failed: ${response.status} ${(await response.text()).slice(0, 200)}`);
        return;
      }
      console.log(`Alert email sent: ${subject}`);
    })
    .catch((error: Error) => console.warn(`Alert email failed: ${error.message}`));
}
