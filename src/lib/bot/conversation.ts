import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { conversationState, type ConversationStep } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { LIMITS, type WhatsAppCredentials, type ListRow } from "@/lib/whatsapp/client";

export function creds(vendor: Vendor): WhatsAppCredentials {
  if (!vendor.whatsappPhoneNumberId || !vendor.whatsappToken) {
    throw new Error(`Vendor ${vendor.slug} has no WhatsApp credentials configured`);
  }
  return { phoneNumberId: vendor.whatsappPhoneNumberId, token: vendor.whatsappToken };
}

export async function getState(vendorId: number, phoneNumber: string) {
  const rows = await db
    .select()
    .from(conversationState)
    .where(and(eq(conversationState.vendorId, vendorId), eq(conversationState.phoneNumber, phoneNumber)))
    .limit(1);
  if (rows[0]) return rows[0];

  const inserted = await db
    .insert(conversationState)
    .values({ vendorId, phoneNumber, step: "idle", context: {} })
    .returning();
  return inserted[0]!;
}

export async function setState(
  vendorId: number,
  phoneNumber: string,
  step: ConversationStep,
  context: object
): Promise<void> {
  await db
    .update(conversationState)
    .set({ step, context, updatedAt: new Date() })
    .where(and(eq(conversationState.vendorId, vendorId), eq(conversationState.phoneNumber, phoneNumber)));
}

export function truncate(str: string, max: number): string {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

/** Typing any of these, in any flow (customer or admin), jumps back to that flow's main menu. */
export const RESET_KEYWORDS = new Set(["menu", "hi", "hello", "hey", "start", "hey there"]);

/**
 * WhatsApp lists hold at most 10 rows. Longer collections get a "More" row
 * whose id (`page_<n>`, see parsePage) asks for the next slice, wrapping back
 * to the start after the last one. `reserved` is how many fixed rows (e.g.
 * "Add new item") the caller puts in the same list.
 */
export function paginateRows(rows: ListRow[], page = 0, reserved = 0): ListRow[] {
  const capacity = LIMITS.rows - reserved;
  if (rows.length <= capacity) return rows;
  const perPage = capacity - 1;
  const pages = Math.ceil(rows.length / perPage);
  const current = page % pages;
  return [
    ...rows.slice(current * perPage, (current + 1) * perPage),
    { id: `page_${(current + 1) % pages}`, title: "➡️ More", description: `Page ${current + 1} of ${pages}` },
  ];
}

export function parsePage(text: string): number | null {
  const match = /^page_(\d{1,4})$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** Parses a typed amount ("2500", "2,500.50", "₦2500") into kobo, or null if it isn't one. */
export function parseAmountKobo(raw: string): number | null {
  const cleaned = raw.replace(/[,\s₦]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const kobo = Math.round(Number(cleaned) * 100);
  // Upper bound keeps order totals well inside the integer columns.
  return kobo <= 100_000_000 ? kobo : null;
}
