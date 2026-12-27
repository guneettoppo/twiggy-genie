import { eq } from "drizzle-orm";
import { cartView } from "@/lib/core/cart";
import { AppError } from "@/lib/core/errors";
import { db } from "@/lib/db";
import { chatState } from "@/lib/db/schema";
import type { CartView, Profile } from "@/lib/types";
import { openAiTools, runTool, TOOLS } from "@/lib/tools";
import { costInr, llmConfig, streamChat, type LlmMessage, type LlmToolCall } from "./llm";
import { buildSystemPrompt } from "./prompt";

const CART_TOOLS = new Set([
  "add_to_cart",
  "view_cart",
  "update_cart_item",
  "remove_cart_item",
  "clear_cart",
  "preview_order",
  "place_order",
]);

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string; ms: number; error?: unknown; data?: unknown }
  | { type: "cart"; cart: CartView }
  | { type: "order"; order: unknown }
  | { type: "done"; usage: { promptTokens: number; completionTokens: number }; costInr: number; toolCalls: number; ms: number; model: string }
  | { type: "error"; message: string; code?: string };

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

function summarize(name: string, result: any, ok: boolean, error?: any): string {
  if (!ok) return `${error?.code ?? "ERROR"}: ${String(error?.message ?? "failed").slice(0, 160)}`;
  switch (name) {
    case "search_restaurants":
      return `${result.count} restaurant(s) in ${result.city}: ${result.restaurants.map((r: any) => r.name).slice(0, 3).join(", ")}`;
    case "get_menu":
      return `${result.dishes.length} dish(es) at ${result.restaurant.name}`;
    case "add_to_cart":
      return `Added ${result.added.map((a: any) => `${a.qty}× ${a.name}`).join(", ")} · ₹${result.cart.total}`;
    case "view_cart":
      return `${result.itemCount} item(s) · ₹${result.total}`;
    case "preview_order":
      return `Preview ${result.confirmationId} · ₹${result.total} · ETA ${result.etaMinutes}m`;
    case "place_order":
      return `Order ${result.orderId} ${result.status} · ₹${result.total}`;
    case "track_order":
    case "cancel_order":
      return `${result.orderId} ${result.status} · ${result.progressPct}%`;
    case "search_dishes":
      return `${result.count} dish(es) found`;
    case "update_cart_item":
    case "remove_cart_item":
    case "clear_cart":
      return `${result.itemCount} item(s) · ₹${result.total}`;
    case "get_profile":
      return `${result.diet} · ${result.city} · ₹${result.budget}`;
    case "list_orders":
      return `${Array.isArray(result) ? result.length : 0} order(s)`;
    case "order_history":
      return `${result.totalOrders} past order(s)`;
    default:
      return "ok";
  }
}

