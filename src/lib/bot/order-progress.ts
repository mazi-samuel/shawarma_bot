// Moves an order along paid → preparing → ready → completed and keeps everyone
// informed: the customer, the rider (if one has the order) and the vendor.
// Used by the vendor's one-tap buttons and by the order screen in the admin menu.
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders } from "@/lib/db/schema";
import { sendText, sendInteractiveButtons } from "@/lib/whatsapp/client";
import { creds } from "@/lib/bot/conversation";
import type { Vendor } from "@/lib/vendor/vendor";
import { notifyCustomerStatusChange } from "@/lib/bot/notify";
import { getJobForOrder, requestRider, tellRiderOrderReady } from "@/lib/bot/dispatch";

export type OrderStep = "preparing" | "ready" | "completed";

const FROM: Record<OrderStep, "paid" | "preparing" | "ready"> = {
  preparing: "paid",
  ready: "preparing",
  completed: "ready",
};

/** The id each one-tap button sends back, e.g. ord_prep_12. */
export const ORDER_BUTTON = /^ord_(prep|ready|done)_(\d{1,9})$/;
const BUTTON_STEP: Record<string, OrderStep> = { prep: "preparing", ready: "ready", done: "completed" };

/** Parses a button id, or returns null if it isn't an order button. */
export function parseOrderButton(text: string): { orderId: number; step: OrderStep } | null {
  const m = ORDER_BUTTON.exec(text);
  return m ? { orderId: Number(m[2]), step: BUTTON_STEP[m[1]!]! } : null;
}

export interface ProgressResult {
  changed: boolean;
  /** What to tell the vendor. */
  message: string;
  /** The button for the vendor's next step, if there is one worth offering. */
  next?: { id: string; title: string };
}

export async function progressOrder(vendor: Vendor, orderId: number, step: OrderStep): Promise<ProgressResult> {
  const [current] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)))
    .limit(1);
  if (!current) return { changed: false, message: `I couldn't find order #${orderId}.` };

  // Conditional on the previous status, so a double tap never notifies the customer twice.
  const updated = await db
    .update(orders)
    .set({ status: step, updatedAt: new Date() })
    .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id), eq(orders.status, FROM[step])))
    .returning();
  if (updated.length === 0) {
    return { changed: false, message: `Order #${orderId} is already ${current.status.replace("_", " ")}, so nothing changed.` };
  }

  const order = updated[0]!;
  const isDelivery = order.fulfillmentType === "delivery";
  // The status change stands even if the customer can't be reached.
  let customerTold = true;
  await notifyCustomerStatusChange(vendor, orderId, step).catch((err) => {
    customerTold = false;
    console.error(`Failed to notify customer about order ${orderId}`, err);
  });
  const told = customerTold ? "customer told" : "couldn't reach the customer";

  if (step === "preparing") {
    let rider = "";
    if (isDelivery) {
      // Call the rider now so they reach the shop as the food finishes.
      const job = await getJobForOrder(orderId);
      if (!job || job.status === "cancelled") {
        rider = `\n\n${await requestRider(vendor, orderId).catch((err) => {
          console.error(`Failed to request a rider for order ${orderId}`, err);
          return `I couldn't reach the riders. Open the order and tap "Request rider".`;
        })}`;
      }
    }
    return {
      changed: true,
      message: `👨‍🍳 Order #${orderId} is being prepared (${told}).${rider}`,
      next: { id: `ord_ready_${orderId}`, title: "✅ Order ready" },
    };
  }

  if (step === "ready") {
    if (isDelivery) await tellRiderOrderReady(orderId, vendor.businessName);
    const job = isDelivery ? await getJobForOrder(orderId) : undefined;
    return {
      changed: true,
      message: isDelivery
        ? `✅ Order #${orderId} is ready (${told}).${job?.riderPhone ? " Your rider has been told." : job?.status === "offered" ? " Still waiting for a rider to accept." : ""}`
        : `✅ Order #${orderId} is ready (${told} to come and collect). Tap below once they've collected it.`,
      next: isDelivery ? undefined : { id: `ord_done_${orderId}`, title: "🏁 Handed over" },
    };
  }

  return { changed: true, message: `🏁 Order #${orderId} is complete (${told}).` };
}

/** Sends the vendor the result of a one-tap action, with the next button if there is one. */
export async function replyToVendor(vendor: Vendor, result: ProgressResult): Promise<void> {
  if (result.next) {
    await sendInteractiveButtons(creds(vendor), vendor.adminPhone, result.message, [result.next]);
  } else {
    await sendText(creds(vendor), vendor.adminPhone, result.message);
  }
}
