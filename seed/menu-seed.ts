import "./env";
import { eq } from "drizzle-orm";
import { db } from "../src/lib/db";
import { products, faqs } from "../src/lib/db/schema";
import { createVendor, getVendorBySlug, linkVendorWhatsapp } from "../src/lib/vendor/vendor";
import { createSingleVariantProduct } from "../src/lib/bot/menu-flow";

const DEMO_SLUG = "demo-shawarma";
const DEMO_ADMIN_PHONE = process.env.VENDOR_PHONE_NUMBER ?? "2348000000001";

async function main() {
  let vendor = await getVendorBySlug(DEMO_SLUG);
  let vendorAlreadyExisted = false;

  if (vendor) {
    vendorAlreadyExisted = true;
    console.log(`Demo vendor "${DEMO_SLUG}" already exists (id ${vendor.id}) — skipping creation.`);
  } else {
    console.log("Creating demo vendor...");
    vendor = await createVendor({
      businessName: "Mama's Shawarma & Pastries (Demo)",
      slug: DEMO_SLUG,
      adminPhone: DEMO_ADMIN_PHONE,
      currency: "NGN",
      businessType: "food",
    });
    // Demo WhatsApp credentials are intentionally fake — this vendor can be
    // driven end-to-end via simulated webhook payloads (see README) without a
    // real Meta account. Payout bank (Settings) and subscription (Billing) are
    // NOT seeded here on purpose — drive those through the admin chat flow
    // against the mock Paystack server for a realistic end-to-end test.
    vendor = (await linkVendorWhatsapp(DEMO_SLUG, "000000000000demo", "demo-token-not-real")) ?? vendor;
    console.log(`Created demo vendor with id ${vendor.id}, slug "${vendor.slug}".`);
    console.log(`Admin identity: message the demo vendor's number (phone_number_id 000000000000demo) FROM ${DEMO_ADMIN_PHONE} to reach the admin flow.`);
  }

  if (vendorAlreadyExisted) {
    const existingItems = await db.select().from(products).where(eq(products.vendorId, vendor.id)).limit(1);
    if (existingItems.length > 0) {
      console.log("Demo vendor already has menu/FAQ data — skipping re-seed. Done.");
      process.exit(0);
    }
  }

  console.log("Seeding menu items...");
  const demoMenu = [
    { name: "Classic Beef Shawarma", category: "Shawarma", priceKobo: 250000, prepMinutes: 10 },
    { name: "Chicken Shawarma", category: "Shawarma", priceKobo: 230000, prepMinutes: 10 },
    { name: "Spicy Chicken Shawarma", category: "Shawarma", priceKobo: 240000, prepMinutes: 12 },
    { name: "Mixed Meat Shawarma", category: "Shawarma", priceKobo: 280000, prepMinutes: 15 },
    { name: "Meat Pie", category: "Pastry", priceKobo: 80000, prepMinutes: 5 },
    { name: "Sausage Roll", category: "Pastry", priceKobo: 60000, prepMinutes: 5 },
    { name: "Chicken Pie", category: "Pastry", priceKobo: 90000, prepMinutes: 5 },
    { name: "Doughnut", category: "Pastry", priceKobo: 40000, prepMinutes: 3 },
    { name: "Chapman", category: "Drink", priceKobo: 100000, prepMinutes: 3 },
    { name: "Zobo", category: "Drink", priceKobo: 80000, prepMinutes: 3 },
    { name: "Bottled Water", category: "Drink", priceKobo: 30000, prepMinutes: 1 },
  ];
  for (const item of demoMenu) {
    await createSingleVariantProduct(vendor.id, item);
  }

  console.log("Seeding FAQs...");
  await db.insert(faqs).values(
    [
      {
        keywords: ["hour", "open", "close", "time"],
        question: "What are your opening hours?",
        answer: "We're open every day from 10am to 9pm.",
      },
      {
        keywords: ["location", "address", "where", "find you"],
        question: "Where are you located?",
        answer: "We're at 12 Allen Avenue, Ikeja, Lagos. Look out for the red and white awning!",
      },
      {
        keywords: ["delivery", "deliver"],
        question: "Do you deliver?",
        answer:
          "Right now we're pickup-only, but delivery is coming soon! You'll get a notification here when your order is ready to collect.",
      },
      {
        keywords: ["pay", "payment", "card", "transfer"],
        question: "How do I pay?",
        answer:
          "After you build your order, we'll send you a secure Paystack payment link — pay by card, bank transfer, or USSD.",
      },
      {
        keywords: ["allerg", "ingredient", "halal", "pork", "vegetarian", "vegan"],
        question: "Do you have allergen/ingredient info?",
        answer:
          "All our meat is halal. Our shawarmas contain wheat (wrap) and dairy (garlic sauce). Ask about a specific item and we'll get you details!",
      },
      {
        keywords: ["cancel", "refund"],
        question: "Can I cancel my order?",
        answer:
          'You can cancel any time before payment by typing "cancel". Once paid, please contact us directly for refund requests since prep may have already started.',
      },
    ].map((faq) => ({ ...faq, vendorId: vendor!.id }))
  );

  console.log("Done.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
