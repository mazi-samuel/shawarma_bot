// Rider self-registration on the platform's WhatsApp number. A rider answers a
// short series of questions, the operator reviews the application and taps
// Approve or Reject, and approval turns the applicant into a rider (see
// dispatch.ts). The NIN is encrypted the moment it arrives, so it is never held
// readable in the conversation state or the database.
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { platformState, riderApplications } from "@/lib/db/schema";
import {
  sendText,
  sendInteractiveButtons,
  sendInteractiveList,
  type WhatsAppCredentials,
} from "@/lib/whatsapp/client";
import { decrypt, encrypt, blindIndex, encryptionConfigured } from "@/lib/crypto";
import { addRider } from "@/lib/bot/dispatch";

type Application = typeof riderApplications.$inferSelect;
type Ctx = Record<string, string>;

const STEPS = [
  "rider_consent",
  "rider_name",
  "rider_nin",
  "rider_address",
  "rider_area",
  "rider_vehicle",
  "rider_plate",
  "rider_guarantor_name",
  "rider_guarantor_phone",
  "rider_confirm",
] as const;
type Step = (typeof STEPS)[number];

const VEHICLES: Record<string, string> = {
  motorbike: "Motorbike",
  bicycle: "Bicycle",
  tricycle: "Tricycle (keke)",
  car: "Car",
  foot: "On foot",
};
const NEEDS_PLATE = new Set(["motorbike", "tricycle", "car"]);

async function setStep(phone: string, step: string, context: Ctx): Promise<void> {
  await db
    .insert(platformState)
    .values({ phoneNumber: phone, step, context })
    .onConflictDoUpdate({ target: platformState.phoneNumber, set: { step, context, updatedAt: new Date() } });
}

const isStep = (value: string): value is Step => (STEPS as readonly string[]).includes(value);
const operatorPhone = () => process.env.OPERATOR_PHONE_NUMBER?.replace(/\D/g, "") || undefined;

