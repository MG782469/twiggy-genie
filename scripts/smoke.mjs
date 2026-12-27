// Checks a running deployment the way an outside assistant would use it:
//   node scripts/smoke.mjs https://your-app.vercel.app
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2] ?? "http://localhost:3000";
const say = (ok, what) => { console.log(ok ? "ok  " : "FAIL", what); if (!ok) process.exitCode = 1; };

const res = await fetch(`${base}/api/eval/token`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 }),
});
const { token } = await res.json();
say(res.ok && Boolean(token), `eval token (${res.status})`);
say((await fetch(`${base}/mcp`, { method: "POST", body: "{}" })).status === 401, "mcp without a token is refused");

const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
const call = async (name, args = {}) => {
  const started = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  let data; try { data = JSON.parse(text); } catch { data = { text }; }
  return { error: r.isError, data, text, ms: Date.now() - started };
};
const names = (await client.listTools()).tools.map((t) => t.name).sort().join(" ");
say(names === "add_to_cart cancel_order get_menu place_order preview_order search_restaurants track_order view_cart", `tools: ${names}`);

const found = await call("search_restaurants", { query: "dosa", max_price: 400 });
const dish = found.data.restaurants?.[0]?.top_dishes?.[0];
say(Boolean(dish), `search: ${dish?.name} ₹${dish?.price} (${found.ms} ms)`);
say((await call("add_to_cart", { dish_id: "D0002" })).error, "non-veg dish refused for a vegetarian");
say(!(await call("add_to_cart", { dish_id: dish.dish_id })).error, "add to cart");
say((await call("place_order", { confirmation_id: "cnf_made_up" })).error, "made-up confirmation id refused");
const preview = await call("preview_order", { max_total: 500 });
say(Boolean(preview.data.confirmation_id), `preview (${preview.ms} ms)`);
const order = await call("place_order", { confirmation_id: preview.data.confirmation_id });
say(!order.error, `order placed (${order.ms} ms)`);
say((await call("place_order", { confirmation_id: preview.data.confirmation_id })).error, "same confirmation id cannot be used twice");
const id = order.data.order_id ?? order.data.order?.order_id;
say(!(await call("track_order", { order_id: id })).error, "track order");
say(!(await call("cancel_order", { order_id: id })).error, "cancel order");
await client.close();
