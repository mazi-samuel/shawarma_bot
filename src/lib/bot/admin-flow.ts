import { eq, and, inArray, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders, orderItems, productVariants, products, FOOD_CATEGORY_SUGGESTIONS } from "@/lib/db/schema";
import type { Vendor } from "@/lib/vendor/vendor";
import { updateVendorSettings, linkVendorSubaccount } from "@/lib/vendor/vendor";
import { sendText, sendInteractiveList, sendInteractiveButtons } from "@/lib/whatsapp/client";
import { listBanks, resolveAccountNumber, createSubaccount, type Bank } from "@/lib/paystack/client";
import {
  SUBSCRIPTION_PLANS,
  DAILY_RATE_KOBO,
  initializeTopUpPayment,
  isSubscriptionActive,
  initializeSubscriptionPayment,
  redeemCoupon,
  type SubscriptionPlanId,
} from "@/lib/billing/subscription";
import {
  categoryLabel,
  variantLabel,
  getAllProducts,
  getProductById,
  createProduct,
  createVariant,
  createSingleVariantProduct,
  setProductAvailability,
  deleteProduct,
  createSampleMenu,
  defaultPrepMinutes,
  normalizeSkuInput,
  isSkuAvailable,
  type Variant,
} from "@/lib/bot/menu-flow";
import { getAllFaqs, getFaqById, createFaq, deleteFaq } from "@/lib/bot/faq";
import { notifyCustomerStatusChange } from "@/lib/bot/notify";
import { openReports, handleReportsMessage, REPORT_STEPS, type ReportsContext } from "@/lib/bot/reports";
import { photosEnabled, saveItemPhoto, removeItemPhoto, discardPhoto } from "@/lib/bot/photos";
import { distancePricing, DEFAULT_BASE_KOBO, DEFAULT_PER_KM_KOBO } from "@/lib/bot/delivery";
import { requestRider, getJobForOrder, DISPATCHABLE_ORDER_STATUSES } from "@/lib/bot/dispatch";
import { formatMoney, formatEta } from "@/lib/bot/messages";
import {
  creds,
  getState,
  setState,
  truncate,
  paginateRows,
  parsePage,
  parseAmountKobo,
  RESET_KEYWORDS,
} from "@/lib/bot/conversation";
import type { IncomingMessage } from "@/lib/whatsapp/webhook-handler";

interface DraftVariant {
  label: string;
  priceKobo: number;
  stockQuantity?: number;
}

interface AdminContext {
  pendingOrderId?: number;
  pendingItemId?: number; // productId
  pendingFaqId?: number;
  newItem?: { name?: string; category?: string; priceKobo?: number; customCode?: string; variants?: DraftVariant[] };
  newFaq?: { question?: string; answer?: string };
  newBank?: { bankCode?: string; bankName?: string; accountNumber?: string; accountName?: string };
  bankOptions?: Bank[];
}

// Popular Nigerian banks/fintechs surfaced as quick-pick options; anything
// else is found via the free-text search in admin_awaiting_bank_search
// against Paystack's full live bank list (never hardcoded — bank codes are
// real money-routing info and must come from Paystack itself).
const POPULAR_BANK_KEYWORDS = [
  "access bank",
  "guaranty trust",
  "zenith bank",
  "united bank for africa",
  "first bank",
  "opay",
  "kuda",
  "moniepoint",
  "palmpay",
];

function platformPaystackKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return key;
}

function pickPopularBanks(all: Bank[]): Bank[] {
  const picked: Bank[] = [];
  for (const keyword of POPULAR_BANK_KEYWORDS) {
    const match = all.find((b) => b.name.toLowerCase().includes(keyword));
    if (match) picked.push(match);
  }
  return picked;
}

async function sendBankChoiceList(vendor: Vendor, phone: string, banks: Bank[]): Promise<void> {
  await setState(vendor.id, phone, "admin_awaiting_bank_choice", { bankOptions: banks });
  await sendInteractiveList(creds(vendor), phone, {
    bodyText: "Which bank do you want your money paid into?",
    buttonLabel: "Choose bank",
    sections: [
      {
        title: "Banks",
        rows: [
          ...banks.map((b) => ({ id: `bank_${b.code}`, title: truncate(b.name, 24), description: truncate(b.name, 72) })),
          { id: "bank_other", title: "🔎 Other bank", description: "Search by name" },
        ],
      },
    ],
  });
}

const ADMIN_MENU_IDS = new Set(["orders", "menu_items", "faqs", "settings", "billing", "reports"]);
// Steps where input is a tap rather than free text, so a main-menu id is unambiguous.
const NAVIGATION_STEPS = new Set([
  "admin_orders_list",
  "admin_order_detail",
  "admin_menu_list",
  "admin_item_detail",
  "admin_awaiting_photo",
  "admin_faq_list",
  "admin_faq_detail",
  "admin_settings_menu",
  "admin_billing_menu",
  "admin_reports_menu",
  "admin_history_list",
  "admin_stock_list",
]);

const ACTIVE_ORDER_STATUSES = ["awaiting_payment", "paid", "preparing", "ready"] as const;

const NEXT_STATUS: Record<string, { label: string; next: "preparing" | "ready" | "completed" } | undefined> = {
  paid: { label: "Mark preparing", next: "preparing" },
  preparing: { label: "Mark ready", next: "ready" },
  ready: { label: "Mark completed", next: "completed" },
};

const CURRENCIES = ["NGN", "GHS", "KES", "ZAR", "USD"] as const;