/** Nigerian numbers typed as 0803… or +234803…; anything else is refused. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (/^0\d{10}$/.test(digits)) return `234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return digits;
  return null;
}

function validName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 5 || name.length > 120) return null;
  if (!/^[\p{L}][\p{L}\s'.-]*$/u.test(name)) return null;
  return name.split(" ").filter((w) => w.length > 1).length >= 2 ? name : null;
}

const mask = (last4: string | null) => (last4 ? `•••••••${last4}` : "—");

function summary(ctx: Ctx): string {
  const vehicle = VEHICLES[ctx.vehicle ?? ""] ?? "—";
  return [
    `👤 ${ctx.fullName}`,
    `🪪 NIN: ${mask(ctx.ninLast4 ?? null)}`,
    `🏠 ${ctx.address}`,
    `📍 Delivers in: ${ctx.area}`,
    `🛵 ${vehicle}${ctx.plate ? ` (${ctx.plate})` : ""}`,
    `🤝 Guarantor: ${ctx.guarantorName}, +${ctx.guarantorPhone}`,
  ].join("\n");
}

type Accepted = { error: string } | { ctx: Ctx; next: Step };

interface StepDef {
  ask(creds: WhatsAppCredentials, phone: string, ctx: Ctx): Promise<void>;
  accept(text: string, ctx: Ctx, phone: string): Promise<Accepted> | Accepted;
}

const privacyUrl = () => (process.env.SITE_URL ? `${process.env.SITE_URL.replace(/\/$/, "")}/privacy` : "our Privacy Policy");

const DEFS: Record<Exclude<Step, "rider_confirm">, StepDef> = {
  rider_consent: {
    ask: (creds, phone) =>
      sendInteractiveButtons(
        creds,
        phone,
        `🛵 Ride with OGA MAZI\n\nDeliver orders from vendors near you and keep the delivery fees. It takes about 3 minutes, right here in WhatsApp.\n\nWe'll ask for:\n• your full name and NIN\n• your address and the areas you cover\n• your vehicle\n• a guarantor's name and phone\n\nYour NIN is stored encrypted and used only to verify you. If we can't approve you, we delete it. Details: ${privacyUrl()}\n\nYou can type "cancel" at any point.`,
        [
          { id: "rider_agree", title: "✅ I agree" },
          { id: "rider_cancel", title: "❌ Cancel" },
        ]
      ),
    accept: (text, ctx) =>
      text === "rider_agree" || /^(agree|i agree|yes|ok|okay)$/i.test(text.trim())
        ? { ctx: { ...ctx, consentedAt: new Date().toISOString() }, next: "rider_name" }
        : { error: `Tap "✅ I agree" to continue, or type cancel.` },
  },

  rider_name: {
    ask: (creds, phone) =>
      sendText(creds, phone, `What's your full name, exactly as it appears on your NIN slip or card?`),
    accept: (text, ctx) => {
      const name = validName(text);
      return name
        ? { ctx: { ...ctx, fullName: name }, next: "rider_nin" }
        : { error: `Please send your first and last name (letters only), for example: Musa Bello.` };
    },
  },

  rider_nin: {
    ask: (creds, phone, ctx) =>
      sendText(
        creds,
        phone,
        `Thanks, ${ctx.fullName?.split(" ")[0]}. Now your 11-digit NIN.\n\n🔒 It's encrypted as soon as we receive it. Afterwards you can delete that message from this chat.`
      ),
    accept: async (text, ctx, phone) => {
      const nin = text.replace(/[\s-]/g, "");
      if (!/^\d{11}$/.test(nin)) return { error: `A NIN has exactly 11 digits. Please check it and send it again.` };
      const hash = blindIndex(nin);
      const [taken] = await db
        .select({ phone: riderApplications.phone, status: riderApplications.status })
        .from(riderApplications)
        .where(eq(riderApplications.ninHash, hash));
      if (taken && taken.phone !== phone && taken.status !== "rejected") {
        return { error: `That NIN is already registered with another number. If you think that's a mistake, message us.` };
      }
      return {
        ctx: { ...ctx, ninEnc: encrypt(nin), ninLast4: nin.slice(-4), ninHash: hash },
        next: "rider_address",
      };
    },
  },

  rider_address: {
    ask: (creds, phone) => sendText(creds, phone, `Got it ✅ What's your home address? (You can also share your location pin.)`),
    accept: (text, ctx) => {
      const address = text.trim();
      return address.length >= 10 && address.length <= 300
        ? { ctx: { ...ctx, address }, next: "rider_area" }
        : { error: `Please send your full home address, with the street and area (at least 10 characters).` };
    },
  },

  rider_area: {
    ask: (creds, phone) =>
      sendText(creds, phone, `Which areas will you deliver in? For example: Ikeja, Maryland, Yaba`),
    accept: (text, ctx) => {
      const area = text.trim();
      return area.length >= 2 && area.length <= 150
        ? { ctx: { ...ctx, area }, next: "rider_vehicle" }
        : { error: `Please list the areas you'll cover, up to 150 characters.` };
    },
  },

  rider_vehicle: {
    ask: (creds, phone) =>
      sendInteractiveList(creds, phone, {
        bodyText: `How will you make deliveries?`,
        buttonLabel: "Choose",
        sections: [
          { title: "Vehicle", rows: Object.entries(VEHICLES).map(([id, title]) => ({ id: `vehicle_${id}`, title })) },
        ],
      }),
    accept: (text, ctx) => {
      const typed = text.trim().toLowerCase().replace(/^vehicle_/, "");
      const id =
        Object.keys(VEHICLES).find((k) => k === typed) ??
        Object.entries(VEHICLES).find(([, label]) => label.toLowerCase() === typed)?.[0];
      if (!id) return { error: `Please choose from the list.` };
      return { ctx: { ...ctx, vehicle: id }, next: NEEDS_PLATE.has(id) ? "rider_plate" : "rider_guarantor_name" };
    },
  },

  rider_plate: {
    ask: (creds, phone) => sendText(creds, phone, `What's your plate number? Type skip if it doesn't have one yet.`),
    accept: (text, ctx) => {
      if (/^skip$/i.test(text.trim())) return { ctx: { ...ctx, plate: "" }, next: "rider_guarantor_name" };
      const plate = text.trim().toUpperCase();
      return /^[A-Z0-9 -]{3,15}$/.test(plate)
        ? { ctx: { ...ctx, plate }, next: "rider_guarantor_name" }
        : { error: `That doesn't look like a plate number. Send it again, or type skip.` };
    },
  },

  rider_guarantor_name: {
    ask: (creds, phone) =>
      sendText(
        creds,
        phone,
        `Almost done. We need a guarantor: someone who knows you and can vouch for you. What's their full name? (Please make sure they're happy for us to contact them.)`
      ),
    accept: (text, ctx) => {
      const name = validName(text);
      return name
        ? { ctx: { ...ctx, guarantorName: name }, next: "rider_guarantor_phone" }
        : { error: `Please send their first and last name, for example: Ada Okafor.` };
    },
  },

  rider_guarantor_phone: {
    ask: (creds, phone, ctx) => sendText(creds, phone, `And ${ctx.guarantorName?.split(" ")[0]}'s phone number?`),
    accept: (text, ctx, phone) => {
      const guarantor = normalizePhone(text);
      if (!guarantor) return { error: `Please send a Nigerian number, for example 08031234567.` };
      if (guarantor === phone) return { error: `Your guarantor needs a different number from yours.` };
      return { ctx: { ...ctx, guarantorPhone: guarantor }, next: "rider_confirm" };
    },
  },
};

async function askConfirm(creds: WhatsAppCredentials, phone: string, ctx: Ctx): Promise<void> {
  await sendInteractiveButtons(creds, phone, `📋 Please check your details:\n\n${summary(ctx)}`, [
    { id: "rider_submit", title: "✅ Submit" },
    { id: "rider_restart", title: "🔁 Start over" },
    { id: "rider_cancel", title: "❌ Cancel" },
  ]);
}

async function ask(creds: WhatsAppCredentials, phone: string, step: Step, ctx: Ctx): Promise<void> {
  if (step === "rider_confirm") await askConfirm(creds, phone, ctx);
  else await DEFS[step].ask(creds, phone, ctx);
}

async function findApplication(phone: string, statuses: Array<Application["status"]>): Promise<Application | undefined> {
  const rows = await db
    .select()
    .from(riderApplications)
    .where(eq(riderApplications.phone, phone))
    .orderBy(desc(riderApplications.id));
  return rows.find((r) => statuses.includes(r.status));
}

/**
 * Handles a message from someone who may be applying to ride. Returns true when
 * it dealt with the message, false when the platform's normal flow should.
 */
