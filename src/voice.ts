// voice.ts: turns the reply into audio. Simli needs raw PCM16 at 16 kHz, mono,
// so the audio goes to the face instead of straight to the speakers.

const API = process.env.ELEVENLABS_API_URL ?? "https://api.elevenlabs.io";
const API_KEY = process.env.ELEVENLABS_API_KEY;
// Bella. A premade voice that the free plan may use through the API. Rachel
// (21m00Tcm4TlvDq8ikWAM) answers 402 "paid plan required" on a free account.
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID ?? "hpp4J3VqNfWAUOO0d1Us";
const MODEL = process.env.ELEVENLABS_MODEL ?? "eleven_turbo_v2_5";

export async function speak(text: string): Promise<Buffer> {
  if (!API_KEY) {
    const error = new Error(
      "The voice key is missing. Put ELEVENLABS_API_KEY in .env.",
    ) as Error & { status: number };
    error.status = 503;
    throw error;
  }

  const response = await fetch(
    `${API}/v1/text-to-speech/${VOICE_ID}/stream?output_format=pcm_16000&optimize_streaming_latency=3`,
    {
      method: "POST",
      headers: {
        "xi-api-key": API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text, model_id: MODEL }),
    },
  );

  if (!response.ok) {
    const detail = await response.text();
    console.error(`Voice service ${response.status}: ${detail.slice(0, 300)}`);
    // A free key fails three ways: a library voice (402), the paid-plan rule
    // (402), and a spent monthly character allowance (401, "quota_exceeded").
    const needsPaid =
      response.status === 402 || /paid_plan|payment_required|library voice|quota|character_limit|exceeded/i.test(detail);
    const error = new Error(
      needsPaid
        ? "The voice is off right now. Her words still show in the conversation box."
        : "The voice service did not answer. Her words still show in the conversation box.",
    ) as Error & { status: number };
    error.status = response.status === 401 ? 401 : needsPaid ? 402 : 502;
    throw error;
  }

  return Buffer.from(await response.arrayBuffer());
}
