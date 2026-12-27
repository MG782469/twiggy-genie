/** Idempotent schema, applied by scripts/seed.ts (Postgres) or on first use (local PGlite). */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  password_hash text,
  name          text NOT NULL,
  city          text NOT NULL,
  area          text NOT NULL,
  address       text NOT NULL,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  diet          text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens     text[] NOT NULL DEFAULT '{}',
  budget        int NOT NULL CHECK (budget > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- MCP bearer tokens. Only the SHA-256 hash is stored.
CREATE TABLE IF NOT EXISTS api_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description text NOT NULL, lat double precision NOT NULL, lng double precision NOT NULL,
  rating real NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL, price_band int NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants(id),
  name text NOT NULL, veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL, spice_level int NOT NULL, allergens text[] NOT NULL,
  price int NOT NULL, prep_minutes int NOT NULL, rating real NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- One cart per user, one restaurant per cart.
CREATE TABLE IF NOT EXISTS carts (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id)
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, dish_id)
);

-- A preview is a promise about one exact cart. Its id is the confirmation id.
CREATE TABLE IF NOT EXISTS previews (
  id               text PRIMARY KEY,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint      text NOT NULL,
  total            int NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  high_value_asked_at timestamptz,
  used_at          timestamptz
);

CREATE TABLE IF NOT EXISTS orders (
  id              text PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  confirmation_id text UNIQUE NOT NULL REFERENCES previews(id),
  restaurant_id   text NOT NULL REFERENCES restaurants(id),
  items           jsonb NOT NULL,
  total           int NOT NULL,
  address         text NOT NULL,
  prep_minutes    int NOT NULL,
  travel_minutes  int NOT NULL,
  placed_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at    timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);

-- A link that lets friends add dishes of one restaurant to the host's cart. It can never order.
CREATE TABLE IF NOT EXISTS group_links (
  id            text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  expires_at    timestamptz NOT NULL,
  closed_at     timestamptz
);
CREATE INDEX IF NOT EXISTS group_links_user ON group_links(user_id);
CREATE TABLE IF NOT EXISTS group_items (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id     text NOT NULL REFERENCES group_links(id) ON DELETE CASCADE,
  friend_name text NOT NULL,
  dish_id     text NOT NULL REFERENCES dishes(id),
  quantity    int NOT NULL CHECK (quantity BETWEEN 1 AND 20)
);
CREATE INDEX IF NOT EXISTS group_items_link ON group_items(link_id);

-- Wrong passwords, to slow down guessing. key is a hash of the email and the caller's IP address.
CREATE TABLE IF NOT EXISTS login_failures (
  key text NOT NULL,
  at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures(key, at);
`;