export async function handleRiderSignup(phone: string, text: string, creds: WhatsAppCredentials): Promise<boolean> {
  const [state] = await db.select().from(platformState).where(eq(platformState.phoneNumber, phone)).limit(1);
  const current = state?.step ?? "idle";
  const ctx = ((state?.context ?? {}) as Ctx) ?? {};
  const lower = text.trim().toLowerCase();

  if (!isStep(current)) {
    // The button always starts it. A typed "rider" only does when they aren't part-way through vendor sign-up.
    const typed = ["idle", "awaiting_start_confirmation"].includes(current) && /^(rider|i'?m a rider|i am a rider)$/.test(lower);
    if (text !== "start_rider" && !typed) {
      const pending = await findApplication(phone, ["pending"]);
      if (pending && !/^(hi|hello|hey|start|menu)$/.test(lower)) {
        await sendText(creds, phone, `Your rider application is being reviewed. We'll message you here as soon as there's news. 🛵`);
        return true;
      }
      return false;
    }
    if (await findApplication(phone, ["pending"])) {
      await sendText(creds, phone, `Your rider application is already being reviewed. We'll message you here as soon as there's news. 🛵`);
      return true;
    }
    if (await findApplication(phone, ["approved"])) {
      await sendText(creds, phone, `You've already been approved as a rider. If you can't receive deliveries, please message us.`);
      return true;
    }
    if (!encryptionConfigured()) {
      console.error("Rider sign-up is off: DATA_ENCRYPTION_KEY is missing or invalid");
      await sendText(creds, phone, `Rider sign-up isn't open just yet. Please try again soon.`);
      return true;
    }
    await setStep(phone, "rider_consent", {});
    await ask(creds, phone, "rider_consent", {});
    return true;
  }

  if (lower === "cancel" || text === "rider_cancel") {
    await setStep(phone, "idle", {});
    await sendText(creds, phone, `No problem, your application has been cancelled and nothing was saved. Send "hi" any time to start again.`);
    return true;
  }

  if (current === "rider_confirm") {
    if (text === "rider_submit") await submit(phone, ctx, creds);
    else if (text === "rider_restart") {
      const fresh = { consentedAt: ctx.consentedAt ?? new Date().toISOString() };
      await setStep(phone, "rider_name", fresh);
      await ask(creds, phone, "rider_name", fresh);
    } else {
      await askConfirm(creds, phone, ctx);
    }
    return true;
  }

  // A greeting mid-way just repeats the question rather than losing their progress.
  if (/^(hi|hello|hey|start|menu)$/.test(lower)) {
    await ask(creds, phone, current, ctx);
    return true;
  }

  const result = await DEFS[current].accept(text, ctx, phone);
  if ("error" in result) {
    await sendText(creds, phone, result.error);
    return true;
  }
  await setStep(phone, result.next, result.ctx);
  await ask(creds, phone, result.next, result.ctx);
  return true;
}

function dbErrorCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}

