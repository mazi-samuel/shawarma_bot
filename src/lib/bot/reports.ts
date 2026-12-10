// The vendor's "Reports" menu: sales summaries, order history, best sellers and
// stock. Everything covers orders taken through the bot only.
import { eq, and, inArray, desc, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders, orderItems, productVariants, products } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { sendText, sendInteractiveList } from "@/lib/whatsapp/client";
import { creds, setState, truncate, paginateRows, parsePage } from "@/lib/bot/conversation";
import { formatMoney } from "@/lib/bot/messages";
import { getAllProducts, variantDisplayName } from "@/lib/bot/menu-flow";

/** Statuses that mean the customer has paid. */
const SOLD_STATUSES = ["paid", "preparing", "ready", "completed"] as const;
const LOW_STOCK = 3;
const MAX_STOCK = 1_000_000;

export interface ReportsContext {
  history?: "completed" | "cancelled";
  stockVariantId?: number;
}

export const REPORT_STEPS = [
  "admin_reports_menu",
  "admin_history_list",
  "admin_stock_list",
  "admin_awaiting_stock_count",
] as const;

export async function openReports(vendor: Vendor): Promise<void> {
  await setState(vendor.id, vendor.adminPhone, "admin_reports_menu", {});
  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: "Which report?",
    buttonLabel: "Choose",
    sections: [
      {
        title: "Reports",
        rows: [
          { id: "rep_today", title: "💰 Sales today" },
          { id: "rep_week", title: "📅 Last 7 days" },
          { id: "rep_month", title: "🗓️ This month" },
          { id: "rep_completed", title: "✅ Completed orders" },
          { id: "rep_cancelled", title: "❌ Cancelled orders" },
          { id: "rep_best", title: "🏆 Best sellers", description: "Last 30 days" },
          { id: "rep_stock", title: "📦 Stock", description: "View or update quantities" },
        ],
      },
    ],
  });
}

export async function handleReportsMessage(
  vendor: Vendor,
  step: (typeof REPORT_STEPS)[number],
  text: string,
  context: ReportsContext
): Promise<void> {
  const phone = vendor.adminPhone;

  // Report choices stay tappable from any screen in this section.
  switch (text) {
    case "rep_today":
      return sendSales(vendor, "today");
    case "rep_week":
      return sendSales(vendor, "week");
    case "rep_month":
      return sendSales(vendor, "month");
    case "rep_completed":
    case "rep_cancelled": {
      const history = text === "rep_completed" ? "completed" : "cancelled";
      await setState(vendor.id, phone, "admin_history_list", { history });
      return sendHistory(vendor, history);
    }
    case "rep_best":
      return sendBestSellers(vendor);
    case "rep_stock":
      await setState(vendor.id, phone, "admin_stock_list", {});
      return sendStockList(vendor);
  }

  if (step === "admin_history_list" && context.history) {
    const match = /^hist_(\d{1,9})$/.exec(text);
    if (match) return sendPastOrder(vendor, Number(match[1]));
    return sendHistory(vendor, context.history, parsePage(text) ?? 0);
  }

  if (step === "admin_stock_list") {
    const match = /^stock_(\d{1,9})$/.exec(text);
    if (match) return askStockCount(vendor, Number(match[1]));
    return sendStockList(vendor, parsePage(text) ?? 0);
  }

  if (step === "admin_awaiting_stock_count" && context.stockVariantId) {
    return saveStockCount(vendor, context.stockVariantId, text);
  }

  return openReports(vendor);
}

/** Start of the period in the vendor's own timezone, so "today" means their today. */
function periodStart(vendor: Vendor, period: "today" | "week" | "month") {
  const unit = period === "month" ? "month" : "day";
  const back = period === "week" ? sql`interval '6 days'` : sql`interval '0'`;
  return sql`(date_trunc(${unit}::text, now() at time zone ${vendor.timezone}::text) - ${back}) at time zone ${vendor.timezone}::text`;
}

