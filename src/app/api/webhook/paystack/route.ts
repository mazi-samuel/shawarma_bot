import { NextRequest, NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders, productVariants, orderItems, customers, conversationState, vendors, processedMessages } from "@/lib/db/schema";
import { verifyPaystackSignature, verifyTransaction } from "@/lib/paystack/client";
import { notifyCustomerOrderPaid, notifyVendorNewOrder } from "@/lib/bot/notify";
import { extendSubscriptionDays, applyTopUp, SUBSCRIPTION_PLANS, type SubscriptionPlanId } from "@/lib/billing/subscription";
import { sendText } from "@/lib/whatsapp/client";
import { deductStock } from "@/lib/bot/reports";
import { formatMoney } from "@/lib/bot/messages";
import { recordTransaction } from "@/lib/billing/rider-wallet";
import { platformCreds, offerWaitingJobs } from "@/lib/bot/dispatch";

// ONE webhook, configured once in the PLATFORM's own Paystack dashboard —
// every vendor's order payment (via their subaccount split) and every
// subscription payment (platform revenue) land here, since both run through
// the platform's single master Paystack account. Distinguished by
// `metadata.type` set at initializeTransaction time (see state-machine.ts
// checkout() for orders, billing/subscription.ts initializeSubscriptionPayment
// for subscriptions).

