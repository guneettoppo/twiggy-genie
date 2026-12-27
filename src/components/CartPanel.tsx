"use client";

import { useState } from "react";
import type { CartView, OrderStatus, Profile } from "@/lib/types";

export interface OrderState {
  orderId: string;
  status: OrderStatus;
  total: number;
  progressPct: number;
  etaMinutes: number;
  itemCount?: number;
  address?: string;
}

const STEPS: { key: OrderStatus; label: string }[] = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" },
];

interface Props {
  cart: CartView | null;
  pending: { confirmationId: string; total: number } | null;
  order: OrderState | null;
  profile: Profile;
  onCart: (c: CartView) => void;
  onPending: (p: { confirmationId: string; total: number; etaMinutes?: number | null } | null) => void;
  onSend: (text: string) => void;
  onOrder: (o: OrderState) => void;
}

export function CartPanel({ cart, pending, order, profile, onCart, onPending, onSend, onOrder }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(path: string, init?: RequestInit, key = "cart") {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(path, {
        headers: { "content-type": "application/json" },
        ...init,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? "Request failed");
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function changeQty(dishId: string, qty: number) {
    const data = await call("/api/cart", { method: "PATCH", body: JSON.stringify({ dishId, qty }) }, "qty");
    if (data) onCart(data);
  }

  async function removeItem(dishId: string) {
    const data = await call(`/api/cart?dishId=${encodeURIComponent(dishId)}`, { method: "DELETE" }, "remove");
    if (data) onCart(data);
  }

  async function clearCart() {
    const data = await call("/api/cart", { method: "DELETE" }, "clear");
    if (data) onCart(data);
  }

  async function preview() {
    const data = await call("/api/orders/preview", { method: "POST" }, "preview");
    if (data?.confirmationId) onPending({ confirmationId: data.confirmationId, total: data.total, etaMinutes: data.etaMinutes });
  }

  async function placeDirect() {
    if (!pending) return;
    const data = await call(
      "/api/orders",
      { method: "POST", body: JSON.stringify({ confirmationId: pending.confirmationId, acknowledgeHighValue: pending.total > 2000 }) },
      "place",
    );
    if (data?.orderId) {
      onPending(null);
      onOrder(data);
      const fresh = await call("/api/cart", undefined, "refresh");
      if (fresh) onCart(fresh);
    }
  }

  async function advance() {
    const data = await call("/api/sim/tick", { method: "POST", body: JSON.stringify({ seconds: 60 }) }, "sim");
    if (data?.orders?.length) {
      const mine = data.orders.find((o: any) => o.orderId === order?.orderId) ?? data.orders[0];
      if (mine) onOrder(mine);
    }
  }

  const empty = !cart || cart.items.length === 0;

  return (
    <aside className="cart-col">
      <div className="cart-head">
        <span className="cart-title">Cart</span>
        <span className="chip"><strong>{cart?.itemCount ?? 0}</strong> {cart?.itemCount === 1 ? "item" : "items"}</span>
      </div>

      <div className="cart-body">
        {empty ? (
          <div className="empty">
            <strong>Nothing here yet.</strong>
            Ask Genie for something and the dish lands here — real cart, real prices, checked against your profile.
          </div>
        ) : (
          <>
            <div className="cart-restaurant">
              {cart.restaurantName}
              <span>{cart.restaurantOpen ? "Open now" : "Closed — cannot order"}</span>
            </div>

            <div className="cart-items">
              {cart.items.map((it) => (
                <div className="cart-item" key={it.dishId}>
                  <span className="cart-item-name">{it.name}</span>
                  <span className="cart-item-meta">
                    ₹{it.unitPrice} · spice {it.spiceLevel}/5
                  </span>
                  <div className="cart-item-price">
                    <span>₹{it.lineTotal}</span>
                    <span className="stepper">
                      <button aria-label={`Remove one ${it.name}`} onClick={() => (it.qty <= 1 ? removeItem(it.dishId) : changeQty(it.dishId, it.qty - 1))} disabled={busy !== null}>
                        −
                      </button>
                      <span>{it.qty}</span>
                      <button aria-label={`Add one ${it.name}`} onClick={() => changeQty(it.dishId, it.qty + 1)} disabled={busy !== null || it.qty >= 20}>
                        +
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="totals">
              <div className="total-row">
                <span>Subtotal</span>
                <span>₹{cart.subtotal}</span>
              </div>
              <div className="total-row">
                <span>Delivery</span>
                <span>₹{cart.deliveryFee}</span>
              </div>
              <div className="total-row">
                <span>ETA</span>
                <span>{cart.etaMinutes ? `${cart.etaMinutes} min` : "—"}</span>
              </div>
              <div className="total-row grand">
                <span>Total</span>
                <span>₹{cart.total}</span>
              </div>
            </div>

            {cart.warnings.length > 0 && (
              <div className="empty" style={{ fontSize: 12 }}>
                {cart.warnings.map((w) => (
                  <div key={w} style={{ marginBottom: 4 }}>— {w}</div>
                ))}
              </div>
            )}

            <div className="cart-actions">
              {!pending && (
                <button className="btn btn-outline" onClick={preview} disabled={busy !== null || !cart.restaurantOpen}>
                  {busy === "preview" ? "Pricing…" : "Preview order"}
                </button>
              )}
              <button className="btn btn-outline" onClick={clearCart} disabled={busy !== null}>
                Clear cart
              </button>
            </div>
          </>
        )}

        {pending && (
          <div className="pending">
            <span className="label">Awaiting your confirmation</span>
            <strong>₹{pending.total}</strong>
            <small>
              Confirmation {pending.confirmationId.slice(0, 12)}… expires in 10 minutes. Genie will only place this
              after you say yes.
            </small>
            <button className="btn btn-accent" onClick={() => onSend("yes")} disabled={busy !== null}>
              Yes, place it
            </button>
            <button className="btn btn-outline" onClick={placeDirect} disabled={busy !== null}>
              Place directly (API)
            </button>
          </div>
        )}

        {order && (
          <div className="track">
            <div className="track-top">
              <strong>{order.status.replace(/_/g, " ")}</strong>
              <span className="label">{order.orderId}</span>
            </div>
            <div className="progress">
              <i style={{ width: `${order.progressPct}%` }} />
            </div>
            <div className="steps">
              {STEPS.map((s) => {
                const idx = STEPS.findIndex((x) => x.key === order.status);
                const here = STEPS.findIndex((x) => x.key === s.key);
                const cls = order.status === s.key ? "now" : here < idx ? "done" : "";
                return (
                  <span key={s.key} className={`step ${cls}`}>
                    {s.label}
                  </span>
                );
              })}
            </div>
            <div className="total-row">
              <span>₹{order.total} · ETA {order.etaMinutes} min</span>
              <button className="auth-demo" onClick={advance} disabled={busy !== null}>
                advance 1 min
              </button>
            </div>
          </div>
        )}

        {error && <div className="auth-error">{error}</div>}
      </div>

      <div className="cart-foot">
        <span className="label">Profile</span>
        <code>
          {profile.diet} · {profile.allergens.length ? profile.allergens.join(", ") : "no allergies"} · ₹{profile.budget}
        </code>
        <code>{profile.address}</code>
        <span className="label" style={{ marginTop: 8 }}>MCP endpoint</span>
        <code>POST /mcp · Authorization: Bearer &lt;token&gt;</code>
        <code>POST /api/eval/token → &#123; token &#125;</code>
      </div>
    </aside>
  );
}