async function sendSales(vendor: Vendor, period: "today" | "week" | "month"): Promise<void> {
  const rows = await db
    .select({
      status: orders.status,
      count: sql<number>`count(*)::int`,
      total: sql<string>`coalesce(sum(${orders.totalKobo}), 0)`,
      delivery: sql<string>`coalesce(sum(${orders.deliveryFeeKobo}), 0)`,
    })
    .from(orders)
    .where(and(eq(orders.vendorId, vendor.id), gte(orders.createdAt, periodStart(vendor, period))))
    .groupBy(orders.status);

  const sold = rows.filter((r) => (SOLD_STATUSES as readonly string[]).includes(r.status));
  const count = sold.reduce((n, r) => n + r.count, 0);
  const total = sold.reduce((n, r) => n + Number(r.total), 0);
  const delivery = sold.reduce((n, r) => n + Number(r.delivery), 0);
  const countOf = (status: string) => rows.find((r) => r.status === status)?.count ?? 0;
  const money = (kobo: number) => formatMoney(kobo, vendor.currency);
  const title = { today: "Sales today", week: "Sales, last 7 days", month: "Sales this month" }[period];

  await sendText(
    creds(vendor),
    vendor.adminPhone,
    [
      `📊 ${title}`,
      `Paid orders: ${count}`,
      `Item sales: ${money(total - delivery)}`,
      `Delivery fees: ${money(delivery)}`,
      `Total received: ${money(total)}`,
      `Average order: ${money(count ? Math.round(total / count) : 0)}`,
      ``,
      `Completed: ${countOf("completed")} · In progress: ${count - countOf("completed")}`,
      `Awaiting payment: ${countOf("awaiting_payment")} · Cancelled: ${countOf("cancelled")}`,
      ``,
      `Bot orders only. Delivery fees include what you owe your riders.`,
    ].join("\n")
  );
  await openReports(vendor);
}

async function sendHistory(vendor: Vendor, status: "completed" | "cancelled", page = 0): Promise<void> {
  const list = await db
    .select()
    .from(orders)
    .where(and(eq(orders.vendorId, vendor.id), eq(orders.status, status)))
    .orderBy(desc(orders.createdAt))
    .limit(200);

  if (list.length === 0) {
    await sendText(creds(vendor), vendor.adminPhone, `No ${status} orders yet.`);
    return openReports(vendor);
  }

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: status === "completed" ? "Completed orders, newest first:" : "Cancelled orders, newest first:",
    buttonLabel: "Pick an order",
    sections: [
      {
        title: "Orders",
        rows: paginateRows(
          list.map((o) => ({
            id: `hist_${o.id}`,
            title: `Order #${o.id}`,
            description: truncate(
              `${o.createdAt.toLocaleDateString("en-NG", { timeZone: vendor.timezone })} · ${formatMoney(o.totalKobo, vendor.currency)}`,
              72
            ),
          })),
          page
        ),
      },
    ],
  });
}

async function orderLines(orderId: number) {
  return db
    .select({
      quantity: orderItems.quantity,
      unitPriceKobo: orderItems.unitPriceKobo,
      name: products.name,
      attributes: productVariants.attributes,
      variantId: productVariants.id,
    })
    .from(orderItems)
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(eq(orderItems.orderId, orderId));
}

const displayName = (line: { name: string; attributes: unknown }) =>
  variantDisplayName(line.name, { attributes: line.attributes as Record<string, string> });

async function sendPastOrder(vendor: Vendor, orderId: number): Promise<void> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)))
    .limit(1);
  if (!order) {
    await sendText(creds(vendor), vendor.adminPhone, "That order wasn't found.");
    return openReports(vendor);
  }
  const lines = (await orderLines(order.id))
    .map((l) => `${l.quantity}x ${displayName(l)} — ${formatMoney(l.unitPriceKobo * l.quantity, vendor.currency)}`)
    .join("\n");
  const fulfillment = order.fulfillmentType === "delivery" ? `🚚 ${order.deliveryAddress}` : "🏪 Pickup";
  await sendText(
    creds(vendor),
    vendor.adminPhone,
    `Order #${order.id} — ${order.status}\n${order.createdAt.toLocaleString("en-NG", { timeZone: vendor.timezone })}\n${fulfillment}\n${lines}\nTotal: ${formatMoney(order.totalKobo, vendor.currency)}`
  );
}

