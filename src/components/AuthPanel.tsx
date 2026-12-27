"use client";

import { useState } from "react";
import { CITIES } from "@/lib/geo";

const ALLERGEN_OPTIONS = ["dairy", "gluten", "peanut", "tree_nut", "soy", "egg", "shellfish", "fish"];
const DIET_OPTIONS = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];

export function AuthPanel() {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    city: "Bengaluru",
    address: "",
    diet: "veg",
    budget: 500,
    allergens: [] as string[],
  });

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function toggleAllergen(a: string) {
    setForm((f) => ({
      ...f,
      allergens: f.allergens.includes(a) ? f.allergens.filter((x) => x !== a) : [...f.allergens, a],
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const path = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email: form.email, password: form.password }
          : {
              email: form.email,
              password: form.password,
              name: form.name,
              city: form.city,
              address: form.address || undefined,
              diet: form.diet,
              allergens: form.allergens,
              budget: Number(form.budget) || 500,
            };
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? "Could not sign you in");
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <section className="auth-brand">
        <div>
          <div className="brand" style={{ marginBottom: 40 }}>
            <span className="brand-mark">twiggy</span>
            <span className="brand-sub">genie</span>
          </div>
          <h1>
            Dinner,
            <br />
            by <em>conversation.</em>
          </h1>
        </div>
        <div className="auth-rules">
          <div>
            <b>01 · Diet is law</b>Allergen and Jain/veg rules are checked in code before anything reaches a cart.
          </div>
          <div>
            <b>02 · Preview first</b>You see the total and the ETA. Genie waits for your yes before ordering.
          </div>
          <div>
            <b>03 · Same tools</b>Claude, Cursor and Genie all order through one authenticated MCP server.
          </div>
        </div>
      </section>

      <section className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              className="auth-tab"
              role="tab"
              aria-selected={mode === "signup"}
              onClick={() => setMode("signup")}
            >
              Create account
            </button>
            <button
              type="button"
              className="auth-tab"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => setMode("login")}
            >
              Sign in
            </button>
          </div>

          {error && <div className="auth-error">{error}</div>}

          {mode === "signup" && (
            <div className="field">
              <label htmlFor="name">Name</label>
              <input id="name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Guneet" autoComplete="name" />
            </div>
          )}

          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              required
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={(e) => set("password", e.target.value)}
              placeholder="At least 6 characters"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="two-col">
                <div className="field">
                  <label htmlFor="city">City</label>
                  <select id="city" value={form.city} onChange={(e) => set("city", e.target.value)}>
                    {CITIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="diet">Diet</label>
                  <select id="diet" value={form.diet} onChange={(e) => set("diet", e.target.value)}>
                    {DIET_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="address">Delivery address (optional)</label>
                <input
                  id="address"
                  value={form.address}
                  onChange={(e) => set("address", e.target.value)}
                  placeholder="Flat, street, area"
                />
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
                      onClick={() => toggleAllergen(a)}
                    >
                      {a.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="budget">Usual budget per order (₹)</label>
                <input
                  id="budget"
                  type="number"
                  min={100}
                  max={20000}
                  value={form.budget}
                  onChange={(e) => set("budget", Number(e.target.value))}
                />
              </div>
            </>
          )}

          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account & open Genie"}
          </button>

          <div className="auth-note">
            Browser session and MCP bearer token are the same signed JWT, so the web app and any MCP client read the
            same cart and order history.
          </div>

          <button
            type="button"
            className="auth-demo"
            onClick={() => {
              setMode("login");
              setForm((f) => ({ ...f, email: "demo@twiggy.in", password: "twiggy123" }));
            }}
          >
            Use the demo account → demo@twiggy.in / twiggy123
          </button>
        </form>
      </section>
    </div>
  );
}