async function submit(phone: string, ctx: Ctx, creds: WhatsAppCredentials): Promise<void> {
  let application: Application;
  try {
    const [row] = await db
      .insert(riderApplications)
      .values({
        phone,
        fullName: ctx.fullName!,
        ninEncrypted: ctx.ninEnc!,
        ninLast4: ctx.ninLast4!,
        ninHash: ctx.ninHash!,
        address: ctx.address!,
        area: ctx.area!,
        vehicle: ctx.vehicle!,
        plateNumber: ctx.plate || null,
        guarantorName: ctx.guarantorName!,
        guarantorPhone: ctx.guarantorPhone!,
        consentedAt: new Date(ctx.consentedAt!),
      })
      .returning();
    application = row!;
  } catch (err) {
    await setStep(phone, "idle", {});
    if (dbErrorCode(err) === "23505") {
      await sendText(creds, phone, `We already have an application for this phone number or NIN, so we couldn't take a new one. Please message us if that's a mistake.`);
      return;
    }
    throw err;
  }
  await setStep(phone, "idle", {});

  await sendText(
    creds,
    phone,
    `✅ Application #${application.id} received. We'll review it and message you here, usually within a day.\n\nFor your safety, delete the message where you sent your NIN. We never need it again.`
  );

  const op = operatorPhone();
  if (op) {
    await sendInteractiveButtons(
      creds,
      op,
      `🛵 New rider application #${application.id}\n\n${summary(ctx)}\n📞 +${phone}\n\nSend "application ${application.id}" to see the full NIN before you decide.`,
      [
        { id: `rider_ok_${application.id}`, title: "✅ Approve" },
        { id: `rider_no_${application.id}`, title: "❌ Reject" },
      ]
    ).catch((err) => console.error("Failed to alert the operator to a rider application", err));
  }
}

// ---------- operator side ----------

