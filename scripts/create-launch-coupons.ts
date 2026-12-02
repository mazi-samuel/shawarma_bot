import "../seed/env";
import { randomBytes } from "node:crypto";
import { db } from "../src/lib/db";
import { coupons } from "../src/lib/db/schema";

// Codes are random and generated at run time: this repository is public, so a
// hard-coded code would be free subscription time for anyone who reads it.
const COUNT = 5;
const CODES = Array.from({ length: COUNT }, () => `LAUNCH-${randomBytes(4).toString("hex").toUpperCase()}`);
const FREE_MONTHS = 2;

async function main() {
  for (const code of CODES) {
    await db
      .insert(coupons)
      .values({ code, freeMonths: FREE_MONTHS, maxRedemptions: 1 })
      .onConflictDoNothing();
  }
  console.log(`Created ${CODES.length} launch coupons (${FREE_MONTHS} free months each, single-use):`);
  for (const code of CODES) console.log(`  ${code}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
