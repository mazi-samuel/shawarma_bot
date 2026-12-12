import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { platformState } from "@/lib/db/schema";
import {
  createVendor,
  getVendorByAdminPhone,
  getVendorBySlug,
  getVendorByWhatsappPhoneNumberId,
  linkVendorWhatsapp,
  listVendors,
  slugify,
  setIntendedWhatsappNumber,
  setVendorReferralCode,
} from "@/lib/vendor/vendor";
import { sendText, sendInteractiveList, sendInteractiveButtons, type WhatsAppCredentials } from "@/lib/whatsapp/client";
import type { IncomingMessage } from "@/lib/whatsapp/webhook-handler";
import { businessTypeValues, type BusinessType } from "@/lib/db/schema";
import { formatMoney } from "@/lib/bot/messages";
import { parseAmountKobo } from "@/lib/bot/conversation";
import {
  getActiveAffiliate,
  createAffiliate,
  creditAffiliateForVendor,
  listAffiliateSummaries,
  markAffiliatePaid,
  AFFILIATE_CREDIT_KOBO,
} from "@/lib/billing/affiliates";
import {
  platformCreds,
  getRider,
  handleRiderMessage,
  addRider,
  adjustRiderBalance,
  removeRider,
  listRiderSummaries,
} from "@/lib/bot/dispatch";
import { handleRiderSignup, reviewApplication, listPendingApplications, showApplication } from "@/lib/bot/rider-signup";

const CURRENCIES = ["NGN", "GHS", "KES", "ZAR", "USD"] as const;

const BUSINESS_TYPE_OPTIONS: Record<BusinessType, { title: string; description: string }> = {
  food: { title: "🌯 Food & Restaurant", description: "Meals, snacks, drinks, pastries" },
  goods: { title: "👕 Fashion & Goods", description: "Clothes and everyday items, with sizes/colors" },
};

async function sendBusinessTypeList(creds: WhatsAppCredentials, to: string, businessName: string): Promise<void> {
  await sendInteractiveList(creds, to, {
    bodyText: `Got it — "${businessName}". What type of business is this? This decides how your catalog is set up.`,
    buttonLabel: "Choose",
    sections: [
      {
        title: "Business type",
        rows: businessTypeValues.map((t) => ({ id: `biz_${t}`, ...BUSINESS_TYPE_OPTIONS[t] })),
      },
    ],
  });
}

async function sendCurrencyList(creds: WhatsAppCredentials, to: string): Promise<void> {
  await sendInteractiveList(creds, to, {
    bodyText: `What currency do you sell in?`,
    buttonLabel: "Choose",
    sections: [{ title: "Currency", rows: CURRENCIES.map((c) => ({ id: `curr_${c}`, title: c })) }],
  });
}

/** Accepts the list reply id, or the same choice typed by hand. */
function parseBusinessType(text: string): BusinessType | null {
  const value = text.trim().toLowerCase().replace(/^biz_/, "");
  if (value === "1" || /^(food|restaurant|food & restaurant)$/.test(value)) return "food";
  if (value === "2" || /^(goods|fashion|clothes|clothing|fashion & goods)$/.test(value)) return "goods";
  return null;
}

function parseCurrency(text: string): string | null {
  const value = text.trim().toUpperCase().replace(/^CURR_/, "");
  return (CURRENCIES as readonly string[]).includes(value) ? value : null;
}

interface PlatformContext {
  businessName?: string;
  businessType?: BusinessType;
  vendorSlug?: string;
  whatsappNumber?: string;
}

/** Tolerates "+234 801..." style values in the env var. */
function operatorPhoneNumber(): string | undefined {
  return process.env.OPERATOR_PHONE_NUMBER?.replace(/\D/g, "") || undefined;
}

async function getPlatformState(phoneNumber: string) {
  const rows = await db.select().from(platformState).where(eq(platformState.phoneNumber, phoneNumber)).limit(1);
  if (rows[0]) return rows[0];
  const inserted = await db
    .insert(platformState)
    .values({ phoneNumber, step: "idle", context: {} })
    .returning();
  return inserted[0]!;
}

async function setPlatformState(phoneNumber: string, step: string, context: PlatformContext): Promise<void> {
  await db
    .update(platformState)
    .set({ step, context, updatedAt: new Date() })
    .where(eq(platformState.phoneNumber, phoneNumber));
}