export async function POST(req: NextRequest) {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return new NextResponse("Paystack not configured", { status: 500 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-paystack-signature");

  if (!verifyPaystackSignature(rawBody, signature, secretKey)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  const event = JSON.parse(rawBody);
  if (event.event !== "charge.success") {
    return NextResponse.json({ received: true });
  }

  const reference: string = event.data.reference;

  // Re-verify server-side rather than trusting the webhook body directly.
  const verified = await verifyTransaction(secretKey, reference);
  if (verified.status !== "success") {
    return NextResponse.json({ received: true });
  }

  const metadata = (verified.metadata ?? {}) as Record<string, unknown>;

  if (metadata.type === "subscription") {
    await once(`paystack:${reference}`, () => handleSubscriptionPayment(metadata, verified.amountKobo));
    return NextResponse.json({ received: true });
  }

  if (metadata.type === "rider_topup") {
    await once(`paystack:${reference}`, () => handleRiderTopUp(reference, metadata, verified.amountKobo));
    return NextResponse.json({ received: true });
  }

  await handleOrderPayment(reference, verified.amountKobo);
  return NextResponse.json({ received: true });
}

async function handleRiderTopUp(reference: string, metadata: Record<string, unknown>, paidKobo: number): Promise<void> {
  const phone = typeof metadata.riderPhone === "string" ? metadata.riderPhone : "";
  const balance = await recordTransaction(phone, "topup", paidKobo, { reference });
  if (balance === null) return; // unknown rider, or this payment was already credited
  await sendText(
    platformCreds(),
    phone,
    `✅ ${formatMoney(paidKobo, "NGN")} added. Your balance is ${formatMoney(balance, "NGN")}.`
  ).catch(logFailure("confirm rider top-up"));
  await offerWaitingJobs(phone);
}

/**
 * Paystack redelivers webhooks; running a subscription extension twice would
 * give away free time. The claim is released if the work fails, so the retry
 * can succeed.
 */
async function once(key: string, work: () => Promise<void>): Promise<void> {
  const claimed = await db.insert(processedMessages).values({ messageId: key.slice(0, 100) }).onConflictDoNothing().returning();
  if (claimed.length === 0) return;
  try {
    await work();
  } catch (err) {
    await db.delete(processedMessages).where(eq(processedMessages.messageId, key.slice(0, 100)));
    throw err;
  }
}

/** The payment is already recorded, so a failed chat notification must not fail the webhook. */
function logFailure(what: string) {
  return (err: unknown) => console.error(`Failed to ${what}`, err);
}

async function handleSubscriptionPayment(metadata: Record<string, unknown>, paidKobo: number): Promise<void> {
  const vendorId = Number(metadata.vendorId);
  if (!Number.isFinite(vendorId)) return;

  let updated;
  let paidFor: string;
  if (metadata.plan === "topup") {
    const result = await applyTopUp(vendorId, paidKobo);
    updated = result.vendor;
    const credit = updated.subscriptionCreditKobo;
    paidFor = `${formatMoney(paidKobo, "NGN")} (${result.days} day${result.days === 1 ? "" : "s"} added${credit ? `, ${formatMoney(credit, "NGN")} kept as credit` : ""})`;
  } else {
    const plan = SUBSCRIPTION_PLANS[metadata.plan as SubscriptionPlanId];
    if (!plan) return;
    updated = await extendSubscriptionDays(vendorId, plan.durationDays);
    paidFor = `the ${plan.label} plan`;
  }

  if (updated.whatsappPhoneNumberId && updated.whatsappToken && updated.subscriptionExpiresAt) {
    await sendText(
      { phoneNumberId: updated.whatsappPhoneNumberId, token: updated.whatsappToken },
      updated.adminPhone,
      `✅ Payment received for ${paidFor}. Your subscription is now active until ${updated.subscriptionExpiresAt.toLocaleDateString("en-NG")}.`
    ).catch(logFailure("confirm subscription to vendor"));
  }
}

async function handleOrderPayment(reference: string, paidAmountKobo: number): Promise<void> {
  const [order] = await db.select().from(orders).where(eq(orders.paystackReference, reference)).limit(1);
  if (!order || (order.status !== "awaiting_payment" && order.status !== "cancelled")) {
    // Already processed, unknown order, or a duplicate webhook delivery.
    return;
  }

  const [vendor] = await db.select().from(vendors).where(eq(vendors.id, order.vendorId)).limit(1);
  if (!vendor) return;

  // The payment link stays usable after a chat "cancel", so money can still
  // arrive for a cancelled order. Never swallow that silently.
  if (order.status === "cancelled") {
    await once(`paystack:${reference}`, async () => {
      if (!vendor.whatsappPhoneNumberId || !vendor.whatsappToken) return;
      await sendText(
        { phoneNumberId: vendor.whatsappPhoneNumberId, token: vendor.whatsappToken },
        vendor.adminPhone,
        `⚠️ Order #${order.id} was cancelled, but a payment of ${(paidAmountKobo / 100).toFixed(2)} just came in for it. Please contact the customer to fulfil or refund it.`
      );
    });
    return;
  }

  // Never mark an order paid for less than what the customer was actually
  // quoted (subtotal + Paystack's fee) — protects against a short or
  // tampered payment silently completing an order. Leaves the order in
  // awaiting_payment and pings the vendor's admin phone for manual review
  // rather than guessing what to do with a partial payment.
  if (order.amountChargedKobo != null && paidAmountKobo < order.amountChargedKobo) {
    console.error(
      `Order ${order.id} paid ${paidAmountKobo} but expected ${order.amountChargedKobo} — leaving unpaid for manual review`
    );
    if (vendor.whatsappPhoneNumberId && vendor.whatsappToken) {
      await sendText(
        { phoneNumberId: vendor.whatsappPhoneNumberId, token: vendor.whatsappToken },
        vendor.adminPhone,
        `⚠️ Order #${order.id}: received a payment of ${(paidAmountKobo / 100).toFixed(2)} but expected ${(order.amountChargedKobo / 100).toFixed(2)}. Not marking as paid — please review manually before preparing this order.`
      ).catch(logFailure("report underpayment"));
    }
    return;
  }

  const lines = await db
    .select({ prepMinutes: productVariants.prepMinutes })
    .from(orderItems)
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .where(eq(orderItems.orderId, order.id));

  const etaMinutes = lines.reduce((max, l) => Math.max(max, l.prepMinutes), 0);
  const estimatedReadyAt = new Date(Date.now() + etaMinutes * 60_000);

  // Conditional update: only one of two concurrent deliveries gets to notify.
  const marked = await db
    .update(orders)
    .set({ status: "paid", estimatedReadyAt, updatedAt: new Date() })
    .where(and(eq(orders.id, order.id), eq(orders.status, "awaiting_payment")))
    .returning({ id: orders.id });
  if (marked.length === 0) return;

  // Free the customer's chat back up now that checkout is done, so the next
  // message they send goes to the main menu instead of a stale "awaiting
  // payment" prompt.
  const [customer] = await db.select().from(customers).where(eq(customers.id, order.customerId)).limit(1);
  if (customer) {
    await db
      .update(conversationState)
      .set({ step: "idle", context: {}, updatedAt: new Date() })
      .where(
        and(eq(conversationState.vendorId, vendor.id), eq(conversationState.phoneNumber, customer.phoneNumber))
      );
  }

  await notifyCustomerOrderPaid(vendor, order.id).catch(logFailure("notify customer of payment"));
  await notifyVendorNewOrder(vendor, order.id).catch(logFailure("notify vendor of new order"));

  const warnings = await deductStock(order.id).catch((err) => {
    logFailure(`update stock for order ${order.id}`)(err);
    return [];
  });
  if (warnings.length && vendor.whatsappPhoneNumberId && vendor.whatsappToken) {
    await sendText(
      { phoneNumberId: vendor.whatsappPhoneNumberId, token: vendor.whatsappToken },
      vendor.adminPhone,
      warnings.join("\n")
    ).catch(logFailure("warn vendor about stock"));
  }
}