export async function handleAdminMessage(vendor: Vendor, msg: IncomingMessage): Promise<void> {
  const phone = vendor.adminPhone;
  const text = msg.text.trim();
  const lower = text.toLowerCase();

  const state = await getState(vendor.id, phone);
  const context = (state.context ?? {}) as AdminContext;

  if (RESET_KEYWORDS.has(lower)) {
    await setState(vendor.id, phone, "admin_main_menu", {});
    await sendAdminMainMenu(vendor);
    return;
  }

  // Old menus stay tappable in WhatsApp, so honour them from any browsing step.
  const step = ADMIN_MENU_IDS.has(text) && NAVIGATION_STEPS.has(state.step) ? "admin_main_menu" : state.step;

  const reportStep = REPORT_STEPS.find((s) => s === step);
  if (reportStep) {
    await handleReportsMessage(vendor, reportStep, text, context as ReportsContext);
    return;
  }

  switch (step) {
    case "idle":
    case "admin_main_menu": {
      if (step === "idle") {
        await setState(vendor.id, phone, "admin_main_menu", {});
        await sendAdminMainMenu(vendor);
        return;
      }
      if (text === "orders") {
        await setState(vendor.id, phone, "admin_orders_list", {});
        await sendOrdersList(vendor);
      } else if (text === "menu_items") {
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendMenuList(vendor);
      } else if (text === "faqs") {
        await setState(vendor.id, phone, "admin_faq_list", {});
        await sendFaqList(vendor);
      } else if (text === "settings") {
        await setState(vendor.id, phone, "admin_settings_menu", {});
        await sendSettingsMenu(vendor);
      } else if (text === "reports") {
        await openReports(vendor);
      } else if (text === "billing") {
        await setState(vendor.id, phone, "admin_billing_menu", {});
        await sendBillingMenu(vendor);
      } else {
        await sendAdminMainMenu(vendor);
      }
      return;
    }

    case "admin_orders_list": {
      const orderId = Number(text.replace("order_", ""));
      if (text.startsWith("order_") && Number.isFinite(orderId)) {
        await setState(vendor.id, phone, "admin_order_detail", { pendingOrderId: orderId });
        await sendOrderDetail(vendor, orderId);
      } else {
        await sendOrdersList(vendor, parsePage(text) ?? 0);
      }
      return;
    }

    case "admin_order_detail": {
      const orderId = context.pendingOrderId;
      if (!orderId) {
        await setState(vendor.id, phone, "admin_orders_list", {});
        await sendOrdersList(vendor);
        return;
      }
      if (text === "back") {
        await setState(vendor.id, phone, "admin_orders_list", {});
        await sendOrdersList(vendor);
        return;
      }
      if (text === "advance") {
        const [order] = await db
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)))
          .limit(1);
        const action = order ? NEXT_STATUS[order.status] : undefined;
        if (order && action) {
          await db
            .update(orders)
            .set({ status: action.next, updatedAt: new Date() })
            .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)));
          // The status change stands even if the customer can't be reached.
          await notifyCustomerStatusChange(vendor, orderId, action.next).catch((err) =>
            console.error(`Failed to notify customer about order ${orderId}`, err)
          );
          await sendText(creds(vendor), phone, `Order #${orderId} marked ${action.next}.`);
        }
        await sendOrderDetail(vendor, orderId);
        return;
      }
      if (text === "request_rider") {
        await sendText(creds(vendor), phone, await requestRider(vendor, orderId));
        return;
      }
      await sendOrderDetail(vendor, orderId);
      return;
    }

    case "admin_menu_list": {
      if (text === "add_item") {
        await setState(vendor.id, phone, "admin_adding_item_name", {});
        await sendText(creds(vendor), phone, `What's the new item's name?`);
      } else if (text === "sample_menu" && vendor.businessType === "food") {
        await setState(vendor.id, phone, "admin_confirming_sample_menu", {});
        await sendInteractiveButtons(
          creds(vendor),
          phone,
          `This adds a 14-item starter menu (shawarma, pasta, grill) at typical Lagos prices — you can edit, hide, or delete any of it afterward. Add it now?`,
          [
            { id: "confirm_sample_yes", title: "✅ Yes, add it" },
            { id: "confirm_sample_no", title: "❌ No, cancel" },
          ]
        );
      } else if (text === "catalogue") {
        await sendCatalogue(vendor);
        await sendMenuList(vendor);
      } else if (text.startsWith("item_")) {
        const itemId = Number(text.slice(5));
        await setState(vendor.id, phone, "admin_item_detail", { pendingItemId: itemId });
        await sendItemDetail(vendor, itemId);
      } else {
        await sendMenuList(vendor, parsePage(text) ?? 0);
      }
      return;
    }

    case "admin_confirming_sample_menu": {
      if (text === "confirm_sample_yes") {
        const count = await createSampleMenu(vendor.id);
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendText(creds(vendor), phone, `✅ Added ${count} starter menu items.`);
        await sendMenuList(vendor);
        return;
      }
      await setState(vendor.id, phone, "admin_menu_list", {});
      await sendMenuList(vendor);
      return;
    }

    case "admin_adding_item_name": {
      if (!text) {
        await sendText(creds(vendor), phone, "Please send a name for the item.");
        return;
      }
      if (text.length > 80) {
        await sendText(creds(vendor), phone, "That name is too long — keep it under 80 characters.");
        return;
      }
      await setState(vendor.id, phone, "admin_adding_item_category", { newItem: { name: text } });
      if (vendor.businessType === "food") {
        await sendInteractiveList(creds(vendor), phone, {
          bodyText: `Category for "${text}"?`,
          buttonLabel: "Choose",
          sections: [
            {
              title: "Category",
              rows: FOOD_CATEGORY_SUGGESTIONS.map((c) => ({ id: `cat_${c}`, title: categoryLabel(c) })),
            },
          ],
        });
      } else {
        await sendText(creds(vendor), phone, `What category is this item? e.g. Shirts, Shoes, Bags`);
      }
      return;
    }

    case "admin_adding_item_category": {
      let category: string;
      if (vendor.businessType === "food") {
        const match = /^cat_(.+)$/.exec(text);
        if (!match || !(FOOD_CATEGORY_SUGGESTIONS as readonly string[]).includes(match[1]!)) {
          await sendText(creds(vendor), phone, "Please pick a category from the list.");
          return;
        }
        category = match[1]!;
      } else {
        if (!text || text.length > 60) {
          await sendText(creds(vendor), phone, "Please send a short category name, e.g. Shirts.");
          return;
        }
        category = text;
      }

      if (vendor.businessType === "food") {
        // Food items are always single-variant — go straight to price.
        await setState(vendor.id, phone, "admin_adding_item_price", { newItem: { ...context.newItem, category } });
        await sendText(creds(vendor), phone, `What's the price in ${vendor.currency}? (e.g. 2500 or 2500.50, no symbol)`);
        return;
      }

      await setState(vendor.id, phone, "admin_item_has_variants", { newItem: { ...context.newItem, category } });
      await sendInteractiveButtons(
        creds(vendor),
        phone,
        `Does this item come in different sizes, colors, or other options — each with its own price/stock?`,
        [
          { id: "variants_yes", title: "✅ Yes" },
          { id: "variants_no", title: "❌ No, one price" },
        ]
      );
      return;
    }

    case "admin_item_has_variants": {
      if (text === "variants_yes") {
        await setState(vendor.id, phone, "admin_item_variant_entry", {
          newItem: { ...context.newItem, variants: [] },
        });
        await sendText(
          creds(vendor),
          phone,
          `Send each option as: label, price, stock — e.g. "Medium Blue, 5000, 10" (stock is optional). Send one at a time. Type "done" when you've added them all.`
        );
        return;
      }
      if (text === "variants_no") {
        await setState(vendor.id, phone, "admin_adding_item_price", { newItem: context.newItem });
        await sendText(creds(vendor), phone, `What's the price in ${vendor.currency}? (e.g. 2500 or 2500.50, no symbol)`);
        return;
      }
      await sendText(creds(vendor), phone, `Please tap Yes or No.`);
      return;
    }

    case "admin_item_variant_entry": {
      const draft = context.newItem;
      if (text.trim().toLowerCase() === "done") {
        if (!draft?.variants || draft.variants.length === 0) {
          await sendText(creds(vendor), phone, `Add at least one option first, or type "menu" to cancel.`);
          return;
        }
        await setState(vendor.id, phone, "admin_adding_item_prep", { newItem: draft });
        await sendText(
          creds(vendor),
          phone,
          `How many minutes does it usually take to prepare/process an order for this? (or type "skip" to default to ${defaultPrepMinutes(vendor.businessType)} min)`
        );
        return;
      }
      const parts = text.split(",").map((p) => p.trim());
      const label = parts[0];
      const priceKobo = parseAmountKobo(parts[1] ?? "");
      const stock = parts[2] ? Number.parseInt(parts[2], 10) : undefined;
      if (!label || label.length > 60 || !priceKobo || parts.length > 3 || (stock !== undefined && !(stock >= 0))) {
        await sendText(
          creds(vendor),
          phone,
          `Please use the format: label, price, stock — e.g. "Medium Blue, 5000, 10" (no commas inside the price).`
        );
        return;
      }
      const variants = [...(draft?.variants ?? []), { label, priceKobo, stockQuantity: stock }];
      await setState(vendor.id, phone, "admin_item_variant_entry", { newItem: { ...draft, variants } });
      await sendText(
        creds(vendor),
        phone,
        `✅ Added "${label}" — ${formatMoney(priceKobo, vendor.currency)}${stock !== undefined ? ` (stock: ${stock})` : ""}. Send the next option, or type "done".`
      );
      return;
    }

    case "admin_adding_item_price": {
      const priceKobo = parseAmountKobo(text);
      if (!priceKobo) {
        await sendText(creds(vendor), phone, "Please send a valid price, e.g. 2500.");
        return;
      }
      await setState(vendor.id, phone, "admin_adding_item_code", {
        newItem: { ...context.newItem, priceKobo },
      });
      await sendText(
        creds(vendor),
        phone,
        `Want to set your own code for this item, or let us generate one? A code helps you (and customers, if you share photos elsewhere) refer to it exactly — e.g. "TSHIRT-BLU-M". Type your own, or "auto".`
      );
      return;
    }

    case "admin_adding_item_code": {
      const trimmed = text.trim();
      if (!trimmed) {
        await sendText(creds(vendor), phone, `Type a code, or "auto" to generate one.`);
        return;
      }
      let customCode: string | undefined;
      if (trimmed.toLowerCase() !== "auto") {
        const normalized = normalizeSkuInput(trimmed);
        if (!normalized) {
          await sendText(creds(vendor), phone, `That code didn't leave any valid characters — try again, or type "auto".`);
          return;
        }
        if (!(await isSkuAvailable(vendor.id, normalized))) {
          await sendText(
            creds(vendor),
            phone,
            `You're already using "${normalized}" for another item. Send a different code, or type "auto".`
          );
          return;
        }
        customCode = normalized;
      }
      await setState(vendor.id, phone, "admin_adding_item_prep", {
        newItem: { ...context.newItem, customCode },
      });
      await sendText(
        creds(vendor),
        phone,
        `How many minutes does it usually take to prepare? (or type "skip" to default to ${defaultPrepMinutes(vendor.businessType)} min)`
      );
      return;
    }

    case "admin_adding_item_prep": {
      const trimmed = text.trim().toLowerCase();
      const fallback = defaultPrepMinutes(vendor.businessType);
      let prep: number;
      if (trimmed === "skip" || trimmed === "") {
        prep = fallback;
      } else {
        const parsed = Number.parseInt(text, 10);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 43_200) {
          await sendText(
            creds(vendor),
            phone,
            `Please send a whole number of minutes, e.g. 10, or type "skip" to default to ${fallback} min.`
          );
          return;
        }
        prep = parsed;
      }
      const draft = context.newItem;
      if (!draft?.name || !draft.category) {
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendText(creds(vendor), phone, "Something went wrong — let's start over.");
        await sendMenuList(vendor);
        return;
      }

      if (draft.variants && draft.variants.length > 0) {
        const product = await createProduct(vendor.id, { name: draft.name, category: draft.category });
        const createdVariants: Variant[] = [];
        for (const v of draft.variants) {
          createdVariants.push(
            await createVariant(vendor.id, product.id, {
              productName: product.name,
              attributes: { label: v.label },
              priceKobo: v.priceKobo,
              prepMinutes: prep,
              stockQuantity: v.stockQuantity,
            })
          );
        }
        await setState(vendor.id, phone, "admin_menu_list", {});
        const codeLines = createdVariants.map((v) => `${variantLabel(v)} — ${v.sku}`).join("\n");
        await sendText(
          creds(vendor),
          phone,
          `✅ Added "${product.name}" with ${draft.variants.length} option(s), ready in ~${formatEta(prep)}.\n\nCodes assigned:\n${codeLines}`
        );
        await askForPhoto(vendor, product.id);
        return;
      }

      if (!draft.priceKobo) {
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendText(creds(vendor), phone, "Something went wrong — let's start over.");
        await sendMenuList(vendor);
        return;
      }
      const { product, variant } = await createSingleVariantProduct(vendor.id, {
        name: draft.name,
        category: draft.category,
        priceKobo: draft.priceKobo,
        prepMinutes: prep,
        sku: draft.customCode,
      });
      await setState(vendor.id, phone, "admin_menu_list", {});
      await sendText(
        creds(vendor),
        phone,
        `✅ Added "${product.name}" — ${formatMoney(variant.priceKobo, vendor.currency)}, ready in ~${formatEta(variant.prepMinutes)}.\nCode: ${variant.sku}`
      );
      await askForPhoto(vendor, product.id);
      return;
    }

    case "admin_awaiting_photo": {
      if (context.pendingItemId && !msg.imageId && lower !== "skip") {
        await sendText(creds(vendor), phone, `Send a photo of the item, or type "skip".`);
        return;
      }
      if (context.pendingItemId && msg.imageId) {
        await sendText(creds(vendor), phone, await saveItemPhoto(vendor, context.pendingItemId, msg.imageId));
      }
      await setState(vendor.id, phone, "admin_menu_list", {});
      await sendMenuList(vendor);
      return;
    }

    case "admin_item_detail": {
      const itemId = context.pendingItemId;
      if (!itemId) {
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendMenuList(vendor);
        return;
      }
      if (text === "back") {
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendMenuList(vendor);
        return;
      }
      if (msg.imageId) {
        await sendText(creds(vendor), phone, await saveItemPhoto(vendor, itemId, msg.imageId));
        await sendItemDetail(vendor, itemId);
        return;
      }
      if (lower === "remove photo") {
        await removeItemPhoto(vendor.id, itemId);
        await sendItemDetail(vendor, itemId);
        return;
      }
      if (text === "toggle_avail") {
        const item = await getProductById(vendor.id, itemId);
        if (item) {
          await setProductAvailability(vendor.id, itemId, !item.isAvailable);
          await sendText(
            creds(vendor),
            phone,
            `"${item.name}" is now ${!item.isAvailable ? "available" : "hidden"}.`
          );
        }
        await sendItemDetail(vendor, itemId);
        return;
      }
      if (text === "delete_item") {
        const item = await getProductById(vendor.id, itemId);
        const outcome = await deleteProduct(vendor.id, itemId);
        if (outcome === "deleted") await discardPhoto(item?.imageUrl);
        await sendText(
          creds(vendor),
          phone,
          outcome === "hidden"
            ? `"${item?.name ?? "That item"}" appears in past orders, so it's been hidden from customers instead of deleted.`
            : `🗑️ Deleted "${item?.name ?? "item"}".`
        );
        await setState(vendor.id, phone, "admin_menu_list", {});
        await sendMenuList(vendor);
        return;
      }
      await sendItemDetail(vendor, itemId);
      return;
    }

    case "admin_faq_list": {
      if (text === "add_faq") {
        await setState(vendor.id, phone, "admin_adding_faq_question", {});
        await sendText(creds(vendor), phone, "What question should this FAQ answer? (shown as a topic hint to customers)");
      } else if (text.startsWith("faq_")) {
        const faqId = Number(text.slice(4));
        await setState(vendor.id, phone, "admin_faq_detail", { pendingFaqId: faqId });
        await sendFaqDetail(vendor, faqId);
      } else {
        await sendFaqList(vendor, parsePage(text) ?? 0);
      }
      return;
    }

    case "admin_adding_faq_question": {
      if (!text) {
        await sendText(creds(vendor), phone, "Please send the question text.");
        return;
      }
      await setState(vendor.id, phone, "admin_adding_faq_answer", { newFaq: { question: text } });
      await sendText(creds(vendor), phone, "And what's the answer?");
      return;
    }

    case "admin_adding_faq_answer": {
      if (!text || text.length > 3000) {
        await sendText(creds(vendor), phone, "Please send the answer text (up to 3000 characters).");
        return;
      }
      await setState(vendor.id, phone, "admin_adding_faq_keywords", {
        newFaq: { ...context.newFaq, answer: text },
      });
      await sendText(
        creds(vendor),
        phone,
        `Last step — what keywords should trigger this answer? Comma-separated, e.g: hours, open, close`
      );
      return;
    }

    case "admin_adding_faq_keywords": {
      const keywords = text
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      if (keywords.length === 0) {
        await sendText(creds(vendor), phone, "Please send at least one keyword, comma-separated.");
        return;
      }
      const draft = context.newFaq;
      if (!draft?.question || !draft.answer) {
        await setState(vendor.id, phone, "admin_faq_list", {});
        await sendText(creds(vendor), phone, "Something went wrong — let's start over.");
        await sendFaqList(vendor);
        return;
      }
      await createFaq(vendor.id, { question: draft.question, answer: draft.answer, keywords });
      await setState(vendor.id, phone, "admin_faq_list", {});
      await sendText(creds(vendor), phone, `✅ Added FAQ: "${draft.question}"`);
      await sendFaqList(vendor);
      return;
    }

    case "admin_faq_detail": {
      const faqId = context.pendingFaqId;
      if (!faqId) {
        await setState(vendor.id, phone, "admin_faq_list", {});
        await sendFaqList(vendor);
        return;
      }
      if (text === "delete_faq") {
        const faq = await getFaqById(vendor.id, faqId);
        await deleteFaq(vendor.id, faqId);
        await sendText(creds(vendor), phone, `🗑️ Deleted FAQ: "${faq?.question ?? ""}"`);
        await setState(vendor.id, phone, "admin_faq_list", {});
        await sendFaqList(vendor);
        return;
      }
      await setState(vendor.id, phone, "admin_faq_list", {});
      await sendFaqList(vendor);
      return;
    }

    case "admin_settings_menu": {
      if (text === "set_bank") {
        const banks = await listBanks(platformPaystackKey());
        await sendBankChoiceList(vendor, phone, pickPopularBanks(banks));
      } else if (text === "set_greeting") {
        await setState(vendor.id, phone, "admin_awaiting_greeting", {});
        await sendText(
          creds(vendor),
          phone,
          `Send the new greeting message, or send "default" to go back to the standard one.`
        );
      } else if (text === "set_currency") {
        await setState(vendor.id, phone, "admin_awaiting_currency", {});
        await sendInteractiveList(creds(vendor), phone, {
          bodyText: "Pick a currency:",
          buttonLabel: "Choose",
          sections: [
            {
              title: "Currency",
              rows: CURRENCIES.map((c) => ({ id: `curr_${c}`, title: c })),
            },
          ],
        });
      } else if (text === "set_pickup") {
        await setState(vendor.id, phone, "admin_awaiting_pickup_address", {});
        await sendText(
          creds(vendor),
          phone,
          `Where should riders collect orders? Type the address with a landmark, or share your location pin (📎 → Location).`
        );
      } else if (text === "set_distance") {
        if (vendor.pickupLat == null) {
          await sendText(
            creds(vendor),
            phone,
            `First save your pickup point as a location pin: Settings → Pickup address → 📎 → Location.`
          );
          await sendSettingsMenu(vendor);
          return;
        }
        await setState(vendor.id, phone, "admin_awaiting_distance_rates", {});
        const suggestion =
          vendor.currency === "NGN"
            ? ` Or send "default" for ${formatMoney(DEFAULT_BASE_KOBO, "NGN")} base + ${formatMoney(DEFAULT_PER_KM_KOBO, "NGN")} per km.`
            : "";
        await sendText(
          creds(vendor),
          phone,
          `Send your base fee and your rate per km in ${vendor.currency}, e.g. "500 150".${suggestion} Send "off" to charge only the flat fee.`
        );
      } else if (text === "toggle_delivery") {
        if (vendor.offersDelivery) {
          const updated = (await updateVendorSettings(vendor.id, { offersDelivery: false })) ?? vendor;
          await sendText(creds(vendor), phone, "✅ Delivery turned off — customers see pickup only now.");
          await sendSettingsMenu(updated);
        } else {
          await setState(vendor.id, phone, "admin_awaiting_delivery_fee", {});
          await sendText(
            creds(vendor),
            phone,
            `What's your flat delivery fee in ${vendor.currency}? (e.g. 1000, no symbol — this is added to the customer's total and settles to you along with the order)`
          );
        }
      } else {
        await sendSettingsMenu(vendor);
      }
      return;
    }

    case "admin_awaiting_pickup_address": {
      if (text.length < 5 || text.length > 300) {
        await sendText(creds(vendor), phone, "Please send the pickup address (5–300 characters), or share a location pin.");
        return;
      }
      const updated =
        (await updateVendorSettings(vendor.id, {
          pickupAddress: text,
          // A typed address clears the old pin, so distances are never measured from a previous location.
          pickupLat: msg.location?.latitude ?? null,
          pickupLng: msg.location?.longitude ?? null,
        })) ?? vendor;
      await setState(vendor.id, phone, "admin_settings_menu", {});
      await sendText(creds(vendor), phone, "✅ Pickup address saved.");
      await sendSettingsMenu(updated);
      return;
    }

    case "admin_awaiting_distance_rates": {
      let rates: { deliveryBaseKobo: number | null; deliveryPerKmKobo: number | null };
      if (lower === "off") {
        rates = { deliveryBaseKobo: null, deliveryPerKmKobo: null };
      } else if (lower === "default" && vendor.currency === "NGN") {
        rates = { deliveryBaseKobo: DEFAULT_BASE_KOBO, deliveryPerKmKobo: DEFAULT_PER_KM_KOBO };
      } else {
        const parts = text.split(/[\s,;/]+/).filter(Boolean);
        const base = parts.length === 2 ? parseAmountKobo(parts[0]!) : null;
        const perKm = parts.length === 2 ? parseAmountKobo(parts[1]!) : null;
        if (base === null || !perKm) {
          await sendText(creds(vendor), phone, `Send two amounts without commas inside them, e.g. "500 150", or "off".`);
          return;
        }
        rates = { deliveryBaseKobo: base, deliveryPerKmKobo: perKm };
      }
      const updated = (await updateVendorSettings(vendor.id, rates)) ?? vendor;
      await setState(vendor.id, phone, "admin_settings_menu", {});
      await sendText(
        creds(vendor),
        phone,
        rates.deliveryPerKmKobo === null
          ? "✅ Distance pricing off — delivery uses your flat fee."
          : `✅ Delivery is now ${formatMoney(rates.deliveryBaseKobo!, vendor.currency)} + ${formatMoney(rates.deliveryPerKmKobo, vendor.currency)} per km.${updated.offersDelivery ? " Your flat fee still applies when a customer types an address instead of sharing a pin." : ` Now choose "Turn on delivery" and set a flat fee for typed addresses.`}`
      );
      await sendSettingsMenu(updated);
      return;
    }

    case "admin_awaiting_delivery_fee": {
      const feeKobo = parseAmountKobo(text);
      if (feeKobo === null) {
        await sendText(creds(vendor), phone, "Please send a valid amount, e.g. 1000.");
        return;
      }
      const updated =
        (await updateVendorSettings(vendor.id, { offersDelivery: true, deliveryFeeKobo: feeKobo })) ??
        vendor;
      await setState(vendor.id, phone, "admin_settings_menu", {});
      await sendText(
        creds(vendor),
        phone,
        `✅ Delivery turned on — ${formatMoney(feeKobo, vendor.currency)} flat fee. Customers will be asked to choose pickup or delivery at checkout.`
      );
      await sendSettingsMenu(updated);
      return;
    }

    case "admin_awaiting_bank_choice": {
      if (text === "bank_other") {
        await setState(vendor.id, phone, "admin_awaiting_bank_search", {});
        await sendText(creds(vendor), phone, `Type your bank's name (e.g. "Sterling" or "Providus").`);
        return;
      }
      const match = /^bank_(.+)$/.exec(text);
      const bank = match ? (context.bankOptions ?? []).find((b) => b.code === match[1]) : undefined;
      if (!bank) {
        await sendText(creds(vendor), phone, "Please pick a bank from the list.");
        return;
      }
      await setState(vendor.id, phone, "admin_awaiting_account_number", {
        newBank: { bankCode: bank.code, bankName: bank.name },
      });
      await sendText(creds(vendor), phone, `${bank.name} — what's the account number? (10 digits)`);
      return;
    }

    case "admin_awaiting_bank_search": {
      if (!text) {
        await sendText(creds(vendor), phone, "Please type part of your bank's name.");
        return;
      }
      const all = await listBanks(platformPaystackKey());
      const needle = text.toLowerCase();
      const matches = all.filter((b) => b.name.toLowerCase().includes(needle)).slice(0, 9);
      if (matches.length === 0) {
        await sendText(
          creds(vendor),
          phone,
          `No bank found matching "${text}". Try a different spelling, or type "menu" to cancel.`
        );
        return;
      }
      await sendBankChoiceList(vendor, phone, matches);
      return;
    }

    case "admin_awaiting_account_number": {
      const accountNumber = text.replace(/\D/g, "");
      if (accountNumber.length < 10) {
        await sendText(creds(vendor), phone, "Please send a valid account number (10 digits).");
        return;
      }
      const bank = context.newBank;
      if (!bank?.bankCode || !bank.bankName) {
        await setState(vendor.id, phone, "admin_settings_menu", {});
        await sendText(creds(vendor), phone, "Something went wrong — let's start over from Settings.");
        await sendSettingsMenu(vendor);
        return;
      }
      try {
        const resolved = await resolveAccountNumber(platformPaystackKey(), accountNumber, bank.bankCode);
        await setState(vendor.id, phone, "admin_confirming_bank_account", {
          newBank: { ...bank, accountNumber: resolved.accountNumber, accountName: resolved.accountName },
        });
        await sendInteractiveButtons(
          creds(vendor),
          phone,
          `We found: ${resolved.accountName}\n${bank.bankName} · ${resolved.accountNumber}\n\nIs this correct?`,
          [
            { id: "confirm_bank_yes", title: "✅ Yes, that's me" },
            { id: "confirm_bank_no", title: "❌ No, retry" },
          ]
        );
      } catch {
        await sendText(
          creds(vendor),
          phone,
          `Couldn't verify that account number at ${bank.bankName} — double check it and send it again, or type "menu" to cancel.`
        );
      }
      return;
    }

    case "admin_confirming_bank_account": {
      const bank = context.newBank;
      if (text === "confirm_bank_no" || !bank?.accountNumber || !bank.accountName || !bank.bankCode || !bank.bankName) {
        const banks = await listBanks(platformPaystackKey());
        await sendText(creds(vendor), phone, "No problem — let's try again.");
        await sendBankChoiceList(vendor, phone, pickPopularBanks(banks));
        return;
      }
      if (text === "confirm_bank_yes") {
        try {
          const { subaccountCode } = await createSubaccount({
            secretKey: platformPaystackKey(),
            businessName: vendor.businessName,
            bankCode: bank.bankCode,
            accountNumber: bank.accountNumber,
            percentageCharge: 0,
          });
          const updated = await linkVendorSubaccount(vendor.id, {
            subaccountCode,
            bankCode: bank.bankCode,
            bankName: bank.bankName,
            accountNumber: bank.accountNumber,
            accountName: bank.accountName,
          });
          await setState(vendor.id, phone, "admin_settings_menu", {});
          await sendText(
            creds(vendor),
            phone,
            `✅ Payout account set — orders will pay straight into ${bank.accountName} at ${bank.bankName}. Customers can now check out.`
          );
          await sendSettingsMenu(updated ?? vendor);
        } catch (err) {
          console.error("Failed to create Paystack subaccount", err);
          await setState(vendor.id, phone, "admin_settings_menu", {});
          await sendText(
            creds(vendor),
            phone,
            "Something went wrong setting up your payout account. Please try again from Settings, or contact support."
          );
          await sendSettingsMenu(vendor);
        }
        return;
      }
      await sendInteractiveButtons(
        creds(vendor),
        phone,
        `We found: ${bank.accountName}\n${bank.bankName} · ${bank.accountNumber}\n\nIs this correct?`,
        [
          { id: "confirm_bank_yes", title: "✅ Yes, that's me" },
          { id: "confirm_bank_no", title: "❌ No, retry" },
        ]
      );
      return;
    }

    case "admin_billing_menu": {
      const planMatch = /^sub_(daily|monthly|yearly)$/.exec(text);
      if (planMatch) {
        const planId = planMatch[1] as SubscriptionPlanId;
        const plan = SUBSCRIPTION_PLANS[planId];
        const payment = await initializeSubscriptionPayment(vendor, planId);
        console.log(`Subscription payment link for vendor ${vendor.id} (${plan.label}): ${payment.authorizationUrl}`);
        await sendText(
          creds(vendor),
          phone,
          `Tap below to pay ${formatMoney(plan.amountKobo, "NGN")} for the ${plan.label} plan:\n${payment.authorizationUrl}\n\nWe'll message you here the moment it's confirmed.`
        );
        return;
      }
      if (text === "coupon") {
        await setState(vendor.id, phone, "admin_awaiting_coupon_code", {});
        await sendText(creds(vendor), phone, "Send your coupon code.");
        return;
      }
      if (text === "sub_topup") {
        await setState(vendor.id, phone, "admin_awaiting_topup_amount", {});
        await sendText(
          creds(vendor),
          phone,
          `How much do you want to pay? Every ${formatMoney(DAILY_RATE_KOBO, "NGN")} gives you 1 day — e.g. send 5000 for 5 days. (For a full month, the ${formatMoney(SUBSCRIPTION_PLANS.monthly.amountKobo, "NGN")} Monthly plan is cheaper.)`
        );
        return;
      }
      await sendBillingMenu(vendor);
      return;
    }

    case "admin_awaiting_topup_amount": {
      const amountKobo = parseAmountKobo(text);
      if (amountKobo === null || amountKobo < DAILY_RATE_KOBO) {
        await sendText(
          creds(vendor),
          phone,
          `Please send an amount of at least ${formatMoney(DAILY_RATE_KOBO, "NGN")}, or type "menu" to cancel.`
        );
        return;
      }
      const payment = await initializeTopUpPayment(vendor, amountKobo);
      await setState(vendor.id, phone, "admin_billing_menu", {});
      await sendText(
        creds(vendor),
        phone,
        `Tap below to pay ${formatMoney(amountKobo, "NGN")}:\n${payment.authorizationUrl}\n\nWe'll message you here the moment it's confirmed.`
      );
      return;
    }

    case "admin_awaiting_coupon_code": {
      const result = await redeemCoupon(vendor.id, text);
      if (result.ok) {
        await setState(vendor.id, phone, "admin_billing_menu", {});
        await sendText(
          creds(vendor),
          phone,
          `🎉 Coupon applied! You've got ${result.freeMonths} free month(s) — active until ${result.newExpiresAt.toLocaleDateString("en-NG")}.`
        );
        await sendBillingMenu(vendor);
        return;
      }
      const reasonCopy: Record<string, string> = {
        not_found: `That code isn't valid. Check it and try again, or type "menu" to cancel.`,
        exhausted: "That code has already been fully redeemed.",
        already_used: "You've already used that code.",
      };
      await sendText(creds(vendor), phone, reasonCopy[result.reason] ?? "Something went wrong. Please try again.");
      if (result.reason !== "not_found") {
        await setState(vendor.id, phone, "admin_billing_menu", {});
        await sendBillingMenu(vendor);
      }
      return;
    }

    case "admin_awaiting_greeting": {
      if (!text || text.length > 1000) {
        await sendText(creds(vendor), phone, "Please send a greeting of up to 1000 characters.");
        return;
      }
      const value = lower === "default" ? null : text;
      const updatedAfterGreeting = (await updateVendorSettings(vendor.id, { greetingMessage: value })) ?? vendor;
      await setState(vendor.id, phone, "admin_settings_menu", {});
      await sendText(creds(vendor), phone, value ? "✅ Greeting updated." : "✅ Reverted to the default greeting.");
      await sendSettingsMenu(updatedAfterGreeting);
      return;
    }

    case "admin_awaiting_currency": {
      const match = /^curr_([A-Z]{3})$/.exec(text);
      if (!match || !CURRENCIES.includes(match[1] as (typeof CURRENCIES)[number])) {
        await sendText(creds(vendor), phone, "Please pick a currency from the list.");
        return;
      }
      const updatedAfterCurrency = (await updateVendorSettings(vendor.id, { currency: match[1] })) ?? vendor;
      await setState(vendor.id, phone, "admin_settings_menu", {});
      await sendText(creds(vendor), phone, `✅ Currency set to ${match[1]}.`);
      await sendSettingsMenu(updatedAfterCurrency);
      return;
    }

    default: {
      await setState(vendor.id, phone, "admin_main_menu", {});
      await sendAdminMainMenu(vendor);
      return;
    }
  }
}

