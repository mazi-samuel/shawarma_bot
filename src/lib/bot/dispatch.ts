// Rider dispatch. Riders chat with the PLATFORM's WhatsApp number: the operator
// adds them (`addrider`), they send "online" to receive jobs, and the first to
// accept an offer gets it. A vendor asks for a rider from their order detail.
//
// WhatsApp only lets us message someone who has written to us in the last 24
// hours, so offers go only to riders who are online AND recently heard from.
import { eq, and, gt, inArray, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { riders, deliveryJobs, orders, customers, vendors } from "@/lib/db/schema";
import { sendText, sendInteractiveButtons, type WhatsAppCredentials } from "@/lib/whatsapp/client";
import { creds as vendorCreds } from "@/lib/bot/conversation";
import { formatMoney } from "@/lib/bot/messages";
import { parseAmountKobo } from "@/lib/bot/conversation";
import {
  commissionKobo,
  commissionPercent,
  getBalanceKobo,
  recordTransaction,
  recentTransactions,
  initializeRiderTopUp,
  MIN_TOPUP_KOBO,
  MAX_TOPUP_KOBO,
} from "@/lib/billing/rider-wallet";
import type { Vendor } from "@/lib/vendor/vendor";

export type Rider = typeof riders.$inferSelect;
type DeliveryJob = typeof deliveryJobs.$inferSelect;

const WINDOW_MS = 23 * 60 * 60 * 1000;
const ACTIVE_JOB_STATUSES = ["accepted", "arrived", "picked_up"] as const;
export const DISPATCHABLE_ORDER_STATUSES = ["paid", "preparing", "ready"];

export function platformCreds(): WhatsAppCredentials {
  const phoneNumberId = process.env.PLATFORM_PHONE_NUMBER_ID;
  const token = process.env.PLATFORM_WHATSAPP_TOKEN;
  if (!phoneNumberId || !token) {
    throw new Error("PLATFORM_PHONE_NUMBER_ID / PLATFORM_WHATSAPP_TOKEN are not set");
  }
  return { phoneNumberId, token };
}

/** A failed message (closed 24h window, bad number) must not undo the job update that triggered it. */
async function notify(send: () => Promise<void>, what: string): Promise<void> {
  try {
    await send();
  } catch (err) {
    console.error(`Failed to ${what}`, err);
  }
}

export async function getJobForOrder(orderId: number): Promise<DeliveryJob | undefined> {
  const [job] = await db.select().from(deliveryJobs).where(eq(deliveryJobs.orderId, orderId)).limit(1);
  return job;
}

export async function getRider(phone: string): Promise<Rider | undefined> {
  const [rider] = await db
    .select()
    .from(riders)
    .where(and(eq(riders.phone, phone), eq(riders.isActive, true)))
    .limit(1);
  return rider;
}

async function activeJobFor(phone: string): Promise<DeliveryJob | undefined> {
  const [job] = await db
    .select()
    .from(deliveryJobs)
    .where(and(eq(deliveryJobs.riderPhone, phone), inArray(deliveryJobs.status, [...ACTIVE_JOB_STATUSES])))
    .limit(1);
  return job;
}

async function loadJob(jobId: number) {
  const [row] = await db
    .select({ job: deliveryJobs, order: orders, vendor: vendors, customer: customers })
    .from(deliveryJobs)
    .innerJoin(orders, eq(deliveryJobs.orderId, orders.id))
    .innerJoin(vendors, eq(deliveryJobs.vendorId, vendors.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(deliveryJobs.id, jobId))
    .limit(1);
  return row;
}

type JobDetails = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

function routeLines({ order, vendor }: JobDetails): string {
  const fee = order.deliveryFeeKobo;
  const platformFee = commissionKobo(fee);
  const money = (kobo: number) => formatMoney(kobo, vendor.currency);
  const earnings =
    platformFee > 0
      ? `💵 Delivery fee: ${money(fee)} (the vendor pays you)\n🏷️ Platform fee: ${money(platformFee)} (${commissionPercent()}%, from your balance)\n✅ You keep: ${money(fee - platformFee)}`
      : `💵 Delivery fee: ${money(fee)} (the vendor pays you)`;
  return `📍 Pickup: ${vendor.businessName}\n${vendor.pickupAddress}\n\n🏁 Drop-off:\n${order.deliveryAddress}\n\n${earnings}`;
}

async function sendOffer(riderPhone: string, details: JobDetails): Promise<void> {
  await sendInteractiveButtons(
    platformCreds(),
    riderPhone,
    `🛵 New delivery — order #${details.order.id}\n\n${routeLines(details)}`,
    [{ id: `job_accept_${details.job.id}`, title: "✅ Accept" }]
  );
}

/** Riders who are online, recently heard from and free; if a delivery fee is given, only those whose balance covers its platform fee. */
async function availableRiders(deliveryFeeKobo?: number): Promise<Rider[]> {
  const online = await db
    .select()
    .from(riders)
    .where(
      and(
        eq(riders.isActive, true),
        eq(riders.isOnline, true),
        gt(riders.lastSeenAt, new Date(Date.now() - WINDOW_MS))
      )
    );
  const busy = await db
    .select({ phone: deliveryJobs.riderPhone })
    .from(deliveryJobs)
    .where(inArray(deliveryJobs.status, [...ACTIVE_JOB_STATUSES]));
  const busyPhones = new Set(busy.map((b) => b.phone));
  const needed = deliveryFeeKobo === undefined ? 0 : commissionKobo(deliveryFeeKobo);
  return online.filter((r) => !busyPhones.has(r.phone) && r.balanceKobo >= needed);
}

/** Offers an open job to every free rider and returns how many actually received it. */
async function broadcast(jobId: number, exceptPhone?: string): Promise<number> {
  const details = await loadJob(jobId);
  if (!details) return 0;
  const targets = (await availableRiders(details.order.deliveryFeeKobo)).filter((r) => r.phone !== exceptPhone);
  const results = await Promise.allSettled(targets.map((r) => sendOffer(r.phone, details)));
  for (const r of results) if (r.status === "rejected") console.error("Failed to offer job", jobId, r.reason);
  return results.filter((r) => r.status === "fulfilled").length;
}

/** Vendor's "Request rider" button. Safe to tap again: an unclaimed job is simply offered again. */
export async function requestRider(vendor: Vendor, orderId: number): Promise<string> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)))
    .limit(1);
  if (!order || order.fulfillmentType !== "delivery" || !DISPATCHABLE_ORDER_STATUSES.includes(order.status)) {
    return "A rider can only be requested for a paid delivery order that isn't completed yet.";
  }
  if (!vendor.pickupAddress) {
    return `Riders need to know where to collect from. Type "menu" → Settings → Pickup address, then request again.`;
  }

  await db.insert(deliveryJobs).values({ orderId, vendorId: vendor.id }).onConflictDoNothing();
  // Re-open a job cancelled earlier (e.g. its rider was removed).
  await db
    .update(deliveryJobs)
    .set({ status: "offered", riderPhone: null, updatedAt: new Date() })
    .where(and(eq(deliveryJobs.orderId, orderId), eq(deliveryJobs.status, "cancelled")));

  const job = await getJobForOrder(orderId);
  if (!job) throw new Error(`No delivery job for order ${orderId}`);
  if (job.status === "delivered") return `Order #${orderId} has already been delivered.`;
  if (job.status !== "offered") return `A rider already has order #${orderId}.`;

  const sent = await broadcast(job.id);
  return sent === 0
    ? `No riders are free right now for order #${orderId}. Anyone who comes online will see it — or open the order and tap "Request rider" again.`
    : `🛵 Sent order #${orderId} to ${sent} rider${sent === 1 ? "" : "s"}. We'll message you when one accepts.`;
}