export async function handlePlatformMessage(msg: IncomingMessage): Promise<void> {
  const phone = msg.from;
  const text = msg.text.trim();
  const creds = platformCreds();

  if (phone === operatorPhoneNumber()) {
    await handleOperatorCommand(creds, phone, text);
    return;
  }

  const rider = await getRider(phone);
  if (rider) {
    await handleRiderMessage(rider, text);
    return;
  }

  if (await handleRiderSignup(phone, text, creds)) return;

  const state = await getPlatformState(phone);
  const context = (state.context ?? {}) as PlatformContext;
  const lower = text.toLowerCase();

  // Skip the "already registered" shortcut while still mid-registration —
  // the vendor row exists as soon as currency is picked, two steps before
  // registration actually finishes (see "awaiting_currency" below).
  if (state.step !== "awaiting_whatsapp_number" && state.step !== "awaiting_referral_code") {
    const existingVendor = await getVendorByAdminPhone(phone);
    if (existingVendor) {
      if (existingVendor.whatsappPhoneNumberId) {
        await sendText(
          creds,
          phone,
          `Your bot for "${existingVendor.businessName}" is already live — message your own business WhatsApp number directly to manage orders, menu, FAQs, and settings.`
        );
      } else {
        await sendText(
          creds,
          phone,
          `You're already registered as "${existingVendor.businessName}" (slug: ${existingVendor.slug}). We're still waiting on your WhatsApp number to be linked — we'll message you here the moment it's ready.`
        );
      }
      return;
    }
  }

  // A greeting restarts sign-up, except in the last two steps: the vendor row
  // already exists by then, so restarting would strand them half-registered.
  const finishing = state.step === "awaiting_whatsapp_number" || state.step === "awaiting_referral_code";
  const greeted = lower === "hi" || lower === "hello" || lower === "start";
  if (state.step === "idle" || (greeted && !finishing)) {
    await setPlatformState(phone, "awaiting_start_confirmation", {});
    await sendInteractiveButtons(
      creds,
      phone,
      `👋 Welcome to OGA MAZI Customer Order Automated System!\n\nWe help vendors — food, fashion, everyday goods, anything you sell — take orders and get paid, all right here on WhatsApp. No app, no website, nothing to install. Your customers message your number, browse what you sell, and pay securely; you manage orders, your catalog, and payouts from this same chat.\n\nWant to get your business set up? Or tap "I'm a rider" to deliver orders and earn.`,
      [
        { id: "start_signup", title: "🚀 Yes, let's go" },
        { id: "start_rider", title: "🛵 I'm a rider" },
      ]
    );
    return;
  }

  switch (state.step) {
    case "awaiting_start_confirmation": {
      if (text === "start_signup") {
        await setPlatformState(phone, "awaiting_business_name", {});
        await sendText(creds, phone, `Great! What's your business name?`);
        return;
      }
      await sendInteractiveButtons(creds, phone, `Ready when you are — tap below to get started.`, [
        { id: "start_signup", title: "🚀 Yes, let's go" },
      ]);
      return;
    }

    case "awaiting_business_name": {
      if (text.length < 2 || text.length > 80 || text === "start_signup") {
        await sendText(creds, phone, "Please send your business name (2–80 characters).");
        return;
      }
      await setPlatformState(phone, "awaiting_business_type", { businessName: text });
      await sendBusinessTypeList(creds, phone, text);
      return;
    }

    case "awaiting_business_type": {
      const businessName = context.businessName;
      if (!businessName) {
        await setPlatformState(phone, "awaiting_business_name", {});
        await sendText(creds, phone, "Something went wrong — what's your business name?");
        return;
      }
      const businessType = parseBusinessType(text);
      if (!businessType) {
        // Always re-send the options, so nobody can get stuck without them.
        await sendBusinessTypeList(creds, phone, businessName);
        return;
      }
      await setPlatformState(phone, "awaiting_currency", { businessName, businessType });
      await sendCurrencyList(creds, phone);
      return;
    }

    case "awaiting_currency": {
      const currency = parseCurrency(text);
      if (!currency) {
        await sendCurrencyList(creds, phone);
        return;
      }
      const businessName = context.businessName;
      const businessType = context.businessType;
      if (!businessName || !businessType) {
        await setPlatformState(phone, "awaiting_business_name", {});
        await sendText(creds, phone, "Something went wrong — what's your business name?");
        return;
      }

      // Leaves room for a suffix; names with no latin letters/digits slugify to "".
      const baseSlug = slugify(businessName).slice(0, 50) || "shop";
      let slug = baseSlug;
      let suffix = 1;
      while (await getVendorBySlug(slug)) {
        suffix += 1;
        slug = `${baseSlug}-${suffix}`;
      }

      const vendor = await createVendor({
        businessName,
        slug,
        adminPhone: phone,
        currency,
        businessType,
      });

      await setPlatformState(phone, "awaiting_whatsapp_number", { businessName, vendorSlug: vendor.slug });
      await sendText(
        creds,
        phone,
        `🎉 Almost there! What phone number do you want your customers to message for orders? Send it with country code, e.g. 2348012345678.\n\n⚠️ Important: this number must either be brand new (never used on WhatsApp), or you must be willing to delete or migrate its existing WhatsApp account first — WhatsApp won't let us add a number that's still active elsewhere. If in doubt, use a fresh SIM.`
      );
      return;
    }

    case "awaiting_whatsapp_number": {
      const digits = text.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) {
        await sendText(creds, phone, "Please send a valid phone number with country code, e.g. 2348012345678.");
        return;
      }
      const vendorSlug = context.vendorSlug;
      if (!vendorSlug) {
        await setPlatformState(phone, "registered", {});
        await sendText(creds, phone, "Something went wrong — the team will follow up with you shortly.");
        return;
      }
      await setIntendedWhatsappNumber(vendorSlug, digits);

      await setPlatformState(phone, "awaiting_referral_code", { ...context, whatsappNumber: digits });
      await sendText(
        creds,
        phone,
        `Last thing — were you referred by someone? If you have a referral code, send it now, or type "skip".`
      );
      return;
    }

    case "awaiting_referral_code": {
      const vendorSlug = context.vendorSlug;
      const businessName = context.businessName;
      const digits = context.whatsappNumber;
      if (!vendorSlug || !digits) {
        await setPlatformState(phone, "registered", {});
        await sendText(creds, phone, "Something went wrong — the team will follow up with you shortly.");
        return;
      }

      let referredBy: string | undefined;
      if (text.trim().toLowerCase() !== "skip") {
        const affiliate = await getActiveAffiliate(text);
        if (!affiliate) {
          await sendText(
            creds,
            phone,
            `That code wasn't recognized. Double-check it and send again, or type "skip" to continue without one.`
          );
          return;
        }
        await setVendorReferralCode(vendorSlug, affiliate.code);
        referredBy = affiliate.code;
      }

      await setPlatformState(phone, "registered", {});
      await sendText(
        creds,
        phone,
        `🎉 You're registered! Your slug is "${vendorSlug}".\n\nOne more step, on our side: we'll add ${digits} as your business's WhatsApp number and link it to your account. We'll message you here the moment it's ready — then that number is yours to give to customers, and this same chat (from this phone) becomes your admin console.`
      );

      const operatorPhone = operatorPhoneNumber();
      const vendor = await getVendorBySlug(vendorSlug);
      if (operatorPhone && vendor) {
        await sendText(
          creds,
          operatorPhone,
          `🆕 New vendor signup: "${businessName}" (slug: ${vendorSlug}, currency: ${vendor.currency}, admin: ${phone}).${referredBy ? `\nReferred by: ${referredBy}` : ""}\nTheir requested WhatsApp number: ${digits}\nAdd it in Meta, then send:\nlink ${vendorSlug} <phone_number_id> <token>`
          // The vendor is registered either way; a failed ping to the operator
          // (e.g. outside WhatsApp's 24h window) must not look like an error to them.
        ).catch((err) => console.error("Failed to notify operator of new signup", err));
      }
      return;
    }

    default: {
      await sendText(creds, phone, `You're all set — we'll message you here once your bot is linked.`);
      return;
    }
  }
}