/** After adding an item: offer a photo, or go straight back to the list if photos aren't set up. */
async function askForPhoto(vendor: Vendor, productId: number): Promise<void> {
  if (!photosEnabled()) {
    await sendMenuList(vendor);
    return;
  }
  await setState(vendor.id, vendor.adminPhone, "admin_awaiting_photo", { pendingItemId: productId });
  await sendText(
    creds(vendor),
    vendor.adminPhone,
    `Want customers to see it? Send a photo of the item now, or type "skip".`
  );
}

async function sendAdminMainMenu(vendor: Vendor): Promise<void> {
  const catalogLabel = vendor.businessType === "goods" ? "🛍️ Catalog" : "🌯 Menu";
  const catalogDescription =
    vendor.businessType === "goods" ? "Add, hide, or delete products & variants" : "Add, hide, or delete items";

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    headerText: `${vendor.businessName} — Admin`,
    bodyText: "What would you like to manage?",
    buttonLabel: "Choose an option",
    sections: [
      {
        title: "Admin menu",
        rows: [
          { id: "orders", title: "📦 Orders", description: "View and update order status" },
          { id: "reports", title: "📊 Reports", description: "Sales, past orders and stock" },
          { id: "menu_items", title: catalogLabel, description: catalogDescription },
          { id: "faqs", title: "❓ FAQs", description: "Manage what the bot answers" },
          { id: "settings", title: "⚙️ Settings", description: "Payout account, greeting, currency" },
          { id: "billing", title: "🧾 Billing", description: "Subscription status and payment" },
        ],
      },
    ],
  });
}

