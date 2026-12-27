import { loadEnv } from "./_env.js";
loadEnv();
const BASE = process.env.SMOKE_BASE ?? "http://localhost:3100";

async function readSse(res: Response, onEvent: (ev: any) => void) {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const blocks = buf.split("\n\n");
    buf = blocks.pop() ?? "";
    for (const block of blocks) {
      const line = block.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        onEvent(JSON.parse(payload));
      } catch {
        /* ignore */
      }
    }
  }
}

async function main() {
  const profile = JSON.parse(process.argv[2] ?? '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}');
  const turns = process.argv.slice(3);
  const tokenRes: any = await (
    await fetch(BASE + "/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile }),
    })
  ).json();
  console.log("profile", profile, "token", tokenRes.token?.slice(0, 12) + "…");

  const history: { role: string; content: string }[] = [];
  for (const message of turns) {
    console.log("\n=== USER:", message);
    const res = await fetch(BASE + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + tokenRes.token },
      body: JSON.stringify({ message, history }),
    });
    if (!res.ok || !res.body) {
      console.log("HTTP", res.status, await res.text());
      return;
    }
    let text = "";
    const tools: string[] = [];
    await readSse(res, (ev) => {
      if (ev.type === "text") text += ev.delta;
      else if (ev.type === "tool_start") tools.push(`${ev.name} ${JSON.stringify(ev.args)}`);
      else if (ev.type === "tool_result") console.log(`   [${ev.ok ? "ok" : "ERR"}] ${ev.name}: ${ev.summary}`);
      else if (ev.type === "cart") console.log(`   [cart] ${ev.cart.itemCount} items ₹${ev.cart.total}`);
      else if (ev.type === "done") console.log(`   [done] tools=${ev.toolCalls} ${ev.ms}ms ₹${ev.costInr}`);
      else if (ev.type === "error") console.log(`   [error] ${ev.message}`);
    });
    console.log("=== GENIE:", text.trim());
    history.push({ role: "user", content: message }, { role: "assistant", content: text });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