const RIDER_HELP = `Rider commands:\n• online — start receiving deliveries (send it at least once a day)\n• offline — stop receiving\n• jobs — your current delivery, or any waiting\n• release — give up a delivery before you've picked it up\n• balance — your balance and recent activity\n• topup 1000 — add money to your balance`;

export async function handleRiderMessage(rider: Rider, text: string): Promise<void> {
  const platform = platformCreds();
  const say = (body: string) => sendText(platform, rider.phone, body);
  const command = text.trim().toLowerCase();

  await db.update(riders).set({ lastSeenAt: new Date() }).where(eq(riders.phone, rider.phone));

  const action = /^job_(accept|arrived|picked|delivered)_(\d{1,9})$/.exec(command);
  if (action) {
    const jobId = Number(action[2]);
    if (action[1] === "accept") await acceptJob(rider, jobId);
    else await advanceJob(rider, jobId, action[1] === "arrived" ? "arrived" : action[1] === "picked" ? "picked_up" : "delivered");
    return;
  }

  if (command === "online") {
    await db.update(riders).set({ isOnline: true }).where(eq(riders.phone, rider.phone));
    const balance = await getBalanceKobo(rider.phone);
    await say(
      `✅ You're online. We'll send deliveries here. Send "offline" when you stop.\n\n💰 Balance: ${formatMoney(balance, "NGN")}. The platform fee (${commissionPercent()}% of each delivery fee) comes out of it, and you only get deliveries you can cover.${balance < MIN_TOPUP_KOBO ? `\nTop up to start earning: send topup 1000` : ""}`
    );
    await showJobs(rider);
  } else if (command === "offline") {
    await db.update(riders).set({ isOnline: false }).where(eq(riders.phone, rider.phone));
    await say(`You're offline. Send "online" when you're ready again.`);
  } else if (command === "jobs") {
    if (!(await showJobs(rider))) await say("No deliveries waiting right now.");
  } else if (command === "release") {
    await releaseJob(rider);
  } else if (command === "balance") {
    await showBalance(rider);
  } else if (/^topup(\s|$)/.test(command)) {
    await startTopUp(rider, command.slice(5));
  } else {
    await say(RIDER_HELP);
  }
}

