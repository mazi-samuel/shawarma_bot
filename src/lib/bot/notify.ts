import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders, customers, orderItems, productVariants, products, riders } from "@/lib/db/schema";
import { sendText, sendInteractiveButtons } from "@/lib/whatsapp/client";
import { getJobForOrder } from "@/lib/bot/dispatch";
import type { Vendor } from "@/lib/vendor/vendor";
import { formatMoney, formatEta } from "@/lib/bot/messages";

async function getOrderWithCustomer(orderId: number) {
  const rows = await db
    .select({ order: orders, customer: customers })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(orders.id, orderId))
    .limit(1);
  return rows[0];
}

function creds(vendor: Vendor) {
  if (!vendor.whatsappPhoneNumberId || !vendor.whatsappToken) return null;
  return { phoneNumberId: vendor.whatsappPhoneNumberId, token: vendor.whatsappToken };
}

export async function notifyCustomerOrderPaid(vendor: Vendor, orderId: number): Promise<void> {
  const row = await getOrderWithCustomer(orderId);
  const credentials = creds(vendor);
  if (!row || !credentials) return;

  const eta = row.order.estimatedReadyAt
    ? formatEta(Math.ceil((row.order.estimatedReadyAt.getTime() - Date.now()) / 60000))
    : "shortly";

  const readyCopy = row.order.fulfillmentType === "delivery" ? "ready for delivery" : "ready for pickup";

  await sendText(
    credentials,
    row.customer.phoneNumber,
    `Payment received for order #${orderId}! ✅ Total: ${formatMoney(row.order.totalKobo, vendor.currency)}.\nWe're getting started — ${readyCopy} in about ${eta}. We'll message you again when it's ready.`
  );
}

function mapLink(vendor: Vendor): string {
  return vendor.pickupLat != null && vendor.pickupLng != null
    ? `\nhttps://maps.google.com/?q=${vendor.pickupLat},${vendor.pickupLng}`
    : "";
}

/** What a customer is told when the vendor finishes their order. It depends on how the order reaches them. */
async function readyMessage(vendor: Vendor, order: typeof orders.$inferSelect): Promise<string> {
  const id = order.id;
  if (order.fulfillmentType !== "delivery") {
    const where = vendor.pickupAddress ? `\n📍 ${vendor.businessName}\n${vendor.pickupAddress}${mapLink(vendor)}` : "";
    return `Order #${id} is ready for pickup! 🎉 Come on by.${where}`;
  }
  const job = await getJobForOrder(id);
  // No rider was requested, so the vendor is delivering it themselves.
  if (!job || job.status === "cancelled") return `Order #${id} is packed and on its way! 🚚`;
  if (job.status === "offered" || !job.riderPhone) {
    return `Order #${id} is ready! 🎉 We're waiting for a rider to collect it, and we'll tell you as soon as it's on its way. 🛵`;
  }
  const [rider] = await db.select().from(riders).where(eq(riders.phone, job.riderPhone)).limit(1);
  return `Order #${id} is ready! 🎉 ${rider?.name ?? "Your rider"} is collecting it now. 🛵`;
}

export async function notifyCustomerStatusChange(
  vendor: Vendor,
  orderId: number,
  status: "preparing" | "ready" | "completed"
): Promise<void> {
  const row = await getOrderWithCustomer(orderId);
  const credentials = creds(vendor);
  if (!row || !credentials) return;

  const copy: Record<string, () => string | Promise<string>> = {
    preparing: () => `Your order #${orderId} is now being prepared. 👨‍🍳`,
    ready: () => readyMessage(vendor, row.order),
    completed: () =>
      `Order #${orderId} marked complete. Thanks for ordering!${vendor.businessType === "goods" ? "" : " Hope you enjoyed it! 🌯"}`,
  };

  await sendText(credentials, row.customer.phoneNumber, await copy[status]!());
}

/** Pings the vendor's own admin number — the same number that manages orders/menu/FAQs by chatting with the bot. */
export async function notifyVendorNewOrder(vendor: Vendor, orderId: number): Promise<void> {
  const credentials = creds(vendor);
  if (!credentials) return;

  const row = await getOrderWithCustomer(orderId);
  if (!row) return;

  const items = await db
    .select({ quantity: orderItems.quantity, name: products.name, attributes: productVariants.attributes })
    .from(orderItems)
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(eq(orderItems.orderId, orderId));

  const lines = items
    .map((i) => {
      const label = (i.attributes as Record<string, string>)?.label;
      return `${i.quantity}x ${label ? `${i.name} (${label})` : i.name}`;
    })
    .join(", ");

  const fulfillmentLine =
    row.order.fulfillmentType === "delivery" ? `🚚 Deliver to: ${row.order.deliveryAddress}\n` : "🏪 Pickup\n";

  const start = vendor.businessType === "goods" ? "start packing" : "start cooking";
  const nextStep =
    row.order.fulfillmentType === "delivery"
      ? vendor.pickupAddress
        ? `Tap below when you ${start}. We'll call a rider for you then. 🛵`
        : `Tap below when you ${start}. To have riders collect orders, set a pickup address under menu → Settings.`
      : `Tap below when you ${start}, and we'll tell the customer.`;

  await sendInteractiveButtons(
    credentials,
    vendor.adminPhone,
    `🔔 New paid order #${orderId} from ${row.customer.name ?? row.customer.phoneNumber}\n${fulfillmentLine}${lines}\nTotal: ${formatMoney(row.order.totalKobo, vendor.currency)}\n\n${nextStep}`,
    [{ id: `ord_prep_${orderId}`, title: "🍳 Start preparing" }]
  );
}