async function sendOrdersList(vendor: Vendor, page = 0): Promise<void> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.vendorId, vendor.id), inArray(orders.status, [...ACTIVE_ORDER_STATUSES])))
    .orderBy(desc(orders.createdAt))
    .limit(100);

  if (rows.length === 0) {
    await sendText(creds(vendor), vendor.adminPhone, "No active orders right now.");
    await sendAdminMainMenu(vendor);
    return;
  }

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: "Active orders:",
    buttonLabel: "Pick an order",
    sections: [
      {
        title: "Orders",
        rows: paginateRows(
          rows.map((o) => ({
            id: `order_${o.id}`,
            title: `Order #${o.id}`,
            description: truncate(`${o.status} · ${formatMoney(o.totalKobo, vendor.currency)}`, 72),
          })),
          page
        ),
      },
    ],
  });
}

async function sendOrderDetail(vendor: Vendor, orderId: number): Promise<void> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.vendorId, vendor.id)))
    .limit(1);

  if (!order) {
    await sendText(creds(vendor), vendor.adminPhone, "That order wasn't found.");
    await sendOrdersList(vendor);
    return;
  }

  const items = await db
    .select({
      quantity: orderItems.quantity,
      productName: products.name,
      attributes: productVariants.attributes,
      unitPriceKobo: orderItems.unitPriceKobo,
    })
    .from(orderItems)
    .innerJoin(productVariants, eq(orderItems.productVariantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(eq(orderItems.orderId, orderId));

  const lines = items
    .map((i) => {
      const label = (i.attributes as Record<string, string>)?.label;
      const name = label ? `${i.productName} (${label})` : i.productName;
      return `${i.quantity}x ${name} — ${formatMoney(i.unitPriceKobo * i.quantity, vendor.currency)}`;
    })
    .join("\n");
  const action = NEXT_STATUS[order.status];

  const fulfillmentLine =
    order.fulfillmentType === "delivery"
      ? `🚚 Delivery to: ${order.deliveryAddress}`
      : "🏪 Pickup";

  const job = order.fulfillmentType === "delivery" ? await getJobForOrder(order.id) : undefined;
  const riderLine =
    job?.status === "offered"
      ? "\n🛵 Waiting for a rider to accept"
      : job?.riderPhone
        ? `\n🛵 Rider: +${job.riderPhone} (${job.status.replace("_", " ")})`
        : "";

  const body = `Order #${order.id} — ${order.status}\n${fulfillmentLine}${riderLine}\n${lines}\nTotal: ${formatMoney(order.totalKobo, vendor.currency)}`;

  const buttons = [{ id: "back", title: "⬅️ Back" }];
  if (
    order.fulfillmentType === "delivery" &&
    DISPATCHABLE_ORDER_STATUSES.includes(order.status) &&
    (!job || job.status === "offered" || job.status === "cancelled")
  ) {
    buttons.unshift({ id: "request_rider", title: "🛵 Request rider" });
  }
  if (action) buttons.unshift({ id: "advance", title: action.label });

  await sendInteractiveButtons(creds(vendor), vendor.adminPhone, body, buttons);
}

function priceSummary(item: { variants: Array<{ priceKobo: number }> }, currency: string): string {
  if (item.variants.length <= 1) {
    return formatMoney(item.variants[0]?.priceKobo ?? 0, currency);
  }
  const prices = item.variants.map((v) => v.priceKobo);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max
    ? `${formatMoney(min, currency)} · ${item.variants.length} options`
    : `${formatMoney(min, currency)}–${formatMoney(max, currency)} · ${item.variants.length} options`;
}

async function sendMenuList(vendor: Vendor, page = 0): Promise<void> {
  const items = await getAllProducts(vendor.id);
  const isFood = vendor.businessType === "food";
  const hasItems = items.length > 0;

  const fixedRows = [
    { id: "add_item", title: "➕ Add new item" },
    ...(!hasItems && isFood
      ? [{ id: "sample_menu", title: "⚡ Use starter menu", description: "14 ready-made shawarma/pasta/grill items" }]
      : []),
    ...(hasItems
      ? [{ id: "catalogue", title: "📋 Full catalogue", description: "See every item and its code at once" }]
      : []),
  ];
  const itemRows = items.map((item) => ({
    id: `item_${item.id}`,
    title: truncate(item.name, 24),
    description: truncate(
      `${priceSummary(item, vendor.currency)} · ${categoryLabel(item.category)} · ${item.isAvailable ? "Available" : "Hidden"}`,
      72
    ),
  }));
  const rows = [...fixedRows, ...paginateRows(itemRows, page, fixedRows.length)];

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: hasItems
      ? isFood
        ? "Your menu:"
        : "Your catalog:"
      : isFood
        ? "Your menu is empty. Add your first item, or use our starter menu as a base to customize!"
        : "Your catalog is empty. Add your first item!",
    buttonLabel: "Manage",
    sections: [{ title: isFood ? "Menu" : "Catalog", rows }],
  });
}