async function showBalance(rider: Rider): Promise<void> {
  const balance = await getBalanceKobo(rider.phone);
  const recent = await recentTransactions(rider.phone);
  const label = { topup: "Top-up", commission: "Platform fee", adjustment: "Adjustment" } as const;
  const lines = recent.map((t) => {
    const sign = t.amountKobo < 0 ? "−" : "+";
    return `• ${label[t.kind]}: ${sign}${formatMoney(Math.abs(t.amountKobo), "NGN")}`;
  });
  await sendText(
    platformCreds(),
    rider.phone,
    `💰 Balance: ${formatMoney(balance, "NGN")}\n${lines.length ? `\nRecent:\n${lines.join("\n")}\n` : ""}\nThe platform fee is ${commissionPercent()}% of each delivery fee, taken when you tap Delivered. To add money, send topup 1000.`
  );
}

async function startTopUp(rider: Rider, rawAmount: string): Promise<void> {
  const say = (body: string) => sendText(platformCreds(), rider.phone, body);
  const amountKobo = parseAmountKobo(rawAmount.trim());
  if (amountKobo === null) {
    await say(`How much would you like to add? Send for example: topup 1000`);
    return;
  }
  if (amountKobo < MIN_TOPUP_KOBO || amountKobo > MAX_TOPUP_KOBO) {
    await say(`Top up between ${formatMoney(MIN_TOPUP_KOBO, "NGN")} and ${formatMoney(MAX_TOPUP_KOBO, "NGN")}.`);
    return;
  }
  const payment = await initializeRiderTopUp(rider.phone, amountKobo);
  await say(`Tap to pay ${formatMoney(amountKobo, "NGN")}:\n${payment.authorizationUrl}\n\nWe'll message you here the moment it's confirmed.`);
}

/** After a top-up: show the deliveries the rider can now cover. */
export async function offerWaitingJobs(phone: string): Promise<void> {
  const rider = await getRider(phone);
  if (rider?.isOnline) await showJobs(rider).catch((err) => console.error("Failed to show jobs after top-up", err));
}

