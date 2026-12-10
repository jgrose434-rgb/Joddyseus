// voice.ts: turns the reply into audio. Simli needs raw PCM16 at 16 kHz, mono,
// so the audio goes to the face instead of straight to the speakers.

const API = process.env.ELEVENLABS_API_URL ?? "https://api.elevenlabs.io";
const API_KEY = process.env.ELEVENLABS_API_KEY;
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID ?? "21m00Tcm4TlvDq8ikWAM";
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
    const error = new Error(`The voice service answered ${response.status}: ${detail.slice(0, 300)}`) as Error & {
      status: number;
    };
    error.status = response.status === 401 ? 401 : 502;
    throw error;
  }

  return Buffer.from(await response.arrayBuffer());
}
