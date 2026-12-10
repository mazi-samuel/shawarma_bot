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
import type { Vendor } from "@/lib/vendor/vendor";

export type Rider = typeof riders.$inferSelect;
type DeliveryJob = typeof deliveryJobs.$inferSelect;

const WINDOW_MS = 23 * 60 * 60 * 1000;
const ACTIVE_JOB_STATUSES = ["accepted", "picked_up"] as const;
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
  return `📍 Pickup: ${vendor.businessName}\n${vendor.pickupAddress}\n\n🏁 Drop-off:\n${order.deliveryAddress}\n\n💵 Delivery fee: ${formatMoney(order.deliveryFeeKobo, vendor.currency)} (paid by the vendor)`;
}

async function sendOffer(riderPhone: string, details: JobDetails): Promise<void> {
  await sendInteractiveButtons(
    platformCreds(),
    riderPhone,
    `🛵 New delivery — order #${details.order.id}\n\n${routeLines(details)}`,
    [{ id: `job_accept_${details.job.id}`, title: "✅ Accept" }]
  );
}

async function availableRiders(): Promise<Rider[]> {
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
  return online.filter((r) => !busyPhones.has(r.phone));
}

/** Offers an open job to every free rider and returns how many actually received it. */
async function broadcast(jobId: number, exceptPhone?: string): Promise<number> {
  const details = await loadJob(jobId);
  if (!details) return 0;
  const targets = (await availableRiders()).filter((r) => r.phone !== exceptPhone);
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

const RIDER_HELP = `Rider commands:\n• online — start receiving deliveries (send it at least once a day)\n• offline — stop receiving\n• jobs — your current delivery, or any waiting\n• release — give up a delivery before you've picked it up`;

export async function handleRiderMessage(rider: Rider, text: string): Promise<void> {
  const platform = platformCreds();
  const say = (body: string) => sendText(platform, rider.phone, body);
  const command = text.trim().toLowerCase();

  await db.update(riders).set({ lastSeenAt: new Date() }).where(eq(riders.phone, rider.phone));

  const action = /^job_(accept|picked|delivered)_(\d{1,9})$/.exec(command);
  if (action) {
    const jobId = Number(action[2]);
    if (action[1] === "accept") await acceptJob(rider, jobId);
    else await advanceJob(rider, jobId, action[1] === "picked" ? "picked_up" : "delivered");
    return;
  }

  if (command === "online") {
    await db.update(riders).set({ isOnline: true }).where(eq(riders.phone, rider.phone));
    await say(`✅ You're online. We'll send deliveries here. Send "offline" when you stop.`);
    await showJobs(rider);
  } else if (command === "offline") {
    await db.update(riders).set({ isOnline: false }).where(eq(riders.phone, rider.phone));
    await say(`You're offline. Send "online" when you're ready again.`);
  } else if (command === "jobs") {
    if (!(await showJobs(rider))) await say("No deliveries waiting right now.");
  } else if (command === "release") {
    await releaseJob(rider);
  } else {
    await say(RIDER_HELP);
  }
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
    .select({ id: deliveryJobs.id })
    .from(deliveryJobs)
    .innerJoin(orders, eq(deliveryJobs.orderId, orders.id))
    .where(and(eq(deliveryJobs.status, "offered"), inArray(orders.status, DISPATCHABLE_ORDER_STATUSES as ["paid"])))
    .orderBy(desc(deliveryJobs.createdAt))
    .limit(3);
  for (const { id } of open) {
    const details = await loadJob(id);
    if (details) await sendOffer(rider.phone, details);
  }
  return open.length > 0;
}

/** The accepted job, with contact numbers (withheld until someone commits to it) and the next-step button. */
async function sendJobToRider(details: JobDetails): Promise<void> {
  const { job, order, vendor, customer } = details;
  const picked = job.status === "picked_up";
  await sendInteractiveButtons(
    platformCreds(),
    job.riderPhone!,
    `Order #${order.id}\n\n${routeLines(details)}\n\nVendor: +${vendor.adminPhone}\nCustomer: ${customer.name ?? "Customer"} +${customer.phoneNumber}`,
    [
      picked
        ? { id: `job_delivered_${job.id}`, title: "✅ Delivered" }
        : { id: `job_picked_${job.id}`, title: "📦 Picked up" },
    ]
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

async function advanceJob(rider: Rider, jobId: number, to: "picked_up" | "delivered"): Promise<void> {
  const from = to === "picked_up" ? "accepted" : "picked_up";
  const updated = await db
    .update(deliveryJobs)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(deliveryJobs.id, jobId), eq(deliveryJobs.riderPhone, rider.phone), eq(deliveryJobs.status, from)))
    .returning();
  const details = updated.length ? await loadJob(jobId) : undefined;
  if (!details) {
    await sendText(platformCreds(), rider.phone, `That step doesn't apply any more. Send "jobs" to see where you are.`);
    return;
  }

  const { order, vendor, customer } = details;
  // The rider's progress drives the order status, so the vendor doesn't have to.
  await db
    .update(orders)
    .set({ status: to === "picked_up" ? "ready" : "completed", updatedAt: new Date() })
    .where(and(eq(orders.id, order.id), inArray(orders.status, DISPATCHABLE_ORDER_STATUSES as ["paid"])));

  const picked = to === "picked_up";
  if (picked) await sendJobToRider(details);
  else await sendText(platformCreds(), rider.phone, `✅ Order #${order.id} delivered. Thank you!`);

  await notify(
    () =>
      sendText(
        vendorCreds(vendor),
        vendor.adminPhone,
        picked ? `📦 ${rider.name} picked up order #${order.id}.` : `✅ ${rider.name} delivered order #${order.id}.`
      ),
    "update vendor on delivery"
  );
  await notify(
    () =>
      sendText(
        vendorCreds(vendor),
        customer.phoneNumber,
        picked
          ? `🚚 Order #${order.id} is on its way with ${rider.name} (+${rider.phone}).`
          : `✅ Order #${order.id} has been delivered. Thanks for ordering!`
      ),
    "update customer on delivery"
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
      return `• ${r.name} (+${r.phone}) — ${status}`;
    })
  );
  return lines;
}
