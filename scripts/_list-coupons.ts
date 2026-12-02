import "../seed/env";
import { db } from "../src/lib/db";
import { coupons } from "../src/lib/db/schema";

async function main() {
  const rows = await db.select().from(coupons).orderBy(coupons.code);
  for (const c of rows) {
    const remaining = c.maxRedemptions - c.redemptionCount;
    console.log(`${c.code} — ${c.freeMonths} free month(s) — used ${c.redemptionCount}/${c.maxRedemptions} (${remaining} remaining)`);
  }
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
