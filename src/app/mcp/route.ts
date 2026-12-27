import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken, verifyToken } from "@/lib/auth";
import { requireUser } from "@/lib/core/users";
import { MCP_TOOLS, runTool } from "@/lib/tools";
import type { Profile } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

async function authenticate(req: Request): Promise<Profile> {
  const token = bearerToken(req);
  if (!token) {
    return Promise.reject(
      Object.assign(new Error("Missing bearer token"), { status: 401, code: "UNAUTHORIZED" }),
    );
  }
  const claims = await verifyToken(token);
  if (!claims) {
    return Promise.reject(Object.assign(new Error("Invalid or expired token"), { status: 401, code: "UNAUTHORIZED" }));
  }
  const user = await requireUser(claims.sub);
  return user;
}

function unauthorized(message: string): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message } }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": 'Bearer realm="twiggy", error="invalid_token"',
      ...CORS,
    },
  });
}

function buildServer(profile: Profile): McpServer {
  const server = new McpServer(
    { name: "twiggy-commerce", version: "1.0.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "Twiggy food delivery. Tools act on the authenticated user's profile (diet, allergens, city, address). " +
        "Ordering flow: search_restaurants → get_menu → add_to_cart → preview_order → place_order(confirmationId). " +
        "place_order never succeeds without a fresh confirmation id, and closed restaurants cannot accept orders.",
    },
  );

  for (const def of MCP_TOOLS) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.input,
        outputSchema: def.output,
        annotations: {
          readOnlyHint: ["search_restaurants", "get_menu", "view_cart", "preview_order", "track_order"].includes(def.name),
          destructiveHint: def.name === "cancel_order",
          idempotentHint: ["search_restaurants", "get_menu", "view_cart", "track_order"].includes(def.name),
        },
      },
      async (args: unknown) => {
        const outcome = await runTool(def.name, args, {
          profile,
          userMessage: "",
          previewInTurn: false,
          source: "mcp",
        });
        if (!outcome.ok) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: JSON.stringify(outcome.error) }],
          };
        }
        const result = outcome.result as Record<string, unknown>;
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
          structuredContent: result,
        };
      },
    );
  }

  return server;
}

async function handle(req: Request): Promise<Response> {
  let profile: Profile;
  try {
    profile = await authenticate(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unauthorized";
    return unauthorized(message);
  }

  const server = buildServer(profile);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const res = await transport.handleRequest(req);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export async function POST(req: Request) {
  return handle(req);
}

export async function GET(req: Request) {
  const accept = req.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream")) {
    return handle(req);
  }
  return new Response("Method Not Allowed — this MCP server is stateless; POST JSON-RPC to /mcp", {
    status: 405,
    headers: { allow: "POST, OPTIONS", ...CORS },
  });
}

export async function DELETE() {
  return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST, OPTIONS", ...CORS } });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
