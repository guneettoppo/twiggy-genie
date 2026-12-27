"use client";

import { useEffect, useRef, useState } from "react";
import type { CartView, OrderStatus, Profile } from "@/lib/types";

export interface ToolTrace {
  id: string;
  name: string;
  args?: unknown;
  status: "running" | "ok" | "failed";
  summary: string;
  ms?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  tools: ToolTrace[];
  error?: string;
  at: number;
}

export interface PendingPreview {
  confirmationId: string;
  total: number;
  etaMinutes?: number | null;
}

interface OrderPayload {
  orderId: string;
  status: OrderStatus;
  total: number;
  progressPct: number;
  etaMinutes: number;
}

interface Props {
  user: Profile;
  onCart: (cart: CartView) => void;
  onPending: (p: PendingPreview | null) => void;
  onOrder: (o: OrderPayload) => void;
  pending: PendingPreview | null;
  push: (sender: (text: string) => void) => void;
}

const SUGGESTIONS = [
  "Something spicy under ₹300, no peanuts",
  "Jain lunch that arrives in 30 minutes",
  "Chicken biryani for two",
  "A dessert under ₹150",
  "Where is my order?",
];

function timeOf(ts: number) {
  return new Date(ts).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function Chat({ user, onCart, onPending, onOrder, pending, push }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    push((text) => {
      if (!busyRef.current) void send(text);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateMessage(id: string, patch: (m: ChatMessage) => ChatMessage) {
    setMessages((prev) => prev.map((m) => (m.id === id ? patch(m) : m)));
  }

  async function send(raw?: string) {
    const text = (raw ?? input).trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setInput("");
    setMeta(null);

    const now = Date.now();
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", text, tools: [], at: now };
    const genieId = crypto.randomUUID();
    const genieMsg: ChatMessage = { id: genieId, role: "assistant", text: "", tools: [], at: now };
    const history = messages
      .filter((m) => m.text.trim().length > 0)
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.text }));

    setMessages((prev) => [...prev, userMsg, genieMsg]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, history }),
      });

      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        updateMessage(genieId, (m) => ({ ...m, error: data.message ?? `Request failed (${res.status})` }));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const line = block.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          let ev: any;
          try {
            ev = JSON.parse(payload);
          } catch {
            continue;
          }

          if (ev.type === "text") {
            updateMessage(genieId, (m) => ({ ...m, text: m.text + ev.delta }));
          } else if (ev.type === "tool_start") {
            updateMessage(genieId, (m) => ({
              ...m,
              tools: [...m.tools, { id: ev.id, name: ev.name, args: ev.args, status: "running", summary: "running…" }],
            }));
          } else if (ev.type === "tool_result") {
            updateMessage(genieId, (m) => ({
              ...m,
              tools: m.tools.map((t) =>
                t.id === ev.id ? { ...t, status: ev.ok ? "ok" : "failed", summary: ev.summary, ms: ev.ms } : t,
              ),
            }));
            if (ev.name === "preview_order" && ev.ok && ev.data?.confirmationId) {
              onPending({
                confirmationId: ev.data.confirmationId,
                total: ev.data.total,
                etaMinutes: ev.data.etaMinutes ?? null,
              });
            }
            if (ev.name === "place_order" && ev.ok) onPending(null);
          } else if (ev.type === "cart") {
            onCart(ev.cart);
          } else if (ev.type === "order") {
            onOrder(ev.order);
          } else if (ev.type === "done") {
            setMeta(
              `${ev.toolCalls} tool call${ev.toolCalls === 1 ? "" : "s"} · ${(ev.ms / 1000).toFixed(1)}s · ₹${ev.costInr.toFixed(2)} · ${ev.model}`,
            );
          } else if (ev.type === "error") {
            updateMessage(genieId, (m) => ({ ...m, error: ev.message }));
          }
        }
      }
    } catch (err) {
      updateMessage(genieId, (m) => ({ ...m, error: err instanceof Error ? err.message : "Connection lost" }));
    } finally {
      busyRef.current = false;
      setBusy(false);
      updateMessage(genieId, (m) => m);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void send();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  const last = messages[messages.length - 1];

  return (
    <div className="chat-col">
      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-inner">
          {messages.length === 0 && (
            <div className="intro">
              <div className="label">Twiggy · Genie · {user.city}</div>
              <h1>Order dinner. Just say it.</h1>
              <p>
                Ask in plain language — diet, allergies, budget and ETA are enforced by the API, not by the prompt. The
                cart on the right is the real cart, backed by the same MCP tools Claude and Cursor use.
              </p>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="suggestion" onClick={() => void send(s)} disabled={busy}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <article key={m.id} className={`msg ${m.role === "user" ? "msg-user" : "msg-genie"}`}>
              <div className="msg-label">
                <span className="who">{m.role === "user" ? "You" : "Genie"}</span>
                <span className="time">{timeOf(m.at)}</span>
              </div>

              {m.role === "assistant" && m.tools.length > 0 && (
                <div className="trace">
                  {m.tools.map((t) => (
                    <div
                      key={t.id}
                      className={`trace-row ${t.status === "running" ? "running" : t.status === "failed" ? "failed" : ""}`}
                      title={t.args ? JSON.stringify(t.args) : ""}
                    >
                      <span className="dot" />
                      <span className="trace-summary">
                        <span className="trace-name">{t.name}</span>
                        {" · "}
                        {t.summary}
                      </span>
                      <span className="trace-ms">{t.ms !== undefined ? `${t.ms}ms` : ""}</span>
                    </div>
                  ))}
                </div>
              )}

              {m.text && <div className="bubble">{m.text}</div>}
              {m.error && <div className="bubble msg-error">⚠ {m.error}</div>}
              {m.role === "assistant" && !m.text && !m.error && m.tools.length === 0 && (
                <div className="thinking">
                  <i />
                  <i />
                  <i />
                  thinking
                </div>
              )}
            </article>
          ))}

          {busy && last && last.role === "assistant" && (
            <div className="thinking">
              <i />
              <i />
              <i />
              working
            </div>
          )}

          {meta && <div className="label" style={{ paddingBottom: 12 }}>{meta}</div>}
        </div>
      </div>

      <div className="composer-wrap">
        <form className="composer" onSubmit={onSubmit}>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={pending ? "Say “yes” to place it, or ask for a change…" : "Order something spicy under ₹300, no peanuts…"}
            aria-label="Message Genie"
          />
          <button className="send-btn" type="submit" disabled={busy || input.trim().length === 0}>
            Send <span aria-hidden>↗</span>
          </button>
        </form>
        <div className="composer-hint">
          <span>Enter sends · Shift+Enter adds a line</span>
          <span>{user.diet.toUpperCase()} · ₹{user.budget} · {user.city}</span>
        </div>
      </div>
    </div>
  );
}
