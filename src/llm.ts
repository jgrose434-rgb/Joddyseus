// llm.ts: the free path. One NVIDIA model does the thinking and calls the
// same 8 tools, so no voice platform and no credits are needed.
import { loadProfile, systemPrompt } from "./persona.ts";
import { toolDefs, runTool } from "./tools.ts";
import { logMessage } from "./db.ts";

const NVIDIA_API = process.env.NVIDIA_API_URL ?? "https://integrate.api.nvidia.com/v1";
const MODEL = process.env.NVIDIA_MODEL ?? "nvidia/nemotron-3-ultra-550b-a55b";
const API_KEY = process.env.NVIDIA_API_KEY;
// Thinking costs seconds in a live call. "on" gives better answers, "off" is faster.
const THINKING = (process.env.NVIDIA_THINKING ?? "off").toLowerCase() === "on";

export type Turn = { role: "user" | "assistant"; content: string };

type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: unknown[];
  tool_call_id?: string;
};

/** NVIDIA takes the OpenAI shape: tools nested under "function". */
const openAiTools = toolDefs.map((tool) => ({
  type: "function",
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

/** One prompt for a model that calls the tools itself. */
function freePrompt(): string {
  const profile = loadProfile();
  return `${systemPrompt(profile)}

You have the tools yourself. There is no separate backend to hand work to.
- Call a tool for every booking, lead, message, reminder or escalation.
- When a tool succeeds, say in one short sentence that it is done.
- When a tool returns an error, say plainly what is missing and ask for it.
- Your words are read out by a browser voice: no lists, no markdown, no emoji, no symbols.
- Keep every answer to one or two short sentences, and ask one question at a time.`;
}

async function callModel(messages: ChatMessage[]): Promise<Record<string, any>> {
  const response = await fetch(`${NVIDIA_API}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      tools: openAiTools,
      tool_choice: "auto",
      temperature: 0.2,
      max_tokens: THINKING ? 1400 : 400,
      chat_template_kwargs: { enable_thinking: THINKING },
      stream: false,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    let detail = `NVIDIA answered ${response.status}: ${text}`;
    try {
      const parsed = JSON.parse(text) as { detail?: string; message?: string };
      detail = parsed.detail ?? parsed.message ?? detail;
    } catch {
      // Not JSON: keep the plain text.
    }
    const error = new Error(detail) as Error & { status: number };
    error.status = response.status === 401 ? 401 : 502;
    throw error;
  }

  return (await response.json()) as Record<string, any>;
}

/**
 * Answers one caller turn. Runs the tool calls the model asks for, then asks
 * again, up to four rounds, and returns the words to say.
 */
export async function answer(
  history: Turn[],
  conversationId: number | null,
): Promise<{ reply: string; used: string[] }> {
  if (!API_KEY) {
    const error = new Error("The NVIDIA key is missing. Put NVIDIA_API_KEY in .env.") as Error & {
      status: number;
    };
    error.status = 503;
    throw error;
  }

  const messages: ChatMessage[] = [
    { role: "system", content: freePrompt() },
    ...history.slice(-12).map((turn) => ({
      role: turn.role,
      content: String(turn.content ?? ""),
    })),
  ];
  const used: string[] = [];

  for (let round = 0; round < 4; round += 1) {
    const data = await callModel(messages);
    const message = (data.choices?.[0]?.message ?? {}) as {
      content?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
    const calls = message.tool_calls ?? [];

    if (!calls.length) {
      const reply = String(message.content ?? "").trim() || "Sorry, I did not get an answer.";
      if (conversationId !== null) logMessage(conversationId, "assistant", reply);
      return { reply, used };
    }

    messages.push({
      role: "assistant",
      content: message.content ?? "",
      tool_calls: calls,
    });

    for (const call of calls) {
      const name = call.function?.name ?? "";
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function?.arguments ?? "{}") as Record<string, unknown>;
      } catch {
        args = {};
      }
      let result: unknown;
      try {
        result = runTool(name, args, conversationId);
      } catch (error) {
        result = { error: { message: String((error as Error).message ?? error) } };
      }
      used.push(name);
      if (conversationId !== null) {
        logMessage(conversationId, "tool", JSON.stringify(result).slice(0, 4000), name);
      }
      messages.push({
        role: "tool",
        tool_call_id: call.id ?? "",
        content: JSON.stringify(result),
      });
    }
  }

  const reply = "Sorry, that took too many steps. Let me take a message instead.";
  if (conversationId !== null) logMessage(conversationId, "assistant", reply);
  return { reply, used };
}
