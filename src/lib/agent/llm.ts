import { AppError } from "@/lib/core/errors";
import type { OpenAiTool } from "@/lib/tools";

export interface LlmToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
  name?: string;
}

export type LlmEvent =
  | { type: "text"; text: string }
  | { type: "tool_calls"; calls: LlmToolCall[] }
  | { type: "usage"; promptTokens: number; completionTokens: number };

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  label: string;
}

export function llmConfig(): LlmConfig {
  const apiKey = process.env.LLM_API_KEY ?? "";
  const baseUrl = (process.env.LLM_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL ?? "google/gemini-2.5-flash";
  return { baseUrl, apiKey, model, label: process.env.LLM_LABEL ?? model };
}

export function costInr(promptTokens: number, completionTokens: number): number {
  const inPerM = Number(process.env.LLM_PRICE_IN ?? "0.3");
  const outPerM = Number(process.env.LLM_PRICE_OUT ?? "2.5");
  const rate = Number(process.env.USD_TO_INR ?? "88");
  const usd = (promptTokens / 1_000_000) * inPerM + (completionTokens / 1_000_000) * outPerM;
  return Math.round(usd * rate * 10000) / 10000;
}

export interface StreamOptions {
  messages: LlmMessage[];
  tools?: OpenAiTool[];
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
}

/** Minimal OpenAI-compatible streaming client with tool-call assembly. */
export async function* streamChat(opts: StreamOptions): AsyncGenerator<LlmEvent> {
  const cfg = llmConfig();
  if (!cfg.apiKey) {
    throw new AppError("UPSTREAM", "No model key configured. Set LLM_API_KEY (OpenRouter, Groq or any OpenAI-compatible endpoint).", {
      status: 503,
      hint: "See README › Configuration.",
    });
  }

  const body: Record<string, unknown> = {
    model: cfg.model,
    messages: opts.messages,
    stream: true,
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.maxTokens ?? 900,
    stream_options: { include_usage: true },
  };
  if (opts.tools && opts.tools.length > 0) {
    body.tools = opts.tools;
    body.tool_choice = "auto";
  }

  const url = `${cfg.baseUrl}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.apiKey}`,
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3100",
        "X-Title": "Twiggy Genie",
      },
      body: JSON.stringify(body),
      signal: opts.signal ?? AbortSignal.timeout(90_000),
    });
  } catch (err) {
    throw new AppError("UPSTREAM", `Model request failed: ${err instanceof Error ? err.message : "network error"}`, { status: 503 });
  }

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new AppError("UPSTREAM", `Model returned ${res.status}: ${text.slice(0, 300)}`, { status: 502 });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const calls: Map<number, LlmToolCall> = new Map();
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let chunk: any;
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }
        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
          completionTokens = chunk.usage.completion_tokens ?? completionTokens;
        }
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const delta = choice.delta ?? {};
        if (typeof delta.content === "string" && delta.content.length > 0) {
          yield { type: "text", text: delta.content };
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : calls.size;
            const existing = calls.get(idx) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.function.name += tc.function.name;
            if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
            calls.set(idx, existing);
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (calls.size > 0) {
    yield { type: "tool_calls", calls: [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v) };
  }
  if (promptTokens || completionTokens) yield { type: "usage", promptTokens, completionTokens };
}
