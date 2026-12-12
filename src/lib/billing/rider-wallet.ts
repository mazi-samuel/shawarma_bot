// Riders prepay a balance. The platform fee on each delivery (a percentage of
// its delivery fee) comes out of it when the rider taps Delivered, and a rider
// only receives offers they can cover. The vendor still pays the rider the full
// delivery fee directly, so no delivery money passes through the platform.
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { riders, riderTransactions } from "@/lib/db/schema";
import { initializeTransaction, type InitializeTransactionResult } from "@/lib/paystack/client";

export const MIN_TOPUP_KOBO = 50_000; // ₦500
export const MAX_TOPUP_KOBO = 5_000_000; // ₦50,000

/** Percent of each delivery fee, from RIDER_COMMISSION_PERCENT (0–50); 16 if unset or invalid. */
export function commissionPercent(): number {
  const raw = process.env.RIDER_COMMISSION_PERCENT;
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 50 ? value : 16;
}

export function commissionKobo(deliveryFeeKobo: number): number {
  return Math.round((deliveryFeeKobo * commissionPercent()) / 100);
}

export async function getBalanceKobo(phone: string): Promise<number> {
  const [rider] = await db.select({ balance: riders.balanceKobo }).from(riders).where(eq(riders.phone, phone)).limit(1);
  return rider?.balance ?? 0;
}

/**
 * Adds a signed amount to a rider's balance and records it. Returns the new balance,
 * or null if this payment or delivery fee was already recorded (or the rider is unknown).
 */
export async function recordTransaction(
  phone: string,
  kind: "topup" | "commission" | "adjustment",
  amountKobo: number,
  opts: { reference?: string; jobId?: number } = {}
): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [rider] = await tx.select().from(riders).where(eq(riders.phone, phone)).for("update");
    if (!rider) return null;
    const balanceAfter = rider.balanceKobo + amountKobo;
    const inserted = await tx
      .insert(riderTransactions)
      .values({
        riderPhone: phone,
        kind,
        amountKobo,
        balanceAfterKobo: balanceAfter,
        reference: opts.reference?.slice(0, 100),
        jobId: opts.jobId,
      })
      .onConflictDoNothing()
      .returning({ id: riderTransactions.id });
    if (inserted.length === 0) return null;
    await tx.update(riders).set({ balanceKobo: balanceAfter }).where(eq(riders.phone, phone));
    return balanceAfter;
  });
}

export async function recentTransactions(phone: string, limit = 5) {
  return db
    .select()
    .from(riderTransactions)
    .where(eq(riderTransactions.riderPhone, phone))
    .orderBy(desc(riderTransactions.id))
    .limit(limit);
}

export async function initializeRiderTopUp(phone: string, amountKobo: number): Promise<InitializeTransactionResult> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return initializeTransaction({
    secretKey,
    phoneNumber: phone,
    amountKobo,
    reference: `rider_${phone}_topup_${Date.now()}`,
    currency: "NGN",
    metadata: { type: "rider_topup", riderPhone: phone },
  });
}