/** A plain-text dump of every item + its code, for vendors to copy/screenshot as a reference — e.g. to label photos posted elsewhere, since the bot itself can't show images. Chunked because WhatsApp caps a single text message around 4096 characters. */
async function sendCatalogue(vendor: Vendor): Promise<void> {
  const items = await getAllProducts(vendor.id);
  if (items.length === 0) {
    await sendText(creds(vendor), vendor.adminPhone, "Your catalogue is empty — add an item first.");
    return;
  }

  const lines: string[] = [];
  for (const item of items) {
    for (const v of item.variants) {
      const label = variantLabel(v);
      const name = label ? `${item.name} (${label})` : item.name;
      const status = v.isAvailable && item.isAvailable ? "" : " [hidden]";
      lines.push(`${v.sku} — ${name} — ${formatMoney(v.priceKobo, vendor.currency)}${status}`);
    }
  }

  const header = `📋 Full catalogue (${lines.length} item${lines.length === 1 ? "" : "s"}):\n\n`;
  const CHUNK = 3800;
  let buffer = header;
  for (const line of lines) {
    if (buffer.length + line.length + 1 > CHUNK) {
      await sendText(creds(vendor), vendor.adminPhone, buffer.trimEnd());
      buffer = "";
    }
    buffer += line + "\n";
  }
  if (buffer.trim()) {
    await sendText(creds(vendor), vendor.adminPhone, buffer.trimEnd());
  }
}

