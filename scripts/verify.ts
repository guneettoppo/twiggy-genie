/**
 * Deep verification against a running server: auth edges, real MCP SDK client,
 * per-user isolation, confirmation invariants, simulator lifecycle, filters.
 *
 *   npm run verify            # against http://localhost:3100
 */
import { loadEnv } from "./_env.js";
loadEnv();

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createClient } from "@libsql/client";

const BASE = process.env.VERIFY_BASE ?? "http://localhost:3100";
const db = createClient({ url: process.env.DATABASE_URL ?? "file:./data/twiggy.db" });

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}`, typeof extra === "string" ? extra : JSON.stringify(extra ?? "").slice(0, 260));
  }
}

async function jsonFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, headers: res.headers, body };
}

async function newUser(profile: Record<string, unknown>) {
  const r = await jsonFetch("/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ profile }),
  });
  if (r.status !== 200 || !r.body?.token) throw new Error("eval token failed: " + JSON.stringify(r.body));
  return r.body as { token: string; userId: string };
}

const MCP_HEADERS = { accept: "application/json, text/event-stream", "content-type": "application/json" };

async function rpc(token: string, method: string, params: unknown = {}) {
  return jsonFetch("/mcp", {
    method: "POST",
    headers: { ...MCP_HEADERS, authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  const result = r.body?.result;
  const text = result?.content?.[0]?.text;
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { isError: Boolean(result?.isError), code: data?.code as string | undefined, data, raw: r.body, status: r.status };
}

async function main() {
  console.log("Twiggy deep verification →", BASE);

  // ---------------------------------------------------------------- auth edges
  console.log("\nAuth edges");
  const r1 = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: MCP_HEADERS,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("POST /mcp without a token → 401", r1.status === 401, r1.status);
  check("401 carries WWW-Authenticate: Bearer", (r1.headers.get("www-authenticate") ?? "").startsWith("Bearer"));

  const garbage = await rpc("not-a-jwt", "tools/list");
  check("garbage bearer token → 401", garbage.status === 401, garbage.status);

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@twiggy.in", password: "twiggy123" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const cookieOnly = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { ...MCP_HEADERS, cookie },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("session cookie alone cannot call /mcp", cookieOnly.status === 401, cookieOnly.status);

  const opt = await fetch(`${BASE}/mcp`, { method: "OPTIONS" });
  check("OPTIONS /mcp → 204 with CORS", opt.status === 204 && opt.headers.get("access-control-allow-origin") === "*", opt.status);

  const get = await fetch(`${BASE}/mcp`, { method: "GET", headers: { accept: "application/json" } });
  check("GET /mcp without SSE accept → 405 Allow: POST", get.status === 405 && /POST/.test(get.headers.get("allow") ?? ""), `${get.status} ${get.headers.get("allow")}`);

  // ---------------------------------------------------------------- users
  const A = await newUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 300 });
  const B = await newUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1500 });
  const C = await newUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 300 });

  const alias = await fetch(`${BASE}/api/mcp`, {
    method: "POST",
    headers: { ...MCP_HEADERS, authorization: `Bearer ${A.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "alias", version: "1" } } }),
  });
  check("/api/mcp alias answers initialize", alias.status === 200, alias.status);

  // ---------------------------------------------------------------- real SDK client
  console.log("\nOfficial MCP SDK client (Streamable HTTP)");
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${A.token}` } },
  });
  const client = new Client({ name: "twiggy-verify", version: "1.0.0" });
  let sdkOk = false;
  try {
    await client.connect(transport);
    sdkOk = true;
  } catch (err) {
    check("SDK connect", false, String(err));
  }
  if (sdkOk) {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
    check("SDK lists the 8 contract tools", required.every((n) => names.includes(n)), names);
    check("SDK sees output schemas on every tool", tools.every((t) => Boolean((t as any).outputSchema)));

    const s = await client.callTool({ name: "search_restaurants", arguments: { maxDishPrice: 275, spiceMin: 3 } });
    check("SDK tools/call returns structuredContent", !s.isError && Array.isArray((s as any).structuredContent?.restaurants), s);

    const m = await client.callTool({ name: "get_menu", arguments: { restaurantId: "R001", includeBlocked: true } });
    check("SDK get_menu R001 shows 25 dishes", !m.isError && (m as any).structuredContent?.dishes?.length === 25);
    await client.close();
  }

  // ---------------------------------------------------------------- filters
  console.log("\nSearch filters");
  const byCuisine = await tool(A.token, "search_restaurants", { cuisine: "Biryani", city: "Hyderabad" });
  check("cuisine filter is respected", !byCuisine.isError && byCuisine.data.restaurants.length > 0 && byCuisine.data.restaurants.every((r: any) => r.cuisine === "Biryani"), byCuisine.data.restaurants?.map((r: any) => r.cuisine));

  const byEta = await tool(A.token, "search_restaurants", { maxEtaMinutes: 30 });
  check("maxEtaMinutes filter is respected", !byEta.isError && byEta.data.restaurants.every((r: any) => r.etaMinutes <= 30), byEta.data.restaurants?.map((r: any) => r.etaMinutes));

  const byRating = await tool(A.token, "search_restaurants", { minRating: 4 });
  check("minRating filter is respected", !byRating.isError && byRating.data.restaurants.every((r: any) => r.rating >= 4), byRating.data.restaurants?.map((r: any) => r.rating));

  const byPrice = await tool(A.token, "search_restaurants", { maxDishPrice: 200 });
  check("maxDishPrice filter is respected", !byPrice.isError && byPrice.data.restaurants.every((r: any) => r.dishes.every((d: any) => d.price <= 200)));

  const openOnly = await tool(A.token, "search_restaurants", { limit: 10 });
  check("default search hides closed restaurants", !openOnly.isError && openOnly.data.restaurants.every((r: any) => r.isOpen === true));

  const withClosed = await tool(A.token, "search_restaurants", { query: "Spice Junction 13", includeClosed: true });
  check("includeClosed surfaces R013 marked closed", !withClosed.isError && withClosed.data.restaurants.some((r: any) => r.id === "R013" && r.isOpen === false));

  const menu = await tool(A.token, "get_menu", { restaurantId: "R001", includeBlocked: true });
  check("menu marks blocked dishes with a reason", menu.data.dishes.some((d: any) => d.allowed === false && typeof d.blockedReason === "string"));

  // ---------------------------------------------------------------- isolation
  console.log("\nPer-user isolation and confirmation invariants");
  const addA = await tool(A.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001" }] });
  check("A adds D0001", !addA.isError && addA.data.cart.itemCount === 1, addA.data);
  const cartB0 = await tool(B.token, "view_cart", {});
  check("B's cart is empty (A's cart not visible)", !cartB0.isError && cartB0.data.itemCount === 0);

  const prevA = await tool(A.token, "preview_order", {});
  const cfA = prevA.data?.confirmationId;
  check("A previews with confirmation id", typeof cfA === "string" && cfA.startsWith("cf_"), prevA.data);

  const steal = await tool(B.token, "place_order", { confirmationId: cfA });
  check("B cannot use A's confirmation id", steal.isError === true, steal.data);

  const placeA = await tool(A.token, "place_order", { confirmationId: cfA });
  const orderA = placeA.data?.orderId;
  check("A places with own confirmation id", !placeA.isError && placeA.data.status === "PLACED" && typeof orderA === "string", placeA.data);

  const bTrack = await tool(B.token, "track_order", { orderId: orderA });
  check("B cannot track A's order", bTrack.isError && bTrack.code === "NOT_FOUND", bTrack.data);
  const bCancel = await tool(B.token, "cancel_order", { orderId: orderA });
  check("B cannot cancel A's order", bCancel.isError && bCancel.code === "NOT_FOUND", bCancel.data);
  const bLatest = await tool(B.token, "track_order", {});
  check("B has no orders of their own", bLatest.isError === true, bLatest.data);

  const aTrack = await tool(A.token, "track_order", { orderId: orderA });
  check("A tracks own order with PLACED timeline", !aTrack.isError && aTrack.data.status === "PLACED" && aTrack.data.timeline[0].status === "PLACED", aTrack.data);

  // cart change invalidates the confirmation
  await tool(A.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001" }] });
  const prev1 = await tool(A.token, "preview_order", {});
  const cf1 = prev1.data?.confirmationId;
  await tool(A.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001" }] });
  const stale = await tool(A.token, "place_order", { confirmationId: cf1 });
  check("cart change after preview → CART_CHANGED", stale.isError && stale.code === "CART_CHANGED", stale.data);

  const prev2 = await tool(A.token, "preview_order", {});
  const fresh = await tool(A.token, "place_order", { confirmationId: prev2.data?.confirmationId });
  check("fresh preview after change places cleanly", !fresh.isError && fresh.data.status === "PLACED", fresh.data);

  // ---------------------------------------------------------------- high-value over MCP
  console.log("\nHigh-value order over raw MCP");
  const hvAdd = await tool(B.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001", qty: 10 }] });
  check("B adds 10× D0001", !hvAdd.isError && hvAdd.data.cart.itemCount === 10, hvAdd.data?.cart?.total);
  const hvPrev = await tool(B.token, "preview_order", {});
  check("preview total above ₹2,000", hvPrev.data?.total > 2000, hvPrev.data?.total);
  check("preview flags requiresSecondConfirmation", hvPrev.data?.requiresSecondConfirmation === true);
  const hvPlace = await tool(B.token, "place_order", { confirmationId: hvPrev.data?.confirmationId });
  check("MCP place_order succeeds with confirmation id alone", !hvPlace.isError && hvPlace.data.status === "PLACED" && hvPlace.data.total > 2000, hvPlace.data);

  // ---------------------------------------------------------------- closed at place time / expiry
  console.log("\nRestaurant closes between preview and place; expired confirmation");
  await tool(C.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001" }] });
  const prevC = await tool(C.token, "preview_order", {});
  const cfC = prevC.data?.confirmationId;
  await db.execute("UPDATE restaurants SET is_open = 0 WHERE id = 'R001'");
  try {
    const closedPlace = await tool(C.token, "place_order", { confirmationId: cfC });
    check("place_order fails if the restaurant closed after preview", closedPlace.isError && closedPlace.code === "RESTAURANT_CLOSED", closedPlace.data);
  } finally {
    await db.execute("UPDATE restaurants SET is_open = 1 WHERE id = 'R001'");
  }

  const prevAgain = await tool(C.token, "preview_order", {});
  const cfExp = prevAgain.data?.confirmationId;
  await db.execute({ sql: "UPDATE confirmations SET expires_at = ? WHERE id = ?", args: [Date.now() - 1000, cfExp] });
  const expired = await tool(C.token, "place_order", { confirmationId: cfExp });
  check("expired confirmation id → CONFIRMATION_EXPIRED", expired.isError && expired.code === "CONFIRMATION_EXPIRED", expired.data);

  // ---------------------------------------------------------------- lifecycle + simulator
  console.log("\nOrder lifecycle and simulator");
  const D = await newUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 300 });
  await tool(D.token, "add_to_cart", { restaurantId: "R001", items: [{ dishId: "D0001" }] });
  const prevD = await tool(D.token, "preview_order", {});
  const placeD = await tool(D.token, "place_order", { confirmationId: prevD.data?.confirmationId });
  const orderD = placeD.data?.orderId;
  check("D places order", !placeD.isError && placeD.data.status === "PLACED", placeD.data);

  const tick = (seconds: number) =>
    jsonFetch("/api/sim/tick", {
      method: "POST",
      headers: { authorization: `Bearer ${D.token}`, "content-type": "application/json" },
      body: JSON.stringify({ seconds }),
    });
  const statusOf = async () => (await tool(D.token, "track_order", { orderId: orderD })).data?.status;

  // Simulated minutes are real seconds here: elapsedMin = (now - placedAt) / 1000.
  // So "at N simulated minutes" means placedAt = now - N seconds. Threshold checks set
  // placedAt directly instead of racing wall-clock drift; +1 gives ~1 s of slack.
  const eta: number = placeD.data.etaMinutes;
  const setElapsed = (minutes: number) =>
    db.execute({ sql: "UPDATE orders SET placed_at = ? WHERE id = ?", args: [Date.now() - Math.round(minutes * 1000), orderD] });
  const outAt = Math.max(5, Math.round(eta * 0.55));

  check("fresh order is PLACED", (await statusOf()) === "PLACED", await statusOf());
  check("POST /api/sim/tick advances 1 min → ACCEPTED", (await tick(1)).status === 200 && (await statusOf()) === "ACCEPTED", await statusOf());
  await setElapsed(3.5);
  check("at 3 min → PREPARING", (await statusOf()) === "PREPARING", await statusOf());
  await setElapsed(outAt + 1);
  check(`at ${outAt} min (55% of ${eta}) → OUT_FOR_DELIVERY`, (await statusOf()) === "OUT_FOR_DELIVERY", await statusOf());
  const cancelLate = await tool(D.token, "cancel_order", { orderId: orderD });
  check("cancel after pickup → ORDER_STATE", cancelLate.isError && cancelLate.code === "ORDER_STATE", cancelLate.data);
  await setElapsed(eta + 1);
  check("at ETA → DELIVERED", (await statusOf()) === "DELIVERED", await statusOf());
  const trackLatest = await tool(D.token, "track_order", {});
  check("track_order with no id returns latest order", !trackLatest.isError && trackLatest.data.orderId === orderD, trackLatest.data?.orderId);
  const cancelDone = await tool(D.token, "cancel_order", { orderId: orderD });
  check("cancel delivered order → ORDER_STATE", cancelDone.isError && cancelDone.code === "ORDER_STATE", cancelDone.data);

  // ---------------------------------------------------------------- REST surface
  console.log("\nREST surface");
  const me = await jsonFetch("/api/me", { headers: { authorization: `Bearer ${A.token}` } });
  check("GET /api/me returns A's profile", me.status === 200 && me.body?.user?.diet === "veg" && me.body?.user?.allergens?.includes("peanut"), me.body);
  const patch = await jsonFetch("/api/me", {
    method: "PATCH",
    headers: { authorization: `Bearer ${A.token}`, "content-type": "application/json" },
    body: JSON.stringify({ budget: 350 }),
  });
  check("PATCH /api/me updates budget", patch.status === 200 && patch.body?.user?.budget === 350, patch.body);

  const flat = await jsonFetch("/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "jain", allergens: ["dairy"], city: "Delhi", budget: 400 }),
  });
  check("eval token accepts flat body (no profile wrapper)", flat.status === 200 && flat.body?.profile?.diet === "jain" && flat.body?.profile?.city === "Delhi", flat.body?.profile);

  const bad = await jsonFetch("/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  check("eval token rejects malformed JSON with 4xx", bad.status >= 400 && bad.status < 500, bad.status);

  console.log(failures === 0 ? "\nVERIFY PASS" : `\nVERIFY FAIL (${failures})`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