/** Approve or reject a pending application. Returns what to tell the operator. */
export async function reviewApplication(
  id: number,
  decision: "approve" | "reject",
  creds: WhatsAppCredentials
): Promise<string> {
  const [existing] = await db.select().from(riderApplications).where(eq(riderApplications.id, id)).limit(1);
  if (!existing) return `No application #${id}.`;
  if (existing.status !== "pending") return `Application #${id} was already ${existing.status}.`;

  if (decision === "reject") {
    // Rejecting wipes everything sensitive; only the name, number and outcome are kept.
    const rejected = await db
      .update(riderApplications)
      .set({
        status: "rejected",
        reviewedAt: new Date(),
        ninEncrypted: null,
        ninLast4: null,
        ninHash: null,
        address: null,
        area: null,
        vehicle: null,
        plateNumber: null,
        guarantorName: null,
        guarantorPhone: null,
      })
      .where(and(eq(riderApplications.id, id), eq(riderApplications.status, "pending")))
      .returning();
    if (rejected.length === 0) return `Application #${id} was already reviewed.`;
    const told = await sendText(
      creds,
      existing.phone,
      `Thanks for applying to ride with OGA MAZI. We can't approve your application right now. You're welcome to apply again later.`
    ).then(() => true, () => false);
    return `❌ Rejected ${existing.fullName}. Their NIN and address were deleted.${told ? "" : " (We couldn't message them.)"}`;
  }

  const approved = await db
    .update(riderApplications)
    .set({ status: "approved", reviewedAt: new Date() })
    .where(and(eq(riderApplications.id, id), eq(riderApplications.status, "pending")))
    .returning();
  if (approved.length === 0) return `Application #${id} was already reviewed.`;
  try {
    await addRider(existing.phone, existing.fullName);
  } catch (err) {
    await db.update(riderApplications).set({ status: "pending", reviewedAt: null }).where(eq(riderApplications.id, id));
    throw err;
  }
  const told = await sendText(
    creds,
    existing.phone,
    `🎉 Welcome aboard, ${existing.fullName.split(" ")[0]}! You're approved.\n\n1. Add money to your balance: send topup 1000\n2. Send online to start receiving deliveries (do it once a day)\n\nSend any other message to see all your commands.`
  ).then(() => true, () => false);
  return `✅ Approved ${existing.fullName} (+${existing.phone}) as a rider.${told ? " They've been told." : ` We couldn't message them. Ask them to send "online" to this number.`}`;
}

export async function listPendingApplications(): Promise<string> {
  const pending = await db
    .select()
    .from(riderApplications)
    .where(eq(riderApplications.status, "pending"))
    .orderBy(riderApplications.id);
  if (pending.length === 0) return "No rider applications waiting.";
  return `Waiting for review:\n${pending
    .map((a) => `• #${a.id} ${a.fullName} (+${a.phone}), ${a.createdAt.toLocaleDateString("en-NG")}`)
    .join("\n")}\n\nSend "application <number>" to see one.`;
}

/** Sends the operator one application in full, including the decrypted NIN. */
export async function showApplication(id: number, creds: WhatsAppCredentials, to: string): Promise<void> {
  const [a] = await db.select().from(riderApplications).where(eq(riderApplications.id, id)).limit(1);
  if (!a) {
    await sendText(creds, to, `No application #${id}.`);
    return;
  }
  if (a.status === "rejected") {
    await sendText(creds, to, `Application #${a.id}: ${a.fullName} (+${a.phone}) was rejected. Their details have been deleted.`);
    return;
  }
  let nin = "unavailable";
  try {
    if (a.ninEncrypted) nin = decrypt(a.ninEncrypted);
  } catch (err) {
    console.error(`Could not decrypt the NIN for application ${a.id}`, err);
  }
  const body = [
    `🛵 Application #${a.id} (${a.status})`,
    `👤 ${a.fullName}`,
    `📞 +${a.phone}`,
    `🪪 NIN: ${nin}`,
    `🏠 ${a.address}`,
    `📍 Delivers in: ${a.area}`,
    `🛵 ${VEHICLES[a.vehicle ?? ""] ?? "—"}${a.plateNumber ? ` (${a.plateNumber})` : ""}`,
    `🤝 Guarantor: ${a.guarantorName}, +${a.guarantorPhone}`,
  ].join("\n");
  if (a.status === "pending") {
    await sendInteractiveButtons(creds, to, body, [
      { id: `rider_ok_${a.id}`, title: "✅ Approve" },
      { id: `rider_no_${a.id}`, title: "❌ Reject" },
    ]);
  } else {
    await sendText(creds, to, body);
  }
}