async function sendItemDetail(vendor: Vendor, itemId: number): Promise<void> {
  const item = await getProductById(vendor.id, itemId);
  if (!item) {
    await sendText(creds(vendor), vendor.adminPhone, "That item wasn't found.");
    await sendMenuList(vendor);
    return;
  }

  const variantLines = item.variants
    .map((v) => {
      const label = variantLabel(v);
      const stock = v.stockQuantity != null ? ` · stock: ${v.stockQuantity}` : "";
      return `${label ? `${label} — ` : ""}${formatMoney(v.priceKobo, vendor.currency)} (${v.sku})${stock}`;
    })
    .join("\n");

  const photoLine = !photosEnabled()
    ? ""
    : item.imageUrl
      ? `\n📷 Send a new photo to replace this one, or type "remove photo".`
      : "\n📷 No photo yet. Send one now to add it.";

  await sendInteractiveButtons(
    creds(vendor),
    vendor.adminPhone,
    `${item.name}\n${categoryLabel(item.category)} · ready in ~${formatEta(item.variants[0]?.prepMinutes ?? 0)}\n${variantLines}\nStatus: ${item.isAvailable ? "Available" : "Hidden"}${photoLine}`,
    [
      { id: "toggle_avail", title: item.isAvailable ? "Hide" : "Unhide" },
      { id: "delete_item", title: "🗑️ Delete" },
      { id: "back", title: "⬅️ Back" },
    ],
    item.imageUrl
  );
}

