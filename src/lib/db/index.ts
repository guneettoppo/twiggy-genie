import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { _twiggyClient?: Client; _twiggyDb?: LibSQLDatabase<typeof schema> };

function makeClient(): Client {
  const url = process.env.DATABASE_URL ?? "file:./data/twiggy.db";
  const authToken = process.env.DATABASE_AUTH_TOKEN;
  return createClient({ url, authToken: authToken && authToken.length > 0 ? authToken : undefined });
}

export const client: Client = globalForDb._twiggyClient ?? makeClient();
export const db: LibSQLDatabase<typeof schema> = globalForDb._twiggyDb ?? drizzle(client, { schema });

if (process.env.NODE_ENV !== "production") {
  globalForDb._twiggyClient = client;
  globalForDb._twiggyDb = db;
}

export { schema };
