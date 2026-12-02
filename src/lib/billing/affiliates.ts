import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { affiliates, affiliateCredits, vendors } from "@/lib/db/schema";

/** ₦1,000 — paid once per vendor who actually goes live through a creator's code. */
export const AFFILIATE_CREDIT_KOBO = 100_000;

export function normalizeAffiliateCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

export async function getActiveAffiliate(rawCode: string) {
  const code = normalizeAffiliateCode(rawCode);
  if (!code) return undefined;
  const rows = await db
    .select()
    .from(affiliates)
    .where(and(eq(affiliates.code, code), eq(affiliates.isActive, true)))
    .limit(1);
  return rows[0];
}

export async function createAffiliate(code: string, name: string, phone?: string) {
  const [created] = await db
    .insert(affiliates)
    .values({ code: normalizeAffiliateCode(code), name, phone })
    .returning();
  return created;
}

/**
 * Credits a creator for a vendor that just went live (called from platform.ts
 * right after a successful "link" — never at registration). No-ops quietly
 * if the vendor has no referral code, the code isn't a known active
 * affiliate, or this vendor was somehow already credited (the unique
 * constraint on affiliateCredits.vendorId makes double-crediting impossible
 * even under a race).
 */
export async function creditAffiliateForVendor(vendorId: number): Promise<{ code: string; name: string } | undefined> {
  const [vendor] = await db.select().from(vendors).where(eq(vendors.id, vendorId)).limit(1);
  if (!vendor?.referralCode) return undefined;

  const affiliate = await getActiveAffiliate(vendor.referralCode);
  if (!affiliate) return undefined;

  try {
    await db.insert(affiliateCredits).values({
      affiliateCode: affiliate.code,
      vendorId,
      amountKobo: AFFILIATE_CREDIT_KOBO,
    });
  } catch {
    // Already credited (unique constraint) — fine, just don't double up.
    return undefined;
  }
  return { code: affiliate.code, name: affiliate.name };
}

export interface AffiliateSummary {
  code: string;
  name: string;
  pendingCount: number;
  pendingKobo: number;
  paidCount: number;
  paidKobo: number;
}

export async function listAffiliateSummaries(): Promise<AffiliateSummary[]> {
  const rows = await db
    .select({
      code: affiliates.code,
      name: affiliates.name,
      status: affiliateCredits.status,
      amountKobo: affiliateCredits.amountKobo,
    })
    .from(affiliates)
    .leftJoin(affiliateCredits, eq(affiliateCredits.affiliateCode, affiliates.code));

  const byCode = new Map<string, AffiliateSummary>();
  for (const row of rows) {
    const existing = byCode.get(row.code) ?? {
      code: row.code,
      name: row.name,
      pendingCount: 0,
      pendingKobo: 0,
      paidCount: 0,
      paidKobo: 0,
    };
    if (row.status === "pending") {
      existing.pendingCount += 1;
      existing.pendingKobo += row.amountKobo ?? 0;
    } else if (row.status === "paid") {
      existing.paidCount += 1;
      existing.paidKobo += row.amountKobo ?? 0;
    }
    byCode.set(row.code, existing);
  }
  return [...byCode.values()];
}

/** Marks every pending credit for a code as paid — the operator has already sent the money themselves. */
export async function markAffiliatePaid(rawCode: string): Promise<number> {
  const code = normalizeAffiliateCode(rawCode);
  const updated = await db
    .update(affiliateCredits)
    .set({ status: "paid", paidAt: new Date() })
    .where(and(eq(affiliateCredits.affiliateCode, code), eq(affiliateCredits.status, "pending")))
    .returning({ id: affiliateCredits.id });
  return updated.length;
}