/** Re-sends the rider's current delivery, or else the open offers. Returns false if there was nothing. */
async function showJobs(rider: Rider): Promise<boolean> {
  const current = await activeJobFor(rider.phone);
  if (current) {
    const details = await loadJob(current.id);
    if (details) await sendJobToRider(details);
    return true;
  }
  const open = await db
    .select({ id: deliveryJobs.id, feeKobo: orders.deliveryFeeKobo })
    .from(deliveryJobs)
    .innerJoin(orders, eq(deliveryJobs.orderId, orders.id))
    .where(and(eq(deliveryJobs.status, "offered"), inArray(orders.status, DISPATCHABLE_ORDER_STATUSES as ["paid"])))
    .orderBy(desc(deliveryJobs.createdAt))
    .limit(3);
  const balance = await getBalanceKobo(rider.phone);
  const affordable = open.filter((job) => commissionKobo(job.feeKobo) <= balance);
  for (const { id } of affordable) {
    const details = await loadJob(id);
    if (details) await sendOffer(rider.phone, details);
  }
  if (affordable.length < open.length) {
    await sendText(
      platformCreds(),
      rider.phone,
      `${open.length - affordable.length} waiting deliver${open.length - affordable.length === 1 ? "y needs" : "ies need"} a higher balance than your ${formatMoney(balance, "NGN")}. Send topup 1000 to add money.`
    );
  }
  return open.length > 0;
}

/** The accepted job, with contact numbers (withheld until someone commits to it) and the next-step button. */
async function sendJobToRider(details: JobDetails): Promise<void> {
  const { job, order, vendor, customer } = details;
  const next =
    job.status === "picked_up"
      ? { id: `job_delivered_${job.id}`, title: "✅ Delivered" }
      : job.status === "arrived"
        ? { id: `job_picked_${job.id}`, title: "📦 Picked up" }
        : { id: `job_arrived_${job.id}`, title: "📍 I've arrived" };
  await sendInteractiveButtons(
    platformCreds(),
    job.riderPhone!,
    `Order #${order.id}\n\n${routeLines(details)}\n\nVendor: +${vendor.adminPhone}\nCustomer: ${customer.name ?? "Customer"} +${customer.phoneNumber}`,
    [next]
  );
}

async function acceptJob(rider: Rider, jobId: number): Promise<void> {
  const platform = platformCreds();
  const say = (body: string) => sendText(platform, rider.phone, body);

  const existing = await activeJobFor(rider.phone);
  if (existing && existing.id !== jobId) {
    await say(`Finish your current delivery first — send "jobs" to see it.`);
    return;
  }

  const details = await loadJob(jobId);
  if (!details || !DISPATCHABLE_ORDER_STATUSES.includes(details.order.status)) {
    await say("That delivery is no longer needed.");
    return;
  }

  const needed = commissionKobo(details.order.deliveryFeeKobo);
  const balance = await getBalanceKobo(rider.phone);
  if (balance < needed) {
    await say(
      `You need at least ${formatMoney(needed, "NGN")} in your balance to take this delivery (the platform fee). Yours is ${formatMoney(balance, "NGN")}. Send topup 1000 to add money.`
    );
    return;
  }

  // Conditional update: when two riders tap Accept together, only one wins.
  const claimed = await db
    .update(deliveryJobs)
    .set({ status: "accepted", riderPhone: rider.phone, updatedAt: new Date() })
    .where(and(eq(deliveryJobs.id, jobId), eq(deliveryJobs.status, "offered")))
    .returning();
  if (claimed.length === 0) {
    if (existing) await sendJobToRider(details);
    else await say("Sorry, another rider already took that one.");
    return;
  }

  const { order, vendor, customer } = details;
  await sendJobToRider({ ...details, job: claimed[0]! });
  await notify(
    () =>
      sendText(
        vendorCreds(vendor),
        vendor.adminPhone,
        `🛵 ${rider.name} (+${rider.phone}) accepted order #${order.id} and is on the way to collect it. Delivery fee to pay them: ${formatMoney(order.deliveryFeeKobo, vendor.currency)}.`
      ),
    "tell vendor a rider accepted"
  );
  await notify(
    () =>
      sendText(
        vendorCreds(vendor),
        customer.phoneNumber,
        `🛵 A rider has been assigned to order #${order.id}: ${rider.name}, +${rider.phone}.`
      ),
    "tell customer a rider was assigned"
  );
}

