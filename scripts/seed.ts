import { createClient } from "@libsql/client";
import { randomBytes, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnv } from "./_env.js";

loadEnv();

const url = process.env.DATABASE_URL ?? "file:./data/twiggy.db";
const reset = process.argv.includes("--reset");
const db = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });

const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  name TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL, diet TEXT NOT NULL DEFAULT 'veg',
  allergens TEXT NOT NULL DEFAULT '[]', budget INTEGER NOT NULL DEFAULT 500,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, cuisine TEXT NOT NULL,
  description TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, rating REAL NOT NULL,
  open_hours TEXT NOT NULL, is_open INTEGER NOT NULL, price_band INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rest_city_idx ON restaurants(city);
CREATE INDEX IF NOT EXISTS rest_cuisine_idx ON restaurants(cuisine);
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY, restaurant_id TEXT NOT NULL, name TEXT NOT NULL,
  veg_type TEXT NOT NULL, jain_friendly INTEGER NOT NULL, spice_level INTEGER NOT NULL,
  allergens TEXT NOT NULL DEFAULT '[]', price INTEGER NOT NULL,
  prep_minutes INTEGER NOT NULL, rating REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS dish_rest_idx ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS dish_name_idx ON dishes(name);
CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, restaurant_id TEXT,
  status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cart_user_idx ON carts(user_id, status);
CREATE TABLE IF NOT EXISTS cart_items (
  id TEXT PRIMARY KEY, cart_id TEXT NOT NULL, dish_id TEXT NOT NULL,
  qty INTEGER NOT NULL, unit_price INTEGER NOT NULL, notes TEXT
);
CREATE INDEX IF NOT EXISTS ci_cart_idx ON cart_items(cart_id);
CREATE TABLE IF NOT EXISTS confirmations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, cart_id TEXT NOT NULL, cart_hash TEXT NOT NULL,
  total INTEGER NOT NULL, address TEXT NOT NULL, expires_at INTEGER NOT NULL,
  consumed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, restaurant_id TEXT NOT NULL, cart_id TEXT NOT NULL,
  status TEXT NOT NULL, subtotal INTEGER NOT NULL, delivery_fee INTEGER NOT NULL,
  total INTEGER NOT NULL, eta_minutes INTEGER NOT NULL, address TEXT NOT NULL,
  items_json TEXT NOT NULL, confirmation_id TEXT, placed_at INTEGER NOT NULL,
  canceled_at INTEGER, cancel_reason TEXT
);
CREATE INDEX IF NOT EXISTS order_user_idx ON orders(user_id);
CREATE INDEX IF NOT EXISTS order_status_idx ON orders(status);
CREATE TABLE IF NOT EXISTS order_events (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL, status TEXT NOT NULL,
  at INTEGER NOT NULL, note TEXT
);
CREATE INDEX IF NOT EXISTS oe_order_idx ON order_events(order_id);
CREATE TABLE IF NOT EXISTS chat_state (
  user_id TEXT PRIMARY KEY, pending_confirmation_id TEXT, preview_total INTEGER,
  previewed_at INTEGER, updated_at INTEGER NOT NULL
);
`;

interface RestSeed {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
}
interface DishSeed {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(process.cwd(), "data", "seed", name), "utf8")) as T;
}

function hash(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 64).toString("hex")}`;
}

async function main() {
  const restaurants = readJson<RestSeed[]>("restaurants.json");
  const dishes = readJson<DishSeed[]>("dishes.json");

  if (reset) {
    for (const t of ["chat_state", "order_events", "orders", "confirmations", "cart_items", "carts", "dishes", "restaurants", "users"]) {
      await db.execute(`DROP TABLE IF EXISTS ${t}`);
    }
  }
  for (const stmt of DDL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.execute(stmt);
  }

  const existing = await db.execute("SELECT COUNT(*) AS n FROM restaurants");
  const n = Number(existing.rows[0].n);
  if (n > 0) {
    console.log(`Database already seeded (${n} restaurants). Use --reset to rebuild.`);
  } else {
    const chunk = <T,>(arr: T[], size: number): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
      return out;
    };

    for (const part of chunk(restaurants, 40)) {
      await db.batch(
        part.map((r) => ({
          sql: `INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          args: [r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open ? 1 : 0, r.price_band],
        })),
        "write",
      );
    }
    for (const part of chunk(dishes, 200)) {
      await db.batch(
        part.map((d) => ({
          sql: `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
                VALUES (?,?,?,?,?,?,?,?,?,?)`,
          args: [d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly ? 1 : 0, d.spice_level, JSON.stringify(d.allergens ?? []), d.price, d.prep_minutes, d.rating],
        })),
        "write",
      );
    }
    console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
  }

  const demo = await db.execute("SELECT id FROM users WHERE email = ?", ["demo@twiggy.in"]);
  if (demo.rows.length === 0) {
    const now = Date.now();
    await db.execute({
      sql: `INSERT INTO users (id,email,password_hash,name,city,address,lat,lng,diet,allergens,budget,created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: ["u_demo", "demo@twiggy.in", hash("twiggy123"), "Demo Diner", "Bengaluru", "Indiranagar, Bengaluru", 12.9719, 77.6412, "veg", "[]", 500, now],
    });
    console.log("Demo user: demo@twiggy.in / twiggy123");
  }
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
