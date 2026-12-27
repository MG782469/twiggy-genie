/** npm run db:seed : creates the tables and loads the dataset into DATABASE_URL. */
import { getDb } from "../src/lib/db";
import { SCHEMA_SQL } from "../src/lib/schema";
import { seedCatalogue } from "../src/lib/seed";

async function main() {
  const db = await getDb();
  await db.exec(SCHEMA_SQL);
  await seedCatalogue(db);
  const { rows } = await db.query("SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes");
  console.log("Seeded", rows[0]);
  process.exit(0);
}
main().catch((error) => { console.error(error); process.exit(1); });
