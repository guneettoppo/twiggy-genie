import { loadEnv } from "./_env.js";

loadEnv();
const BASE = process.env.SMOKE_BASE ?? "http://localhost:3100";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}`, extra ?? "");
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
  return { status: res.status, body };
}

async function main() {
  console.log("Twiggy smoke test →", BASE);

  const tokenRes = await jsonFetch("/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 300 } }),
  });
  check("eval token issued", tokenRes.status === 200 && typeof tokenRes.body?.token === "string", tokenRes.body);
  const token: string = tokenRes.body.token;
  const auth = { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" };

  let id = 0;
  async function rpc(method: string, params: unknown = {}) {
    const res = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const body = await res.json();
    return { status: res.status, body };
  }
  async function tool(name: string, args: Record<string, unknown> = {}) {
    const { body } = await rpc("tools/call", { name, arguments: args });
    const text = body?.result?.content?.[0]?.text;
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { isError: Boolean(body?.result?.isError), data, raw: body };
  }

  const init = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "twiggy-smoke", version: "1.0.0" },
  });
  check("mcp initialize", init.status === 200 && init.body?.result?.serverInfo?.name === "twiggy-commerce", init.body);

  const list = await rpc("tools/list");
  const names: string[] = (list.body?.result?.tools ?? []).map((t: any) => t.name).sort();
  const required = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];
  check("mcp exposes the 8 contract tools", required.every((r) => names.includes(r)), names);
  const schemaOk = (list.body?.result?.tools ?? []).every((t: any) => t.inputSchema?.type === "object");
  check("every tool has a typed input schema", schemaOk);

  const search = await tool("search_restaurants", { maxDishPrice: 275, spiceMin: 3 });
  check("search_restaurants returns dishes in Bengaluru", !search.isError && search.data?.count > 0, search.data?.notes);
  const rest = search.data?.restaurants?.[0];
  check("search result has ETA + open flag", typeof rest?.etaMinutes === "number" && typeof rest?.isOpen === "boolean");

  const menu = await tool("get_menu", { restaurantId: "R001", includeBlocked: true });
  check("get_menu R001 returns 25 dishes", !menu.isError && (menu.data?.allowedCount ?? 0) + (menu.data?.blockedCount ?? 0) === 25, menu.data?.allowedCount);

  const peanutDish = (menu.data?.dishes ?? []).find((d: any) => d.allergens?.includes("peanut"));
  if (peanutDish) {
    const bad = await tool("add_to_cart", { restaurantId: "R001", items: [{ dishId: peanutDish.id }] });
    check("allergen dish is refused in code", bad.isError && /allerg|peanut/i.test(JSON.stringify(bad.data)), bad.data);
  } else {
    check("allergen dish present to test", false);
  }

  const safeDish = (menu.data?.dishes ?? []).find((d: any) => d.allowed);
  const added = await tool("add_to_cart", { restaurantId: "R001", items: [{ dishId: safeDish.id, qty: 2 }] });
  check("add_to_cart accepted a safe dish", !added.isError && added.data?.cart?.itemCount === 2, added.data);

  const cart = await tool("view_cart");
  check("view_cart totals include ₹25 delivery", !cart.isError && cart.data?.deliveryFee === 25 && cart.data.total === cart.data.subtotal + 25, cart.data);

  const noId = await tool("place_order", {});
  check("place_order without confirmation id fails", noId.isError, noId.data);

  const preview = await tool("preview_order");
  check("preview_order returns a confirmation id", !preview.isError && String(preview.data?.confirmationId ?? "").startsWith("cf_"), preview.data);
  const confirmId = preview.data?.confirmationId;

  const badId = await tool("place_order", { confirmationId: "cf_deadbeef" });
  check("place_order rejects a forged confirmation id", badId.isError, badId.data);

  const placed = await tool("place_order", { confirmationId: confirmId });
  check("place_order succeeds with the valid id", !placed.isError && placed.data?.status === "PLACED", placed.data);
  const orderId = placed.data?.orderId;

  const reuse = await tool("place_order", { confirmationId: confirmId });
  check("confirmation id cannot be reused", reuse.isError, reuse.data);

  const track = await tool("track_order", { orderId });
  check("track_order returns the lifecycle timeline", !track.isError && Array.isArray(track.data?.timeline) && track.data.timeline[0].status === "PLACED", track.data?.status);

  const cancel = await tool("cancel_order", { orderId });
  check("cancel_order works before pickup", !cancel.isError && cancel.data?.status === "CANCELED", cancel.data);

  const closed = await tool("add_to_cart", { restaurantId: "R9999", items: [{ dishId: "D0001" }] });
  check("unknown restaurant is rejected", closed.isError, closed.data);

  console.log(failures === 0 ? "\nSMOKE PASS" : `\nSMOKE FAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