function parseArgs(raw: string): Record<string, unknown> {
  if (!raw || raw.trim() === "") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export interface RunOptions {
  profile: Profile;
  history: ChatTurn[];
  userMessage: string;
  onEvent: (ev: GenieEvent) => void | Promise<void>;
  signal?: AbortSignal;
  maxSteps?: number;
}

/**
 * The agent loop. Each tool result is appended verbatim, the model decides the
 * next action, and every tool call passes through the shared guardrails.
 */
export async function runGenie(opts: RunOptions): Promise<void> {
  const started = Date.now();
  const maxSteps = opts.maxSteps ?? 6;
  const cfg = llmConfig();
  const toolSpecs = openAiTools(TOOLS);

  const history = opts.history
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim().length > 0)
    .slice(-10);

  const [currentCart, stateRows] = await Promise.all([
    cartView(opts.profile).catch(() => null),
    db.select().from(chatState).where(eq(chatState.userId, opts.profile.id)).limit(1),
  ]);
  const state = stateRows[0];
  const pendingAtStart = state?.pendingConfirmationId ?? null;
  const pending =
    pendingAtStart && state?.previewTotal != null ? { id: pendingAtStart, total: state.previewTotal } : null;

  const messages: LlmMessage[] = [
    { role: "system", content: buildSystemPrompt(opts.profile, { cart: currentCart, pending }) },
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: opts.userMessage },
  ];

  let promptTokens = 0;
  let completionTokens = 0;
  let toolCallCount = 0;
  let previewInTurn = false;
  let lastStepHadTools = false;
  // Same tool + same arguments twice in one turn returns the cached result; stops search loops.
  const callCache = new Map<string, Awaited<ReturnType<typeof runTool>>>();

  for (let step = 0; step < maxSteps; step++) {
    let text = "";
    let calls: LlmToolCall[] = [];

    try {
      for await (const ev of streamChat({ messages, tools: toolSpecs, signal: opts.signal })) {
        if (ev.type === "text") {
          text += ev.text;
          await opts.onEvent({ type: "text", delta: ev.text });
        } else if (ev.type === "tool_calls") {
          calls = ev.calls;
        } else if (ev.type === "usage") {
          promptTokens += ev.promptTokens;
          completionTokens += ev.completionTokens;
        }
      }
    } catch (err) {
      const message = err instanceof AppError ? err.message : err instanceof Error ? err.message : "Model error";
      await opts.onEvent({ type: "error", message, code: err instanceof AppError ? err.code : "UPSTREAM" });
      return;
    }

    if (calls.length === 0) {
      lastStepHadTools = false;
      break;
    }

    lastStepHadTools = true;
    messages.push({ role: "assistant", content: text.length > 0 ? text : null, tool_calls: calls });

    let cartDirty = false;
    for (const call of calls) {
      toolCallCount++;
      const name = call.function.name;
      const args = parseArgs(call.function.arguments);
      const id = call.id || `call_${toolCallCount}`;
      await opts.onEvent({ type: "tool_start", id, name, args });

      const cacheKey = `${name}:${JSON.stringify(args)}`;
      const t0 = Date.now();
      let outcome = callCache.get(cacheKey);
      if (!outcome) {
        outcome = await runTool(name, args, {
          profile: opts.profile,
          userMessage: opts.userMessage,
          previewInTurn,
          pendingAtStart,
          source: "genie",
        });
        callCache.set(cacheKey, outcome);
      }
      const ms = Date.now() - t0;

      if (name === "preview_order" && outcome.ok) previewInTurn = true;
      if (CART_TOOLS.has(name)) cartDirty = true;

      const payload = outcome.ok ? outcome.result : { error: outcome.error };
      await opts.onEvent({
        type: "tool_result",
        id,
        name,
        ok: outcome.ok,
        summary: summarize(name, outcome.result, outcome.ok, outcome.error),
        ms,
        error: outcome.ok ? undefined : outcome.error,
        data: outcome.ok ? outcome.result : undefined,
      });

      if (outcome.ok && (name === "place_order" || name === "track_order" || name === "cancel_order")) {
        await opts.onEvent({ type: "order", order: outcome.result });
      }

      messages.push({
        role: "tool",
        tool_call_id: id,
        name,
        content: JSON.stringify(payload).slice(0, 8000),
      });
    }

    if (cartDirty) {
      try {
        const cart = await cartView(opts.profile);
        await opts.onEvent({ type: "cart", cart });
      } catch {
        /* cart panel refresh is best-effort */
      }
    }
  }

  if (lastStepHadTools) {
    // Model hit the tool budget or stopped after a tool result — force a short answer.
    try {
      for await (const ev of streamChat({ messages, tools: [], signal: opts.signal, maxTokens: 400 })) {
        if (ev.type === "text") {
          await opts.onEvent({ type: "text", delta: ev.text });
        } else if (ev.type === "usage") {
          promptTokens += ev.promptTokens;
          completionTokens += ev.completionTokens;
        }
      }
    } catch {
      /* ignore */
    }
  }

  await opts.onEvent({
    type: "done",
    usage: { promptTokens, completionTokens },
    costInr: costInr(promptTokens, completionTokens),
    toolCalls: toolCallCount,
    ms: Date.now() - started,
    model: cfg.label,
  });
}
