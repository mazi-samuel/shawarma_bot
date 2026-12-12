// Gentle reminders for vendors when an order sits too long. Needs something to
// call /api/cron/nudges every few minutes (Vercel Cron on a paid plan, or any
// free pinger). Each reminder is sent once per order.
import { and, eq, gt, inArray, isNotNull, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders, deliveryJobs, vendors, processedMessages } from "@/lib/db/schema";
import { sendText, sendInteractiveButtons } from "@/lib/whatsapp/client";
import { creds } from "@/lib/bot/conversation";
import { DISPATCHABLE_ORDER_STATUSES } from "@/lib/bot/dispatch";

/** Minutes, overridable with env vars (the tests set them to 0). */
function minutes(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

// Older than this, an order is probably settled outside the bot, and WhatsApp's 24h window may be shut.
const GIVE_UP_AFTER_MS = 6 * 60 * 60_000;

/** Claims a reminder so it goes out once; the claim is released if sending fails so the next run can retry. */
async function remind(key: string, send: () => Promise<void>): Promise<boolean> {
  const id = key.slice(0, 100);
  const claimed = await db.insert(processedMessages).values({ messageId: id }).onConflictDoNothing().returning();
  if (claimed.length === 0) return false;
  try {
    await send();
    return true;
  } catch (err) {
    console.error(`Failed to send reminder ${key}`, err);
    await db.delete(processedMessages).where(eq(processedMessages.messageId, id));
    return false;
  }
}

export async function runNudges(now = new Date()): Promise<{ notStarted: number; running: number; noRider: number }> {
  const since = new Date(now.getTime() - GIVE_UP_AFTER_MS);
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);
  const sent = { notStarted: 0, running: 0, noRider: 0 };

  // Paid, but the vendor hasn't started.
  const waiting = await db
    .select({ order: orders, vendor: vendors })
    .from(orders)
    .innerJoin(vendors, eq(orders.vendorId, vendors.id))
    .where(and(eq(orders.status, "paid"), lte(orders.updatedAt, ago(minutes("NUDGE_PAID_MIN", 10))), gt(orders.updatedAt, since)));
  for (const { order, vendor } of waiting) {
    const ok = await remind(`nudge:paid:${order.id}`, () =>
      sendInteractiveButtons(
        creds(vendor),
        vendor.adminPhone,
        `⏰ Order #${order.id} is paid and waiting for you. The customer is expecting it.`,
        [{ id: `ord_prep_${order.id}`, title: "🍳 Start preparing" }]
      )
    );
    if (ok) sent.notStarted++;
  }

  // Being prepared, but past the time we promised the customer.
  const late = await db
    .select({ order: orders, vendor: vendors })
    .from(orders)
    .innerJoin(vendors, eq(orders.vendorId, vendors.id))
    .where(
      and(
        eq(orders.status, "preparing"),
        isNotNull(orders.estimatedReadyAt),
        lte(orders.estimatedReadyAt, ago(minutes("NUDGE_LATE_MIN", 5))),
        gt(orders.updatedAt, since)
      )
    );
  for (const { order, vendor } of late) {
    const ok = await remind(`nudge:late:${order.id}`, () =>
      sendInteractiveButtons(
        creds(vendor),
        vendor.adminPhone,
        `⏰ Order #${order.id} should be ready by now. Is it? Tap below so the customer${order.fulfillmentType === "delivery" ? " and rider are" : " is"} told.`,
        [{ id: `ord_ready_${order.id}`, title: "✅ Order ready" }]
      )
    );
    if (ok) sent.running++;
  }

  // A rider was requested but nobody has accepted.
  const unclaimed = await db
    .select({ job: deliveryJobs, order: orders, vendor: vendors })
    .from(deliveryJobs)
    .innerJoin(orders, eq(deliveryJobs.orderId, orders.id))
    .innerJoin(vendors, eq(deliveryJobs.vendorId, vendors.id))
    .where(
      and(
        eq(deliveryJobs.status, "offered"),
        inArray(orders.status, DISPATCHABLE_ORDER_STATUSES as ["paid"]),
        lte(deliveryJobs.updatedAt, ago(minutes("NUDGE_NORIDER_MIN", 5))),
        gt(deliveryJobs.updatedAt, since)
      )
    );
  for (const { order, vendor } of unclaimed) {
    const ok = await remind(`nudge:norider:${order.id}`, () =>
      sendText(
        creds(vendor),
        vendor.adminPhone,
        `🛵 No rider has accepted order #${order.id} yet. Open it in your orders and tap "Request rider" to try again, or deliver it yourself.`
      )
    );
    if (ok) sent.noRider++;
  }

  return sent;
}