const JOB_STEP_FROM = {
  arrived: ["accepted"],
  picked_up: ["accepted", "arrived"],
  delivered: ["picked_up"],
} as const;

async function advanceJob(rider: Rider, jobId: number, to: "arrived" | "picked_up" | "delivered"): Promise<void> {
  const updated = await db
    .update(deliveryJobs)
    .set({ status: to, updatedAt: new Date() })
    .where(
      and(
        eq(deliveryJobs.id, jobId),
        eq(deliveryJobs.riderPhone, rider.phone),
        inArray(deliveryJobs.status, [...JOB_STEP_FROM[to]])
      )
    )
    .returning();
  const details = updated.length ? await loadJob(jobId) : undefined;
  if (!details) {
    await sendText(platformCreds(), rider.phone, `That step doesn't apply any more. Send "jobs" to see where you are.`);
    return;
  }

  const { order, vendor, customer } = details;
  const vendorSay = (body: string) => sendText(vendorCreds(vendor), vendor.adminPhone, body);
  const customerSay = (body: string) => sendText(vendorCreds(vendor), customer.phoneNumber, body);

  if (to === "arrived") {
    const foodReady = order.status === "ready";
    await sendJobToRider(details);
    if (!foodReady) {
      await notify(
        () => sendText(platformCreds(), rider.phone, `⏳ Order #${order.id} isn't marked ready yet. We'll message you the moment ${vendor.businessName} says it is.`),
        "tell rider the food is not ready"
      );
    }
    await notify(
      () =>
        foodReady
          ? vendorSay(`📍 ${rider.name} has arrived to collect order #${order.id}.`)
          : sendInteractiveButtons(
              vendorCreds(vendor),
              vendor.adminPhone,
              `📍 ${rider.name} has arrived to collect order #${order.id}, but it isn't marked ready yet.`,
              [order.status === "paid" ? { id: `ord_prep_${order.id}`, title: "🍳 Start preparing" } : { id: `ord_ready_${order.id}`, title: "✅ Order ready" }]
            ),
      "tell vendor the rider arrived"
    );
    await notify(
      () => customerSay(`📍 ${rider.name} has arrived at ${vendor.businessName} to collect order #${order.id}.`),
      "tell customer the rider arrived"
    );
    return;
  }

  // The rider's progress drives the order status, so the vendor doesn't have to.
  await db
    .update(orders)
    .set({ status: to === "picked_up" ? "ready" : "completed", updatedAt: new Date() })
    .where(and(eq(orders.id, order.id), inArray(orders.status, DISPATCHABLE_ORDER_STATUSES as ["paid"])));

  const picked = to === "picked_up";
  if (picked) await sendJobToRider(details);
  else await sendText(platformCreds(), rider.phone, await deliveredMessage(rider, details));

  await notify(
    () => vendorSay(picked ? `📦 ${rider.name} picked up order #${order.id}.` : `✅ ${rider.name} delivered order #${order.id}.`),
    "update vendor on delivery"
  );
  await notify(
    () =>
      customerSay(
        picked
          ? `🚚 Order #${order.id} is on its way with ${rider.name} (+${rider.phone}).`
          : `✅ Order #${order.id} has been delivered. Thanks for ordering!`
      ),
    "update customer on delivery"
  );
}

