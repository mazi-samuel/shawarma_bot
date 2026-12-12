import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  varchar,
  primaryKey,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Suggested categories shown to "food" vendors as quick-picks when adding an
// item — stored as plain text on products.category either way (see below),
// so a vendor can also type their own. "goods" vendors always type their own
// category (Shirts, Shoes, Bags, ...) since there's no sensible fixed list.
export const FOOD_CATEGORY_SUGGESTIONS = ["Shawarma", "Pasta", "Grill", "Rice", "Pastry", "Drink", "Other"] as const;

export const businessTypeValues = ["food", "goods"] as const;
export type BusinessType = (typeof businessTypeValues)[number];

export const orderStatusValues = [
  "cart",
  "awaiting_payment",
  "paid",
  "preparing",
  "ready",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof orderStatusValues)[number];

export const conversationStepValues = [
  // customer flow
  "idle",
  "main_menu",
  "browsing_category",
  "browsing_item",
  "browsing_variant",
  "awaiting_item_code",
  "awaiting_quantity",
  "cart_review",
  "awaiting_fulfillment_choice",
  "awaiting_delivery_address",
  "awaiting_payment",
  "faq",
  // admin flow — reached only when the sender's number matches vendors.adminPhone
  "admin_main_menu",
  "admin_orders_list",
  "admin_order_detail",
  "admin_menu_list",
  "admin_confirming_sample_menu",
  "admin_adding_item_name",
  "admin_adding_item_category",
  "admin_item_has_variants",
  "admin_item_variant_entry",
  "admin_adding_item_price",
  "admin_adding_item_code",
  "admin_adding_item_prep",
  "admin_item_detail",
  "admin_awaiting_photo",
  "admin_faq_list",
  "admin_adding_faq_question",
  "admin_adding_faq_answer",
  "admin_adding_faq_keywords",
  "admin_faq_detail",
  "admin_settings_menu",
  "admin_awaiting_delivery_fee",
  "admin_awaiting_pickup_address",
  "admin_awaiting_distance_rates",
  "admin_awaiting_topup_amount",
  "admin_awaiting_bank_choice",
  "admin_awaiting_bank_search",
  "admin_awaiting_account_number",
  "admin_confirming_bank_account",
  "admin_awaiting_greeting",
  "admin_awaiting_currency",
  "admin_billing_menu",
  "admin_reports_menu",
  "admin_history_list",
  "admin_stock_list",
  "admin_awaiting_stock_count",
  "admin_awaiting_coupon_code",
] as const;
export type ConversationStep = (typeof conversationStepValues)[number];

/**
 * One row per independent seller on the platform — food vendors, clothing/
 * goods vendors, or any future `businessType`. Everything else (catalog,
 * orders, conversation state, FAQs) is scoped to a vendorId so the same
 * deployment can serve any number of independent sellers of any type.
 *
 * WhatsApp app-level secrets (WHATSAPP_APP_SECRET / WHATSAPP_VERIFY_TOKEN)
 * stay as platform env vars, not per-vendor columns, because they belong to
 * the one shared Meta App the platform operates — every vendor's WhatsApp
 * number is added as a phone number under that single app (the same model
 * WhatsApp BSPs like Twilio/360dialog/Wati use). What IS per-vendor is each
 * vendor's own phone_number_id + access token (for sending) and their own
 * Paystack secret key (so their money settles to their own bank account).
 *
 * There are no passwords or web logins anywhere in this system: a vendor's
 * admin identity IS their `adminPhone` — any message sent to their live
 * WhatsApp number FROM that phone number is treated as an admin command
 * rather than a customer order (see src/lib/bot/admin-flow.ts). A vendor
 * exists with `whatsappPhoneNumberId`/`whatsappToken` still null between
 * the moment they register (via the platform's WhatsApp number) and the
 * moment the operator links their number (see src/lib/bot/platform.ts) —
 * during that window they simply can't be messaged yet.
 *
 * Payments run through ONE platform-level Paystack account (PAYSTACK_SECRET_KEY),
 * not a key per vendor: each vendor is a Paystack **subaccount** under that
 * account (created via src/lib/paystack/client.ts createSubaccount), needing
 * only their settlement bank + account number — no vendor-side Paystack
 * signup at all. `paystackSubaccountCode` is what checkout splits payment to;
 * `percentage_charge` on that subaccount is 0, so the vendor's subaccount
 * receives the full order amount (see src/lib/bot/messages.ts calculateCustomerChargeKobo
 * for how Paystack's own processing fee is passed on to the customer instead
 * of eaten by either side). `paystackSecretKey` is kept only for any
 * already-linked vendor still on the old per-vendor-key model.
 *
 * Platform revenue is a separate flat subscription (see src/lib/billing/subscription.ts),
 * charged to the platform's own Paystack account — unrelated to subaccount splits.
 */