async function sendFaqList(vendor: Vendor, page = 0): Promise<void> {
  const list = await getAllFaqs(vendor.id);

  const faqRows = list.map((faq) => ({
    id: `faq_${faq.id}`,
    title: truncate(faq.question, 24),
    description: truncate(faq.answer, 72),
  }));
  const rows = [{ id: "add_faq", title: "➕ Add new FAQ" }, ...paginateRows(faqRows, page, 1)];

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: list.length === 0 ? "No FAQs yet. Add your first one!" : "Your FAQs:",
    buttonLabel: "Manage",
    sections: [{ title: "FAQs", rows }],
  });
}

async function sendFaqDetail(vendor: Vendor, faqId: number): Promise<void> {
  const faq = await getFaqById(vendor.id, faqId);
  if (!faq) {
    await sendText(creds(vendor), vendor.adminPhone, "That FAQ wasn't found.");
    await sendFaqList(vendor);
    return;
  }

  await sendInteractiveButtons(
    creds(vendor),
    vendor.adminPhone,
    `Q: ${faq.question}\nA: ${faq.answer}\nKeywords: ${faq.keywords.join(", ")}`,
    [
      { id: "delete_faq", title: "🗑️ Delete" },
      { id: "back", title: "⬅️ Back" },
    ]
  );
}