async function sendBestSellers(vendor: Vendor): Promise<void> {
  const sold = sql<number>`sum(${orderItems.quantity})::int`;
  const top = await db
    .select({
      name: products.name,
      attributes: productVariants.attributes,
      sold,
      revenue: sql<string>`sum(${orderItems.quantity} * ${orderItems.unitPriceKobo})`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(
      and(
        eq(orders.vendorId, vendor.id),
        inArray(orders.status, [...SOLD_STATUSES]),
        gte(orders.createdAt, sql`now() - interval '30 days'`)
      )
    )
    .groupBy(productVariants.id, products.name, productVariants.attributes)
    .orderBy(desc(sold))
    .limit(10);

  await sendText(
    creds(vendor),
    vendor.adminPhone,
    top.length === 0
      ? "No sales in the last 30 days yet."
      : `🏆 Best sellers, last 30 days\n${top
          .map((t, i) => `${i + 1}. ${displayName(t)} — ${t.sold} sold, ${formatMoney(Number(t.revenue), vendor.currency)}`)
          .join("\n")}`
  );
  await openReports(vendor);
}

function stockLabel(stock: number | null): string {
  if (stock === null) return "Not tracked";
  if (stock === 0) return "Sold out";
  return `${stock} left${stock <= LOW_STOCK ? " ⚠️" : ""}`;
}

async function sendStockList(vendor: Vendor, page = 0): Promise<void> {
  const items = await getAllProducts(vendor.id);
  const rows = items.flatMap((item) =>
    item.variants.map((v) => ({
      id: `stock_${v.id}`,
      title: truncate(variantDisplayName(item.name, v), 24),
      description: truncate(`${stockLabel(v.stockQuantity)} · ${v.sku}`, 72),
    }))
  );
  if (rows.length === 0) {
    await sendText(creds(vendor), vendor.adminPhone, "Add an item first, then you can track its stock.");
    return openReports(vendor);
  }
  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: "Stock. Pick an item to set how many you have:",
    buttonLabel: "Pick an item",
    sections: [{ title: "Stock", rows: paginateRows(rows, page) }],
  });
}

async function findVariant(vendorId: number, variantId: number) {
  const [row] = await db
    .select({ name: products.name, attributes: productVariants.attributes, stock: productVariants.stockQuantity })
    .from(productVariants)
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(and(eq(productVariants.id, variantId), eq(productVariants.vendorId, vendorId)))
    .limit(1);
  return row;
}

async function askStockCount(vendor: Vendor, variantId: number): Promise<void> {
  const variant = await findVariant(vendor.id, variantId);
  if (!variant) return sendStockList(vendor);
  await setState(vendor.id, vendor.adminPhone, "admin_awaiting_stock_count", { stockVariantId: variantId });
  await sendText(
    creds(vendor),
    vendor.adminPhone,
    `${displayName(variant)}: ${stockLabel(variant.stock)}.\nSend how many you have now (e.g. 20), 0 if sold out, or "off" to stop tracking it.`
  );
}

async function saveStockCount(vendor: Vendor, variantId: number, text: string): Promise<void> {
  const off = text.toLowerCase() === "off";
  const count = /^\d{1,7}$/.test(text) ? Number(text) : NaN;
  if (!off && !(count <= MAX_STOCK)) {
    await sendText(creds(vendor), vendor.adminPhone, `Send a whole number, e.g. 20, or "off".`);
    return;
  }
  const variant = await findVariant(vendor.id, variantId);
  if (!variant) return openReports(vendor);

  await db
    .update(productVariants)
    .set({ stockQuantity: off ? null : count, isAvailable: off || count > 0, updatedAt: new Date() })
    .where(and(eq(productVariants.id, variantId), eq(productVariants.vendorId, vendor.id)));

  await sendText(
    creds(vendor),
    vendor.adminPhone,
    `✅ ${displayName(variant)}: ${stockLabel(off ? null : count)}.`
  );
  await setState(vendor.id, vendor.adminPhone, "admin_stock_list", {});
  await sendStockList(vendor);
}

/**
 * Takes a paid order's quantities off tracked stock and marks anything that
 * reaches zero unavailable. Returns warnings for the vendor.
 */
export async function deductStock(orderId: number): Promise<string[]> {
  const warnings: string[] = [];
  for (const line of await orderLines(orderId)) {
    // One statement per variant, so two payments landing together can't both read the old count.
    const result = await db.transaction(async (tx) => {
      const [before] = await tx
        .select({ stock: productVariants.stockQuantity })
        .from(productVariants)
        .where(eq(productVariants.id, line.variantId))
        .for("update");
      if (!before || before.stock === null) return null;
      const left = Math.max(before.stock - line.quantity, 0);
      await tx
        .update(productVariants)
        .set({ stockQuantity: left, ...(left === 0 ? { isAvailable: false } : {}), updatedAt: new Date() })
        .where(eq(productVariants.id, line.variantId));
      return { left, short: line.quantity - before.stock };
    });
    if (!result) continue;
    const name = displayName(line);
    if (result.short > 0) warnings.push(`⚠️ ${name}: this order needs ${result.short} more than you had in stock.`);
    else if (result.left === 0) warnings.push(`⚠️ ${name} is now sold out and hidden from customers.`);
    else if (result.left <= LOW_STOCK) warnings.push(`⚠️ ${name} is running low: ${result.left} left.`);
  }
  return warnings;
}