async function handleOperatorCommand(
  creds: WhatsAppCredentials,
  operatorPhone: string,
  text: string
): Promise<void> {
  const parts = text.trim().split(/\s+/);
  const command = parts[0]?.toLowerCase();

  const review = /^rider_(ok|no)_(\d{1,9})$/.exec(text.trim());
  if (review) {
    await sendText(creds, operatorPhone, await reviewApplication(Number(review[2]), review[1] === "ok" ? "approve" : "reject", creds));
    return;
  }
  if (command === "applications") {
    await sendText(creds, operatorPhone, await listPendingApplications());
    return;
  }
  if (command === "application" && parts.length === 2 && /^\d{1,9}$/.test(parts[1]!)) {
    await showApplication(Number(parts[1]), creds, operatorPhone);
    return;
  }

  if (command === "link" && parts.length === 4) {
    const [, slug, phoneNumberId, token] = parts;
    const vendor = await getVendorBySlug(slug!);
    if (!vendor) {
      await sendText(creds, operatorPhone, `No vendor with slug "${slug}".`);
      return;
    }
    if (phoneNumberId === process.env.PLATFORM_PHONE_NUMBER_ID) {
      await sendText(creds, operatorPhone, `That's the platform's own phone_number_id — use the vendor's.`);
      return;
    }
    const owner = await getVendorByWhatsappPhoneNumberId(phoneNumberId!);
    if (owner && owner.id !== vendor.id) {
      await sendText(creds, operatorPhone, `That phone_number_id is already linked to "${owner.slug}".`);
      return;
    }
    const updated = await linkVendorWhatsapp(slug!, phoneNumberId!, token!);
    if (!updated) {
      await sendText(creds, operatorPhone, `Failed to link "${slug}".`);
      return;
    }

    // "Successful onboarding" for affiliate purposes is right here — a vendor
    // actually going live — not just registering, so it can't be farmed by
    // sign-ups that never become real shops. See billing/affiliates.ts.
    const credited = await creditAffiliateForVendor(updated.id);

    await sendText(
      creds,
      operatorPhone,
      `✅ Linked "${updated.businessName}" (${slug}) to phone_number_id ${phoneNumberId}.${credited ? `\n💰 ${formatMoney(AFFILIATE_CREDIT_KOBO, "NGN")} now owed to ${credited.name} (${credited.code}).` : ""}`
    );

    // The vendor has already chatted with the platform number, so this is the
    // notice most likely to reach them; a brand-new number can't message
    // someone who has never written to it unless Meta's 24h window is open.
    await sendText(
      creds,
      updated.adminPhone,
      `🎉 Your store "${updated.businessName}" is live! Send "menu" to your business number${updated.intendedWhatsappNumber ? ` (+${updated.intendedWhatsappNumber})` : ""} from this phone to open your admin menu.`
    ).catch((err) => console.error("Failed to send live notice from platform number", err));

    // Let the vendor know their bot is live, sent from THEIR OWN newly-linked number.
    try {
      const setupSteps: string[] = [];
      if (!updated.paystackSubaccountCode) {
        setupSteps.push(`type "menu" → Settings → Set payout bank (just your bank + account number, no signup needed)`);
      }
      setupSteps.push(`type "menu" → Billing to activate your subscription (or redeem a coupon code, if you have one)`);

      await sendText(
        { phoneNumberId: phoneNumberId!, token: token! },
        updated.adminPhone,
        `🎉 Your OGA MAZI store for "${updated.businessName}" is live! This number is now your customer-facing WhatsApp number. Message it from this same phone any time to manage orders, your catalog, FAQs, and settings — type "menu" to see your admin options.\n\n⚠️ Before customers can check out, you still need to:\n${setupSteps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`
      );
    } catch (err) {
      console.error("Failed to notify newly-linked vendor", err);
      await sendText(
        creds,
        operatorPhone,
        `(Linked OK, but couldn't message the vendor to confirm — check the token is correct.)`
      );
    }
    return;
  }

  if (command === "addrider" && parts.length >= 3) {
    const digits = parts[1]!.replace(/\D/g, "");
    const name = parts.slice(2).join(" ").slice(0, 120);
    // A leading 0 means a local-format number, which WhatsApp can't deliver to.
    if (digits.length < 10 || digits.length > 15 || digits.startsWith("0")) {
      await sendText(creds, operatorPhone, "Use the full number with country code, e.g. addrider 2348012345678 Musa");
      return;
    }
    if (digits === operatorPhone) {
      await sendText(creds, operatorPhone, "Your operator phone can't also be a rider — use a different number.");
      return;
    }
    await addRider(digits, name);
    await sendText(
      creds,
      operatorPhone,
      `✅ Added rider ${name} (+${digits}). Ask them to send "online" to this number to start receiving deliveries.`
    );
    return;
  }

  if (command === "removerider" && parts.length === 2) {
    const digits = parts[1]!.replace(/\D/g, "");
    await sendText(
      creds,
      operatorPhone,
      (await removeRider(digits)) ? `✅ Removed +${digits}.` : `No active rider with +${digits}.`
    );
    return;
  }

  if (command === "creditrider" && parts.length === 3) {
    const digits = parts[1]!.replace(/\D/g, "");
    const negative = parts[2]!.trim().startsWith("-");
    const kobo = parseAmountKobo(parts[2]!.replace(/^-/, ""));
    if (kobo === null || kobo === 0) {
      await sendText(creds, operatorPhone, "Use: creditrider 2348012345678 1000 (a negative amount like -500 takes money off).");
      return;
    }
    const balance = await adjustRiderBalance(digits, negative ? -kobo : kobo);
    await sendText(
      creds,
      operatorPhone,
      balance === null ? `No rider with +${digits}.` : `✅ Rider +${digits} now has ${formatMoney(balance, "NGN")}.`
    );
    return;
  }

  if (command === "riders") {
    const lines = await listRiderSummaries();
    await sendText(
      creds,
      operatorPhone,
      lines.length ? lines.join("\n") : "No riders yet. Add one: addrider <number> <name>"
    );
    return;
  }

  if (command === "vendors") {
    const all = await listVendors();
    if (all.length === 0) {
      await sendText(creds, operatorPhone, "No vendors registered yet.");
      return;
    }
    const lines = all
      .map((v) => {
        const status = v.whatsappPhoneNumberId
          ? "linked ✅"
          : `pending link ⏳${v.intendedWhatsappNumber ? ` (wants ${v.intendedWhatsappNumber})` : ""}`;
        return `• ${v.businessName} (${v.slug}) — ${status}`;
      })
      .join("\n");
    await sendText(creds, operatorPhone, lines);
    return;
  }

  if (command === "addaffiliate" && parts.length >= 3) {
    const code = parts[1]!;
    const name = parts.slice(2).join(" ");
    const existing = await getActiveAffiliate(code);
    if (existing) {
      await sendText(creds, operatorPhone, `"${code}" is already in use by ${existing.name}.`);
      return;
    }
    const created = await createAffiliate(code, name);
    await sendText(
      creds,
      operatorPhone,
      `✅ Created affiliate code "${created!.code}" for ${created!.name}. They earn ${formatMoney(AFFILIATE_CREDIT_KOBO, "NGN")} per vendor who goes live using it.`
    );
    return;
  }

  if (command === "affiliates") {
    const summaries = await listAffiliateSummaries();
    if (summaries.length === 0) {
      await sendText(creds, operatorPhone, "No affiliate codes yet. Create one: addaffiliate <code> <name>");
      return;
    }
    const lines = summaries
      .map(
        (s) =>
          `• ${s.name} (${s.code}) — owed ${formatMoney(s.pendingKobo, "NGN")} (${s.pendingCount}), paid ${formatMoney(s.paidKobo, "NGN")} (${s.paidCount})`
      )
      .join("\n");
    await sendText(creds, operatorPhone, lines);
    return;
  }

  if (command === "payaffiliate" && parts.length === 2) {
    const code = parts[1]!;
    const count = await markAffiliatePaid(code);
    await sendText(
      creds,
      operatorPhone,
      count === 0
        ? `Nothing pending for "${code}".`
        : `✅ Marked ${count} credit(s) for "${code}" as paid — ${formatMoney(count * AFFILIATE_CREDIT_KOBO, "NGN")} total. (This just updates the record — send the actual money yourself first.)`
    );
    return;
  }

  await sendText(
    creds,
    operatorPhone,
    `Commands:\nlink <slug> <phone_number_id> <token> — link a registered vendor's WhatsApp number\nvendors — list all vendors and their link status\naddaffiliate <code> <name> — create a creator's referral code\naffiliates — list codes and what's owed/paid\npayaffiliate <code> — mark a code's pending credits as paid\naddrider <number> <name> — add a dispatch rider\ncreditrider <number> <amount> — add to (or with a minus, take from) a rider's balance\napplications — rider sign-ups waiting for review\napplication <number> — see one in full, with the NIN\nriders — list riders and who's free\nremoverider <number> — remove a rider`
  );
}