export const vendors = pgTable("vendors", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 60 }).notNull().unique(),
  businessName: varchar("business_name", { length: 120 }).notNull(),
  // Picked at registration (see src/lib/bot/platform.ts) — drives which
  // catalog UX the vendor's admin flow uses (src/lib/bot/menu-flow.ts):
  // "food" items are single-variant with a suggested category list; "goods"
  // items can have multiple variants (size/color/etc.) with their own price
  // and stock, each with an auto-generated SKU code.
  businessType: varchar("business_type", { length: 20 }).notNull().$type<BusinessType>().default("food"),
  adminPhone: varchar("admin_phone", { length: 20 }).notNull().unique(),
  currency: varchar("currency", { length: 3 }).notNull().default("NGN"),
  timezone: varchar("timezone", { length: 60 }).notNull().default("Africa/Lagos"),
  whatsappPhoneNumberId: varchar("whatsapp_phone_number_id", { length: 60 }).unique(),
  whatsappToken: text("whatsapp_token"),
  // Collected at registration so the operator knows up front what number to
  // add in Meta, and the vendor is warned early that it must be either fresh
  // (never used on WhatsApp) or one they're willing to migrate/delete off
  // regular WhatsApp — Meta rejects adding a number still active elsewhere.
  intendedWhatsappNumber: varchar("intended_whatsapp_number", { length: 20 }),
  // Captured once at registration (see platform.ts awaiting_referral_code) —
  // which creator/affiliate sent this vendor, if any. See `affiliates` and
  // `affiliateCredits` below for how this turns into money owed.
  referralCode: varchar("referral_code", { length: 30 }),
  paystackSecretKey: text("paystack_secret_key"),
  paystackSubaccountCode: varchar("paystack_subaccount_code", { length: 60 }),
  settlementBankCode: varchar("settlement_bank_code", { length: 10 }),
  settlementBankName: varchar("settlement_bank_name", { length: 120 }),
  settlementAccountNumber: varchar("settlement_account_number", { length: 20 }),
  settlementAccountName: varchar("settlement_account_name", { length: 120 }),
  greetingMessage: text("greeting_message"),
  // Flat-rate delivery, opt-in per vendor (see src/lib/bot/admin-flow.ts Settings
  // → Delivery). When off, checkout is pickup-only exactly as before — this is
  // purely additive. deliveryFeeKobo is added to the order total (it's the
  // vendor's own logistics cost, not a platform fee) and settles to them same
  // as everything else via their subaccount.
  offersDelivery: boolean("offers_delivery").notNull().default(false),
  deliveryFeeKobo: integer("delivery_fee_kobo"),
  // Where riders collect orders from (see src/lib/bot/dispatch.ts).
  pickupAddress: text("pickup_address"),
  // Set when the pickup address was shared as a pin; needed for distance pricing.
  pickupLat: doublePrecision("pickup_lat"),
  pickupLng: doublePrecision("pickup_lng"),
  // Distance pricing (see src/lib/bot/delivery.ts); null = flat deliveryFeeKobo only.
  deliveryBaseKobo: integer("delivery_base_kobo"),
  deliveryPerKmKobo: integer("delivery_per_km_kobo"),
  // Part of a top-up too small to buy a whole day, carried to the next payment.
  subscriptionCreditKobo: integer("subscription_credit_kobo").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  subscriptionExpiresAt: timestamp("subscription_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Launch promo codes — each redeemable a fixed number of times for N free subscription months. */
export const coupons = pgTable("coupons", {
  code: varchar("code", { length: 30 }).primaryKey(),
  freeMonths: integer("free_months").notNull().default(2),
  maxRedemptions: integer("max_redemptions").notNull().default(1),
  redemptionCount: integer("redemption_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: serial("id").primaryKey(),
    couponCode: varchar("coupon_code", { length: 30 })
      .notNull()
      .references(() => coupons.code),
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.couponCode, table.vendorId)]
);

/** A content creator/influencer's referral code — see src/lib/billing/affiliates.ts. */
export const affiliates = pgTable("affiliates", {
  code: varchar("code", { length: 30 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  phone: varchar("phone", { length: 20 }),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Money owed to a creator for one vendor they referred — created only once
 * a vendor actually goes live (see platform.ts "link" command), not at
 * registration, so it can't be farmed by sign-ups that never become real
 * shops. The operator pays creators manually (bank transfer, however they
 * normally would) and marks a credit "paid" afterward — this is a ledger,
 * not an automated payout.
 */
export const affiliateCredits = pgTable(
  "affiliate_credits",
  {
    id: serial("id").primaryKey(),
    affiliateCode: varchar("affiliate_code", { length: 30 })
      .notNull()
      .references(() => affiliates.code),
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    amountKobo: integer("amount_kobo").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("pending").$type<"pending" | "paid">(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  // One credit per vendor, ever — a vendor can only be "successfully onboarded" once.
  (table) => [unique().on(table.vendorId)]
);

/**
 * A sellable thing a vendor offers — "Beef Shawarma", "Classic T-Shirt". Every
 * product has one or more `productVariants` (below); a plain food item with
 * no real variations still gets exactly one variant row (attributes: {}), so
 * browsing/cart/checkout code never has to special-case "has variants or
 * not" — it always operates on variants.
 */
export const products = pgTable("products", {
  id: serial("id").primaryKey(),
  vendorId: integer("vendor_id")
    .notNull()
    .references(() => vendors.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  // Free text, not a fixed enum — food vendors get suggested picks
  // (FOOD_CATEGORY_SUGGESTIONS) but can type their own; goods vendors always
  // type their own (Shirts, Shoes, Bags, ...).
  category: varchar("category", { length: 60 }).notNull(),
  description: text("description").notNull().default(""),
  imageUrl: text("image_url"),
  isAvailable: boolean("is_available").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One buyable option of a product — for food, the product's only variant
 * (attributes: {}); for goods, one per size/color/etc. combination, each
 * with its own price and stock. `sku` is a short code — either typed by the
 * vendor themselves, or auto-generated from the product name + variant label
 * (see menu-flow.ts generateSku) so it's recognizable on sight ("TSHIRT-BLU-M"),
 * not a random string. Customers can type this code directly to order an item
 * without browsing — useful since the bot can't show photos, so a vendor
 * posts pictures elsewhere (WhatsApp Status, a physical tag) labeled with
 * the code. `vendorId` is denormalized from products so codes are scoped
 * and looked up per-vendor without a join, and the same code text can be
 * reused by two different vendors.
 */
export const productVariants = pgTable(
  "product_variants",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    sku: varchar("sku", { length: 40 }).notNull(),
    // e.g. {"label": "Medium / Blue"} — free-form, not a fixed size/color schema.
    attributes: jsonb("attributes").notNull().default({}),
    priceKobo: integer("price_kobo").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    // null = not stock-tracked; a number goes down as orders are paid, and the
    // variant is made unavailable at zero (see src/lib/bot/reports.ts).
    stockQuantity: integer("stock_quantity"),
    isAvailable: boolean("is_available").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.vendorId, table.sku)]
);

export const customers = pgTable(
  "customers",
  {
    id: serial("id").primaryKey(),
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),
    name: varchar("name", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.vendorId, table.phoneNumber)]
);

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  vendorId: integer("vendor_id")
    .notNull()
    .references(() => vendors.id, { onDelete: "cascade" }),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id),
  status: varchar("status", { length: 20 }).notNull().$type<OrderStatus>().default("cart"),
  fulfillmentType: varchar("fulfillment_type", { length: 10 }).notNull().default("pickup"),
  deliveryAddress: text("delivery_address"),
  deliveryFeeKobo: integer("delivery_fee_kobo").notNull().default(0),
  totalKobo: integer("total_kobo").notNull().default(0),
  // What the customer was actually told to pay (totalKobo + Paystack's processing
  // fee, see paystack/fees.ts) — checked against the real paid amount at webhook
  // time so a short/tampered payment can never silently get marked "paid".
  amountChargedKobo: integer("amount_charged_kobo"),
  paystackReference: varchar("paystack_reference", { length: 100 }),
  estimatedReadyAt: timestamp("estimated_ready_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Dispatch riders, added by the operator. They talk to the platform's WhatsApp number — see src/lib/bot/dispatch.ts. */
export const riders = pgTable("riders", {
  phone: varchar("phone", { length: 20 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  isOnline: boolean("is_online").notNull().default(false),
  // WhatsApp only allows messaging a rider within 24h of their last message.
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  // Prepaid credit. The platform fee on each delivery comes out of it — see src/lib/billing/rider-wallet.ts.
  balanceKobo: integer("balance_kobo").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deliveryJobStatusValues = ["offered", "accepted", "arrived", "picked_up", "delivered", "cancelled"] as const;
export type DeliveryJobStatus = (typeof deliveryJobStatusValues)[number];

/** At most one per order; created when the vendor taps "Request rider". */
export const deliveryJobs = pgTable("delivery_jobs", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id")
    .notNull()
    .unique()
    .references(() => orders.id, { onDelete: "cascade" }),
  vendorId: integer("vendor_id")
    .notNull()
    .references(() => vendors.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("offered").$type<DeliveryJobStatus>(),
  riderPhone: varchar("rider_phone", { length: 20 }).references(() => riders.phone),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every change to a rider's balance. The unique keys make a payment or a delivery's fee count only once. */
export const riderTransactions = pgTable(
  "rider_transactions",
  {
    id: serial("id").primaryKey(),
    riderPhone: varchar("rider_phone", { length: 20 })
      .notNull()
      .references(() => riders.phone),
    kind: varchar("kind", { length: 12 }).notNull().$type<"topup" | "commission" | "adjustment">(),
    amountKobo: integer("amount_kobo").notNull(),
    balanceAfterKobo: integer("balance_after_kobo").notNull(),
    reference: varchar("reference", { length: 100 }).unique(),
    jobId: integer("job_id").references(() => deliveryJobs.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique().on(table.jobId, table.kind)]
);

export const orderItems = pgTable("order_items", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  productVariantId: integer("product_variant_id")
    .notNull()
    .references(() => productVariants.id),
  quantity: integer("quantity").notNull(),
  unitPriceKobo: integer("unit_price_kobo").notNull(),
});

export const conversationState = pgTable(
  "conversation_state",
  {
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),
    step: varchar("step", { length: 40 }).notNull().$type<ConversationStep>().default("idle"),
    context: jsonb("context").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.vendorId, table.phoneNumber] })]
);

export const faqs = pgTable("faqs", {
  id: serial("id").primaryKey(),
  vendorId: integer("vendor_id")
    .notNull()
    .references(() => vendors.id, { onDelete: "cascade" }),
  keywords: text("keywords").array().notNull(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
});

// Tracks inbound WhatsApp message IDs we've already handled, so Meta's
// at-least-once webhook retries don't double-process an order/payment step.
// Message IDs ("wamid...") are globally unique across all of WhatsApp, so
// this table doesn't need vendor scoping.
export const processedMessages = pgTable("processed_messages", {
  messageId: varchar("message_id", { length: 100 }).primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Conversation state for the platform's OWN WhatsApp number
 * (PLATFORM_PHONE_NUMBER_ID) — handles new-vendor registration and the
 * operator's linking commands. Deliberately not tied to a vendor row since
 * it exists before any vendor does.
 */
export const platformState = pgTable("platform_state", {
  phoneNumber: varchar("phone_number", { length: 20 }).primaryKey(),
  step: varchar("step", { length: 30 }).notNull().default("idle"),
  context: jsonb("context").notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A rider's sign-up, reviewed by the operator. The NIN is stored encrypted (src/lib/crypto.ts);
 * `ninHash` lets us notice the same NIN used twice without keeping it readable. Rejecting an
 * application wipes everything sensitive. See src/lib/bot/rider-signup.ts.
 */
export const riderApplications = pgTable(
  "rider_applications",
  {
    id: serial("id").primaryKey(),
    phone: varchar("phone", { length: 20 }).notNull(),
    fullName: varchar("full_name", { length: 120 }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("pending").$type<"pending" | "approved" | "rejected">(),
    ninEncrypted: text("nin_encrypted"),
    ninLast4: varchar("nin_last4", { length: 4 }),
    ninHash: varchar("nin_hash", { length: 64 }),
    address: text("address"),
    area: varchar("area", { length: 150 }),
    vehicle: varchar("vehicle", { length: 12 }),
    plateNumber: varchar("plate_number", { length: 20 }),
    guarantorName: varchar("guarantor_name", { length: 120 }),
    guarantorPhone: varchar("guarantor_phone", { length: 20 }),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // One live application per phone and per NIN. Rejected ones don't count, so people can re-apply.
    uniqueIndex("rider_applications_active_phone")
      .on(table.phone)
      .where(sql`${table.status} in ('pending', 'approved')`),
    uniqueIndex("rider_applications_active_nin")
      .on(table.ninHash)
      .where(sql`${table.status} in ('pending', 'approved')`),
  ]
);
