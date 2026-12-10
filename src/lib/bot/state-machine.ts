import { eq, and, ne, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { customers, orders, orderItems } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { sendText, sendInteractiveList, sendInteractiveButtons } from "@/lib/whatsapp/client";
import {
  categoryLabel,
  variantLabel,
  variantDisplayName,
  getAvailableCategories,
  getItemsForCategory,
  getProductById,
  getVariantById,
  getVariantByCode,
  computeCartTotalKobo,
  computeEtaMinutes,
  type CartLine,
  type ProductWithVariants,
} from "@/lib/bot/menu-flow";
import { matchFaq, listFaqTopics } from "@/lib/bot/faq";
import { initializeTransaction } from "@/lib/paystack/client";
import { calculateCustomerChargeKobo } from "@/lib/paystack/fees";
import { isSubscriptionActive } from "@/lib/billing/subscription";
import {
  greeting,
  FALLBACK,
  HUMAN_HANDOFF,
  ORDER_CANCELLED,
  NO_ACTIVE_ORDER,
  formatMoney,
  formatEta,
} from "@/lib/bot/messages";
import type { IncomingMessage } from "@/lib/whatsapp/webhook-handler";
import { creds, getState, setState, truncate, paginateRows, parsePage, RESET_KEYWORDS } from "@/lib/bot/conversation";
import { distancePricing, quoteDelivery, type Coordinates } from "@/lib/bot/delivery";
import { handleAdminMessage } from "@/lib/bot/admin-flow";

interface ConversationContext {
  cart?: CartLine[];
  selectedCategory?: string;
  pendingProductId?: number;
  pendingVariantId?: number;
  pendingOrderId?: number;
  fulfillmentType?: "pickup" | "delivery";
  deliveryAddress?: string;
}

const MAIN_MENU_IDS = new Set(["order", "by_code", "track", "faq", "human"]);
const MAX_QUANTITY = 100;

function productPriceSummary(item: ProductWithVariants, currency: string): string {
  if (item.variants.length <= 1) {
    return formatMoney(item.variants[0]?.priceKobo ?? 0, currency);
  }
  const prices = item.variants.map((v) => v.priceKobo);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? `from ${formatMoney(min, currency)}` : `${formatMoney(min, currency)}–${formatMoney(max, currency)}`;
}

async function getOrCreateCustomer(vendorId: number, phoneNumber: string, name?: string) {
  const existing = await db
    .select()
    .from(customers)
    .where(and(eq(customers.vendorId, vendorId), eq(customers.phoneNumber, phoneNumber)))
    .limit(1);
  if (existing[0]) return existing[0];

  const inserted = await db
    .insert(customers)
    .values({ vendorId, phoneNumber, name: name?.slice(0, 120) })
    .returning();
  return inserted[0]!;
}

async function sendMainMenu(vendor: Vendor, to: string): Promise<void> {
  const orderRow =
    vendor.businessType === "goods"
      ? { id: "order", title: "🛍️ Shop", description: "Browse and order" }
      : { id: "order", title: "🌯 Order food", description: "Browse the menu and order" };

  await sendInteractiveList(creds(vendor), to, {
    bodyText: greeting(vendor.businessName, vendor.greetingMessage, vendor.businessType),
    buttonLabel: "Choose an option",
    sections: [
      {
        title: "Main menu",
        rows: [
          orderRow,
          { id: "by_code", title: "🔎 Order by code", description: "Have an item code? Enter it directly" },
          { id: "track", title: "📦 Track my order", description: "Check your order status" },
          { id: "faq", title: "❓ FAQ", description: "Hours, location, and more" },
          { id: "human", title: "🙋 Talk to someone", description: "Chat with our team" },
        ],
      },
    ],
  });
}

async function sendCategoryList(vendor: Vendor, to: string, page = 0): Promise<void> {
  const categories = await getAvailableCategories(vendor.id);
  if (categories.length === 0) {
    await sendText(creds(vendor), to, "Sorry, nothing's available right now. Please check back soon!");
    return;
  }
  await sendInteractiveList(creds(vendor), to, {
    bodyText: "What would you like to order from?",
    buttonLabel: "Pick a category",
    sections: [
      {
        title: "Categories",
        rows: paginateRows(
          categories.map((c) => ({ id: `cat_${c}`, title: categoryLabel(c) })),
          page
        ),
      },
    ],
  });
}

async function sendItemList(vendor: Vendor, to: string, category: string, page = 0): Promise<void> {
  const items = await getItemsForCategory(vendor.id, category);
  if (items.length === 0) {
    await sendText(creds(vendor), to, "No items available in that category right now.");
    return;
  }
  await sendInteractiveList(creds(vendor), to, {
    bodyText: `${categoryLabel(category)} — pick an item:`,
    buttonLabel: "Pick an item",
    sections: [
      {
        title: truncate(categoryLabel(category), 24),
        rows: paginateRows(
          items.map((item) => ({
            id: `item_${item.id}`,
            title: truncate(item.name, 24),
            description: truncate(
              item.variants.length <= 1
                ? `${productPriceSummary(item, vendor.currency)} · ready in ~${formatEta(item.variants[0]?.prepMinutes ?? 0)}`
                : `${productPriceSummary(item, vendor.currency)} · ${item.variants.length} options`,
              72
            ),
          })),
          page
        ),
      },
    ],
  });
}

async function sendVariantList(vendor: Vendor, to: string, product: ProductWithVariants, page = 0): Promise<void> {
  const available = product.variants.filter((v) => v.isAvailable);
  await sendInteractiveList(creds(vendor), to, {
    bodyText: `${product.name} — pick an option:`,
    buttonLabel: "Pick an option",
    sections: [
      {
        title: truncate(product.name, 24),
        rows: paginateRows(
          available.map((v) => ({
            id: `variant_${v.id}`,
            title: truncate(variantLabel(v) || product.name, 24),
            description: truncate(`${formatMoney(v.priceKobo, vendor.currency)} · ready in ~${formatEta(v.prepMinutes)}`, 72),
          })),
          page
        ),
      },
    ],
  });
}

/** The item's photo, when it has one, sits above the quantity buttons. */
async function askQuantity(vendor: Vendor, to: string, name: string, imageUrl: string | null): Promise<void> {
  await sendInteractiveButtons(
    creds(vendor),
    to,
    `How many "${name}" would you like?`,
    [
      { id: "qty_1", title: "1" },
      { id: "qty_2", title: "2" },
      { id: "qty_3", title: "3" },
    ],
    imageUrl
  );
  await sendText(creds(vendor), to, "(You can also just type a number, e.g. 5)");
}

/**
 * Looks up a typed code (see schema.ts productVariants.sku) and, if it
 * matches an available item, jumps straight to quantity selection — the
 * shortcut that makes it possible to order something the customer only saw
 * elsewhere (WhatsApp Status, a physical tag) labeled with
 * this code. Returns false (and sends nothing) when the code doesn't match,
 * so callers can show their own "not found" message.
 */
async function tryOrderByCode(
  vendor: Vendor,
  phone: string,
  context: ConversationContext,
  rawCode: string
): Promise<boolean> {
  const variant = await getVariantByCode(vendor.id, rawCode);
  if (!variant || !variant.isAvailable) return false;

  await setState(vendor.id, phone, "awaiting_quantity", {
    ...context,
    pendingProductId: variant.productId,
    pendingVariantId: variant.id,
  });
  await askQuantity(vendor, phone, variantDisplayName(variant.productName, variant), variant.imageUrl);
  return true;
}

async function sendCartReview(vendor: Vendor, to: string, cart: CartLine[]): Promise<void> {
  const lines = cart
    .map((l) => `${l.quantity}x ${l.name} — ${formatMoney(l.unitPriceKobo * l.quantity, vendor.currency)}`)
    .join("\n");
  const total = computeCartTotalKobo(cart);
  const eta = computeEtaMinutes(cart);

  await sendInteractiveButtons(
    creds(vendor),
    to,
    `Your cart:\n${lines}\n\nTotal: ${formatMoney(total, vendor.currency)}\nEstimated prep time: ~${formatEta(eta)}`,
    [
      { id: "checkout", title: "✅ Checkout" },
      { id: "add_more", title: "➕ Add more" },
      { id: "cancel_cart", title: "❌ Cancel" },
    ]
  );
}

export async function handleIncomingMessage(vendor: Vendor, msg: IncomingMessage): Promise<void> {
  const phone = msg.from;

  // A vendor's admin identity IS their registered phone number — no
  // password, no separate login. Anyone messaging the vendor's live
  // WhatsApp number from that exact number is managing the business, not
  // placing an order, so this branch never falls through to the customer
  // flow below (see src/lib/db/schema.ts on `vendors.adminPhone`).
  if (phone === vendor.adminPhone) {
    await handleAdminMessage(vendor, msg);
    return;
  }

  const text = msg.text.trim();
  const lower = text.toLowerCase();

  const customer = await getOrCreateCustomer(vendor.id, phone, msg.contactName);
  const state = await getState(vendor.id, phone);
  const context = (state.context ?? {}) as ConversationContext;

  if (RESET_KEYWORDS.has(lower)) {
    await setState(vendor.id, phone, "main_menu", {});
    await sendMainMenu(vendor, phone);
    return;
  }

  if (lower === "cancel") {
    if (context.pendingOrderId) {
      // Only an unpaid order can be cancelled from chat.
      await db
        .update(orders)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(and(eq(orders.id, context.pendingOrderId), eq(orders.status, "awaiting_payment")));
    }
    await setState(vendor.id, phone, "main_menu", {});
    await sendText(creds(vendor), phone, ORDER_CANCELLED);
    return;
  }

  // Old messages stay tappable in WhatsApp, so a main-menu choice works from
  // any step (except mid-payment, where it would silently abandon the order).
  const step = MAIN_MENU_IDS.has(text) && state.step !== "awaiting_payment" ? "main_menu" : state.step;

  switch (step) {
    case "idle": {
      await setState(vendor.id, phone, "main_menu", {});
      await sendMainMenu(vendor, phone);
      return;
    }

    case "main_menu": {
      if (text === "order") {
        await setState(vendor.id, phone, "browsing_category", { cart: [] });
        await sendCategoryList(vendor, phone);
      } else if (text === "by_code") {
        await setState(vendor.id, phone, "awaiting_item_code", {});
        await sendText(creds(vendor), phone, "What's the item code?");
      } else if (text === "track") {
        await handleTrackOrder(vendor, phone, customer.id);
      } else if (text === "faq") {
        await setState(vendor.id, phone, "faq", {});
        const topics = await listFaqTopics(vendor.id);
        const topicList = topics.length
          ? `Ask me anything! Some things people ask about:\n${topics.map((t) => `• ${t}`).join("\n")}`
          : "Ask me anything and I'll do my best to help!";
        await sendText(creds(vendor), phone, topicList);
      } else if (text === "human") {
        await sendText(creds(vendor), phone, HUMAN_HANDOFF);
        await sendText(
          creds(vendor),
          vendor.adminPhone,
          `🙋 ${msg.contactName ?? "A customer"} (+${phone}) is asking to talk to someone. Reply to them directly: https://wa.me/${phone}`
        ).catch((err) => console.error("Failed to forward handoff request to vendor", err));
      } else if (await tryOrderByCode(vendor, phone, context, text)) {
        // A customer typed a code straight from the main menu (e.g. read off a photo caption) — handled inside tryOrderByCode.
      } else {
        await sendText(creds(vendor), phone, FALLBACK);
        await sendMainMenu(vendor, phone);
      }
      return;
    }

    case "awaiting_item_code": {
      if (!(await tryOrderByCode(vendor, phone, context, text))) {
        await sendText(creds(vendor), phone, `No item found with code "${text}". Check it and try again, or type "menu" to browse instead.`);
      }
      return;
    }

    case "browsing_category": {
      const categoryPage = parsePage(text);
      if (categoryPage !== null) {
        await sendCategoryList(vendor, phone, categoryPage);
      } else if (text.startsWith("cat_")) {
        const category = text.slice(4);
        await setState(vendor.id, phone, "browsing_item", { ...context, selectedCategory: category });
        await sendItemList(vendor, phone, category);
      } else {
        await sendText(creds(vendor), phone, FALLBACK);
        await sendCategoryList(vendor, phone);
      }
      return;
    }

    case "browsing_item": {
      const itemPage = parsePage(text);
      if (itemPage !== null && context.selectedCategory) {
        await sendItemList(vendor, phone, context.selectedCategory, itemPage);
      } else if (text.startsWith("item_")) {
        const productId = Number(text.slice(5));
        const product = await getProductById(vendor.id, productId);
        const available = product?.variants.filter((v) => v.isAvailable) ?? [];
        if (!product || !product.isAvailable || available.length === 0) {
          await sendText(creds(vendor), phone, "That item isn't available anymore.");
          await sendCategoryList(vendor, phone);
          await setState(vendor.id, phone, "browsing_category", { ...context, cart: context.cart ?? [] });
          return;
        }
        if (available.length > 1) {
          await setState(vendor.id, phone, "browsing_variant", { ...context, pendingProductId: productId });
          await sendVariantList(vendor, phone, product);
          return;
        }
        const onlyVariant = available[0]!;
        await setState(vendor.id, phone, "awaiting_quantity", {
          ...context,
          pendingProductId: productId,
          pendingVariantId: onlyVariant.id,
        });
        await askQuantity(vendor, phone, product.name, product.imageUrl);
      } else {
        await sendText(creds(vendor), phone, FALLBACK);
        await sendCategoryList(vendor, phone);
        await setState(vendor.id, phone, "browsing_category", context);
      }
      return;
    }

    case "browsing_variant": {
      const variantPage = parsePage(text);
      if (variantPage !== null && context.pendingProductId) {
        const product = await getProductById(vendor.id, context.pendingProductId);
        if (product) await sendVariantList(vendor, phone, product, variantPage);
      } else if (text.startsWith("variant_")) {
        const variantId = Number(text.slice(8));
        const variant = await getVariantById(vendor.id, variantId);
        if (!variant || !variant.isAvailable) {
          await sendText(creds(vendor), phone, "That option isn't available anymore.");
          await sendCategoryList(vendor, phone);
          await setState(vendor.id, phone, "browsing_category", { cart: context.cart ?? [] });
          return;
        }
        await setState(vendor.id, phone, "awaiting_quantity", {
          ...context,
          pendingProductId: variant.productId,
          pendingVariantId: variant.id,
        });
        await askQuantity(vendor, phone, variantDisplayName(variant.productName, variant), variant.imageUrl);
      } else if (context.pendingProductId) {
        const product = await getProductById(vendor.id, context.pendingProductId);
        if (product) {
          await sendText(creds(vendor), phone, FALLBACK);
          await sendVariantList(vendor, phone, product);
          return;
        }
        await sendCategoryList(vendor, phone);
        await setState(vendor.id, phone, "browsing_category", { cart: context.cart ?? [] });
      } else {
        await setState(vendor.id, phone, "main_menu", {});
        await sendMainMenu(vendor, phone);
      }
      return;
    }

    case "awaiting_quantity": {
      const match = /^qty_(\d+)$/.exec(text);
      const quantity = match ? Number(match[1]) : Number.parseInt(text, 10);

      if (!context.pendingVariantId || !Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
        await sendText(creds(vendor), phone, "Please pick a quantity, or type a number like 2.");
        return;
      }

      const variant = await getVariantById(vendor.id, context.pendingVariantId);
      if (!variant || !variant.isAvailable) {
        await sendText(creds(vendor), phone, "That item isn't available anymore.");
        await setState(vendor.id, phone, "browsing_category", { cart: context.cart ?? [] });
        await sendCategoryList(vendor, phone);
        return;
      }

      const cart = [...(context.cart ?? [])];
      const existingLine = cart.find((l) => l.variantId === variant.id);
      const inCart = existingLine?.quantity ?? 0;
      if (variant.stockQuantity !== null && inCart + quantity > variant.stockQuantity) {
        await sendText(
          creds(vendor),
          phone,
          `Sorry, only ${variant.stockQuantity} left${inCart ? ` and you already have ${inCart} in your cart` : ""}. Type a smaller number, or "menu" to start again.`
        );
        return;
      }
      if (existingLine) {
        existingLine.quantity += quantity;
      } else {
        cart.push({
          variantId: variant.id,
          productId: variant.productId,
          name: variantDisplayName(variant.productName, variant),
          unitPriceKobo: variant.priceKobo,
          prepMinutes: variant.prepMinutes,
          quantity,
        });
      }

      await setState(vendor.id, phone, "cart_review", { cart, selectedCategory: context.selectedCategory });
      await sendCartReview(vendor, phone, cart);
      return;
    }

    case "cart_review": {
      const cart = context.cart ?? [];
      if (text === "add_more") {
        await setState(vendor.id, phone, "browsing_category", { cart });
        await sendCategoryList(vendor, phone);
      } else if (text === "cancel_cart") {
        await setState(vendor.id, phone, "main_menu", {});
        await sendText(creds(vendor), phone, ORDER_CANCELLED);
      } else if (text === "checkout") {
        if (cart.length === 0) {
          await sendText(creds(vendor), phone, "Your cart is empty. Add something first!");
          await setState(vendor.id, phone, "browsing_category", { cart: [] });
          await sendCategoryList(vendor, phone);
          return;
        }
        if (vendor.offersDelivery) {
          const pricing = distancePricing(vendor);
          const priceNote = pricing
            ? `Delivery is priced by distance: ${formatMoney(pricing.baseKobo, vendor.currency)} + ${formatMoney(pricing.perKmKobo, vendor.currency)} per km.`
            : `Delivery adds ${formatMoney(vendor.deliveryFeeKobo ?? 0, vendor.currency)}.`;
          await setState(vendor.id, phone, "awaiting_fulfillment_choice", { cart });
          await sendInteractiveButtons(
            creds(vendor),
            phone,
            `Pickup, or delivery? ${priceNote}`,
            [
              { id: "fulfill_pickup", title: "🏪 Pickup" },
              { id: "fulfill_delivery", title: "🚚 Delivery" },
            ]
          );
          return;
        }
        await checkout(vendor, phone, customer.id, cart, { fulfillmentType: "pickup" });
      } else {
        await sendText(creds(vendor), phone, FALLBACK);
        await sendCartReview(vendor, phone, cart);
      }
      return;
    }

    case "awaiting_fulfillment_choice": {
      const cart = context.cart ?? [];
      if (text === "fulfill_pickup") {
        await checkout(vendor, phone, customer.id, cart, { fulfillmentType: "pickup" });
        return;
      }
      if (text === "fulfill_delivery") {
        await setState(vendor.id, phone, "awaiting_delivery_address", { cart });
        await sendText(
          creds(vendor),
          phone,
          distancePricing(vendor)
            ? `Where should we deliver? Share your location pin (📎 → Location) to be charged by distance. If you type the address instead, the fee is ${formatMoney(vendor.deliveryFeeKobo ?? 0, vendor.currency)}.`
            : "What's the delivery address? Type it, or share a location pin (📎 → Location)."
        );
        return;
      }
      await sendText(creds(vendor), phone, "Please tap Pickup or Delivery.");
      return;
    }

    case "awaiting_delivery_address": {
      const cart = context.cart ?? [];
      if (!text) {
        await sendText(creds(vendor), phone, "Please send the delivery address.");
        return;
      }
      await checkout(vendor, phone, customer.id, cart, {
        fulfillmentType: "delivery",
        deliveryAddress: text,
        location: msg.location,
      });
      return;
    }

    case "awaiting_payment": {
      await sendText(
        creds(vendor),
        phone,
        `We're waiting for your payment to be confirmed. Tap the payment link we sent, or type "cancel" to cancel this order.`
      );
      return;
    }

    case "faq": {
      const answer = await matchFaq(vendor.id, text);
      if (answer) {
        await sendText(creds(vendor), phone, answer);
      } else {
        await sendText(
          creds(vendor),
          phone,
          `I'm not sure about that one. Type "menu" to see other options, or ask another question.`
        );
      }
      return;
    }

    default: {
      await setState(vendor.id, phone, "main_menu", {});
      await sendMainMenu(vendor, phone);
      return;
    }
  }
}

async function checkout(
  vendor: Vendor,
  phone: string,
  customerId: number,
  cart: CartLine[],
  fulfillment: { fulfillmentType: "pickup" | "delivery"; deliveryAddress?: string; location?: Coordinates }
): Promise<void> {
  if (!vendor.paystackSubaccountCode) {
    await sendText(
      creds(vendor),
      phone,
      "Sorry, this vendor hasn't finished setting up payments yet. Please check back soon!"
    );
    return;
  }
  if (!isSubscriptionActive(vendor)) {
    await sendText(
      creds(vendor),
      phone,
      "Sorry, this vendor's account is temporarily unavailable for new orders. Please check back soon!"
    );
    return;
  }

  // The catalog may have changed since these lines were added to the cart.
  const current = await Promise.all(cart.map((line) => getVariantById(vendor.id, line.variantId)));
  const freshCart = cart.flatMap((line, i) => {
    const variant = current[i];
    if (!variant?.isAvailable) return [];
    const quantity = Math.min(line.quantity, variant.stockQuantity ?? line.quantity);
    return [{ ...line, quantity, unitPriceKobo: variant.priceKobo, prepMinutes: variant.prepMinutes }];
  });
  const changed =
    freshCart.length !== cart.length || freshCart.some((line, i) => line.unitPriceKobo !== cart[i]!.unitPriceKobo || line.quantity !== cart[i]!.quantity);
  if (changed) {
    await sendText(creds(vendor), phone, "Some items, prices or quantities changed since you added them.");
    if (freshCart.length === 0) {
      await setState(vendor.id, phone, "browsing_category", { cart: [] });
      await sendCategoryList(vendor, phone);
      return;
    }
    await setState(vendor.id, phone, "cart_review", { cart: freshCart });
    await sendCartReview(vendor, phone, freshCart);
    return;
  }

  const subtotalKobo = computeCartTotalKobo(cart);
  const quote = fulfillment.fulfillmentType === "delivery" ? quoteDelivery(vendor, fulfillment.location) : null;
  const deliveryFeeKobo = quote?.feeKobo ?? 0;
  const totalKobo = subtotalKobo + deliveryFeeKobo;
  const { customerChargeKobo, feeKobo } = calculateCustomerChargeKobo(totalKobo);

  const [order] = await db
    .insert(orders)
    .values({
      vendorId: vendor.id,
      customerId,
      status: "awaiting_payment",
      fulfillmentType: fulfillment.fulfillmentType,
      deliveryAddress: fulfillment.deliveryAddress,
      deliveryFeeKobo,
      totalKobo,
      amountChargedKobo: customerChargeKobo,
    })
    .returning();
  if (!order) throw new Error("Failed to create order");

  await db.insert(orderItems).values(
    cart.map((line) => ({
      orderId: order.id,
      productVariantId: line.variantId,
      quantity: line.quantity,
      unitPriceKobo: line.unitPriceKobo,
    }))
  );

  const platformSecretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!platformSecretKey) throw new Error("PAYSTACK_SECRET_KEY is not set");

  let payment;
  try {
    payment = await initializeTransaction({
      secretKey: platformSecretKey,
      phoneNumber: phone,
      amountKobo: customerChargeKobo,
      orderId: order.id,
      currency: vendor.currency,
      subaccountCode: vendor.paystackSubaccountCode,
      bearer: "subaccount",
      callbackUrl: process.env.SITE_URL ? `${process.env.SITE_URL.replace(/\/$/, "")}/order-confirmed` : undefined,
    });
  } catch (err) {
    console.error(`Failed to initialize payment for order ${order.id}`, err);
    await db.update(orders).set({ status: "cancelled", updatedAt: new Date() }).where(eq(orders.id, order.id));
    await setState(vendor.id, phone, "cart_review", { cart });
    await sendText(creds(vendor), phone, "We couldn't create your payment link just now. Please try checkout again in a moment.");
    await sendCartReview(vendor, phone, cart);
    return;
  }

  await db
    .update(orders)
    .set({ paystackReference: payment.reference, updatedAt: new Date() })
    .where(eq(orders.id, order.id));

  await setState(vendor.id, phone, "awaiting_payment", { pendingOrderId: order.id });

  const orderLines = cart
    .map((l) => `${l.quantity}x ${l.name} — ${formatMoney(l.unitPriceKobo * l.quantity, vendor.currency)}`)
    .join("\n");

  const deliveryLine =
    fulfillment.fulfillmentType === "delivery"
      ? `Delivery fee${quote?.km != null ? ` (about ${quote.km} km)` : ""}: ${formatMoney(deliveryFeeKobo, vendor.currency)}\nDeliver to: ${fulfillment.deliveryAddress}\n`
      : "";

  await sendText(
    creds(vendor),
    phone,
    `Here's your order #${order.id} — please check it's correct before paying:\n${orderLines}\n\nItems subtotal: ${formatMoney(subtotalKobo, vendor.currency)}\n${deliveryLine}Payment processing fee: ${formatMoney(feeKobo, vendor.currency)}\nTotal to pay: ${formatMoney(customerChargeKobo, vendor.currency)}\n\nTap below to pay exactly ${formatMoney(customerChargeKobo, vendor.currency)} securely via Paystack — that's the order total plus the processing fee, nothing more:\n${payment.authorizationUrl}\n\nWe'll message you as soon as payment is confirmed. Type "cancel" if anything above looks wrong.`
  );
}

async function handleTrackOrder(vendor: Vendor, phone: string, customerId: number): Promise<void> {
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.vendorId, vendor.id),
        eq(orders.customerId, customerId),
        ne(orders.status, "cart"),
        ne(orders.status, "cancelled")
      )
    )
    .orderBy(desc(orders.createdAt))
    .limit(1);

  const order = rows[0];
  if (!order) {
    await sendText(creds(vendor), phone, NO_ACTIVE_ORDER);
    return;
  }

  const statusCopy: Record<string, string> = {
    awaiting_payment: "waiting for payment",
    paid: "confirmed, about to start preparing",
    preparing: "being prepared",
    ready: order.fulfillmentType === "delivery" ? "packed and on its way 🚚" : "ready for pickup 🎉",
    completed: "completed — thanks for your order",
  };

  const eta = order.estimatedReadyAt
    ? `\nEstimated ready by: ${order.estimatedReadyAt.toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" })}`
    : "";

  await sendText(
    creds(vendor),
    phone,
    `Order #${order.id} is ${statusCopy[order.status] ?? order.status}.${eta}`
  );
}