async function sendSettingsMenu(vendor: Vendor): Promise<void> {
  const pricing = distancePricing(vendor);
  const summary = [
    `Business: ${vendor.businessName}`,
    `Currency: ${vendor.currency}`,
    `Payout account: ${
      vendor.paystackSubaccountCode
        ? `✅ ${vendor.settlementAccountName} — ${vendor.settlementBankName}`
        : "❌ not set — customers can't check out yet"
    }`,
    `Greeting: ${vendor.greetingMessage ? "custom" : "default"}`,
    `Delivery: ${vendor.offersDelivery ? `✅ ${formatMoney(vendor.deliveryFeeKobo ?? 0, vendor.currency)} flat fee` : "❌ pickup only"}`,
    `Rider pickup: ${vendor.pickupAddress ?? "not set"}`,
    `Distance pricing: ${pricing ? `${formatMoney(pricing.baseKobo, vendor.currency)} + ${formatMoney(pricing.perKmKobo, vendor.currency)} per km` : "off"}`,
  ].join("\n");

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: summary,
    buttonLabel: "Choose",
    sections: [
      {
        title: "Settings",
        rows: [
          { id: "set_bank", title: "🏦 Set payout bank" },
          { id: "set_greeting", title: "💬 Set greeting" },
          { id: "set_currency", title: "💱 Change currency" },
          { id: "set_pickup", title: "📍 Pickup address", description: "Where riders collect orders" },
          { id: "set_distance", title: "📏 Distance pricing", description: "Base fee plus a rate per km" },
          { id: "toggle_delivery", title: vendor.offersDelivery ? "🚚 Turn off delivery" : "🚚 Turn on delivery" },
        ],
      },
    ],
  });
}

async function sendBillingMenu(vendor: Vendor): Promise<void> {
  const active = isSubscriptionActive(vendor);
  const credit = vendor.subscriptionCreditKobo
    ? ` (${formatMoney(vendor.subscriptionCreditKobo, "NGN")} credit towards your next day)`
    : "";
  const statusLine = active
    ? `✅ Active until ${vendor.subscriptionExpiresAt!.toLocaleDateString("en-NG")}`
    : "❌ Not active — customers can't check out until you subscribe";

  await sendInteractiveList(creds(vendor), vendor.adminPhone, {
    bodyText: `Subscription: ${statusLine}${credit}`,
    buttonLabel: "Choose a plan",
    sections: [
      {
        title: "Subscribe",
        rows: [
          { id: "sub_daily", title: "Daily — ₦1,000" },
          { id: "sub_monthly", title: "Monthly — ₦20,000" },
          { id: "sub_yearly", title: "Yearly — ₦100,000" },
          { id: "sub_topup", title: "💵 Pay any amount", description: "₦1,000 buys 1 day" },
          { id: "coupon", title: "🎟️ Enter coupon code" },
        ],
      },
    ],
  });
}