/** Takes the platform fee for a finished delivery, then builds the rider's thank-you with their new balance. */
async function deliveredMessage(rider: Rider, { job, order }: JobDetails): Promise<string> {
  const thanks = `✅ Order #${order.id} delivered. Thank you!`;
  const fee = commissionKobo(order.deliveryFeeKobo);
  if (fee === 0) return thanks;
  let balance = await recordTransaction(rider.phone, "commission", -fee, { jobId: job.id }).catch((err) => {
    console.error(`Failed to take the platform fee for job ${job.id}`, err);
    return null;
  });
  balance ??= await getBalanceKobo(rider.phone);
  const low = balance < MIN_TOPUP_KOBO ? `\n⚠️ Your balance is low. Send topup 1000 to keep receiving deliveries.` : "";
  return `${thanks}\n🏷️ Platform fee: ${formatMoney(fee, "NGN")}. Balance: ${formatMoney(balance, "NGN")}.${low}`;
}

/** Tells the rider holding an order that the vendor has just finished it. */
export async function tellRiderOrderReady(orderId: number, businessName: string): Promise<void> {
  const job = await getJobForOrder(orderId);
  if (!job?.riderPhone || (job.status !== "accepted" && job.status !== "arrived")) return;
  await notify(
    () => sendText(platformCreds(), job.riderPhone!, `🍽️ Order #${orderId} is ready for collection at ${businessName}.`),
    "tell rider the order is ready"
  );
}

async function releaseJob(rider: Rider): Promise<void> {
  const say = (body: string) => sendText(platformCreds(), rider.phone, body);
  const job = await activeJobFor(rider.phone);
  if (!job) {
    await say("You don't have a delivery to release.");
    return;
  }
  if (job.status === "picked_up") {
    await say("You've already picked that order up — please deliver it, or contact the vendor.");
    return;
  }
  const released = await reopenJob(job.id);
  if (!released) return;
  await say(`Released order #${job.orderId}.`);
  await broadcast(job.id, rider.phone);
}

/** Puts a job back up for grabs and warns the vendor that their rider is gone. */
async function reopenJob(jobId: number): Promise<boolean> {
  const updated = await db
    .update(deliveryJobs)
    .set({ status: "offered", riderPhone: null, updatedAt: new Date() })
    .where(and(eq(deliveryJobs.id, jobId), inArray(deliveryJobs.status, [...ACTIVE_JOB_STATUSES])))
    .returning();
  const details = updated.length ? await loadJob(jobId) : undefined;
  if (!details) return false;
  await notify(
    () =>
      sendText(
        vendorCreds(details.vendor),
        details.vendor.adminPhone,
        `⚠️ The rider for order #${details.order.id} can no longer take it. We're offering it to others — open the order and tap "Request rider" if nobody accepts.`
      ),
    "tell vendor a job was reopened"
  );
  return true;
}

export async function addRider(phone: string, name: string): Promise<void> {
  await db
    .insert(riders)
    .values({ phone, name })
    .onConflictDoUpdate({ target: riders.phone, set: { name, isActive: true } });
}

/** Operator adjustment: positive adds credit (a bonus or a cash top-up), negative corrects. Returns the new balance. */
export async function adjustRiderBalance(phone: string, amountKobo: number): Promise<number | null> {
  return recordTransaction(phone, "adjustment", amountKobo);
}

export async function removeRider(phone: string): Promise<boolean> {
  const removed = await db
    .update(riders)
    .set({ isActive: false, isOnline: false })
    .where(and(eq(riders.phone, phone), eq(riders.isActive, true)))
    .returning();
  if (removed.length === 0) return false;
  const job = await activeJobFor(phone);
  if (job && (await reopenJob(job.id))) await broadcast(job.id);
  return true;
}

export async function listRiderSummaries(): Promise<string[]> {
  const all = await db.select().from(riders).where(eq(riders.isActive, true));
  const free = new Set((await availableRiders()).map((r) => r.phone));
  const lines = await Promise.all(
    all.map(async (r) => {
      const job = await activeJobFor(r.phone);
      const status = job ? `on order #${job.orderId}` : free.has(r.phone) ? "online ✅" : "offline";
      return `• ${r.name} (+${r.phone}) — ${status} — balance ${formatMoney(r.balanceKobo, "NGN")}`;
    })
  );
  return lines;
}
