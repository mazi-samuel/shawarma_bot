import { eq, and, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { vendors, coupons, couponRedemptions } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { initializeTransaction, type InitializeTransactionResult } from "@/lib/paystack/client";

export type SubscriptionPlanId = "daily" | "monthly" | "yearly";

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  label: string;
  amountKobo: number;
  durationDays: number;
}

// Platform revenue — separate from vendor order payments, charged to the
// platform's own Paystack account (PAYSTACK_SECRET_KEY), no subaccount split.
export const SUBSCRIPTION_PLANS: Record<SubscriptionPlanId, SubscriptionPlan> = {
  daily: { id: "daily", label: "Daily", amountKobo: 100_000, durationDays: 1 },
  monthly: { id: "monthly", label: "Monthly", amountKobo: 2_000_000, durationDays: 30 },
  yearly: { id: "yearly", label: "Yearly", amountKobo: 10_000_000, durationDays: 365 },
};

/** The price of one day when paying any amount ("small small"). */
export const DAILY_RATE_KOBO = SUBSCRIPTION_PLANS.daily.amountKobo;

export function isSubscriptionActive(vendor: Pick<Vendor, "subscriptionExpiresAt">): boolean {
  return !!vendor.subscriptionExpiresAt && vendor.subscriptionExpiresAt.getTime() > Date.now();
}

function platformSecretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return key;
}

/** Extends from `now` or from the current expiry, whichever is later, so renewing early doesn't lose remaining time. */
export async function extendSubscriptionDays(vendorId: number, days: number): Promise<Vendor> {
  const [vendor] = await db.select().from(vendors).where(eq(vendors.id, vendorId)).limit(1);
  if (!vendor) throw new Error("Vendor not found");

  const base = isSubscriptionActive(vendor) ? vendor.subscriptionExpiresAt! : new Date();
  const newExpiry = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);

  const [updated] = await db
    .update(vendors)
    .set({ subscriptionExpiresAt: newExpiry, updatedAt: new Date() })
    .where(eq(vendors.id, vendorId))
    .returning();
  if (!updated) throw new Error("Failed to extend subscription");
  return updated;
}

export async function initializeSubscriptionPayment(
  vendor: Vendor,
  planId: SubscriptionPlanId
): Promise<InitializeTransactionResult> {
  const plan = SUBSCRIPTION_PLANS[planId];
  return initializeTransaction({
    secretKey: platformSecretKey(),
    phoneNumber: vendor.adminPhone,
    amountKobo: plan.amountKobo,
    reference: `sub_${vendor.id}_${planId}_${Date.now()}`,
    currency: "NGN",
    metadata: { type: "subscription", vendorId: vendor.id, plan: planId },
  });
}

export async function initializeTopUpPayment(
  vendor: Vendor,
  amountKobo: number
): Promise<InitializeTransactionResult> {
  return initializeTransaction({
    secretKey: platformSecretKey(),
    phoneNumber: vendor.adminPhone,
    amountKobo,
    reference: `sub_${vendor.id}_topup_${Date.now()}`,
    currency: "NGN",
    metadata: { type: "subscription", vendorId: vendor.id, plan: "topup" },
  });
}

/** Turns a payment of any size into whole days at the daily rate; the remainder is kept as credit. */
export async function applyTopUp(vendorId: number, paidKobo: number): Promise<{ vendor: Vendor; days: number }> {
  return db.transaction(async (tx) => {
    const [vendor] = await tx.select().from(vendors).where(eq(vendors.id, vendorId)).for("update");
    if (!vendor) throw new Error("Vendor not found");

    const total = vendor.subscriptionCreditKobo + paidKobo;
    const days = Math.floor(total / DAILY_RATE_KOBO);
    const base = isSubscriptionActive(vendor) ? vendor.subscriptionExpiresAt!.getTime() : Date.now();
    const [updated] = await tx
      .update(vendors)
      .set({
        subscriptionCreditKobo: total % DAILY_RATE_KOBO,
        ...(days > 0 ? { subscriptionExpiresAt: new Date(base + days * 24 * 60 * 60 * 1000) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(vendors.id, vendorId))
      .returning();
    if (!updated) throw new Error("Failed to apply top-up");
    return { vendor: updated, days };
  });
}

export type CouponRedemptionResult =
  | { ok: true; freeMonths: number; newExpiresAt: Date }
  | { ok: false; reason: "not_found" | "exhausted" | "already_used" };

export async function redeemCoupon(vendorId: number, rawCode: string): Promise<CouponRedemptionResult> {
  const code = rawCode.trim().toUpperCase();

  const [coupon] = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
  if (!coupon) return { ok: false, reason: "not_found" };
  if (coupon.redemptionCount >= coupon.maxRedemptions) return { ok: false, reason: "exhausted" };

  const [existing] = await db
    .select()
    .from(couponRedemptions)
    .where(and(eq(couponRedemptions.couponCode, code), eq(couponRedemptions.vendorId, vendorId)))
    .limit(1);
  if (existing) return { ok: false, reason: "already_used" };

  // Claim a redemption and record it together, so two vendors racing for the
  // last use of a code can't both get it.
  const claimed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(coupons)
      .set({ redemptionCount: sql`${coupons.redemptionCount} + 1` })
      .where(and(eq(coupons.code, code), lt(coupons.redemptionCount, coupons.maxRedemptions)))
      .returning();
    if (!row) return false;
    await tx.insert(couponRedemptions).values({ couponCode: code, vendorId });
    return true;
  });
  if (!claimed) return { ok: false, reason: "exhausted" };

  const updated = await extendSubscriptionDays(vendorId, coupon.freeMonths * 30);
  return { ok: true, freeMonths: coupon.freeMonths, newExpiresAt: updated.subscriptionExpiresAt! };
}
