"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Chat } from "./Chat";
import { CartPanel, type OrderState } from "./CartPanel";
import { CITIES } from "@/lib/geo";
import type { CartView, Profile } from "@/lib/types";

const ALLERGEN_OPTIONS = ["dairy", "gluten", "peanut", "tree_nut", "soy", "egg", "shellfish", "fish"];

interface Pending {
  confirmationId: string;
  total: number;
  etaMinutes?: number | null;
}

export function GenieApp({ initialUser }: { initialUser: Profile }) {
  const [user, setUser] = useState(initialUser);
  const [cart, setCart] = useState<CartView | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [order, setOrder] = useState<OrderState | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const chatSend = useRef<((text: string) => void) | null>(null);
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    fetch("/api/cart")
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => c && setCart(c))
      .catch(() => {});
    fetch("/api/orders/pending")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.pending) setPending(d.pending);
      })
      .catch(() => {});
    return () => esRef.current?.close();
  }, []);

  const openTracker = useCallback((orderId: string) => {
    esRef.current?.close();
    const es = new EventSource(`/api/orders/${orderId}/events`);
    es.addEventListener("order", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        setOrder((prev) => ({ ...(prev ?? ({} as OrderState)), ...data }));
      } catch {
        /* ignore malformed frame */
      }
    });
    es.addEventListener("end", () => es.close());
    es.onerror = () => es.close();
    esRef.current = es;
  }, []);

  const onOrder = useCallback(
    (o: any) => {
      setOrder(o);
      if (o?.orderId) openTracker(o.orderId);
    },
    [openTracker],
  );

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">twiggy</span>
          <span className="brand-sub">genie</span>
        </div>
        <div className="topbar-meta">
          <span className="chip"><strong>city</strong>{user.city}</span>
          <span className="chip"><strong>diet</strong>{user.diet}</span>
          <span className="chip"><strong>allergies</strong>{user.allergens.length ? user.allergens.join(", ") : "none"}</span>
          <span className="chip chip-accent"><strong>budget</strong>₹{user.budget}</span>
          <button className="ghost-btn" onClick={() => setShowProfile(true)}>Profile</button>
          <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={logout}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
              <path d="M10 17l5-5-5-5" />
              <path d="M15 12H3" />
            </svg>
          </button>
        </div>
      </header>

      <main className="main">
        <Chat
          user={user}
          onCart={setCart}
          onPending={(p) => setPending(p)}
          onOrder={onOrder}
          pending={pending}
          push={(fn) => {
            chatSend.current = fn;
          }}
        />
        <CartPanel
          cart={cart}
          pending={pending}
          order={order}
          profile={user}
          onCart={setCart}
          onPending={(p) => setPending(p ? (p as Pending) : null)}
          onSend={(t) => chatSend.current?.(t)}
          onOrder={onOrder}
        />
      </main>

      {showProfile && (
        <ProfileSheet
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => {
            setUser(u);
            setShowProfile(false);
          }}
        />
      )}
    </div>
  );
}

function ProfileSheet({
  user,
  onClose,
  onSaved,
}: {
  user: Profile;
  onClose: () => void;
  onSaved: (u: Profile) => void;
}) {
  const [form, setForm] = useState({
    name: user.name,
    city: user.city,
    address: user.address,
    diet: user.diet,
    budget: user.budget,
    allergens: user.allergens,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? "Could not save");
      onSaved(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="label">Profile & guardrails</div>
        <h2>What Genie must respect</h2>

        <div className="field">
          <label>Name</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>

        <div className="field">
          <label>City</label>
          <select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>

        <div className="field">
          <label>Delivery address</label>
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </div>

        <div className="field">
          <label>Diet</label>
          <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value as Profile["diet"] })}>
            <option value="veg">Vegetarian</option>
            <option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option>
            <option value="nonveg">Non-vegetarian</option>
          </select>
        </div>

        <div className="field">
          <label>Allergies</label>
          <div className="allergen-grid">
            {ALLERGEN_OPTIONS.map((a) => (
              <button
                key={a}
                type="button"
                className="toggle"
                aria-pressed={form.allergens.includes(a)}
                onClick={() =>
                  setForm({
                    ...form,
                    allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a],
                  })
                }
              >
                {a.replace("_", " ")}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Usual budget (₹)</label>
          <input type="number" value={form.budget} onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })} />
        </div>

        {error && <div className="auth-error">{error}</div>}

        <div className="cart-actions" style={{ marginTop: 4 }}>
          <button className="btn btn-accent" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save profile"}
          </button>
          <button className="btn btn-outline" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>

        <p className="auth-note">
          Diet and allergies are enforced by the API on every add-to-cart and order, for Genie and for any MCP client.
          Changing them does not rewrite existing carts — warnings appear if an item now conflicts.
        </p>
      </div>
    </div>
  );
}
